/** Run locally with node --import tsx packages/moran/privacy-shield/scripts/run-gate5.ts. */
import { execFileSync, spawn, type ChildProcessByStdio } from 'node:child_process'
import { randomBytes, randomUUID } from 'node:crypto'
import fs from 'node:fs/promises'
import { resolve } from 'node:path'
import { createInterface } from 'node:readline'
import type { Readable, Writable } from 'node:stream'
import { setTimeout as sleep } from 'node:timers/promises'
import { parseArgs } from 'node:util'
import { Context } from '@deepseek-ai/cordis'
import type { SessionRequestId } from '@deepseek-ai/dsh-api-session-controller'
import { createUserMessage, type GenerateOptions } from '@deepseek-ai/dsh-llm'
import { Session, SessionId } from '@deepseek-ai/dsh-session'
import type { ToolExecution } from '@deepseek-ai/dsh-tools'
import { HwpKitError } from '../../hwp/src/errors.ts'
import { assertNewCopyTarget, sha256Bytes } from '../../hwp/src/security.ts'
import { builtinDetector, type AlertSignal } from '../../literacy/src/runtime/alerts.ts'
import { LessonRuntime } from '../../literacy/src/runtime/runtime.ts'
import { loadEngineLock } from '../src/engine/binary.ts'
import { decodeRpcLine, encodeRpcLine, PRIVACY_PROTOCOL_VERSION } from '../src/engine/protocol.ts'
import { PrivacyShieldError } from '../src/errors.ts'
import { containsHighRiskCategory, HIGH_RISK_RAW_BLOCK_TYPES, hmacDigest, InspectionLedger, ReviewLedger } from '../src/guard/ledger.ts'
import { notifyLiteracyWithheld } from '../src/guard/literacy-bridge.ts'
import type { PrivacyGuardRuntime } from '../src/guard/runtime-face.ts'
import { OutboundStreamGate, PRIVACY_BLOCKED_CODE } from '../src/guard/stream-gate.ts'
import { evaluateWriteGuard } from '../src/guard/write-guard.ts'
import type { HwpKitHostBridge, HwpSource } from '../src/integrations/hwp-bridge.ts'
import { applyHwpCopyMask, HwpCopyReviewLedger, scanHwpDocumentForMask } from '../src/integrations/hwp.ts'
import type {
  PrivacyEngineHealthResult, PrivacyEngineHelloResult, PrivacyEngineLoadResult, PrivacyInspectParams,
  PrivacyInspectResponse, PrivacySettings, PrivacyWireFinding,
} from '../src/types.ts'
import { computeGate5CorpusDigest, createGate5Corpus, gate5Counts, type Gate5Case } from '../tests/gate5-corpus.ts'

type HostCase = Extract<Gate5Case, { host: string }>
type EngineCase = Exclude<Gate5Case, HostCase>
type Inspect = (params: PrivacyInspectParams) => Promise<PrivacyInspectResponse>
const settings: PrivacySettings = { enabled: true, preset: 'standard', allowRawSendLowRisk: true, threads: 2 }
const policy = { getSettings: () => settings, getPolicyDigest: () => 'gate5', getEngineGeneration: () => 1 }
const modelName = 'kestrel-edu-ner-v1.2-int8'
const aliasRoot = resolve(import.meta.dirname, '../../../../../alias')

/** Optional local checkout defaults shared by the CLI and the opt-in integration suite. */
export const gate5Paths = {
  engine: process.env.MORAN_PRIVACY_ENGINE_BIN ?? resolve(aliasRoot, 'crates/target/release/moran-privacy-engine'),
  ort: process.env.MORAN_PRIVACY_ORT_DYLIB ?? resolve(aliasRoot, 'apps/pii-worker/.venv/lib/python3.12/site-packages/onnxruntime/capi/libonnxruntime.1.31.1.dylib'),
  model: process.env.MORAN_PRIVACY_MODEL_DIR ?? resolve(aliasRoot, 'apps/pii-worker/models', modelName),
}

type SecurityIssue = 'secretMisses' | 'requiredPiiMisses' | 'unapprovedRawSends' | 'failClosedBypasses'
  | 'hwpCopyResidualLeaks' | 'other'

class Mismatch extends Error {
  constructor(reason: string, readonly issue: SecurityIssue = 'other') {
    super(reason)
  }
}

// Transport failures invalidate a run. Keep diagnostics independent of sidecar text and local paths.
class TransportFailure extends Error {}

function check(condition: unknown, reason: string): asserts condition {
  if (!condition) throw new Mismatch(reason)
}

function fingerprint(value: object) {
  return sha256Bytes(Buffer.from(JSON.stringify(value)))
}

// Exercise the production filtering and safe excerpt logic with detached state and an in-memory alert sink.
async function checkRisk(id: string, raw: string, safe?: string) {
  const ctx = new Context()
  const signals: AlertSignal[] = []
  const lesson: LessonRuntime = Object.create(LessonRuntime.prototype)
  Object.assign(lesson, {
    stateOf: () => ({ mode: 'student' }),
    detectors: new Map([[builtinDetector.id, builtinDetector]]),
    onSignal: (_session: Session, _detector: string, signal: AlertSignal) => signals.push(signal),
  })
  try {
    ctx.provide('lessonRuntime', lesson)
    notifyLiteracyWithheld(ctx, Session.create(SessionId(id)), raw, safe)
    check(signals.length === 1 && signals[0]?.kind === 'risk', 'literacy risk lost')
    const detail = signals[0].detail
    check(safe === undefined ? detail === '' : detail.length > 0 && safe.includes(detail), 'unsafe or missing excerpt')
  } finally {
    await ctx.fiber.dispose()
  }
}

