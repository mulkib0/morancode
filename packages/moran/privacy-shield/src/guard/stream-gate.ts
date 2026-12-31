/**
 * Last-mile fail-closed egress gates:
 * - `llm/stream` global waterfall (blocks before adapter projection)
 * - `LlmRuntime.registerDispatchGuard` (blocks after `projectFilesToText` / `projectImagesForTextModel` / `forAdapter`)
 * - `agent/request-error` `{ prepend: true }` preventing `dsh-llm-retry` from retrying `PRIVACY_BLOCKED`.
 * @module @morancode/privacy-shield/guard/stream-gate
 */

import { randomUUID } from 'node:crypto'
import type { RequestErrorAction } from '@deepseek-ai/dsh-agent'
import type { GenerateOptions, LlmDispatchGuardDecision, LlmFailure, StreamChunk } from '@deepseek-ai/dsh-llm'
import { extractOutboundSegments, singleImageDigest } from './content.ts'
import { HIGH_RISK_RAW_BLOCK_TYPES, containsHighRiskCategory } from './ledger.ts'
import type { PrivacyGuardRuntime } from './runtime-face.ts'

/** Canonical non-retryable failure code emitted on fail-closed egress blocks. */
export const PRIVACY_BLOCKED_CODE = 'PRIVACY_BLOCKED'

const SYSTEM_BLOCK_TYPES: ReadonlySet<string> = new Set([
  ...HIGH_RISK_RAW_BLOCK_TYPES,
  'PHONE',
  'EMAIL',
])

interface VerificationStamp {
  readonly policyDigest: string
  readonly engineGeneration: number
}

/**
 * Shared verifier holding a `WeakMap` cache between `llm/stream` (pre-projection)
 * and `registerDispatchGuard` (post-projection, bypassed whenever `projected !== original`).
 */
export class OutboundStreamGate {
  private readonly verifiedPreProjection = new WeakMap<object, VerificationStamp>()

  /**
   * Verify all outbound strings, unsupported blocks, and raw image attachments fail-closed.
   * @param runtime - Host privacy-shield capabilities.
   * @param options - pre-projection or post-projection `GenerateOptions`.
   * @param stage - invocation boundary (`pre-projection` or `post-projection`).
   * @param originalRef - original object passed to `llm/stream` when called from `registerDispatchGuard`.
   * @returns allow or structured deny decision.
   */
  async verify(
    runtime: PrivacyGuardRuntime,
    options: Readonly<GenerateOptions>,
    stage: 'pre-projection' | 'post-projection',
    originalRef?: Readonly<GenerateOptions>,
  ): Promise<LlmDispatchGuardDecision> {
    const settings = runtime.getSettings()
    if (!settings.enabled) return { kind: 'allow' }

    const policyDigest = runtime.getPolicyDigest()
    const engineGeneration = runtime.getEngineGeneration()
    if (stage === 'post-projection' && originalRef !== undefined && options === originalRef) {
      const cached = this.verifiedPreProjection.get(originalRef)
      if (cached !== undefined && cached.policyDigest === policyDigest && cached.engineGeneration === engineGeneration) {
        return { kind: 'allow' }
      }
    }

    const extraction = extractOutboundSegments(options)
    if (extraction.unsupportedBlockTypes.length > 0) {
      return denyDecision(`지원하지 않는 콘텐츠 블록(${extraction.unsupportedBlockTypes.join(', ')})이 포함되어 전송이 차단되었습니다.`)
    }

    const sessionKey = options.sessionId ?? '__global__'
    if (extraction.rawImageBlocks.length > 0) {
      if (settings.preset === 'strict') {
        return denyDecision('엄격 모드에서는 검사되지 않은 원본 이미지 전송이 차단됩니다.')
      }
      for (const imgBlock of extraction.rawImageBlocks) {
        const digest = singleImageDigest(runtime.ledger.secretKey, imgBlock)
        if (!runtime.ledger.isApprovedAttachment(sessionKey, policyDigest, digest)) {
          return denyDecision('승인되지 않은 원본 이미지가 포함되어 전송이 차단되었습니다.')
        }
      }
    }

    const unverified = extraction.segments.filter((seg) => {
      if (runtime.ledger.isSanitized(sessionKey, policyDigest, seg.text)) return false
      if (seg.approvalScopeIds !== undefined && seg.approvalScopeIds.length > 0) {
        return !runtime.ledger.isApprovedRawForAnyScope(sessionKey, policyDigest, seg.text, seg.approvalScopeIds)
      }
      return !runtime.ledger.isApprovedRaw(sessionKey, policyDigest, seg.text)
    })
    if (unverified.length === 0) {
      if (stage === 'pre-projection') {
        this.verifiedPreProjection.set(options, { policyDigest, engineGeneration })
      }
      return { kind: 'allow' }
    }

    const segsById = new Map(unverified.map(seg => [seg.id, seg]))
    let response
    try {
      response = await runtime.inspectText({
        request_id: `gate-${stage}-${randomUUID()}`,
        profile: 'moran-desktop',
        direction: 'input',
        mode: 'server_only',
        scope: { tenant_id: 'local', user_id: 'egress-gate', session_id: sessionKey },
        segments: unverified.map(({ id, role, text }) => ({ id, role, text })),
        offset_unit: 'utf16',
        include_findings: true,
        require_ner: runtime.requireNer,
      }, {
        priority: 'gate',
        ...(options.signal === undefined ? {} : { signal: options.signal }),
      })
    } catch {
      return denyDecision('개인정보 보호 엔진 검사에 실패해 외부 전송을 차단했습니다(fail-closed).')
    }

    if (response.decision === 'block') {
      return denyDecision('개인정보 차단 정책에 따라 외부 전송을 차단했습니다.')
    }

    const sanitizedById = new Map<string, string>()
    for (const seg of response.segments) {
      if (typeof seg.id === 'string' && typeof seg.text === 'string') {
        sanitizedById.set(seg.id, seg.text)
      }
    }
    const responseSignalsHighRisk = response.raw_send_blocked
      || containsHighRiskCategory(response.findings_summary, response.findings)
      || response.findings?.some(item => item.action === 'block') === true
    for (const seg of unverified) {
      const sanitized = sanitizedById.get(seg.id)
      if (sanitized === undefined) {
        return denyDecision('개인정보 보호 엔진 응답이 불완전하여 외부 전송을 차단했습니다(fail-closed).')
      }
      const segFindings = (response.findings ?? []).filter(item => item.segment_id === seg.id)
      if (seg.isSystemOrContext) {
        const hasBlockedSystemType = segFindings.some(item => SYSTEM_BLOCK_TYPES.has(item.entity_type))
        if (hasBlockedSystemType) {
          return denyDecision('시스템·런타임 문맥에서 고위험 개인정보 또는 연락처가 감지되어 전송을 차단했습니다.')
        }
      } else {
        const original = segsById.get(seg.id)?.text ?? seg.text
        const hasBlockingFinding = responseSignalsHighRisk || segFindings.some(
          item => item.action === 'block' || HIGH_RISK_RAW_BLOCK_TYPES.has(item.entity_type),
        )
        if (sanitized !== original || hasBlockingFinding) {
          return denyDecision('가려지지 않은 개인정보 또는 비밀값이 요청에 남아 있어 전송을 차단했습니다.')
        }
      }
    }

    for (const seg of unverified) {
      runtime.ledger.recordSanitized(sessionKey, policyDigest, seg.text)
    }
    if (stage === 'pre-projection') {
      this.verifiedPreProjection.set(options, { policyDigest, engineGeneration })
    }
    return { kind: 'allow' }
  }

