/**
 * PrivacyShieldService integration tests:
 * - Cordis boot + Typert Remote `getStatus()`, `follow()` live snapshots
 * - Settings persistence and strict-preset invariant (`allowRawSendLowRisk: false`)
 * - End-to-end diagnostic run against mock or local sidecar
 */

import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context, Service } from '@deepseek-ai/cordis'
import { afterEach, describe, expect, it } from 'vitest'
import { loadEngineLock } from '../src/engine/binary.ts'
import { PrivacyShieldService } from '../src/service.ts'
import type { PrivacyShieldSnapshot } from '../src/types.ts'

const roots: string[] = []
const disposers: (() => Promise<void>)[] = []

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  roots.push(dir)
  return dir
}

function createDiagnosticMockBin(): string {
  const dir = makeTempDir('ps-svc-bin-')
  const scriptPath = join(dir, 'mock-engine.mjs')
  const specSha = loadEngineLock().spec_bundle_sha256
  writeFileSync(scriptPath, `#!/usr/bin/env node
import readline from 'node:readline'
const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity })
rl.on('line', (line) => {
  if (!line.trim()) return
  const req = JSON.parse(line)
  const send = (r) => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: req.id, result: r }) + '\\n')
  if (req.method === 'engine.hello') {
    send({
      protocol_version: 'moran-privacy/1',
      engine_version: '0.1.0-mock',
      spec_version: '2026-12-30.1',
      spec_bundle_sha256: ${JSON.stringify(specSha)},
      unicode_version: '15.0.0',
      offset_unit: 'utf16',
      profiles: ['alias', 'moran-desktop'],
    })
  } else if (req.method === 'privacy.inspect') {
    send({
      decision: 'allow',
      block_category: null,
      segments: [{ id: 'm0', role: 'user', text: '[REDACTED]' }],
      mapping: [],
      findings_summary: { PHONE: 1, SECRET: 1 },
      warnings: {},
      warn_types: [],
      raw_send_blocked: true,
      policy_version: '1.0',
      profile: 'moran-desktop',
      detector_versions: { rules: 'mock' },
      offset_unit: 'utf16',
      elapsed_ms: 2,
    })
  } else if (req.method === 'engine.shutdown') {
    send({ ok: true })
    process.exit(0)
  }
})
`, 'utf8')
  chmodSync(scriptPath, 0o755)
  return scriptPath
}

afterEach(async () => {
  for (const dispose of disposers.splice(0)) {
    await dispose()
  }
  for (const dir of roots.splice(0)) {
    rmSync(dir, { recursive: true, force: true })
  }
})

describe('PrivacyShieldService', () => {
  it('persists settings, enforces strict preset invariants, streams follow() snapshots, and passes diagnostics', async () => {
    const stateRoot = makeTempDir('ps-svc-state-')
    const mockBin = createDiagnosticMockBin()

    const ctx = new Context()
    const service = new PrivacyShieldService(ctx, {
      stateRoot,
      supervisorOptions: {
        resolveBinaryOptions: () => ({ overrideBinaryPath: mockBin }),
      },
    })
    const initGen = service[Service.init]()
    const first = await initGen.next()
    disposers.push(async () => {
      if (!first.done && typeof first.value === 'function') {
        await first.value()
      }
      await initGen.return(undefined)
    })

    const initial = service.getStatus()
    expect(initial.settings.preset).toBe('standard')
    expect(initial.settings.allowRawSendLowRisk).toBe(true)
    expect(initial.model.phase).toBe('not_installed')
    expect(initial.engine.available).toBe(true)
    expect(initial.phase1Notice.unprotectedAreas).toContain('local_disk_session_history')

    // Stream follow() and verify updateSettings triggers a pushed snapshot
    const ac = new AbortController()
    const snapshots: PrivacyShieldSnapshot[] = []
    const streamTask = (async () => {
      for await (const snap of service.follow(ac.signal)) {
        snapshots.push(snap)
        if (snapshots.length >= 2) ac.abort()
      }
    })()

    const updated = await service.updateSettings({ preset: 'strict', threads: 3, allowRawSendLowRisk: true })
    expect(updated.settings.preset).toBe('strict')
    expect(updated.settings.threads).toBe(3)
    // Strict preset always disables low-risk raw send even if patch requested true.
    expect(updated.settings.allowRawSendLowRisk).toBe(false)
    await streamTask
    expect(snapshots.length).toBeGreaterThanOrEqual(2)
    expect(snapshots.at(-1)?.settings.preset).toBe('strict')

    // Diagnostics succeed against mock engine in rule mode (model not installed yet)
    const diag = await service.runDiagnostics(new AbortController().signal)
    expect(diag.ok).toBe(true)
    expect(diag.engineReachable).toBe(true)
    expect(diag.samplePassed).toBe(true)
    expect(diag.rawSendBlocked).toBe(true)
    expect(diag.detectedCategories).toEqual(['PHONE', 'SECRET'])

    // ensureReady fails closed while model is missing
    await expect(service.ensureReady()).rejects.toMatchObject({ code: 'MODEL_NOT_INSTALLED' })
  })
})