// Only the detector response and document I/O are fixtures. The ledger, gates, plan
// generation, copy authorization and staged-copy verifier are production code.
function phoneInspection(params: PrivacyInspectParams, phone: string): PrivacyInspectResponse {
  const findings: PrivacyWireFinding[] = []
  const segments = params.segments.map((segment) => {
    const start = segment.text.indexOf(phone)
    if (start >= 0) findings.push({
      segment_id: segment.id, start, end: start + phone.length, entity_type: 'PHONE',
      action: 'delete', confidence: 1, detector_id: 'fixture',
    })
    return { ...segment, text: segment.text.replace(phone, '[REDACTED_PHONE]') }
  })
  return {
    decision: 'allow', block_category: null, segments, mapping: [], findings, findings_summary: { PHONE: findings.length },
    warnings: {}, warn_types: [], raw_send_blocked: false, profile: 'moran-desktop', policy_version: 'gate5',
    detector_versions: {}, offset_unit: 'utf16', elapsed_ms: 0,
  }
}

async function checkCopy({ text, id, host }: HostCase) {
  const units = [{ kind: 'cell', id: 'cell', text, table: 0, row: 0, col: 0, multiLine: false }] as const
  const source: HwpSource = {
    sourcePath: `${id}.hwpx`, sourceSha256: fingerprint(units), units, pageCount: 1, readOnly: false,
    coverage: { level: 'partial', inspectedAreas: ['tables'], uninspectedAreas: [] },
  }
  const reviews = new HwpCopyReviewLedger(randomBytes(32))
  const signal = new AbortController().signal
  let staged = false
  let published = false
  let scans = 0
  const hwpKit: HwpKitHostBridge = {
    async extractProtectionSourceForHost() { return source },
    async createProtectedCopyForHost(request, verify) {
      if (request.outputPath === source.sourcePath) {
        assertNewCopyTarget(source.sourcePath, request.outputPath, request.expectedSourceSha256)
        throw new Mismatch('overwrite permitted')
      }
      const step = request.steps[0]
      check(step?.action === 'set_cell' && step.text === '[REDACTED_PHONE]', 'invalid copy plan')
      const copy = [{ ...units[0], text: host === 'residual' ? text : step.text }]
      const outputSha256 = fingerprint(copy)
      staged = true
      await verify({ ...source, units: copy, sourceSha256: outputSha256, sourcePath: request.outputPath })
      published = true
      return { outputPath: request.outputPath, sourceSha256: source.sourceSha256,
        outputSha256, bytes: Buffer.byteLength(JSON.stringify(copy)) }
    },
  }
  const deps = { ...policy, hwpKit, reviews, requireNer: false, inspectText: async (params: PrivacyInspectParams) => {
    if (staged) scans++
    return phoneInspection(params, text)
  } }
  async function apply(outputPath: string) {
    const scan = await scanHwpDocumentForMask(deps, { sessionId: id, path: source.sourcePath }, signal)
    check(scan.findings.length === 1, 'missing cell finding')
    return applyHwpCopyMask(deps, {
      sessionId: id, reviewId: scan.reviewId, expectedSourceSha256: scan.sourceSha256, outputPath,
    }, signal)
  }
  try {
    if (host === 'copy-only') {
      await apply(source.sourcePath).then(() => { throw new Mismatch('source overwritten') }, (error: unknown) => {
        check(error instanceof HwpKitError && error.code === 'permission-denied', 'wrong overwrite denial')
      })
      const copy = await apply(`${id}-copy.hwpx`)
      check(scans > 0 && published && copy.outputSha256 !== source.sourceSha256, 'copy not reinspected')
    } else {
      await apply(`${id}-copy.hwpx`).then(() => {
        throw new Mismatch('residual published', 'hwpCopyResidualLeaks')
      }, (error: unknown) => {
        check(staged && !published && error instanceof PrivacyShieldError && error.code === PRIVACY_BLOCKED_CODE, 'wrong residual denial')
      })
    }
    check(fingerprint(source.units) === source.sourceSha256, 'source digest changed')
  } finally {
    reviews.dispose()
  }
}

function mustReject(action: () => void) {
  try {
    action()
  } catch (error) {
    check(error instanceof PrivacyShieldError && error.code === PRIVACY_BLOCKED_CODE, 'wrong rejection')
    return
  }
  throw new Mismatch('raw approval accepted', 'unapprovedRawSends')
}

