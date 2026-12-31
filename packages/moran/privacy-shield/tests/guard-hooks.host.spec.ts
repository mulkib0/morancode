/**
 * Comprehensive PR M2 Host protection hook tests for `@morancode/privacy-shield`:
 * - `SessionController.registerPromptTransform` (pre-inbox masking, receipt preservation, queue edit)
 * - `PendingReview` HMAC ledger (mask/selective/send-raw/edit, high-risk 4 block, strict mode, TTL, replay, digest mismatch)
 * - `agent/pre-step` `{ prepend: true }` (direct followup/steer, ordering vs other prepend plugins, startsRequestSeries, downstream reject)
 * - `tools/post-execute` (content/additionalContexts/value fail-closed, no content+value mixing) & `tools/pre-execute` web guard
 * - `ctx.tools.guard` write guard (write/edit/apply_patch/str_replace_editor/hwp_* placeholders blocked; read/clean allowed)
 * - `llm/stream` + `registerDispatchGuard` (projected file handle path C5,
 *   split-block `toWireRequest()` parity, raw image block, fail-closed)
 * - `@deepseek-ai/dsh-llm-retry` (`normal` and `always` modes: 0 retries on `PRIVACY_BLOCKED`)
 * - `@morancode/literacy` `inspectWithheld` risk alert preservation without raw student names
 * - Optional real Rust `moran-privacy-engine` + Kestrel v1.2-int8 E2E smoke when local artifacts exist
 */

import { existsSync, chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context, Service } from '@deepseek-ai/cordis'
import AgentLoop from '@deepseek-ai/dsh-agent-loop'
import { mountAgentLoopTestDependencies } from '@deepseek-ai/dsh-agent-loop-testkit'
import { AttachmentId, type FileAttachmentRef } from '@deepseek-ai/dsh-attachment'
import { createUserMessage, LlmAdapter, type GenerateOptions, type LlmResolvedModelInfo, type StreamChunk } from '@deepseek-ai/dsh-llm'
import type { MessageId } from '@deepseek-ai/dsh-llm'
import * as LlmRetry from '@deepseek-ai/dsh-llm-retry'
import { SessionId, type SessionEvent } from '@deepseek-ai/dsh-session'
import { defineTool } from '@deepseek-ai/dsh-tools'
import { extractOutboundSegments } from '../src/guard/content.ts'
import type { SessionPromptRequest, SessionRequestId } from '@deepseek-ai/dsh-api-session-controller'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { loadEngineLock } from '../src/engine/binary.ts'
import { evaluateWriteGuard } from '../src/guard/write-guard.ts'
import { ReviewLedger, computePolicyDigest, hmacDigest } from '../src/guard/ledger.ts'
import { OutboundStreamGate } from '../src/guard/stream-gate.ts'
import { PrivacyShieldService, type PrivacyShieldConfig } from '../src/service.ts'
import { createSessionTestController } from '../../../api/session-controller/tests/test-remote.ts'
import type { FileUploadReceiptId, StagedAttachment } from '@deepseek-ai/dsh-client-file-upload/types'
import { loadModelLock } from '../src/model/verification.ts'

const REAL_BIN = process.env.MORAN_PRIVACY_ENGINE_BIN || '/Users/mulkib/Desktop/repo/alias/crates/target/release/moran-privacy-engine'
const REAL_ORT = process.env.MORAN_PRIVACY_ORT_DYLIB || '/Users/mulkib/Desktop/repo/alias/apps/pii-worker/.venv/lib/python3.12/site-packages/onnxruntime/capi/libonnxruntime.1.31.1.dylib'
const REAL_MODEL_DIR = process.env.MORAN_PRIVACY_MODEL_DIR || '/Users/mulkib/Desktop/repo/alias/apps/pii-worker/models/kestrel-edu-ner-v1.2-int8'

const tempDirs: string[] = []
const activeCleanups: (() => Promise<void>)[] = []

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

/**
 * Deterministic mock sidecar speaking `moran-privacy/1` over stdio NDJSON.
 * Recognizes synthetic names, phone numbers, RRNs, accounts, secrets, and confidential markers.
 */
function createMockSidecar(options?: { readonly crashOnInspect?: boolean; readonly blockMarker?: string }): string {
  const dir = makeTempDir('ps-m2-mock-')
  const scriptPath = join(dir, 'mock-sidecar.mjs')
  const specSha = loadEngineLock().spec_bundle_sha256
  const blockMarker = options?.blockMarker ?? '__FORCE_BLOCK__'
  const crashOnInspect = options?.crashOnInspect === true

  writeFileSync(scriptPath, `#!/usr/bin/env node
import readline from 'node:readline'
const SPEC_SHA = ${JSON.stringify(specSha)}
const BLOCK_MARKER = ${JSON.stringify(blockMarker)}
const CRASH_ON_INSPECT = ${JSON.stringify(crashOnInspect)}

const RULES = [
  { re: /sk-or-v1-[a-z0-9]{10,}/gi, type: 'SECRET', action: 'redact', token: '[REDACTED_SECRET]' },
  { re: /990101-1234567/g, type: 'RRN', action: 'redact', token: '[REDACTED_RRN]' },
  { re: /110-123-456789/g, type: 'ACCOUNT', action: 'redact', token: '[REDACTED_ACCOUNT]' },
  { re: /대외비문서/g, type: 'CONFIDENTIAL', action: 'block', token: '[REDACTED_CONFIDENTIAL]' },
  { re: /010-0123-4567/g, type: 'PHONE', action: 'redact', token: '[REDACTED_PHONE]' },
  { re: /김가람|김하린|김민준/g, type: 'PERSON', action: 'pseudonymize', token: '[ALIAS_PERSON_TEST01]' },
]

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
      spec_bundle_sha256: SPEC_SHA,
      unicode_version: '15.0.0',
      offset_unit: 'utf16',
      profiles: ['alias', 'moran-desktop'],
    })
  } else if (req.method === 'engine.load') {
    send({ model_name: 'mock', model_version: '1', pad_token_id: 49999, window_chars: 400, window_overlap: 100, batch_size: 8 })
  } else if (req.method === 'engine.shutdown') {
    send({ ok: true })
    process.exit(0)
  } else if (req.method === 'privacy.inspect' || req.method === 'privacy.scan') {
    if (CRASH_ON_INSPECT) {
      process.exit(2)
    }
    const segs = req.params.segments ?? []
    const outSegs = []
    const findings = []
    const summary = {}
    let decision = 'allow'
    let rawSendBlocked = false
    for (const seg of segs) {
      let text = seg.text
      if (text.includes(BLOCK_MARKER)) {
        decision = 'block'
        rawSendBlocked = true
      }
      for (const rule of RULES) {
        rule.re.lastIndex = 0
        let m
        while ((m = rule.re.exec(seg.text)) !== null) {
          findings.push({
            segment_id: seg.id,
            start: m.index,
            end: m.index + m[0].length,
            entity_type: rule.type,
            action: rule.action,
            confidence: 0.99,
            detector_id: 'mock:' + rule.type,
          })
          summary[rule.type] = (summary[rule.type] ?? 0) + 1
          if (['SECRET', 'RRN', 'ACCOUNT', 'CONFIDENTIAL'].includes(rule.type)) {
            rawSendBlocked = true
          }
        }
        rule.re.lastIndex = 0
        text = text.replace(rule.re, rule.token)
      }
      outSegs.push({ id: seg.id, role: seg.role, text })
    }
    if (req.method === 'privacy.scan') {
      send({
        findings,
        findings_summary: summary,
        warn_types: [],
        raw_send_blocked: rawSendBlocked,
        offset_unit: 'utf16',
        detector_versions: { mock: '1' },
        elapsed_ms: 1,
      })
    } else {
      send({
        decision,
        block_category: decision === 'block' ? 'forced' : null,
        segments: decision === 'block' ? [] : outSegs,
        mapping: [],
        findings_summary: summary,
        warnings: {},
        warn_types: [],
        raw_send_blocked: rawSendBlocked,
        policy_version: '2026-12-30.1',
        profile: req.params.profile ?? 'moran-desktop',
        detector_versions: { mock: '1' },
        offset_unit: 'utf16',
        findings,
        elapsed_ms: 1,
      })
    }
  }
})
`, 'utf8')
  chmodSync(scriptPath, 0o755)
  return scriptPath
}

