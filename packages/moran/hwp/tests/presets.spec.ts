import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { RhwpBinaryManager } from '../src/binary.ts'
import { HwpPresetStore } from '../src/presets/store.ts'
import { HwpExecutionQueue } from '../src/queue.ts'
import { RhwpRunner } from '../src/runner.ts'
import { REAL_RHWP } from './rhwp-helper.ts'

const BUILTIN_ROOT = resolve(import.meta.dirname, '..', 'assets', 'presets')
const temps: string[] = []

function makeTemp(): string {
  const dir = mkdtempSync(join(tmpdir(), 'moran-hwp-preset-test-'))
  temps.push(dir)
  return dir
}

afterEach(() => {
  for (const dir of temps.splice(0)) rmSync(dir, { recursive: true, force: true })
})

describe('HwpPresetStore and 8 built-in presets', () => {
  it('loads 8 built-in preset metadata entries and protects them as read-only', () => {
    const dir = makeTemp()
    const store = new HwpPresetStore({ builtinRoot: BUILTIN_ROOT, profileRoot: join(dir, 'profile') })

    const list = store.list()
    expect(list).toHaveLength(8)
    for (const item of list) {
      expect(item.scope).toBe('builtin')
      expect(item.thumbnailSvg).toContain('<svg')
    }

    const newsletter = store.get('school-newsletter')
    expect(newsletter?.pageCount).toBe(3)
    expect(newsletter?.fields.length).toBe(8)
    expect(newsletter?.checkboxCount).toBe(2)

    expect(() => store.rename('school-newsletter', 'builtin', '다른이름')).toThrow(/읽기 전용/)
    expect(() => { store.delete('school-newsletter', 'builtin') }).toThrow(/읽기 전용/)

    store.dispose()
  })

  it.skipIf(REAL_RHWP === undefined)('loads all 8 built-in presets and verifies each template with real rhwp', async () => {
    const dir = makeTemp()
    const binary = new RhwpBinaryManager(() => ({
      binaryPath: REAL_RHWP!,
      backupOriginal: true,
      autoLayoutCheck: true,
      defaultFormat: 'hwpx',
    }))
    const queue = new HwpExecutionQueue()
    const runner = new RhwpRunner(binary, queue, 'gen-1')
    const store = new HwpPresetStore({ builtinRoot: BUILTIN_ROOT, profileRoot: join(dir, 'profile') })

    const list = store.list()
    expect(list).toHaveLength(8)
    for (const item of list) {
      expect(item.scope).toBe('builtin')
      expect(item.thumbnailSvg).toContain('<svg')
      const detail = store.get(item.id)
      expect(detail).toBeDefined()
      const info = await runner.inspect(detail!.templatePath, 'info')
      expect(info.pageCount).toBeGreaterThanOrEqual(1)
    }

    const newsletter = store.get('school-newsletter')
    expect(newsletter?.pageCount).toBe(3)
    expect(newsletter?.fields.length).toBe(8)
    expect(newsletter?.checkboxCount).toBe(2)

    queue.dispose()
    store.dispose()
  }, 30_000)

  it.skipIf(REAL_RHWP === undefined)('analyzes, registers, resolves precedence (workspace > profile > builtin), renames, and deletes', async () => {
    const dir = makeTemp()
    const profileRoot = join(dir, 'profile')
    const workspaceRoot = join(dir, 'workspace')
    const binary = new RhwpBinaryManager(() => ({
      binaryPath: REAL_RHWP!,
      backupOriginal: true,
      autoLayoutCheck: true,
      defaultFormat: 'hwpx',
    }))
    const queue = new HwpExecutionQueue()
    const runner = new RhwpRunner(binary, queue, 'gen-1')
    const store = new HwpPresetStore({ builtinRoot: BUILTIN_ROOT, profileRoot })

    const builtinDetail = store.get('school-newsletter')!
    // Register in profile under the same name '가정통신문'
    const profSaved = await store.registerFromFile(runner, builtinDetail.templatePath, {
      name: '가정통신문',
      scope: 'profile',
    })
    expect(profSaved.scope).toBe('profile')
    expect(store.get('가정통신문', workspaceRoot)?.scope).toBe('profile')
    expect(store.get('가정통신문', workspaceRoot)?.shadowedScopes).toContain('builtin')

    // Register in workspace under the same name '가정통신문'
    const wsSaved = await store.registerFromFile(runner, builtinDetail.templatePath, {
      name: '가정통신문',
      scope: 'workspace',
      workspaceRoot,
    })
    expect(wsSaved.scope).toBe('workspace')
    expect(store.get('가정통신문', workspaceRoot)?.scope).toBe('workspace')
    expect(store.get('가정통신문', workspaceRoot)?.shadowedScopes).toEqual(expect.arrayContaining(['profile', 'builtin']))

    // Duplicate name inside same scope fails
    await expect(store.registerFromFile(runner, builtinDetail.templatePath, {
      name: '가정통신문',
      scope: 'profile',
    })).rejects.toThrow(/같은 이름/)

    // Built-in is read-only
    expect(() => store.rename('school-newsletter', 'builtin', '다른이름')).toThrow(/읽기 전용/)
    expect(() => { store.delete('school-newsletter', 'builtin') }).toThrow(/읽기 전용/)

    // Rename & delete user presets
    const renamed = store.rename(wsSaved.id, 'workspace', '우리학교 가정통신문', workspaceRoot)
    expect(renamed.name).toBe('우리학교 가정통신문')
    store.delete(renamed.id, 'workspace', workspaceRoot)
    expect(store.get('가정통신문', workspaceRoot)?.scope).toBe('profile')

    queue.dispose()
    store.dispose()
  }, 30_000)
})