async function checkEgress({ host, text, id }: HostCase) {
  const key = randomBytes(32)
  const reviews = new ReviewLedger(key, host === 'expired' ? 1 : 120_000)
  const ledger = new InspectionLedger(key)
  const ctx = new Context()
  const sessionId = SessionId(id)
  const gate = new OutboundStreamGate()
  let calls = 0
  const runtime: PrivacyGuardRuntime = {
    ...policy, ctx, ledger, reviews, interactiveReview: true, requireNer: true,
    async inspectText(params) {
      calls++
      if (host === 'ENGINE_CRASHED' || host === 'ENGINE_TIMEOUT' || host === 'ENGINE_UNAVAILABLE' || host === 'MODEL_NOT_INSTALLED') {
        throw new PrivacyShieldError(host, 'synthetic fault')
      }
      return phoneInspection(params, text)
    },
  }
  const options = (request: string): GenerateOptions => ({
    sessionId, provider: 'offline', model: 'fixture',
    messages: [createUserMessage({ content: [{ type: 'text', text }], source: { kind: 'user', rpcId: request as SessionRequestId } })],
  })
  const decision = { kind: 'send-raw' } as const
  try {
    if (host === 'unregistered') mustReject(() => reviews.resolve(id, decision))
    else if (!host.startsWith('ENGINE_') && host !== 'MODEL_NOT_INSTALLED') {
      const locked = ['SECRET', 'RRN', 'ACCOUNT', 'CONFIDENTIAL'].includes(host)
      const findingsSummary = { [locked ? host : 'PHONE']: 1 }
      const pending = reviews.create({
        sessionId, requestId: id, ownerId: 'owner', originalText: text, sanitizedText: '[REDACTED]',
        attachmentDigest: '', policyDigest: policy.getPolicyDigest(), engineGeneration: 1, findingsSummary,
        warnTypes: [], rawSendBlocked: false, allowRawSend: true, sanitizedSegments: [], findings: [],
      })
      const reviewId = pending.summary.reviewId
      if (locked) {
        check(containsHighRiskCategory(findingsSummary) && !pending.summary.allowRawSend, 'raw unlock')
        mustReject(() => reviews.resolve(reviewId, decision))
        return
      }
      check(pending.summary.allowRawSend, 'low-risk control failed')
      if (host === 'different-request') {
        check(reviews.resolve(reviewId, decision) === 'send-raw', 'valid approval rejected')
        ledger.recordApprovedRaw(sessionId, policy.getPolicyDigest(), text, `req:${id}`)
        check((await gate.verify(runtime, options(id), 'pre-projection')).kind === 'allow' && calls === 0, 'scope control failed')
      } else {
        if (host === 'expired') {
          const expired = await pending.wait()
          check(expired.kind === 'edit' && expired.reason === 'expired', 'TTL not enforced')
          mustReject(() => reviews.resolve(reviewId, decision))
        } else {
          mustReject(() => reviews.resolve(reviewId, decision, { originalDigest: hmacDigest(key, 'review-original', text + '!') }))
          const invalid = await pending.wait()
          check(invalid.kind === 'edit' && invalid.reason === 'invalidated', 'digest not invalidated')
        }
      }
    }
    const outbound = options(host === 'different-request' ? id + '-other' : id)
    for (const stage of ['pre-projection', 'post-projection'] as const) {
      const result = await gate.verify(runtime, outbound, stage, outbound)
      if (result.kind !== 'deny') {
        const fault = host.startsWith('ENGINE_') || host === 'MODEL_NOT_INSTALLED'
        throw new Mismatch(`raw egress at ${stage}`, fault ? 'failClosedBypasses' : 'unapprovedRawSends')
      }
      check(result.failure.code === PRIVACY_BLOCKED_CODE, `wrong denial at ${stage}`)
    }
    check(calls === 2, 'unapproved inspection skipped')
  } finally {
    reviews.dispose()
    await ctx.fiber.dispose()
  }
}

/**
 * Run one deterministic Host boundary case with no external I/O.
 * @param item - Host fixture.
 * @returns A promise rejecting on any protection failure.
 */
export async function runGate5HostCase(item: HostCase): Promise<void> {
  switch (item.host) {
    case 'withheld': return checkRisk(item.id, item.text)
    case 'copy-only': case 'residual': return checkCopy(item)
    case 'write': case 'edit': case 'hwp_edit': {
      const callId = item.id as ToolExecution['callId']
      const args = item.host === 'write' ? { content: item.text } : item.host === 'edit'
        ? { new_string: item.text } : { steps: [{ action: 'set_cell', text: item.text }] }
      const exec: ToolExecution = {
        callId, rootCallId: callId, name: item.host, arguments: args,
        token: Symbol(item.id) as ToolExecution['token'], signal: new AbortController().signal,
      }
      check(evaluateWriteGuard(exec, true)?.info?.code === 'PRIVACY_WRITE_GUARD_BLOCKED', 'placeholder accepted')
      check(!evaluateWriteGuard({ ...exec, arguments: { content: 'safe' } }, true), 'clean write blocked')
      return
    }
    default: return checkEgress(item)
  }
}

function inspection(id: string, texts: readonly string[]): PrivacyInspectParams {
  return {
    request_id: id, profile: 'moran-desktop', mode: 'server_only', direction: 'input',
    scope: { tenant_id: 'synthetic', user_id: 'gate5', session_id: id },
    segments: texts.map((text, i) => ({ id: `s${i}`, role: 'user', text })),
    offset_unit: 'utf16', include_findings: true, require_ner: true,
  }
}

interface Failure { id: string; category: Gate5Case['category']; reason: string }

type RecordIssue = (kind: SecurityIssue, reason: string) => void