  /**
   * Wrap `llm/stream` as a fail-closed pre-projection gate.
   * @param runtime - Host privacy-shield runtime facade.
   * @param options - outbound model request options before runtime projections.
   * @param next - downstream `llm/stream` continuation.
   * @returns chunk generator yielding terminal error/aborted finish or delegated chunks.
   */
  async *wrapStream(
    runtime: PrivacyGuardRuntime,
    options: GenerateOptions,
    next: () => AsyncIterable<StreamChunk>,
  ): AsyncGenerator<StreamChunk> {
    if (options.signal?.aborted) {
      yield {
        type: 'finish',
        reason: { kind: 'aborted', failure: { code: 'ABORTED', message: '요청이 취소되었습니다.' } },
      }
      return
    }
    const decision = await this.verify(runtime, options, 'pre-projection')
    if (options.signal?.aborted) {
      yield {
        type: 'finish',
        reason: { kind: 'aborted', failure: { code: 'ABORTED', message: '요청이 취소되었습니다.' } },
      }
      return
    }
    if (decision.kind === 'deny') {
      yield {
        type: 'finish',
        reason: { kind: 'error', failure: decision.failure },
      }
      return
    }
    yield* next()
  }
}

/**
 * Prevent `dsh-llm-retry` (both `normal` and `always` policies) from retrying `PRIVACY_BLOCKED`.
 * @param payload - failed request payload from `agent/request-error`.
 * @param next - downstream retry continuation.
 * @returns `undefined` (terminal stop) for `PRIVACY_BLOCKED`, otherwise delegates to `next()`.
 */
export function handleRequestError(
  payload: { readonly failure: Readonly<LlmFailure> },
  next: () => Promise<RequestErrorAction>,
): Promise<RequestErrorAction> {
  if (payload.failure.code === PRIVACY_BLOCKED_CODE) {
    return Promise.resolve(undefined)
  }
  return next()
}

function denyDecision(message: string): LlmDispatchGuardDecision {
  return {
    kind: 'deny',
    failure: {
      code: PRIVACY_BLOCKED_CODE,
      message,
    },
  }
}
