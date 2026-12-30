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
import SessionController, { type SessionRequestId } from '@deepseek-ai/dsh-api-session-controller'
import { Session, SessionId } from '@deepseek-ai/dsh-session'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { loadEngineLock } from '../src/engine/binary.ts'
import { PrivacyShieldService, type PrivacyShieldConfig } from '../src/service.ts'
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
    const segment = req.params.segments[0]
    if (segment.text === 'crash-test') process.exit(1)
    const diagnostic = segment.id === 'm0'
    const blocked = segment.text === 'block-test'
    const mandatory = segment.text === 'mandatory-test'
    const entity = mandatory ? 'PERSON' : 'SECRET'
    send({
      decision: blocked ? 'block' : 'allow',
      block_category: blocked ? 'SECRET' : null,
      segments: [{ ...segment, text: '[REDACTED]' }],
      mapping: [],
      findings: [{
        segment_id: segment.id, start: 0, end: segment.text.length,
        entity_type: entity, action: mandatory ? 'block' : 'redact', confidence: 1, detector_id: 'mock',
      }],
      findings_summary: diagnostic ? { PHONE: 1, SECRET: 1 } : { [entity]: 1 },
      warnings: {},
      warn_types: [],
      raw_send_blocked: diagnostic,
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

async function mountService(config: PrivacyShieldConfig = {}, ctx = new Context()): Promise<PrivacyShieldService> {
  const mockBin = createDiagnosticMockBin()
  const service = new PrivacyShieldService(ctx, {
    stateRoot: makeTempDir('ps-svc-state-'),
    supervisorOptions: {
      resolveBinaryOptions: () => ({ overrideBinaryPath: mockBin }),
      restartBackoffMs: [10, 10],
    },
    ...config,
  })
  const initGen = service[Service.init]()
  const first = await initGen.next()
  disposers.push(async () => {
    if (!first.done) await first.value()
    await initGen.return(undefined)
    await ctx.fiber.dispose()
  })
  return service
}

async function mountPromptGuard(config: PrivacyShieldConfig = {}) {
  const ctx = new Context()
  const controller = new SessionController(ctx, {})
  const registration = vi.spyOn(controller, 'registerPromptTransform').mockReturnValue(async () => {})
  const service = await mountService({ requireNer: false, ...config }, ctx)
  const transform = registration.mock.calls[0]?.[0]
  if (transform === undefined) throw new Error('Prompt transform was not registered')
  const session = Session.create(SessionId('draft-test'))
  const sources = {
    user: { kind: 'user' },
    retry: { kind: 'retry', rpcId: 'retry-test' as SessionRequestId },
    'system-prompt': { kind: 'system-prompt' },
  } as const
  const prompt = async (source: keyof typeof sources, text = 'synthetic-test') => await transform({
    session,
    source: sources[source],
    content: [{ type: 'text', text }],
    mode: 'queue',
  })
  return { service, prompt }
}

async function waitForReview(service: PrivacyShieldService) {
  return await vi.waitFor(() => {
    const [review] = service.reviews.listSummaries()
    if (review === undefined) throw new Error('Missing review')
    return review
  }, { timeout: 3_000 })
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
    const service = await mountService()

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

  it('skips disabled, blank and oversized previews and checks the missing model once', async () => {
    const service = await mountService()
    const inspect = vi.spyOn(service.modelInstaller, 'inspect')
    const preview = (text: string) => service.previewDraft({ sessionId: 's1', text }, new AbortController().signal)
    await service.updateSettings({ enabled: false })
    await expect(preview('synthetic')).resolves.toEqual({
      active: false, status: 'disabled', nerReady: false, findings: [], findingsSummary: {},
      warnTypes: [], rawSendBlocked: false, elapsedMs: 0,
    })
    await service.updateSettings({ enabled: true })
    await expect(preview('  ')).resolves.toMatchObject({ active: true, status: 'ok', nerReady: false, elapsedMs: 0 })
    await expect(preview('가'.repeat(20_001))).resolves.toMatchObject({ status: 'too_large' })
    expect(inspect).not.toHaveBeenCalled()
    await expect(preview('😀'.repeat(20_000))).resolves.toMatchObject({
      status: 'model_not_installed', rawSendBlocked: true,
    })
    expect(inspect).toHaveBeenCalledTimes(1)
    expect(service.snapshot().engine.state).toBe('stopped')
  })

  it('previews a masked draft in the session scope and never offers a blocked replacement', async () => {
    const service = await mountService({ requireNer: false })
    const inspect = vi.spyOn(service, 'inspectText')
    const signal = new AbortController().signal
    const request = { sessionId: 's2', text: 'synthetic-test' }
    const result = await service.previewDraft(request, signal)
    expect(inspect.mock.calls[0]?.[0].request_id).toMatch(/^draft-/u)
    expect(inspect.mock.calls[0]).toMatchObject([{
      profile: 'moran-desktop', direction: 'input', mode: 'server_only',
      scope: { tenant_id: 'local', user_id: 'owner', session_id: request.sessionId },
      segments: [{ id: 'd0', role: 'user', text: request.text }],
      offset_unit: 'utf16', include_findings: true, require_ner: false,
    }, { priority: 'draft', signal }])
    expect(result).toMatchObject({
      active: true, status: 'ok', nerReady: false, rawSendBlocked: true, maskedDraft: '[REDACTED]',
      findings: [{ segment_id: 'd0', entity_type: 'SECRET', start: 0, end: request.text.length }],
      findingsSummary: { SECRET: 1 }, warnTypes: [],
    })
    const blocked = await service.previewDraft({ ...request, text: 'block-test' }, signal)
    expect(blocked.rawSendBlocked).toBe(true)
    expect(blocked.maskedDraft).toBeUndefined()
    expect(service.snapshot().pendingReviews).toEqual([])
  })

  it('distinguishes preview cancellation from a sidecar crash and fails closed', async () => {
    const service = await mountService({ requireNer: false })
    const request = { sessionId: 's3', text: 'crash-test' }
    await expect(service.previewDraft(request, AbortSignal.abort())).rejects.toMatchObject({
      code: 'privacyShield/failed', details: { code: 'ENGINE_CANCELLED' },
    })
    const result = await service.previewDraft(request, new AbortController().signal)
    expect(result).toMatchObject({ active: true, status: 'engine_unavailable', rawSendBlocked: true, findings: [] })
    expect(result.maskedDraft).toBeUndefined()
  })

  it.each(['user', 'retry'] as const)('holds %s prompts only until the last interactive client disconnects', async (source) => {
    const { service, prompt } = await mountPromptGuard()
    const passive = service.follow(new AbortController().signal)[Symbol.asyncIterator]()
    expect((await passive.next()).value).toMatchObject({ interactiveReviewActive: false })
    const ac = new AbortController()
    const first = service.followInteractive(ac.signal)[Symbol.asyncIterator]()
    const last = service.followInteractive(new AbortController().signal)[Symbol.asyncIterator]()
    expect((await first.next()).value).toMatchObject({ interactiveReviewActive: true })
    await last.next()
    expect((await passive.next()).value).toMatchObject({ interactiveReviewActive: true })
    const pending = prompt(source)
    const review = await waitForReview(service)
    expect(() => service.resolveReview({
      reviewId: review.reviewId, decision: { kind: 'mask', excludeFindingIndices: [0] },
    })).toThrow()
    ac.abort()
    await first.return?.()
    expect(service.snapshot()).toMatchObject({ interactiveReviewActive: true, pendingReviews: [{ allowRawSend: false }] })
    await last.return?.()
    await expect(pending).resolves.toMatchObject({ kind: 'refuse', reason: 'privacy-shield/edit-requested' })
    expect((await passive.next()).value).toMatchObject({ interactiveReviewActive: false, pendingReviews: [] })
    await passive.return?.()
    await expect(prompt(source)).resolves.toMatchObject({ kind: 'allow', content: [{ text: '[REDACTED]' }] })
  })

  it('masks automatic prompts and aborts pending reviews even with the stream paused at yield', async () => {
    const { service, prompt } = await mountPromptGuard()
    const ac = new AbortController()
    const stream = service.followInteractive(ac.signal)[Symbol.asyncIterator]()
    await stream.next()
    await expect(prompt('system-prompt')).resolves.toMatchObject({ kind: 'allow', content: [{ text: '[REDACTED]' }] })
    const pending = prompt('user', 'mandatory-test')
    const review = await waitForReview(service)
    expect(review.rawSendBlocked).toBe(true)
    expect(() => service.resolveReview({ reviewId: review.reviewId, decision: { kind: 'send-raw' } })).toThrow()
    expect(() => service.resolveReview({
      reviewId: review.reviewId, decision: { kind: 'mask', excludeFindingIndices: [0] },
    })).toThrow()
    ac.abort()
    await expect(pending).resolves.toMatchObject({ kind: 'refuse', reason: 'privacy-shield/edit-requested' })
    expect(service.snapshot()).toMatchObject({ interactiveReviewActive: false, pendingReviews: [] })
    await stream.return?.()
  })

  it.each([true, false])('keeps the explicit interactiveReview=%s override across disconnects', async (interactiveReview) => {
    const { service, prompt } = await mountPromptGuard({ interactiveReview })
    const stream = service.followInteractive(new AbortController().signal)[Symbol.asyncIterator]()
    expect((await stream.next()).value).toMatchObject({ interactiveReviewActive: interactiveReview })
    const task = prompt(interactiveReview ? 'system-prompt' : 'user')
    if (interactiveReview) await waitForReview(service)
    await stream.return?.()
    expect(service.snapshot().interactiveReviewActive).toBe(interactiveReview)
    if (interactiveReview) {
      const review = service.snapshot().pendingReviews?.[0]
      if (review === undefined) throw new Error('Forced review was cancelled')
      service.resolveReview({ reviewId: review.reviewId, decision: { kind: 'mask' } })
    }
    await expect(task).resolves.toMatchObject({ kind: 'allow', content: [{ text: '[REDACTED]' }] })
  })
})