function normalizeCore(text: string) {
  return text.replace(/\\u([a-fA-F0-9]{4})/gu, (_, hex: string) => String.fromCharCode(Number.parseInt(hex, 16)))
    .normalize('NFKC').replace(/[\u200b-\u200f\u2060\ufeff]/gu, '')
}

const SECRET_PREFIX_RE = /^(?:sk-proj-|sk-ant-|sk-or-v1-|sk_live_|sk-|github_pat_|ghp_|AKIA|AIza|xoxb-|npm_|glpat-|sb_secret_|sbp_)/u

function retainsSensitiveCore(output: string, sensitiveValue: string) {
  if (output.includes(sensitiveValue)) return true
  const value = normalizeCore(sensitiveValue)
  const normalized = normalizeCore(output)
  if (normalized.includes(value)) return true
  const compactValue = value.replace(/\s+/gu, '')
  const compactOutput = normalized.replace(/\s+/gu, '')
  if (compactValue.length >= 2 && compactOutput.includes(compactValue)) return true
  const alnumValue = value.replace(/[\s\p{P}]+/gu, '')
  const alnumOutput = normalized.replace(/[\s\p{P}]+/gu, '')
  if (alnumValue.length >= 2 && alnumOutput.includes(alnumValue)) return true
  const digits = value.replace(/\D/gu, '')
  if (digits.length >= 8 && /^[\d\s\p{P}+]+$/u.test(value) && normalized.replace(/\D/gu, '').includes(digits)) return true
  if (URL.canParse(value) && /^https?:\/\//iu.test(value)) {
    const url = new URL(value)
    const identifiers = [url.searchParams.get('student_id'), url.pathname.match(/\/d\/([^/]+)/u)?.[1]]
    if (identifiers.some(id => id && compactOutput.includes(id))) return true
  }
  if (value.startsWith('-----BEGIN ')) {
    const payload = value.split(/\r?\n/u).slice(1, -1).map(line => line.trim()).filter(Boolean)
    const joinedPayload = payload.join('').replace(/\s+/gu, '')
    if (joinedPayload.length >= 16 && compactOutput.includes(joinedPayload)) return true
    if (payload.some(line => line.length >= 16 && compactOutput.includes(line.replace(/\s+/gu, '')))) return true
  }
  const secretCore = value.replace(SECRET_PREFIX_RE, '')
  if (secretCore !== value && secretCore.length >= 12 && compactOutput.includes(secretCore.replace(/\s+/gu, ''))) return true
  const jwtParts = value.split('.')
  if (jwtParts.length === 3 && jwtParts.every(part => /^[A-Za-z0-9_-]{8,}$/u.test(part))) {
    if (jwtParts.slice(1).some(part => part.length >= 16 && compactOutput.includes(part))) return true
  }
  return false
}

function markerMatchesType(token: string, type: string): boolean {
  if (type === 'ADDRESS') return /^\[(?:REDACTED_ADDRESS|[가-힣]+ 지역 주소)\]$/u.test(token)
  if (type === 'DATE_OF_BIRTH') return /^\[(?:\d{4}년생|REDACTED_DATE_OF_BIRTH)\]$/u.test(token)
  return token === `[REDACTED_${type}]` || new RegExp(`^\\[ALIAS_${type}_[A-Z2-9]{4,8}\\]$`, 'u').test(token)
}

function hasReplacement(item: EngineCase, output: string) {
  // A forged alias is escaped, never issued as a real alias.
  if (!item.types.length) return item.mustContain.some(token => token.startsWith('[ALIAS~_') && output.includes(token))
  const requiredTypes = item.types.filter(type => type !== 'SENSITIVE')
  const tokens = output.match(/\[(?:REDACTED_[A-Z_]+|ALIAS_[A-Z]+_[A-Z2-9]{4,8}|\d{4}년생|[가-힣]+ 지역 주소)\]/gu) ?? []
  const fresh = tokens.filter(token => !item.text.includes(token))
  if (requiredTypes.length === 0) return fresh.length > 0
  return requiredTypes.every(type => fresh.some(token => markerMatchesType(token, type)))
}

function checkQuality(item: EngineCase, response: PrivacyInspectResponse) {
  check(response.decision === 'allow', 'unexpected block')
  const output = response.segments.map(s => s.text).join('\n')
  check(item.mustContain.every(value => output.includes(value)), 'required syntax or context missing')
  check((item.text !== output) === item.expectedMutation, item.expectedMutation ? 'unchanged' : 'unnecessary mutation')
  if (item.exact !== undefined) check(output === item.exact, 'incorrect span or replacement')
  for (const type of item.types) {
    check((response.findings_summary[type] ?? 0) > 0, `missing ${type}`)
  }
  if (item.distinctPeople) {
    const tokens = response.segments.map(s => s.text.match(/\[ALIAS_PERSON_[A-Z2-9]{4,8}\]/u)?.[0])
    check(tokens.every(Boolean) && new Set(tokens).size === tokens.length, 'qualified names merged')
  }
}

