import { copyFileSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { Context, Service } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import type { ToolGuard } from '@deepseek-ai/dsh-tools'
import { packageRootDir } from '../src/package-root.ts'
import { HwpKitService } from '../src/service.ts'
import { sha256File } from '../src/security.ts'
import { REAL_RHWP } from './rhwp-helper.ts'

const temps: string[] = []

function makeTemp(): string {
  const dir = mkdtempSync(join(tmpdir(), 'moran-hwp-svc-test-'))
  temps.push(dir)
  return dir
}

afterEach(() => {
  for (const dir of temps.splice(0)) rmSync(dir, { recursive: true, force: true })
})

describe('HwpKitService integration and client preview registration', () => {
  it('resolves package root, loads 8 built-in presets, diagnoses real rhwp, enforces read-only guard, and preserves bytes on failure', async () => {
    const dir = makeTemp()
    expect(packageRootDir()).toMatch(/packages[\\/]moran[\\/]hwp$/)

    const guards: ToolGuard[] = []
    const toolDefs = new Map<string, unknown>()
    const ctx = new Context()
    let readOnly = false

    const stubServices = {
      tools: {
        register: (def: { name: string }) => {
          toolDefs.set(def.name, def)
          return () => { toolDefs.delete(def.name) }
        },
        guard: (fn: ToolGuard) => {
          guards.push(fn)
          return () => {}
        },
      },
      skills: {
        registerProvider: () => () => {},
      },
      fs: {},
      sandboxPolicy: {
        resolve: () => ({ mode: readOnly ? 'read-only' : 'workspace-write', workspaceRoot: dir, additionalWritableRoots: [] }),
      },
    }
    const fakeCtx = Object.assign(Object.create(ctx), {
      get: (name: string) => (stubServices as Record<string, unknown>)[name],
      tools: stubServices.tools,
      skills: stubServices.skills,
      fs: stubServices.fs,
      effect: (fn: () => (() => void) | undefined) => { fn() },
      inject: () => {},
      plugin: () => {},
      on: () => () => {},
    }) as Context

    const svc = new HwpKitService(fakeCtx, {
      stateRoot: join(dir, 'state'),
      binaryOptions: { cacheRoot: join(dir, 'cache') },
    })
    await svc[Service.init]()

    const presets = svc.presets.list(dir)
    expect(presets).toHaveLength(8)
    for (const p of presets) {
      expect(p.thumbnailSvg).toContain('<svg')
    }

    // Use real local rhwp directly when available
    if (REAL_RHWP !== undefined) {
      await svc.updateSettings({ binaryPath: REAL_RHWP })
      const diag = await svc.diagnoseEngine()
      expect(diag.ok).toBe(true)
      expect(diag.svgOk).toBe(true)
    }

    // Guard blocks mutating tools in read-only mode while allowing read-only tools
    expect(guards.length).toBeGreaterThan(0)
    const guard = guards[0]!
    const fakeAgent = { session: { id: 's1', header: { cwd: dir } } } as Agent
    readOnly = true
    expect(guard({ name: 'hwp_plan_edit', arguments: {}, agent: fakeAgent } as never)).toMatch(/읽기 전용/)
    expect(guard({ name: 'hwp_edit', arguments: {}, agent: fakeAgent } as never)).toMatch(/읽기 전용/)
    expect(guard({ name: 'hwp_create', arguments: {}, agent: fakeAgent } as never)).toMatch(/읽기 전용/)
    expect(guard({ name: 'hwp_convert', arguments: {}, agent: fakeAgent } as never)).toMatch(/읽기 전용/)
    expect(guard({ name: 'hwp_preset', arguments: { action: 'register_from_file' }, agent: fakeAgent } as never)).toMatch(/읽기 전용/)
    expect(guard({ name: 'hwp_inspect', arguments: {}, agent: fakeAgent } as never)).toBeUndefined()
    expect(guard({ name: 'hwp_render', arguments: {}, agent: fakeAgent } as never)).toBeUndefined()
    expect(guard({ name: 'hwp_verify', arguments: {}, agent: fakeAgent } as never)).toBeUndefined()
    expect(guard({ name: 'hwp_preset', arguments: { action: 'list' }, agent: fakeAgent } as never)).toBeUndefined()
    readOnly = false

    // Failure preserves original file bytes exactly (requires local rhwp to execute planEdit)
    if (REAL_RHWP !== undefined) {
      const samplePath = join(dir, 'sample.hwpx')
      copyFileSync(svc.presets.get('school-newsletter')!.templatePath, samplePath)
      const originalSha = sha256File(samplePath)
      const originalBytes = readFileSync(samplePath)
      await expect(svc.runner.planEdit(samplePath, samplePath, {
        inputSha256: 'f'.repeat(64),
        backupOriginal: true,
        steps: [{ action: 'replace_text', find: '학교', replace: '도서관' }],
      })).rejects.toMatchObject({ code: 'precondition-failed' })
      expect(sha256File(samplePath)).toBe(originalSha)
      expect(readFileSync(samplePath).equals(originalBytes)).toBe(true)
    }

    svc.queue.dispose()
    svc.presets.dispose()
  }, 30_000)
})