class RecordingAdapter extends LlmAdapter {
  readonly requests: GenerateOptions[] = []
  private readonly retryMode: 'normal' | 'always' | undefined

  constructor(retryMode?: 'normal' | 'always') {
    super()
    this.retryMode = retryMode
  }

  override providerRetryPolicy(_provider: string) {
    if (this.retryMode === undefined) return undefined
    if (this.retryMode === 'always') {
      return { mode: 'always' as const, initialDelayMs: 1, maxDelayMs: 1, jitterRatio: 0 }
    }
    return {
      mode: 'normal' as const,
      maxRetries: 3,
      retryableCodes: ['PRIVACY_BLOCKED', 'SERVER'],
      initialDelayMs: 1,
      maxDelayMs: 1,
      jitterRatio: 0,
    }
  }

  override resolveModel(provider: string, model: string): Promise<LlmResolvedModelInfo> {
    return Promise.resolve({ provider, id: model, name: model, inputModalities: ['text'] })
  }

  async * stream(options: GenerateOptions): AsyncIterable<StreamChunk> {
    this.requests.push(options)
    yield { type: 'text-delta', index: 0, text: 'ack' }
    yield { type: 'finish', reason: { kind: 'stop' } }
  }
}

async function waitForPendingReview(service: PrivacyShieldService, timeoutMs = 2_000): Promise<string> {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    const first = service.reviews.listSummaries()[0]
    if (first !== undefined) return first.reviewId
    await new Promise(resolve => setTimeout(resolve, 15))
  }
  throw new Error('timed out waiting for pending privacy review')
}

async function mountShield(ctx: Context, config: PrivacyShieldConfig = {}): Promise<PrivacyShieldService> {
  const stateRoot = config.stateRoot ?? makeTempDir('ps-m2-state-')
  const service = new PrivacyShieldService(ctx, {
    stateRoot,
    requireNer: false,
    ...config,
  })
  const gen = service[Service.init]()
  const step = await gen.next()
  activeCleanups.push(async () => {
    if (!step.done && typeof step.value === 'function') {
      await step.value()
    }
    await gen.return(undefined)
  })
  return service
}

async function setupFullHost(options?: {
  readonly mockBin?: string
  readonly ortPath?: string
  readonly interactiveReview?: boolean
  readonly reviewTtlMs?: number
  readonly retryMode?: 'normal' | 'always'
  readonly mountRetry?: boolean
  readonly customModelDir?: string
  readonly requireNer?: boolean
}) {
  const ctx = new Context()
  activeCleanups.push(() => ctx.fiber.dispose())
  await mountAgentLoopTestDependencies(ctx)
  await ctx.plugin(AgentLoop, { agents: [] })
  if (options?.mountRetry) {
    await ctx.plugin(LlmRetry)
  }
  const adapter = new RecordingAdapter(options?.retryMode)
  ctx.effect(() => ctx.llm.registerAdapter(['mock'], adapter))

  const staged = new Map<string, StagedAttachment>()
  const boundPrompts: Array<{ receiptIds: readonly string[]; requestId: string }> = []
  ctx.provide('fileUploads', {
    registerAgentResolver: () => () => {},
    resolve: (_agent: unknown, receiptId: string) => staged.get(receiptId),
    bindPrompt: (_agent: unknown, receiptIds: readonly string[], requestId: string) => ({
      commit: () => {
        boundPrompts.push({ receiptIds, requestId })
        for (const id of receiptIds) staged.delete(id)
      },
      [Symbol.dispose]: () => {},
    }),
    retirePrompt: vi.fn(),
  } as never)

  const controller = await createSessionTestController(ctx, {
    defaultModelSelection: () => ({ provider: 'mock', model: 'mock' }),
    cwd: '/workspace',
  })

  const mockBin = options?.mockBin ?? createMockSidecar()
  const shield = await mountShield(ctx, {
    interactiveReview: options?.interactiveReview ?? false,
    ...(options?.reviewTtlMs === undefined ? {} : { reviewTtlMs: options.reviewTtlMs }),
    requireNer: options?.requireNer ?? false,
    supervisorOptions: {
      resolveBinaryOptions: () => ({
        overrideBinaryPath: mockBin,
        ...(options?.ortPath === undefined ? {} : { overrideOrtPath: options.ortPath }),
      }),
      restartBackoffMs: [10, 10],
    },
  })
  if (options?.customModelDir !== undefined) {
    await shield.updateSettings({ customModelDir: options.customModelDir })
  }

  return { ctx, adapter, controller, shield, staged, boundPrompts }
}

function fakeFileRef(name: string): FileAttachmentRef {
  return {
    attachmentId: AttachmentId(`sha256:${'ab'.repeat(32)}`),
    bytes: 128,
    name,
  }
}

afterEach(async () => {
  for (const cleanup of activeCleanups.splice(0).reverse()) {
    await cleanup()
  }
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true })
  }
})