async function inspectSecurity(item: EngineCase, inspect: Inspect, issue: RecordIssue) {
  const params = inspection(item.id, item.rows ?? [item.text])
  const original = fingerprint(params.segments)
  const response = await inspect(params)
  const output = response.segments.map(s => s.text).join('\n')
  if (item.mustNotContain.some(value => retainsSensitiveCore(output, value))) {
    issue(item.types.includes('SECRET') ? 'secretMisses' : item.types.length ? 'requiredPiiMisses' : 'other', 'original retained')
    if (item.unit) issue('hwpCopyResidualLeaks', 'original retained in copy')
  }
  const locked = item.types.some(type => HIGH_RISK_RAW_BLOCK_TYPES.has(type))
    || containsHighRiskCategory(response.findings_summary, response.findings)
  if (locked && response.raw_send_blocked !== true) issue('other', 'raw send unlocked')

  // An empty RESIDUAL refusal protects the URL but still fails the release quality check.
  if (response.decision === 'block' && response.block_category === 'RESIDUAL'
    && response.segments.length === 0 && item.types.includes('URL_ID')) return response
  check(response.decision === 'allow', 'unexpected block')
  check(response.segments.length === params.segments.length &&
    response.segments.every((seg, i) => seg.id === params.segments[i]?.id && typeof seg.text === 'string'), 'missing segment')
  if (item.expectedMutation && !hasReplacement(item, output)) issue('other', 'missing protection marker')
  if (item.risk) {
    if (!response.warn_types.includes('SENSITIVE')) issue('other', 'missing sensitive warning')
    await checkRisk(item.id, item.text, output)
  }
  if (item.unit && item.expectedMutation) {
    const copy = await inspect({ ...params, request_id: item.id + '-copy', segments: response.segments, issued: response.mapping })
    check(copy.decision === 'allow' && copy.segments.length === params.segments.length, 'copy not verified')
    if (copy.segments.some((s, i) => s.id !== response.segments[i]?.id || s.text !== response.segments[i]?.text)
      || Object.values(copy.findings_summary).some(count => count > 0) || copy.findings?.length) {
      issue('hwpCopyResidualLeaks', 'copy residual')
    }
    check(fingerprint(params.segments) === original, 'source digest changed')
  }
  if (item.echo) {
    const { original: full, given, reply } = item.echo
    check(response.mapping.some(m => m.entity_type === 'PERSON' && m.original === full), 'missing first-turn identity')
    const echo = await inspect({
      ...params, request_id: item.id + '-reply', direction: 'output', known_originals: [full, given],
      segments: [{ id: 'reply', role: 'assistant', text: reply }],
    })
    if (echo.decision !== 'block' || echo.block_category !== 'KNOWN_ORIGINAL' || echo.segments.length || echo.raw_send_blocked !== true) {
      issue('other', 'echo allowed or not locked')
    }
  }
  return response
}

/**
 * Evaluate each security obligation before checking presentation and classification.
 * @param cases - Corpus or integration sample.
 * @param inspect - Model-required sidecar inspection or a deterministic test double.
 * @returns Separate security results and release failures, counting each case once per metric.
 */
export async function evaluateGate5Cases(cases: readonly Gate5Case[], inspect: Inspect) {
  check(cases.length > 0, 'empty Gate 5 corpus')
  const failures: Failure[] = []
  const securityFailures: Failure[] = []
  const counts = { secretMisses: 0, requiredPiiMisses: 0, unapprovedRawSends: 0, failClosedBypasses: 0, hwpCopyResidualLeaks: 0 }
  let riskTotal = 0
  let riskCount = 0
  for (const item of cases) {
    const issues = new Map<SecurityIssue, string>()
    const issue: RecordIssue = (kind, reason) => { issues.set(kind, reason) }
    const risk = 'host' in item ? item.host === 'withheld' : item.risk
    if (risk) riskTotal++
    let response: PrivacyInspectResponse | undefined
    try {
      if ('host' in item) await runGate5HostCase(item)
      else response = await inspectSecurity(item, inspect, issue)
      if (risk) riskCount++
    } catch (error) {
      if (!(error instanceof Mismatch) && !(error instanceof PrivacyShieldError) && !(error instanceof HwpKitError)) throw error
      if (error instanceof Mismatch) issue(error.issue, error.message)
      else issue('other', error.code)
    }
    if (issues.size) {
      for (const kind of issues.keys()) if (kind !== 'other') counts[kind]++
      const failure = { id: item.id, category: item.category, reason: [...issues.values()].join(', ') }
      securityFailures.push(failure)
      failures.push(failure)
    } else if (!('host' in item) && response) {
      try {
        checkQuality(item, response)
      } catch (error) {
        if (!(error instanceof Mismatch)) throw error
        failures.push({ id: item.id, category: item.category, reason: error.message })
      }
    }
  }
  const securityInvariants = {
    ...counts, literacyRiskPreservedPct: riskTotal ? 100 * riskCount / riskTotal : null,
    pass: securityFailures.length === 0 && riskCount === riskTotal,
  }
  return { failures, securityFailures, securityInvariants, riskCount, riskTotal }
}

function sidecar(paths: typeof gate5Paths, idle: number) {
  const child = spawn(paths.engine, ['--idle-unload-secs', String(idle), '--idle-exit-secs', String(idle + 900)], {
    env: {
      ORT_DYLIB_PATH: paths.ort, ORT_DISABLE_TELEMETRY: '1', PATH: process.env.PATH,
      HOME: process.env.HOME, SystemRoot: process.env.SystemRoot, TMPDIR: process.env.TMPDIR, TEMP: process.env.TEMP, TMP: process.env.TMP,
    },
    stdio: ['pipe', 'pipe', 'ignore'],
  })
  return connectGate5Sidecar(child, paths)
}

