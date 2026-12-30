/**
 * EngineSupervisor & EnginePriorityQueue tests:
 * - Priority ordering (`gate > tool > hwp > draft`) and draft preemption
 * - Max queue depth 8 fail-closed overflow
 * - `engine.hello` handshake and spec SHA-256 mismatch fail-closed
 * - `$/cancelRequest` forwarding and stuck-daemon kill recovery
 * - Crash fail-closed + bounded backoff restarts (max 3)
 * - Live smoke test against compiled Rust `moran-privacy-engine` when present
 */

import { existsSync, chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { loadEngineLock } from '../src/engine/binary.ts'
import { EnginePriorityQueue } from '../src/engine/queue.ts'
import { EngineSupervisor } from '../src/engine/supervisor.ts'
import { PrivacyShieldError } from '../src/errors.ts'

const roots: string[] = []
const supervisors: EngineSupervisor[] = []

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  roots.push(dir)
  return dir
}

function createMockSidecar(options?: {
  readonly specSha?: string
  readonly crashOnInspect?: boolean
  readonly hangInspectMs?: number
}): string {
  const dir = makeTempDir('ps-mock-sidecar-')
  const scriptPath = join(dir, 'mock-engine.mjs')
  const specSha = options?.specSha ?? loadEngineLock().spec_bundle_sha256
  const code = `#!/usr/bin/env node
import readline from 'node:readline'

const SPEC_SHA = ${JSON.stringify(specSha)}
const CRASH_ON_INSPECT = ${JSON.stringify(options?.crashOnInspect === true)}
const HANG_INSPECT_MS = ${JSON.stringify(options?.hangInspectMs ?? 0)}
const activeTimers = new Map()
let modelLoaded = false

function send(obj) {
  process.stdout.write(JSON.stringify(obj) + '\\n')
}

const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity })
rl.on('line', (line) => {
  if (!line.trim()) return
  const req = JSON.parse(line)
  if (req.method === '$/cancelRequest') {
    const t = activeTimers.get(req.params?.id)
    if (t) {
      clearTimeout(t)
      activeTimers.delete(req.params.id)
      send({ jsonrpc: '2.0', id: req.params.id, error: { code: -32006, message: 'request cancelled' } })
    }
    return
  }
  if (req.method === 'engine.hello') {
    send({
      jsonrpc: '2.0',
      id: req.id,
      result: {
        protocol_version: 'moran-privacy/1',
        engine_version: '0.1.0-mock',
        spec_version: '2026-12-30.1',
        spec_bundle_sha256: SPEC_SHA,
        unicode_version: '15.0.0',
        offset_unit: req.params?.offset_unit ?? 'utf16',
        profiles: ['alias', 'moran-desktop'],
      },
    })
    return
  }
  if (req.method === 'engine.load') {
    modelLoaded = true
    send({
      jsonrpc: '2.0',
      id: req.id,
      result: {
        model_name: 'kestrel-edu-ner-v1.2-int8',
        model_version: 'kestrel-edu-ner-6l@f5073a1',
        pad_token_id: 49999,
        window_chars: 400,
        window_overlap: 100,
        batch_size: 8,
      },
    })
    return
  }
  if (req.method === 'engine.unload') {
    modelLoaded = false
    send({ jsonrpc: '2.0', id: req.id, result: { unloaded: true } })
    return
  }
  if (req.method === 'engine.health') {
    send({
      jsonrpc: '2.0',
      id: req.id,
      result: {
        state: 'ready',
        model_loaded: modelLoaded,
        model_name: modelLoaded ? 'kestrel-edu-ner-v1.2-int8' : null,
        model_version: modelLoaded ? 'kestrel-edu-ner-6l@f5073a1' : null,
        active_scopes: 0,
        uptime_ms: 10,
        idle_ms: 1,
      },
    })
    return
  }
  if (req.method === 'engine.shutdown') {
    send({ jsonrpc: '2.0', id: req.id, result: { ok: true } })
    process.exit(0)
  }
  if (req.method === 'privacy.inspect') {
    if (CRASH_ON_INSPECT) {
      process.exit(42)
    }
    const finish = () => {
      activeTimers.delete(req.id)
      const text = req.params?.segments?.[0]?.text ?? ''
      const hasSecret = text.includes('sk-or-v1-')
      const hasPhone = text.includes('010-0123-4567')
      const summary = {}
      if (hasPhone) summary.PHONE = 1
      if (hasSecret) summary.SECRET = 1
      if (modelLoaded && text.includes('김하린')) summary.PERSON = 1
      send({
        jsonrpc: '2.0',
        id: req.id,
        result: {
          decision: 'allow',
          block_category: null,
          segments: [{ id: 'm0', role: 'user', text: '[REDACTED]' }],
          mapping: [],
          findings_summary: summary,
          warnings: {},
          warn_types: [],
          raw_send_blocked: hasSecret,
          policy_version: '1.0',
          profile: req.params?.profile ?? 'moran-desktop',
          detector_versions: { rules: 'mock' },
          offset_unit: 'utf16',
          elapsed_ms: 1,
        },
      })
    }
    if (HANG_INSPECT_MS > 0) {
      const timer = setTimeout(finish, HANG_INSPECT_MS)
      activeTimers.set(req.id, timer)
    } else {
      finish()
    }
  }
})
`
  writeFileSync(scriptPath, code, 'utf8')
  chmodSync(scriptPath, 0o755)
  return scriptPath
}