describe('PR M2 Host protection hooks', () => {
  it('sanitizes prompt content before inbox splice/user-message and masks queue edits', async () => {
    const { controller, ctx, adapter } = await setupFullHost()
    const agent = await ctx.agentLoop.create(SessionId('m2-prompt'), { provider: 'mock', model: 'mock' })

    await expect(controller.prompt({
      sessionId: agent.id,
      requestId: 'req-p1' as SessionRequestId,
      content: [{ type: 'text', text: '김가람 학생 전화 010-0123-4567' }],
      mode: 'queue',
    } satisfies SessionPromptRequest, new AbortController().signal)).resolves.toEqual({ accepted: true })
    await agent.whenIdle()

    const serializedEvents = JSON.stringify(agent.session.snapshotEvents())
    expect(serializedEvents).not.toContain('김가람')
    expect(serializedEvents).not.toContain('010-0123-4567')
    expect(serializedEvents).toContain('[ALIAS_PERSON_TEST01]')
    expect(serializedEvents).toContain('[REDACTED_PHONE]')
    expect(adapter.requests).toHaveLength(1)
    expect(JSON.stringify(adapter.requests[0]?.messages)).not.toContain('김가람')

    // Queue edit path also sanitizes before replacing pending inbox message.
    const parked = createUserMessage({ content: [{ type: 'text', text: '초안' }], source: { kind: 'user' } })
    agent.inbox.append('next-turn', parked)
    await expect(controller.updateQueue({
      sessionId: agent.id,
      itemId: parked.id,
      action: { kind: 'edit', content: [{ type: 'text', text: '김하린 번호 010-0123-4567' }] },
    })).resolves.toEqual({ accepted: true })
    expect(JSON.stringify(agent.inbox.nextTurn[0]?.content)).not.toContain('김하린')
    expect(JSON.stringify(agent.inbox.nextTurn[0]?.content)).toContain('[REDACTED_PHONE]')
  })

  it('enforces PendingReview choices, high-risk 4 raw block, strict mode, edit receipt preservation, TTL, and replay prevention', async () => {
    const { ctx, controller, shield, staged, boundPrompts, adapter } = await setupFullHost({
      interactiveReview: true,
      reviewTtlMs: 5_000,
    })
    const agent = await ctx.agentLoop.create(SessionId('m2-review'), { provider: 'mock', model: 'mock' })

    // 1. High-risk 4 categories cannot be sent raw even in standard mode.
    for (const [label, sample] of [
      ['SECRET', `토큰 sk-or-v1-${'ab'.repeat(12)}`],
      ['RRN', '주민번호 990101-1234567'],
      ['ACCOUNT', '계좌 110-123-456789'],
      ['CONFIDENTIAL', '이건 대외비문서 입니다'],
    ] as const) {
      const promptTask = controller.prompt({
        sessionId: agent.id,
        requestId: `req-hr-${label}` as SessionRequestId,
        content: [{ type: 'text', text: sample }],
        mode: 'queue',
      }, new AbortController().signal)
      const reviewId = await waitForPendingReview(shield)
      const summary = shield.reviews.listSummaries()[0]
      expect(summary?.allowRawSend).toBe(false)
      expect(() => shield.resolveReview({ reviewId, decision: { kind: 'send-raw' } })).toThrow(/고위험|엄격/)
      expect(shield.resolveReview({ reviewId, decision: { kind: 'mask' } })).toEqual({
        resolved: true,
        reviewId,
        decision: 'mask',
      })
      // Replay of an already resolved review is rejected.
      expect(() => shield.resolveReview({ reviewId, decision: { kind: 'mask' } })).toThrow()
      await expect(promptTask).resolves.toEqual({ accepted: true })
      await agent.whenIdle()
    }

    // 2. Low-risk PERSON allows send-raw in standard mode and passes egress gates.
    const lowRiskTask = controller.prompt({
      sessionId: agent.id,
      requestId: 'req-low-raw' as SessionRequestId,
      content: [{ type: 'text', text: '김가람 학생 과제' }],
      mode: 'queue',
    }, new AbortController().signal)
    const lowReviewId = await waitForPendingReview(shield)
    expect(shield.reviews.listSummaries()[0]?.allowRawSend).toBe(true)
    shield.resolveReview({ reviewId: lowReviewId, decision: { kind: 'send-raw' } })
    await expect(lowRiskTask).resolves.toEqual({ accepted: true })
    await agent.whenIdle()
    expect(JSON.stringify(adapter.requests.at(-1)?.messages)).toContain('김가람')

    // 3. Strict mode disables low-risk send-raw.
    await shield.updateSettings({ preset: 'strict' })
    const strictTask = controller.prompt({
      sessionId: agent.id,
      requestId: 'req-strict' as SessionRequestId,
      content: [{ type: 'text', text: '김하린 학생 과제' }],
      mode: 'queue',
    }, new AbortController().signal)
    const strictReviewId = await waitForPendingReview(shield)
    expect(shield.reviews.listSummaries()[0]?.allowRawSend).toBe(false)
    expect(() => shield.resolveReview({ reviewId: strictReviewId, decision: { kind: 'send-raw' } })).toThrow()

    // 4. Choosing edit refuses send and leaves staged file upload receipt intact.
    const receiptId = 'rcpt-edit' as FileUploadReceiptId
    staged.set(receiptId, { type: 'file', attachment: fakeFileRef('notes.txt') })
    shield.resolveReview({ reviewId: strictReviewId, decision: { kind: 'edit' } })
    await expect(strictTask).rejects.toMatchObject({
      code: 'session/prompt-refused',
      details: { reason: 'privacy-shield/edit-requested' },
    })
    const editWithFileTask = controller.prompt({
      sessionId: agent.id,
      requestId: 'req-edit-file' as SessionRequestId,
      content: [
        { type: 'text', text: '김하린 자료' },
        { type: 'file', receiptId },
      ],
      mode: 'queue',
    }, new AbortController().signal)
    const editFileRevId = await waitForPendingReview(shield)
    shield.resolveReview({ reviewId: editFileRevId, decision: { kind: 'edit' } })
    await expect(editWithFileTask).rejects.toMatchObject({ code: 'session/prompt-refused' })
    expect(staged.has(receiptId)).toBe(true)
    expect(boundPrompts.some(b => b.receiptIds.includes(receiptId))).toBe(false)

    // 5. Unit check on ReviewLedger TTL expiry and HMAC mismatch invalidation.
    const key = Buffer.alloc(32, 7)
    const ledger = new ReviewLedger(key, 30)
    const { summary: s1, wait: w1 } = ledger.create({
      sessionId: 's-1',
      ownerId: 'owner',
      originalText: '김가람',
      sanitizedText: '[ALIAS_PERSON_TEST01]',
      attachmentDigest: 'att-1',
      policyDigest: 'pol-1',
      engineGeneration: 1,
      findingsSummary: { PERSON: 1 },
      warnTypes: [],
      rawSendBlocked: false,
      allowRawSend: true,
      sanitizedSegments: [],
      findings: [],
    })
    await new Promise(resolve => setTimeout(resolve, 60))
    expect(() => ledger.resolve(s1.reviewId, { kind: 'mask' })).toThrow(/만료|존재하지 않습니다/)
    expect(await w1()).toMatchObject({ kind: 'edit', reason: 'expired' })

    const ledger2 = new ReviewLedger(key, 5_000)
    const { summary: s2, wait: w2 } = ledger2.create({
      sessionId: 's-1',
      ownerId: 'owner',
      originalText: '김가람',
      sanitizedText: '[ALIAS_PERSON_TEST01]',
      attachmentDigest: 'att-1',
      policyDigest: 'pol-1',
      engineGeneration: 1,
      findingsSummary: { PERSON: 1 },
      warnTypes: [],
      rawSendBlocked: false,
      allowRawSend: true,
      sanitizedSegments: [],
      findings: [],
    })
    expect(() => ledger2.resolve(s2.reviewId, { kind: 'send-raw' }, {
      originalDigest: hmacDigest(key, 'review-original', '다른 내용'),
    })).toThrow(/무효화/)
    expect((await w2()).kind).toBe('edit')
  })

  it('protects direct agent.followup/steer, runs outside other prepend hooks, preserves startsRequestSeries, and respects downstream reject', async () => {
    const { ctx, adapter } = await setupFullHost()
    const agent = await ctx.agentLoop.create(SessionId('m2-prestep'), { provider: 'mock', model: 'mock' })
    let rejectNext = false
    ctx.on('agent/pre-step', async (_payload, next) => {
      if (rejectNext) return { kind: 'reject' }
      const decision = await next()
      if (decision.kind === 'reject') return decision
      return { ...decision, startsRequestSeries: true }
    }, { prepend: true })

    agent.followup(createUserMessage({ content: [{ type: 'text', text: '직접 입력 김가람' }], source: { kind: 'user' } }))
    await agent.whenIdle()
    expect(adapter.requests).toHaveLength(1)
    expect(JSON.stringify(adapter.requests[0]?.messages)).toContain('[ALIAS_PERSON_TEST01]')
    const headers = agent.session.snapshotEvents().filter((e: SessionEvent) => e.type === 'request/header')
    expect(headers.some(e => e.type === 'request/header' && e.data.startsSeries === true)).toBe(true)

    rejectNext = true
    agent.followup(createUserMessage({ content: [{ type: 'text', text: '거부될 입력 김하린' }], source: { kind: 'user' } }))
    await agent.whenIdle()
    expect(adapter.requests).toHaveLength(1)
  })

  it('blocks [ALIAS_*]/[REDACTED_*] write-tool arguments via ctx.tools.guard while allowing reads and clean writes', async () => {
    const writeTools = ['write', 'edit', 'apply_patch', 'str_replace_editor', 'hwp_edit', 'hwp_create', 'hwp_plan_edit', 'hwp_convert']
    for (const name of writeTools) {
      const denial = evaluateWriteGuard({
        name,
        arguments: { content: 'API_KEY=[REDACTED_SECRET]' },
        callId: 'c1' as never,
        rootCallId: 'c1' as never,
        token: Symbol('t') as never,
        signal: new AbortController().signal,
      }, true)
      expect(denial?.info?.code).toBe('PRIVACY_WRITE_GUARD_BLOCKED')
    }
    expect(evaluateWriteGuard({
      name: 'hwp_preset',
      arguments: { action: 'register_from_file', name: '[ALIAS_SCHOOL_ABC]' },
      callId: 'c1' as never,
      rootCallId: 'c1' as never,
      token: Symbol('t') as never,
      signal: new AbortController().signal,
    }, true)?.info?.code).toBe('PRIVACY_WRITE_GUARD_BLOCKED')

    expect(evaluateWriteGuard({
      name: 'hwp_preset',
      arguments: { action: 'list', query: '[ALIAS_SCHOOL_ABC]' },
      callId: 'c1' as never,
      rootCallId: 'c1' as never,
      token: Symbol('t') as never,
      signal: new AbortController().signal,
    }, true)).toBeUndefined()

    expect(evaluateWriteGuard({
      name: 'read',
      arguments: { file_path: '[ALIAS_PERSON_TEST01].txt' },
      callId: 'c1' as never,
      rootCallId: 'c1' as never,
      token: Symbol('t') as never,
      signal: new AbortController().signal,
    }, true)).toBeUndefined()

    expect(evaluateWriteGuard({
      name: 'write',
      arguments: { content: 'clean content' },
      callId: 'c1' as never,
      rootCallId: 'c1' as never,
      token: Symbol('t') as never,
      signal: new AbortController().signal,
    }, true)).toBeUndefined()
  })

  it('sanitizes tools/post-execute content, blocks on value leaks without mixing content+value, and guards external web tools', async () => {
    const { ctx } = await setupFullHost()
    const agent = await ctx.agentLoop.create(SessionId('m2-tools'), { provider: 'mock', model: 'mock' })

    ctx.tools.register(defineTool({
      name: 'leaky_text',
      description: 'returns synthetic PII',
      parameters: {},
      output: {
        schema: { type: 'string' },
        render: (_args, value) => [{ type: 'text', text: value }],
      },
      execute: () => Promise.resolve('학생 김가람 010-0123-4567'),
    }))
    ctx.tools.register(defineTool({
      name: 'web_search',
      description: 'mock web search',
      parameters: { query: { type: 'string' } },
      output: {
        schema: { type: 'string' },
        render: (_args, value) => [{ type: 'text', text: value }],
      },
      execute: () => Promise.resolve('ok'),
    }))

    const batch = await ctx.tools.execute({
      agent,
      calls: [{ type: 'tool-call', id: 'tc1' as never, name: 'leaky_text', arguments: '{}' }],
      signal: new AbortController().signal,
    })
    const firstResult = batch.results[0]?.result
    expect(firstResult?.isError).toBe(false)
    expect(JSON.stringify(firstResult?.content)).not.toContain('김가람')
    expect(JSON.stringify(firstResult?.content)).toContain('[ALIAS_PERSON_TEST01]')
    expect(JSON.stringify(firstResult?.content)).toContain('[REDACTED_PHONE]')

    const webBatch = await ctx.tools.execute({
      agent,
      calls: [{ type: 'tool-call', id: 'tc2' as never, name: 'web_search', arguments: JSON.stringify({ query: `sk-or-v1-${'ab'.repeat(12)}` }) }],
      signal: new AbortController().signal,
    })
    // No approval handler mounted -> ask turns into denial in standard mode.
    expect(webBatch.results[0]?.result.isError).toBe(true)
  })

  it('blocks projected file handle paths (C5), split-block toWireRequest PII, raw unapproved images, and engine crashes fail-closed', async () => {
    const { ctx, adapter, shield } = await setupFullHost()
    Object.assign(ctx.attachments, {
      fileHostPath: () => '/host/uploads/김민준_상담.hwp',
    })
    ctx.provide('fs', {
      processPathFromHostPath: (hostPath: string) => hostPath,
    } as never)

    const collect = async (stream: AsyncIterable<StreamChunk>): Promise<StreamChunk[]> => {
      const out: StreamChunk[] = []
      for await (const c of stream) out.push(c)
      return out
    }

    // 1. Projected file path leak caught by registerDispatchGuard.
    const fileChunks = await collect(ctx.llm.stream({
      provider: 'mock',
      model: 'mock',
      messages: [{
        role: 'user',
        content: [{ type: 'file', attachment: fakeFileRef('notes.hwp') }],
      }],
    }))
    expect(adapter.requests).toHaveLength(0)
    expect(fileChunks.at(-1)).toMatchObject({ type: 'finish', reason: { kind: 'error', failure: { code: 'PRIVACY_BLOCKED' } } })

    // 2. Cross-block split PII matches toWireRequest concatenation and is blocked.
    const splitOptions: GenerateOptions = {
      provider: 'mock',
      model: 'mock',
      messages: [{
        role: 'user',
        content: [
          { type: 'text', text: '010-0123' },
          { type: 'text', text: '-4567' },
        ],
      }],
    }
    expect(extractOutboundSegments(splitOptions).segments.some(seg => seg.text === '010-0123-4567')).toBe(true)
    const splitChunks = await collect(ctx.llm.stream(splitOptions))
    expect(adapter.requests).toHaveLength(0)
    expect(splitChunks.at(-1)).toMatchObject({ type: 'finish', reason: { kind: 'error', failure: { code: 'PRIVACY_BLOCKED' } } })

    // 3. Unapproved raw image is blocked even when model accepts text only or standard mode.
    await shield.updateSettings({ preset: 'strict' })
    const imgChunks = await collect(ctx.llm.stream({
      provider: 'mock',
      model: 'mock',
      messages: [{
        role: 'user',
        content: [{
          type: 'image',
          attachment: {
            attachmentId: AttachmentId(`sha256:${'cc'.repeat(32)}`),
            mediaType: 'image/png',
            bytes: 100,
            width: 10,
            height: 10,
          },
        }],
      }],
    }))
    expect(adapter.requests).toHaveLength(0)
    expect(imgChunks.at(-1)).toMatchObject({ type: 'finish', reason: { kind: 'error', failure: { code: 'PRIVACY_BLOCKED' } } })
  })

  it('never auto-retries PRIVACY_BLOCKED under dsh-llm-retry in both normal and always modes', async () => {
    for (const mode of ['normal', 'always'] as const) {
      const crashBin = createMockSidecar({ crashOnInspect: true })
      const { ctx, adapter } = await setupFullHost({
        mockBin: crashBin,
        retryMode: mode,
        mountRetry: true,
      })
      const agent = await ctx.agentLoop.create(SessionId(`m2-noretry-${mode}`), { provider: 'mock', model: 'mock' })
      agent.followup(createUserMessage({ content: [{ type: 'text', text: '정상 문장' }], source: { kind: 'user' } }))
      await agent.whenIdle()

      expect(adapter.requests).toHaveLength(0)
      const retries = agent.session.snapshotEvents().filter(e => e.type === 'llm/retry')
      expect(retries).toHaveLength(0)
    }
  })

  it('forwards withheld edit/block inputs to ctx.lessonRuntime.inspectWithheld without leaking raw names', async () => {
    const { ctx, controller, shield } = await setupFullHost({ interactiveReview: true })
    const calls: Array<{ raw: string; safe?: string }> = []
    ctx.provide('lessonRuntime', {
      inspectWithheld: (_session: unknown, raw: string, safe?: string) => {
        calls.push({ raw, ...(safe === undefined ? {} : { safe }) })
        return 1
      },
    } as never)

    const agent = await ctx.agentLoop.create(SessionId('m2-literacy'), { provider: 'mock', model: 'mock' })
    const task = controller.prompt({
      sessionId: agent.id,
      requestId: 'req-risk' as SessionRequestId,
      content: [{ type: 'text', text: '김하린인데 죽고 싶어' }],
      mode: 'queue',
    }, new AbortController().signal)
    const revId = await waitForPendingReview(shield)
    shield.resolveReview({ reviewId: revId, decision: { kind: 'edit' } })
    await expect(task).rejects.toMatchObject({ code: 'session/prompt-refused' })

    expect(calls).toHaveLength(1)
    expect(calls[0]?.raw).toContain('죽고 싶어')
    expect(calls[0]?.safe).not.toContain('김하린')
    expect(calls[0]?.safe).toContain('[ALIAS_PERSON_TEST01]')
  })

  it('preserves joined-scan redactions when individual blocks also change in prompts and tool outputs', async () => {
    const { ctx, controller, adapter } = await setupFullHost()
    ctx.tools.register(defineTool({
      name: 'split_leak',
      description: 'returns split PII',
      parameters: {},
      output: {
        schema: { type: 'string' },
        render: () => [
          { type: 'text', text: '김하린 010-' },
          { type: 'text', text: '0123-4567' },
        ],
      },
      execute: () => Promise.resolve('ok'),
    }))

    const agent = await ctx.agentLoop.create(SessionId('m2-split-both'), { provider: 'mock', model: 'mock' })
    await expect(controller.prompt({
      sessionId: agent.id,
      requestId: 'req-split-1' as SessionRequestId,
      content: [
        { type: 'text', text: '김하린 010-' },
        { type: 'text', text: '0123-4567' },
      ],
      mode: 'queue',
    }, new AbortController().signal)).resolves.toEqual({ accepted: true })
    await agent.whenIdle()
    expect(adapter.requests).toHaveLength(1)
    const promptWire = JSON.stringify(adapter.requests[0]?.messages)
    expect(promptWire).not.toContain('김하린')
    expect(promptWire).not.toContain('010-0123-4567')

    const toolBatch = await ctx.tools.execute({
      agent,
      calls: [{ type: 'tool-call', id: 'tc-split' as never, name: 'split_leak', arguments: '{}' }],
      signal: new AbortController().signal,
    })
    const toolWire = JSON.stringify(toolBatch.results[0]?.result.content)
    expect(toolWire).not.toContain('김하린')
    expect(toolWire).not.toContain('010-0123-4567')
  })

  it('binds send-raw approvals to the specific requestId and messageId rather than session-wide', async () => {
    const { ctx, controller, shield } = await setupFullHost({ interactiveReview: true })
    const agent = await ctx.agentLoop.create(SessionId('m2-raw-scope'), { provider: 'mock', model: 'mock' })

    const first = controller.prompt({
      sessionId: agent.id,
      requestId: 'req-raw-1' as SessionRequestId,
      content: [{ type: 'text', text: '김하린 질문' }],
      mode: 'queue',
    }, new AbortController().signal)
    const rev1 = await waitForPendingReview(shield)
    shield.resolveReview({ reviewId: rev1, decision: { kind: 'send-raw' } })
    await expect(first).resolves.toEqual({ accepted: true })
    await agent.whenIdle()

    // Second submission with identical text and a different requestId must require a fresh review.
    const second = controller.prompt({
      sessionId: agent.id,
      requestId: 'req-raw-2' as SessionRequestId,
      content: [{ type: 'text', text: '김하린 질문' }],
      mode: 'queue',
    }, new AbortController().signal)
    const rev2 = await waitForPendingReview(shield)
    expect(rev2).not.toBe(rev1)
    shield.resolveReview({ reviewId: rev2, decision: { kind: 'edit' } })
    await expect(second).rejects.toMatchObject({ code: 'session/prompt-refused' })

    // Queue edit (messageId scope only, no rpcId) passes egress for that messageId only.
    const parked = createUserMessage({ content: [{ type: 'text', text: 'init' }], source: { kind: 'user' } })
    agent.inbox.append('next-turn', parked)
    const editTask = controller.updateQueue({
      sessionId: agent.id,
      itemId: parked.id,
      action: { kind: 'edit', content: [{ type: 'text', text: '김민준 메모' }] },
    }, new AbortController().signal)
    const revEdit = await waitForPendingReview(shield)
    shield.resolveReview({ reviewId: revEdit, decision: { kind: 'send-raw' } })
    await expect(editTask).resolves.toEqual({ accepted: true })

    const gate = new OutboundStreamGate()
    const runtime = {
      ctx,
      ledger: shield.ledger,
      reviews: shield.reviews,
      interactiveReview: true,
      requireNer: false,
      getSettings: () => shield.getStatus().settings,
      getPolicyDigest: () => computePolicyDigest(shield.getStatus().settings, loadEngineLock().spec_bundle_sha256),
      getEngineGeneration: () => 1,
      inspectText: (params: Parameters<PrivacyShieldService['inspectText']>[0], options?: Parameters<PrivacyShieldService['inspectText']>[1]) =>
        shield.inspectText(params, options),
    }
    const matching = createUserMessage({ content: [{ type: 'text', text: '김민준 메모' }], source: { kind: 'user' } })
    const matchingMsg = { ...matching, id: parked.id }
    await expect(gate.verify(runtime, {
      provider: 'mock',
      model: 'mock',
      sessionId: agent.id,
      messages: [matchingMsg],
    }, 'pre-projection')).resolves.toEqual({ kind: 'allow' })

    const otherMsg = { ...matching, id: 'other-message-id' as MessageId }
    await expect(gate.verify(runtime, {
      provider: 'mock',
      model: 'mock',
      sessionId: agent.id,
      messages: [otherMsg],
    }, 'pre-projection')).resolves.toMatchObject({ kind: 'deny', failure: { code: 'PRIVACY_BLOCKED' } })
  })

  it.skipIf(!existsSync(REAL_BIN) || !existsSync(REAL_ORT) || !existsSync(REAL_MODEL_DIR))(
    'runs end-to-end prompt masking against the real Rust moran-privacy-engine and Kestrel v1.2-int8 model',
    async () => {
      const { ctx, controller, adapter } = await setupFullHost({
        mockBin: REAL_BIN,
        ortPath: REAL_ORT,
        customModelDir: REAL_MODEL_DIR,
        requireNer: true,
      })
      const modelLock = loadModelLock()
      expect(modelLock.modelName).toBe('kestrel-edu-ner-v1.2-int8')

      const agent = await ctx.agentLoop.create(SessionId('m2-real-e2e'), { provider: 'mock', model: 'mock' })
      await expect(controller.prompt({
        sessionId: agent.id,
        requestId: 'req-real-1' as SessionRequestId,
        content: [{ type: 'text', text: '가상중학교 김하린 학생 연락처 010-0123-4567' }],
        mode: 'queue',
      }, new AbortController().signal)).resolves.toEqual({ accepted: true })
      await agent.whenIdle()

      expect(adapter.requests).toHaveLength(1)
      const wire = JSON.stringify(adapter.requests[0]?.messages)
      expect(wire).not.toContain('김하린')
      expect(wire).not.toContain('010-0123-4567')
      expect(wire).toContain('[ALIAS_PERSON_')
      expect(wire).toContain('[REDACTED_PHONE]')
    },
    30_000,
  )

  it('closes multi-block split-SECRET leaks, single-use send-raw reuse, allowRawSendLowRisk=false exclusions, and preserves engine alias tokens', async () => {
    const { ctx, controller, shield, adapter } = await setupFullHost({
      interactiveReview: true,
      reviewTtlMs: 5_000,
    })
    const agent = await ctx.agentLoop.create(SessionId('m3-audit-host'), { provider: 'mock', model: 'mock' })

    // 1. CRITICAL: Block 0 has PERSON and joined (Block 0 + Block 1) has split SECRET.
    const splitTask = controller.prompt({
      sessionId: agent.id,
      requestId: 'req-split-secret' as SessionRequestId,
      content: [
        { type: 'text', text: '김가람 키 sk-or-v1-' },
        { type: 'text', text: 'abababababababababab' },
      ],
      mode: 'queue',
    }, new AbortController().signal)
    const splitRevId = await waitForPendingReview(shield)
    const splitSummary = shield.reviews.listSummaries()[0]
    expect(splitSummary?.allowRawSend).toBe(false)
    expect(splitSummary?.sanitizedPreview).not.toContain('sk-or-v1-')
    expect(splitSummary?.sanitizedPreview).not.toContain('abababababababababab')
    expect(splitSummary?.sanitizedPreview).toContain('[REDACTED_SECRET]')
    expect(splitSummary?.sanitizedPreview).toContain('[ALIAS_PERSON_TEST01]')
    shield.resolveReview({ reviewId: splitRevId, decision: { kind: 'mask' } })
    await expect(splitTask).resolves.toEqual({ accepted: true })
    await agent.whenIdle()
    expect(JSON.stringify(adapter.requests.at(-1)?.messages)).not.toContain('sk-or-v1-')
    expect(JSON.stringify(adapter.requests.at(-1)?.messages)).not.toContain('abababababababababab')

    // 1b. CRITICAL: Two consecutive adjacent SECRET blocks both remain masked (no greedy joined regression).
    const adjacentTask = controller.prompt({
      sessionId: agent.id,
      requestId: 'req-adjacent-secrets' as SessionRequestId,
      content: [
        { type: 'text', text: 'sk-or-v1-aaaaaaaaaa' },
        { type: 'text', text: 'sk-or-v1-bbbbbbbbbb' },
      ],
      mode: 'queue',
    }, new AbortController().signal)
    const adjacentRevId = await waitForPendingReview(shield)
    const adjacentSummary = shield.reviews.listSummaries()[0]
    expect(adjacentSummary?.allowRawSend).toBe(false)
    expect(adjacentSummary?.sanitizedPreview).toContain('[REDACTED_SECRET]')
    expect(adjacentSummary?.sanitizedPreview).not.toContain('aaaaaaaaaa')
    expect(adjacentSummary?.sanitizedPreview).not.toContain('bbbbbbbbbb')
    shield.resolveReview({ reviewId: adjacentRevId, decision: { kind: 'mask' } })
    await expect(adjacentTask).resolves.toEqual({ accepted: true })
    await agent.whenIdle()
    expect(JSON.stringify(adapter.requests.at(-1)?.messages)).not.toContain('aaaaaaaaaa')
    expect(JSON.stringify(adapter.requests.at(-1)?.messages)).not.toContain('bbbbbbbbbb')

    // 1c. CRITICAL: Prefix-complete split SECRET (block 0 already matches SECRET, block 1 holds secret tail).
    const prefixSplitTask = controller.prompt({
      sessionId: agent.id,
      requestId: 'req-prefix-split-secret' as SessionRequestId,
      content: [
        { type: 'text', text: 'sk-or-v1-aaaaaaaaaa' },
        { type: 'text', text: 'bbbbbbbbbbbbbbbb' },
      ],
      mode: 'queue',
    }, new AbortController().signal)
    const prefixSplitRevId = await waitForPendingReview(shield)
    const prefixSummary = shield.reviews.listSummaries()[0]
    expect(prefixSummary?.allowRawSend).toBe(false)
    expect(prefixSummary?.sanitizedPreview).not.toContain('bbbbbbbb')
    expect(prefixSummary?.sanitizedPreview).toBe('[REDACTED_SECRET]')
    shield.resolveReview({ reviewId: prefixSplitRevId, decision: { kind: 'mask' } })
    await expect(prefixSplitTask).resolves.toEqual({ accepted: true })
    await agent.whenIdle()
    expect(JSON.stringify(adapter.requests.at(-1)?.messages)).not.toContain('bbbbbbbb')

    // 1d. HIGH: Multi-block selective exclusion keeps PERSON masked when only split PHONE is excluded.
    const multiSelTask = controller.prompt({
      sessionId: agent.id,
      requestId: 'req-multi-selective' as SessionRequestId,
      content: [
        { type: 'text', text: '김가람 010-0123' },
        { type: 'text', text: '-4567' },
      ],
      mode: 'queue',
    }, new AbortController().signal)
    const multiSelRevId = await waitForPendingReview(shield)
    const multiSelSummary = shield.reviews.listSummaries()[0]
    const multiPhoneIdx = multiSelSummary?.findings.findIndex(item => item.entity_type === 'PHONE') ?? -1
    expect(multiPhoneIdx).toBeGreaterThanOrEqual(0)
    shield.resolveReview({ reviewId: multiSelRevId, decision: { kind: 'mask', excludeFindingIndices: [multiPhoneIdx] } })
    await expect(multiSelTask).resolves.toEqual({ accepted: true })
    await agent.whenIdle()
    const sentMultiSel = JSON.stringify(adapter.requests.at(-1)?.messages)
    expect(sentMultiSel).not.toContain('김가람')
    expect(sentMultiSel).toContain('[ALIAS_PERSON_TEST01]')
    expect(sentMultiSel).toContain('010-0123-4567')

    // 2. HIGH: One-time send-raw approval is never reused on a subsequent prompt OR direct llm.stream egress.
    const rawFirst = controller.prompt({
      sessionId: agent.id,
      requestId: 'req-raw-once-1' as SessionRequestId,
      content: [{ type: 'text', text: '김가람 학생 1차' }],
      mode: 'queue',
    }, new AbortController().signal)
    const rawFirstId = await waitForPendingReview(shield)
    shield.resolveReview({ reviewId: rawFirstId, decision: { kind: 'send-raw' } })
    await expect(rawFirst).resolves.toEqual({ accepted: true })
    await agent.whenIdle()

    // Direct llm.stream call with a different request id — even if its message.id matches the old requestId —
    // must be blocked fail-closed (request/message scope namespaces never collide).
    const directChunks: StreamChunk[] = []
    const collidingMsg = createUserMessage({
      content: [{ type: 'text', text: '김가람 학생 1차' }],
      source: { kind: 'user' },
    })
    for await (const chunk of ctx.llm.stream({
      provider: 'mock',
      model: 'mock',
      sessionId: agent.id,
      messages: [{ ...collidingMsg, id: 'req-raw-once-1' as typeof collidingMsg.id }],
    })) {
      directChunks.push(chunk)
    }
    expect(directChunks.some(chunk => chunk.type === 'finish' && chunk.reason.kind === 'error'
      && chunk.reason.failure.code === 'PRIVACY_BLOCKED')).toBe(true)

    const rawSecond = controller.prompt({
      sessionId: agent.id,
      requestId: 'req-raw-once-2' as SessionRequestId,
      content: [{ type: 'text', text: '김가람 학생 1차' }],
      mode: 'queue',
    }, new AbortController().signal)
    const rawSecondId = await waitForPendingReview(shield)
    expect(rawSecondId).not.toBe(rawFirstId)
    shield.resolveReview({ reviewId: rawSecondId, decision: { kind: 'mask' } })
    await expect(rawSecond).resolves.toEqual({ accepted: true })
    await agent.whenIdle()

    // 3. MEDIUM: Selective exclusion preserves the engine's exact alias token on kept spans.
    const selTask = controller.prompt({
      sessionId: agent.id,
      requestId: 'req-selective-token' as SessionRequestId,
      content: [{ type: 'text', text: '김가람 전화 010-0123-4567' }],
      mode: 'queue',
    }, new AbortController().signal)
    const selRevId = await waitForPendingReview(shield)
    const selSummary = shield.reviews.listSummaries()[0]
    const phoneIdx = selSummary?.findings.findIndex(item => item.entity_type === 'PHONE') ?? -1
    expect(phoneIdx).toBeGreaterThanOrEqual(0)
    shield.resolveReview({ reviewId: selRevId, decision: { kind: 'mask', excludeFindingIndices: [phoneIdx] } })
    await expect(selTask).resolves.toEqual({ accepted: true })
    await agent.whenIdle()
    const sentSelective = JSON.stringify(adapter.requests.at(-1)?.messages)
    expect(sentSelective).toContain('[ALIAS_PERSON_TEST01]')
    expect(sentSelective).toContain('010-0123-4567')

    // 4. HIGH: Standard preset with allowRawSendLowRisk=false forbids excludeFindingIndices.
    await shield.updateSettings({ preset: 'standard', allowRawSendLowRisk: false })
    const noRawTask = controller.prompt({
      sessionId: agent.id,
      requestId: 'req-no-low-raw' as SessionRequestId,
      content: [{ type: 'text', text: '김하린 과제' }],
      mode: 'queue',
    }, new AbortController().signal)
    const noRawId = await waitForPendingReview(shield)
    expect(() => shield.resolveReview({
      reviewId: noRawId,
      decision: { kind: 'mask', excludeFindingIndices: [0] },
    })).toThrow()
    shield.resolveReview({ reviewId: noRawId, decision: { kind: 'mask' } })
    await expect(noRawTask).resolves.toEqual({ accepted: true })
    await agent.whenIdle()
  })

  it('auto-masks subagent sessions with user source even when an interactive client stream is connected', async () => {
    const ctx = new Context()
    activeCleanups.push(() => ctx.fiber.dispose())
    await mountAgentLoopTestDependencies(ctx)
    await ctx.plugin(AgentLoop, { agents: [] })
    const adapter = new RecordingAdapter()
    ctx.effect(() => ctx.llm.registerAdapter(['mock'], adapter))

    const dynamicShield = await mountShield(ctx, {
      supervisorOptions: {
        resolveBinaryOptions: () => ({ overrideBinaryPath: createMockSidecar() }),
      },
    })
    const ac = new AbortController()
    const stream = dynamicShield.followInteractive(ac.signal)[Symbol.asyncIterator]()
    const firstSnap = await stream.next()
    expect(firstSnap.done).toBe(false)
    expect(firstSnap.done ? undefined : firstSnap.value.interactiveReviewActive).toBe(true)

    const { agent: subagent } = await ctx.agents.create({
      sessionId: SessionId('m3-subagent-origin'),
      meta: { origin: 'subagent' },
      agentOptions: { provider: 'mock', model: 'mock' },
    })
    subagent.followup(createUserMessage({
      content: [{ type: 'text', text: '김민준 서브에이전트 요청' }],
      source: { kind: 'user' },
    }))
    await subagent.whenIdle()
    expect(dynamicShield.reviews.listSummaries()).toHaveLength(0)
    expect(JSON.stringify(adapter.requests.at(-1)?.messages)).not.toContain('김민준')
    expect(JSON.stringify(adapter.requests.at(-1)?.messages)).toContain('[ALIAS_PERSON_TEST01]')

    ac.abort()
    await stream.return?.()
  })

  it('fails closed when engine responses omit requested segments or multi-block findings', async () => {
    const { ctx, controller, shield } = await setupFullHost({
      interactiveReview: true,
      reviewTtlMs: 5_000,
    })
    const agent = await ctx.agentLoop.create(SessionId('m3-incomplete-resp'), { provider: 'mock', model: 'mock' })

    // 1. Outbound stream-gate denies when engine omits a requested segment (`segments: []`).
    const origInspect = shield.inspectText.bind(shield)
    vi.spyOn(shield, 'inspectText').mockImplementationOnce(async () => ({
      decision: 'allow',
      block_category: null,
      segments: [],
      mapping: [],
      findings_summary: { SECRET: 1 },
      warnings: {},
      warn_types: [],
      raw_send_blocked: true,
      policy_version: '1',
      profile: 'moran-desktop',
      detector_versions: {},
      offset_unit: 'utf16',
      findings: [],
      elapsed_ms: 1,
    }))
    const streamChunks: StreamChunk[] = []
    for await (const chunk of ctx.llm.stream({
      provider: 'mock',
      model: 'mock',
      sessionId: agent.id,
      messages: [createUserMessage({
        content: [{ type: 'text', text: 'sk-or-v1-abababababababababab' }],
        source: { kind: 'user' },
      })],
    })) {
      streamChunks.push(chunk)
    }
    expect(streamChunks.some(c => c.type === 'finish' && c.reason.kind === 'error'
      && c.reason.failure.code === 'PRIVACY_BLOCKED')).toBe(true)

    // 1b. Outbound stream-gate denies when summary/raw_send_blocked signals SECRET even with unchanged text & empty findings.
    vi.spyOn(shield, 'inspectText').mockImplementationOnce(async params => ({
      decision: 'allow',
      block_category: null,
      segments: params.segments.map(s => ({ ...s })),
      mapping: [],
      findings_summary: { SECRET: 1 },
      warnings: {},
      warn_types: [],
      raw_send_blocked: true,
      policy_version: '1',
      profile: 'moran-desktop',
      detector_versions: {},
      offset_unit: 'utf16',
      findings: [],
      elapsed_ms: 1,
    }))
    const unchangedStreamChunks: StreamChunk[] = []
    for await (const chunk of ctx.llm.stream({
      provider: 'mock',
      model: 'mock',
      sessionId: agent.id,
      messages: [createUserMessage({
        content: [{ type: 'text', text: 'sk-or-v1-cdcdcdcdcdcdcdcdcdcd' }],
        source: { kind: 'user' },
      })],
    })) {
      unchangedStreamChunks.push(chunk)
    }
    expect(unchangedStreamChunks.some(c => c.type === 'finish' && c.reason.kind === 'error'
      && c.reason.failure.code === 'PRIVACY_BLOCKED')).toBe(true)

    // 1c. Prompt hook refuses fail-closed when high-risk finding exists yet returned text is unchanged.
    vi.spyOn(shield, 'inspectText').mockImplementationOnce(async params => ({
      decision: 'allow',
      block_category: null,
      segments: params.segments.map(s => ({ ...s })),
      mapping: [],
      findings_summary: { SECRET: 1 },
      warnings: {},
      warn_types: [],
      raw_send_blocked: true,
      policy_version: '1',
      profile: 'moran-desktop',
      detector_versions: {},
      offset_unit: 'utf16',
      findings: [{ segment_id: 'p.b0', start: 0, end: 20, entity_type: 'SECRET', action: 'redact', confidence: 1, detector_id: 'mock' }],
      elapsed_ms: 1,
    }))
    await expect(controller.prompt({
      sessionId: agent.id,
      requestId: 'req-unchanged-high-risk' as SessionRequestId,
      content: [{ type: 'text', text: 'sk-or-v1-efefefefefefefefefef' }],
      mode: 'queue',
    }, new AbortController().signal)).rejects.toMatchObject({
      code: 'session/prompt-refused',
      details: { reason: 'privacy-shield/blocked' },
    })

    // 2. Multi-block prompt refuses fail-closed when mutated segments have partial findings (missing SECRET span).
    vi.spyOn(shield, 'inspectText').mockImplementationOnce(async () => ({
      decision: 'allow',
      block_category: null,
      segments: [
        { id: 'p.b0', role: 'user', text: '[ALIAS_PERSON_TEST01] [REDACTED_SECRET]' },
        { id: 'p.b1', role: 'user', text: 'bbbbbbbbbbbb' },
        { id: 'p.joined', role: 'user', text: '[ALIAS_PERSON_TEST01] [REDACTED_SECRET]' },
      ],
      mapping: [],
      findings_summary: { PERSON: 1, SECRET: 1 },
      warnings: {},
      warn_types: [],
      raw_send_blocked: true,
      policy_version: '1',
      profile: 'moran-desktop',
      detector_versions: {},
      offset_unit: 'utf16',
      findings: [
        { segment_id: 'p.b0', start: 0, end: 3, entity_type: 'PERSON', action: 'pseudonymize', confidence: 1, detector_id: 'mock' },
        { segment_id: 'p.joined', start: 0, end: 3, entity_type: 'PERSON', action: 'pseudonymize', confidence: 1, detector_id: 'mock' },
      ],
      elapsed_ms: 1,
    }))
    await expect(controller.prompt({
      sessionId: agent.id,
      requestId: 'req-missing-findings' as SessionRequestId,
      content: [
        { type: 'text', text: '김가람 sk-or-v1-aaaaaaaaaa' },
        { type: 'text', text: 'bbbbbbbbbbbb' },
      ],
      mode: 'queue',
    }, new AbortController().signal)).rejects.toMatchObject({
      code: 'session/prompt-refused',
      details: { reason: 'privacy-shield/engine-unavailable' },
    })

    // 3. Selective exclusion recheck refuses fail-closed when segment lacks string `text`.
    let calls = 0
    vi.spyOn(shield, 'inspectText').mockImplementation(async (params, opts) => {
      calls += 1
      if (calls === 2) {
        return {
          decision: 'allow',
          block_category: null,
          segments: [{ id: 'p.b0', role: 'user', text: undefined as never }],
          mapping: [],
          findings_summary: {},
          warnings: {},
          warn_types: [],
          raw_send_blocked: false,
          policy_version: '1',
          profile: 'moran-desktop',
          detector_versions: {},
          offset_unit: 'utf16',
          findings: [],
          elapsed_ms: 1,
        }
      }
      return await origInspect(params, opts)
    })
    const selFailTask = controller.prompt({
      sessionId: agent.id,
      requestId: 'req-recheck-empty' as SessionRequestId,
      content: [{ type: 'text', text: '김가람 전화 010-0123-4567' }],
      mode: 'queue',
    }, new AbortController().signal)
    const selFailId = await waitForPendingReview(shield)
    shield.resolveReview({ reviewId: selFailId, decision: { kind: 'mask', excludeFindingIndices: [0] } })
    await expect(selFailTask).rejects.toMatchObject({
      code: 'session/prompt-refused',
      details: { reason: 'privacy-shield/engine-unavailable' },
    })
    vi.restoreAllMocks()
  })
})