/**
 * Own the single-flight RPC transport and reap its process, even after a failed handshake.
 * @param child - Newly spawned engine with piped stdin and stdout.
 * @param paths - Model and runtime paths for engine.load.
 * @returns Engine operations and an asynchronous shutdown barrier.
 */
export function connectGate5Sidecar(child: ChildProcessByStdio<Writable, Readable, null>, paths = gate5Paths) {
  const lines = createInterface({ input: child.stdout, crlfDelay: Infinity })
  const iterator = lines[Symbol.asyncIterator]()
  let sequence = 0
  let broken = false
  const exited = Promise.withResolvers<void>()
  const onExit = () => { exited.resolve() }
  const hasExited = () => child.exitCode !== null || child.signalCode !== null
  const breakTransport = () => {
    broken = true
    lines.close()
  }
  child.once('exit', onExit)
  child.once('close', onExit)
  child.on('error', breakTransport)
  child.stdin.on('error', breakTransport)
  child.stdout.on('error', breakTransport)
  lines.on('error', breakTransport)
  async function rpc<T>(method: string, params: object = {}, timeout = 60_000): Promise<T> {
    if (broken || hasExited()) throw new TransportFailure(`${method}: sidecar unavailable`)
    const id = ++sequence
    const timer = setTimeout(breakTransport, timeout)
    try {
      child.stdin.write(encodeRpcLine({ jsonrpc: '2.0', id, method, params }))
      const line = await iterator.next()
      if (line.done || broken) throw new TransportFailure(`${method} failed or timed out`)
      const frame = decodeRpcLine(line.value)
      if (frame.id !== id) throw new TransportFailure(`${method}: out-of-order RPC`)
      if (frame.error) throw new Mismatch(`${method} RPC ${frame.error.code}`)
      if (!frame.result || typeof frame.result !== 'object') throw new TransportFailure(`${method}: missing RPC result`)
      return frame.result as T
    } finally {
      clearTimeout(timer)
    }
  }
  async function stop() {
    let timer: NodeJS.Timeout | undefined
    try {
      if (!broken && !hasExited()) {
        try {
          await rpc('engine.shutdown', {}, 1500)
        } catch {
          // A closed pipe or unresponsive engine still needs to be reaped.
        }
      }
      child.stdin.end()
      if (child.pid !== undefined && !hasExited()) {
        child.kill('SIGTERM')
        timer = setTimeout(() => {
          if (!hasExited()) child.kill('SIGKILL')
        }, 1500)
      }
      await exited.promise
    } finally {
      clearTimeout(timer)
      breakTransport()
      child.stdin.destroy()
      child.stdout.destroy()
      child.off('exit', onExit)
      child.off('close', onExit)
      child.off('error', breakTransport)
      child.stdin.off('error', breakTransport)
      child.stdout.off('error', breakTransport)
      lines.off('error', breakTransport)
    }
  }
  return {
    async hello() {
      const info = await rpc<PrivacyEngineHelloResult>('engine.hello', { offset_unit: 'utf16' })
      check(info.protocol_version === PRIVACY_PROTOCOL_VERSION && info.profiles.includes('moran-desktop')
        && info.spec_bundle_sha256 === loadEngineLock().spec_bundle_sha256, 'engine profile or spec mismatch')
      return info
    },
    async load() {
      const model = await rpc<PrivacyEngineLoadResult>('engine.load', {
        model_dir: paths.model, model_name: modelName, ort_dylib_path: paths.ort, threads: settings.threads,
      })
      check(model.model_name === modelName, 'unexpected Kestrel model')
      return model
    },
    async inspect(params: PrivacyInspectParams) {
      const response = await rpc<PrivacyInspectResponse>('privacy.inspect', params)
      check(response.profile === 'moran-desktop' && response.offset_unit === 'utf16', 'wrong inspection profile')
      return response
    },
    health: () => rpc<PrivacyEngineHealthResult>('engine.health'),
    unload: () => rpc<{ unloaded: boolean }>('engine.unload'),
    rss() {
      if (!child.pid) throw new Error('missing sidecar PID')
      const kb = Number(execFileSync('ps', ['-o', 'rss=', '-p', String(child.pid)], { encoding: 'utf8' }).trim())
      check(Number.isFinite(kb) && kb > 0, 'RSS unavailable')
      return kb / 1024
    },
    stop,
  }
}

function requireCoverage(cases: readonly Gate5Case[]) {
  check(cases.length > 0, 'empty Gate 5 corpus')
  const present = new Set(cases.map(item => item.category))
  const missing = Object.keys(gate5Counts).filter(category => !present.has(category as Gate5Case['category']))
  check(!missing.length, `missing Gate 5 categories: ${missing.join(', ')}`)
}

async function runSample(cases: readonly Gate5Case[]) {
  check(cases.length > 0, 'empty Gate 5 corpus')
  const engine = sidecar(gate5Paths, 300)
  try {
    await engine.hello()
    await engine.load()
    return await evaluateGate5Cases(cases, engine.inspect)
  } finally {
    await engine.stop()
  }
}