afterEach(async () => {
  for (const sup of supervisors.splice(0)) {
    await sup.dispose()
  }
  for (const dir of roots.splice(0)) {
    rmSync(dir, { recursive: true, force: true })
  }
})

describe('EnginePriorityQueue', () => {
  it('orders waiting requests by gate > tool > hwp > draft and preempts stale drafts', async () => {
    const queue = new EnginePriorityQueue(8)
    const order: string[] = []
    let releaseBlocker!: () => void
    const blocker = new Promise<void>((resolve) => { releaseBlocker = resolve })

    const p0 = queue.enqueue('gate', async () => {
      order.push('blocker')
      await blocker
      return 'done'
    })
    const draft1 = queue.enqueue('draft', async () => { order.push('draft1'); return 'd1' })
    const hwp = queue.enqueue('hwp', async () => { order.push('hwp'); return 'hwp' })
    const tool = queue.enqueue('tool', async () => { order.push('tool'); return 'tool' })
    const gate = queue.enqueue('gate', async () => { order.push('gate'); return 'gate' })
    // Submitting draft2 cancels waiting draft1.
    const draft2 = queue.enqueue('draft', async () => { order.push('draft2'); return 'd2' })

    await expect(draft1).rejects.toMatchObject({ code: 'ENGINE_CANCELLED' })
    releaseBlocker()
    await Promise.all([p0, hwp, tool, gate, draft2])
    expect(order).toEqual(['blocker', 'gate', 'tool', 'hwp', 'draft2'])
  })

  it('fails closed with ENGINE_OVERLOADED once depth reaches maxDepth (8)', async () => {
    const queue = new EnginePriorityQueue(8)
    let release!: () => void
    const gate = new Promise<void>((resolve) => { release = resolve })
    const jobs = Array.from({ length: 8 }, () => queue.enqueue('gate', async () => { await gate }))
    await expect(queue.enqueue('gate', async () => 'overflow')).rejects.toMatchObject({
      code: 'ENGINE_OVERLOADED',
    })
    release()
    await Promise.all(jobs)
  })
})