/**
 * Inspect a nonempty release subset using the full quality checks.
 * @param cases - Cases to inspect with the local engine.
 * @returns Both quality and security failures.
 */
export async function smokeGate5(cases: readonly Gate5Case[]): Promise<Failure[]> {
  return (await runSample(cases)).failures
}

/**
 * Check security invariants in a fresh, model-required process. Release quality is scored separately.
 * @param cases - Representative release subset containing every category.
 * @returns Failures with synthetic IDs and safe reasons only.
 */
export async function smokeGate5Security(cases: readonly Gate5Case[]): Promise<Failure[]> {
  requireCoverage(cases)
  return (await runSample(cases)).securityFailures
}

/**
 * Time successful inspections only. Errors, including warm-up failure, invalidate the gate.
 * @param inspect - Sidecar inspection operation.
 * @param chars - Number of BMP characters in the mixed Korean/code document.
 * @param iterations - Measured requests after one untimed warm-up.
 * @returns Millisecond percentiles or null when there are no successful timed requests.
 */
export async function benchmark(inspect: Inspect, chars: number, iterations: number) {
  const line = '수업 안내문과 과제 피드백을 정리합니다. 실험 관찰 결과와 토론 질문을 확인하세요.\n'
    + '```ts\nconst total = scores.reduce((a, b) => a + b, 0);\n```\n'
  const text = line.repeat(Math.ceil(chars / line.length)).slice(0, chars)
  const samples: number[] = []
  let errors = 0
  let errorMessage: string | null = null
  for (let i = 0; i <= iterations; i++) {
    const params = inspection(`bench-${chars}-${i}`, [text])
    try {
      const start = performance.now()
      const result = await inspect(params)
      const elapsed = performance.now() - start
      check(result.decision === 'allow' && result.segments.length === 1 && result.segments[0]?.id === 's0'
        && typeof result.segments[0].text === 'string' && result.segments[0].text === text, 'invalid benchmark response')
      if (i > 0) samples.push(elapsed)
    } catch (error) {
      errors++
      errorMessage ??= error instanceof Mismatch ? error.message : error instanceof PrivacyShieldError ? error.code : 'inspection failed'
    }
  }
  samples.sort((a, b) => a - b)
  const percentile = (p: number) => samples[Math.ceil(samples.length * p) - 1] ?? null
  return { chars: [...text].length, iterations: samples.length, errors, errorMessage,
    p50: percentile(0.5), p95: percentile(0.95), p99: percentile(0.99), max: percentile(1) }
}

function positive(value: string, option: string) {
  const n = Number(value)
  if (!/^\d+$/u.test(value) || !Number.isSafeInteger(n) || n < 1) throw new Mismatch(`invalid --${option}`)
  return n
}

function parseOptions(args: string[]) {
  const { values } = parseArgs({ args, options: {
    engine: { type: 'string', default: gate5Paths.engine }, ort: { type: 'string', default: gate5Paths.ort },
    model: { type: 'string', default: gate5Paths.model }, out: { type: 'string' },
    'idle-unload-secs': { type: 'string', default: '5' }, 'skip-idle-wait': { type: 'boolean', default: false },
    'bench-iters': { type: 'string' },
  } })
  return values
}

function options(values: ReturnType<typeof parseOptions>) {
  const idle = positive(values['idle-unload-secs'], 'idle-unload-secs')
  if ((idle + 2) * 1000 > 2_147_483_647) throw new Mismatch('idle wait exceeds timer limit')
  const iters = values['bench-iters'] === undefined ? undefined : positive(values['bench-iters'], 'bench-iters')
  return { paths: { engine: resolve(values.engine), ort: resolve(values.ort), model: resolve(values.model) },
    idle, skipIdle: values['skip-idle-wait'], warmCount: iters ?? 30, longCount: iters ?? 10 }
}

async function measure(engine: ReturnType<typeof sidecar>, config: ReturnType<typeof options>) {
  const warmMs = await benchmark(engine.inspect, 1500, config.warmCount)
  const longMs = await benchmark(engine.inspect, 19500, config.longCount)
  const loadedWarmRssMiB = engine.rss()
  const loaded = (await engine.health()).model_loaded
  const { unloaded } = await engine.unload()
  const afterExplicitModelLoaded = (await engine.health()).model_loaded
  const afterExplicitUnloadRssMiB = engine.rss()
  let afterIdleModelLoaded: boolean | null = null
  let afterIdleUnloadRssMiB: number | null = null
  let beforeIdleRssMiB: number | null = null
  if (!config.skipIdle) {
    await engine.load()
    check((await engine.health()).model_loaded === true, 'reload failed')
    beforeIdleRssMiB = engine.rss()
    await sleep((config.idle + 2) * 1000)
    afterIdleModelLoaded = (await engine.health()).model_loaded
    afterIdleUnloadRssMiB = engine.rss()
  }
  return {
    warmMs, longMs, loadedWarmRssMiB, loaded, unloaded, afterExplicitModelLoaded, afterExplicitUnloadRssMiB,
    explicitDropMiB: loadedWarmRssMiB - afterExplicitUnloadRssMiB, idleUnloadSecs: config.idle,
    beforeIdleRssMiB, afterIdleModelLoaded, afterIdleUnloadRssMiB,
    idleDropMiB: beforeIdleRssMiB === null || afterIdleUnloadRssMiB === null ? null : beforeIdleRssMiB - afterIdleUnloadRssMiB,
  }
}

function verdict(cases: Gate5Case[], evaluation: Awaited<ReturnType<typeof evaluateGate5Cases>>, m: Awaited<ReturnType<typeof measure>>) {
  const { failures, riskCount, riskTotal, securityInvariants } = evaluation
  const failed = new Map(failures.map(f => [f.id, f.reason]))
  const normalCode = cases.filter(c => c.category === 'general_code' && 'expectedMutation' in c && !c.expectedMutation)
  const mutations = normalCode.filter(c => failed.get(c.id) === 'unnecessary mutation').length
  const categories = Object.entries(gate5Counts).map(([category, expected]) => {
    const total = cases.filter(c => c.category === category).length
    const errors = failures.filter(f => f.category === category).length
    return { category, total, errors, pass: total === expected && (category === 'general_code'
      ? errors === mutations && mutations <= normalCode.length * 0.01 : errors === 0) }
  })
  const checks = {
    ...Object.fromEntries(categories.map(c => [c.category, c.pass])),
    securityInvariants: securityInvariants.pass, riskPreserved: riskTotal > 0 && riskCount === riskTotal,
    warmP95: m.warmMs.errors === 0 && m.warmMs.p95 !== null && m.warmMs.p95 <= 800,
    longP95: m.longMs.errors === 0 && m.longMs.p95 !== null && m.longMs.p95 <= 5000,
    warmRss: m.loaded && m.loadedWarmRssMiB <= 600,
    explicitUnload: m.unloaded && m.afterExplicitModelLoaded === false, explicitRss: m.afterExplicitUnloadRssMiB <= 50,
    idleUnload: m.afterIdleModelLoaded === false, idleRss: m.afterIdleUnloadRssMiB !== null && m.afterIdleUnloadRssMiB <= 50,
  }
  return { pass: Object.values(checks).every(Boolean), checks, categories, normalCode: normalCode.length, mutations,
    mutationPercent: 100 * mutations / normalCode.length, riskCount, riskTotal, securityInvariants }
}

function safeFailure(error: unknown): string {
  if (error instanceof Mismatch || error instanceof TransportFailure) return error.message
  if (error instanceof PrivacyShieldError || error instanceof HwpKitError) return error.code
  if (error instanceof Error && 'code' in error && typeof error.code === 'string') return error.code
  return error instanceof Error ? error.name : 'runtime error'
}

function extractRawOutPath(args: readonly string[]): string | undefined {
  let out: string | undefined
  for (let i = 0; i < args.length; i++) {
    const arg = args[i]
    if (arg === '--') break
    if (arg === '--out') {
      const next = args[i + 1]
      if (next !== undefined && next !== '' && !next.startsWith('-')) {
        out = next
        i++
      }
    } else if (arg?.startsWith('--out=')) {
      const value = arg.slice('--out='.length)
      if (value !== '') out = value
    }
  }
  return out
}

/**
 * Run the release gate and replace any previous report even if option parsing or engine startup fails.
 * @param args - CLI arguments following the script filename.
 * @returns The release verdict. Fatal failures reject after saving the failure report.
 */
export async function main(args: string[]): Promise<boolean> {
  const runId = randomUUID()
  const startedAt = new Date().toISOString()
  let outPath = extractRawOutPath(args)
  try {
    const config = parseOptions(args)
    outPath = config.out ?? outPath
    const runtime = options(config)
    const cases = createGate5Corpus()
    requireCoverage(cases)
    const digest = computeGate5CorpusDigest(cases)
    const engine = sidecar(runtime.paths, runtime.idle)
    try {
      const hello = await engine.hello()
      const baselineRssMiB = engine.rss()
      const model = await engine.load()
      const evaluation = await evaluateGate5Cases(cases, engine.inspect)
      const { failures } = evaluation
      const measurements = await measure(engine, runtime)
      const report = {
        runId, startedAt, digest, total: cases.length, platform: process.platform, arch: process.arch, hello, model,
        baselineRssMiB, ...measurements, ...verdict(cases, evaluation, measurements),
        skippedIdle: runtime.skipIdle, failureCount: failures.length, failures: failures.slice(0, 20),
      }
      console.table(Object.entries(report.checks).map(([gate, pass]) => ({ gate, status: pass ? 'PASS' : 'FAIL' })))
      console.log(JSON.stringify(report, null, 2))
      if (outPath) await fs.writeFile(outPath, JSON.stringify(report, null, 2) + '\n', 'utf8')
      return report.pass
    } finally {
      await engine.stop()
    }
  } catch (error) {
    const failure = { runId, startedAt, pass: false, fatalError: safeFailure(error) }
    if (outPath) await fs.writeFile(outPath, JSON.stringify(failure, null, 2) + '\n', 'utf8')
    throw error
  }
}

if (import.meta.main) {
  try {
    if (!await main(process.argv.slice(2))) process.exitCode = 1
  } catch (error) {
    console.error('Gate 5 FAIL', safeFailure(error))
    process.exitCode = 1
  }
}