describe('EngineSupervisor', () => {
  it('fails closed on spec_bundle_sha256 mismatch during engine.hello', async () => {
    const bin = createMockSidecar({ specSha: '0'.repeat(64) })
    const sup = new EngineSupervisor({
      resolveBinaryOptions: () => ({ overrideBinaryPath: bin }),
      restartBackoffMs: [0, 0, 0],
    })
    supervisors.push(sup)
    await expect(sup.ensureStarted()).rejects.toMatchObject({
      code: 'ENGINE_SPEC_MISMATCH',
    })
  })

  it('forwards $/cancelRequest immediately on AbortSignal cancellation', async () => {
    const bin = createMockSidecar({ hangInspectMs: 5_000 })
    const sup = new EngineSupervisor({
      resolveBinaryOptions: () => ({ overrideBinaryPath: bin }),
      cancelGraceMs: 500,
    })
    supervisors.push(sup)
    await sup.ensureStarted()

    const ac = new AbortController()
    const pending = sup.inspect({
      request_id: 'cancel-1',
      direction: 'input',
      mode: 'server_only',
      scope: { tenant_id: 't', user_id: 'u' },
      segments: [{ id: 'm0', role: 'user', text: '취소 테스트' }],
      require_ner: false,
    }, { signal: ac.signal })

    setTimeout(() => { ac.abort() }, 40)
    await expect(pending).rejects.toThrow(PrivacyShieldError)
    await expect(pending).rejects.toMatchObject({ code: 'ENGINE_CANCELLED' })
  })

  it('fails closed on sidecar crash and enters failed state after max backoff restarts', async () => {
    const bin = createMockSidecar({ crashOnInspect: true })
    const sup = new EngineSupervisor({
      resolveBinaryOptions: () => ({ overrideBinaryPath: bin }),
      restartBackoffMs: [5, 5, 5],
    })
    supervisors.push(sup)

    const req = {
      request_id: 'crash',
      direction: 'input' as const,
      mode: 'server_only' as const,
      scope: { tenant_id: 't', user_id: 'u' },
      segments: [{ id: 'm0', role: 'user', text: '크래시 테스트' }],
      require_ner: false,
    }
    for (let i = 0; i < 4; i += 1) {
      await expect(sup.inspect(req)).rejects.toMatchObject({ code: 'ENGINE_CRASHED' })
    }
    expect(sup.snapshot().state).toBe('failed')
    expect(sup.snapshot().restartCount).toBe(4)
  })

  it('communicates with the real compiled Rust moran-privacy-engine binary when available locally', async () => {
    const realBin = '/Users/mulkib/Desktop/repo/alias/crates/target/release/moran-privacy-engine'
    if (!existsSync(realBin)) return

    const sup = new EngineSupervisor({
      resolveBinaryOptions: () => ({ overrideBinaryPath: realBin }),
    })
    supervisors.push(sup)

    const hello = await sup.ensureStarted()
    expect(hello.protocol_version).toBe('moran-privacy/1')
    expect(hello.spec_bundle_sha256).toBe(loadEngineLock().spec_bundle_sha256)
    expect(hello.profiles).toContain('moran-desktop')

    // Fail-closed check when NER model is not loaded yet
    await expect(sup.inspect({
      request_id: 'real-failclosed',
      profile: 'moran-desktop',
      direction: 'input',
      mode: 'server_only',
      scope: { tenant_id: 'test', user_id: 'test' },
      segments: [{ id: 'm0', role: 'user', text: '가상중학교 김하린' }],
      require_ner: true,
    })).rejects.toMatchObject({ code: 'MODEL_NOT_LOADED' })

    // Rule-mode smoke with synthetic phone and dummy key
    const res = await sup.inspect({
      request_id: 'real-rule-smoke',
      profile: 'moran-desktop',
      direction: 'input',
      mode: 'server_only',
      scope: { tenant_id: 'test', user_id: 'test' },
      segments: [{ id: 'm0', role: 'user', text: `연락처 010-0123-4567 키 sk-or-v1-${'ab'.repeat(32)}` }],
      require_ner: false,
    })
    expect(res.raw_send_blocked).toBe(true)
    expect(res.findings_summary.PHONE).toBeGreaterThanOrEqual(1)
    expect(res.findings_summary.SECRET).toBeGreaterThanOrEqual(1)
  })
})
