/**
 * Input-boundary protection shared by `SessionController.registerPromptTransform`
 * (pre-inbox, preserving staged file receipts) and `agent/pre-step` (`{ prepend: true }`,
 * guarding direct `agent.followup()` / `agent.steer()` inputs).
 * @module @morancode/privacy-shield/guard/prompt-hook
 */

import { randomUUID } from 'node:crypto'
import type { PreStepDecision } from '@deepseek-ai/dsh-agent'
import type { PromptTransformDecision, PromptTransformRequest } from '@deepseek-ai/dsh-api-session-controller'
import type { ContentBlock, MessageSource, UserMessage } from '@deepseek-ai/dsh-llm'
import type { Session } from '@deepseek-ai/dsh-session'
import type { PrivacySegment, PrivacyWireFinding } from '../types.ts'
import {
  applySelectiveMask,
  attachmentDigestOfBlocks,
  extractInspectSegmentsFromBlocks,
  rewriteContentBlocks,
  singleImageDigest,
} from './content.ts'
import { containsHighRiskCategory, hmacDigest } from './ledger.ts'
import { notifyLiteracyWithheld } from './literacy-bridge.ts'
import type { PrivacyGuardRuntime } from './runtime-face.ts'

/** Payload accepted by {@link protectPromptContent}. */
export interface ProtectBlocksInput {
  readonly session: Session
  readonly source: MessageSource
  readonly role: string
  readonly content: readonly ContentBlock[]
  readonly requestId?: string
  readonly messageId?: string
  readonly signal?: AbortSignal
}

function freezeValue<T>(value: T, seen = new Set<object>()): T {
  if (value === null || typeof value !== 'object') return value
  if (seen.has(value)) return value
  seen.add(value)
  if (Array.isArray(value)) {
    for (const item of value) freezeValue(item, seen)
  } else {
    for (const nested of Object.values(value as Record<string, unknown>)) {
      freezeValue(nested, seen)
    }
  }
  return Object.freeze(value)
}

function freezeUserMessage(message: UserMessage): UserMessage {
  return freezeValue({ ...message, content: [...message.content] })
}

function rawJoinedText(blocks: readonly ContentBlock[]): string {
  return blocks
    .filter((block): block is Extract<ContentBlock, { type: 'text' }> => block.type === 'text')
    .map(block => block.text)
    .join('')
}

function ownerIdOfSource(source: MessageSource): string {
  if ('principal' in source) {
    return source.principal.kind
  }
  return 'owner'
}

function mapSegmentTexts(segments: readonly PrivacySegment[]): Map<string, string> {
  const map = new Map<string, string>()
  for (const seg of segments) {
    map.set(seg.id, seg.text)
  }
  return map
}

function recordImageApprovals(
  runtime: PrivacyGuardRuntime,
  sessionId: string,
  policyDigest: string,
  blocks: readonly ContentBlock[],
): void {
  if (runtime.getSettings().preset === 'strict') return
  for (const block of blocks) {
    if (block.type === 'image' && block.offloaded !== true) {
      runtime.ledger.recordApprovedAttachment(
        sessionId,
        policyDigest,
        singleImageDigest(runtime.ledger.secretKey, block),
      )
    }
  }
}

/**
 * Inspect and sanitize one prompt's content blocks fail-closed before inbox insertion.
 * @param runtime - Host privacy-shield capabilities.
 * @param input - session, source, content blocks, and cancellation signal.
 * @returns allow (possibly rewritten) or refuse decision.
 */
export async function protectPromptContent(
  runtime: PrivacyGuardRuntime,
  input: ProtectBlocksInput,
): Promise<PromptTransformDecision> {
  const settings = runtime.getSettings()
  if (!settings.enabled) {
    return { kind: 'allow', content: input.content }
  }

  const sessionId = input.session.id
  const policyDigest = runtime.getPolicyDigest()
  const rawJoined = rawJoinedText(input.content)
  const segments = extractInspectSegmentsFromBlocks(input.content, 'p', input.role)
  if (segments.length === 0) {
    recordImageApprovals(runtime, sessionId, policyDigest, input.content)
    return { kind: 'allow', content: input.content }
  }

  const effectiveRequestId = input.requestId
    ?? ('rpcId' in input.source && typeof input.source.rpcId === 'string' ? input.source.rpcId : undefined)
  const approvalScopeIds = [
    ...(effectiveRequestId === undefined ? [] : [`req:${effectiveRequestId}`]),
    ...(input.messageId === undefined ? [] : [`msg:${input.messageId}`]),
  ]
  const recordRawScopes = (text: string): void => {
    if (approvalScopeIds.length === 0) {
      runtime.ledger.recordApprovedRaw(sessionId, postPolicyDigest, text)
      return
    }
    for (const scopeId of approvalScopeIds) {
      runtime.ledger.recordApprovedRaw(sessionId, postPolicyDigest, text, scopeId)
    }
  }
  const allAlreadyVerified = segments.every(seg =>
    runtime.ledger.isSanitized(sessionId, policyDigest, seg.text)
    || runtime.ledger.isApprovedRawForAnyScope(sessionId, policyDigest, seg.text, approvalScopeIds),
  )
  if (allAlreadyVerified) {
    recordImageApprovals(runtime, sessionId, policyDigest, input.content)
    return { kind: 'allow', content: input.content }
  }

  const originalById = mapSegmentTexts(segments)
  let response
  try {
    response = await runtime.inspectText({
      request_id: `prompt-${randomUUID()}`,
      profile: 'moran-desktop',
      direction: 'input',
      mode: 'server_only',
      scope: {
        tenant_id: 'local',
        user_id: ownerIdOfSource(input.source),
        session_id: sessionId,
      },
      segments,
      offset_unit: 'utf16',
      include_findings: true,
      require_ner: runtime.requireNer,
    }, {
      priority: 'gate',
      ...(input.signal === undefined ? {} : { signal: input.signal }),
    })
  } catch {
    notifyLiteracyWithheld(runtime.ctx, input.session, rawJoined, '')
    return {
      kind: 'refuse',
      reason: 'privacy-shield/engine-unavailable',
      message: '개인정보 보호 엔진이 준비되지 않아 전송이 차단되었습니다(fail-closed).',
    }
  }

  if (response.decision === 'block') {
    notifyLiteracyWithheld(runtime.ctx, input.session, rawJoined, '')
    return {
      kind: 'refuse',
      reason: 'privacy-shield/blocked',
      message: '민감 정보 차단 정책에 따라 이 입력을 보낼 수 없습니다.',
    }
  }

  const sanitizedById = mapSegmentTexts(response.segments)
  for (const seg of segments) {
    if (!sanitizedById.has(seg.id)) {
      notifyLiteracyWithheld(runtime.ctx, input.session, rawJoined, '')
      return {
        kind: 'refuse',
        reason: 'privacy-shield/engine-unavailable',
        message: '개인정보 보호 엔진 응답이 불완전하여 전송이 차단되었습니다(fail-closed).',
      }
    }
  }
  const postPolicyDigest = runtime.getPolicyDigest()
  const perBlockText = new Map<number, string>()
  let perBlockChanged = false
  let fileFlagged = false
  let joinedChanged = false
  let sanitizedJoined = rawJoined

  for (const seg of segments) {
    const before = originalById.get(seg.id) ?? seg.text
    const after = sanitizedById.get(seg.id) ?? before
    if (after !== before) {
      if (seg.id.startsWith('p.f')) {
        fileFlagged = true
      } else if (seg.id === 'p.joined') {
        joinedChanged = true
        sanitizedJoined = after
      } else if (seg.id.startsWith('p.b')) {
        const idx = Number.parseInt(seg.id.slice(3), 10)
        if (Number.isInteger(idx)) {
          perBlockText.set(idx, after)
          perBlockChanged = true
        }
      }
    }
  }

  // Filenames embedded in durable FileAttachmentRef cannot be mutated in-place; fail closed.
  if (fileFlagged) {
    notifyLiteracyWithheld(runtime.ctx, input.session, rawJoined, '')
    return {
      kind: 'refuse',
      reason: 'privacy-shield/blocked',
      message: '첨부 파일 이름에 개인정보가 감지되어 전송이 차단되었습니다. 파일 이름을 변경한 뒤 다시 첨부해 주세요.',
    }
  }

  const hasJoinedSegment = originalById.has('p.joined')
  const mergedSummary: Record<string, number> = { ...response.findings_summary }
  let mergedWarnTypes: readonly string[] = response.warn_types
  let mergedRawBlocked = response.raw_send_blocked
  let useJoinedOverride = hasJoinedSegment && joinedChanged && !perBlockChanged

  if (hasJoinedSegment && perBlockChanged) {
    const perBlockContent = rewriteContentBlocks(input.content, perBlockText)
    const reconstructedJoined = rawJoinedText(perBlockContent)
    let verifyPass
    try {
      verifyPass = await runtime.inspectText({
        request_id: `prompt-joined-${randomUUID()}`,
        profile: 'moran-desktop',
        direction: 'input',
        mode: 'server_only',
        scope: {
          tenant_id: 'local',
          user_id: ownerIdOfSource(input.source),
          session_id: sessionId,
        },
        segments: [{ id: 'p.joined', role: input.role, text: reconstructedJoined }],
        offset_unit: 'utf16',
        include_findings: true,
        require_ner: runtime.requireNer,
      }, {
        priority: 'gate',
        ...(input.signal === undefined ? {} : { signal: input.signal }),
      })
    } catch {
      notifyLiteracyWithheld(runtime.ctx, input.session, rawJoined, '')
      return {
        kind: 'refuse',
        reason: 'privacy-shield/engine-unavailable',
        message: '다중 블록 개인정보 재검사에 실패해 전송이 차단되었습니다(fail-closed).',
      }
    }
    const verifySeg = verifyPass.segments.find(seg => seg.id === 'p.joined')
    if (verifySeg === undefined) {
      notifyLiteracyWithheld(runtime.ctx, input.session, rawJoined, '')
      return {
        kind: 'refuse',
        reason: 'privacy-shield/engine-unavailable',
        message: '다중 블록 개인정보 재검사 응답이 불완전하여 전송이 차단되었습니다(fail-closed).',
      }
    }
    if (verifyPass.decision === 'block') {
      notifyLiteracyWithheld(runtime.ctx, input.session, rawJoined, '')
      return {
        kind: 'refuse',
        reason: 'privacy-shield/blocked',
        message: '민감 정보 차단 정책에 따라 이 입력을 보낼 수 없습니다.',
      }
    }
    for (const [code, count] of Object.entries(verifyPass.findings_summary)) {
      mergedSummary[code] = Math.max(mergedSummary[code] ?? 0, count)
    }
    mergedWarnTypes = [...new Set([...mergedWarnTypes, ...verifyPass.warn_types])]
    mergedRawBlocked = mergedRawBlocked || verifyPass.raw_send_blocked
    if (verifySeg.text !== reconstructedJoined) {
      useJoinedOverride = true
      sanitizedJoined = verifySeg.text
      mergedRawBlocked = true
    }
  }

  const rewrittenContent = (perBlockChanged || useJoinedOverride)
    ? rewriteContentBlocks(input.content, perBlockText, useJoinedOverride ? sanitizedJoined : undefined)
    : [...input.content]

  if (perBlockChanged || useJoinedOverride) {
    sanitizedJoined = rawJoinedText(rewrittenContent)
  }

  const changed = perBlockChanged || useJoinedOverride
  if (!changed) {
    for (const seg of segments) {
      runtime.ledger.recordSanitized(sessionId, postPolicyDigest, seg.text)
    }
    recordImageApprovals(runtime, sessionId, postPolicyDigest, input.content)
    return { kind: 'allow', content: input.content }
  }

  const hasHighRisk = containsHighRiskCategory(mergedSummary, response.findings)
  const allowRawSend = settings.preset !== 'strict'
    && settings.allowRawSendLowRisk
    && !mergedRawBlocked
    && !hasHighRisk

  if (runtime.interactiveReview) {
    const attachmentDigest = attachmentDigestOfBlocks(runtime.ledger.secretKey, input.content)
    const { wait } = runtime.reviews.create({
      sessionId,
      ownerId: ownerIdOfSource(input.source),
      ...(effectiveRequestId === undefined ? {} : { requestId: effectiveRequestId }),
      originalText: rawJoined,
      sanitizedText: sanitizedJoined,
      attachmentDigest,
      policyDigest: postPolicyDigest,
      engineGeneration: runtime.getEngineGeneration(),
      findingsSummary: mergedSummary,
      warnTypes: mergedWarnTypes,
      rawSendBlocked: mergedRawBlocked || hasHighRisk,
      allowRawSend,
      sanitizedSegments: response.segments,
      findings: response.findings ?? [],
    })
    const resolution = await wait(input.signal)
    if (resolution.kind === 'edit') {
      notifyLiteracyWithheld(runtime.ctx, input.session, rawJoined, sanitizedJoined)
      return {
        kind: 'refuse',
        reason: 'privacy-shield/edit-requested',
        message: '수정을 위해 전송을 보류했습니다. 첨부파일은 그대로 유지됩니다.',
      }
    }
    if (resolution.kind === 'send-raw') {
      // Double-check invariants immediately before recording raw approval.
      if (!allowRawSend || !resolution.review.allowRawSend) {
        notifyLiteracyWithheld(runtime.ctx, input.session, rawJoined, '')
        return {
          kind: 'refuse',
          reason: 'privacy-shield/blocked',
          message: '고위험 항목 또는 엄격 모드에서는 원문 전송이 허용되지 않습니다.',
        }
      }
      for (const seg of segments) {
        recordRawScopes(seg.text)
      }
      if (hasJoinedSegment) {
        recordRawScopes(rawJoined)
      }
      recordImageApprovals(runtime, sessionId, postPolicyDigest, input.content)
      return { kind: 'allow', content: input.content }
    }
    if (resolution.excludeFindingIndices.length > 0) {
      const globalExcluded = new Set(resolution.excludeFindingIndices)
      const allFindings = response.findings ?? []
      const recheckSegments: PrivacySegment[] = []
      const selectivePerBlock = new Map<number, string>()
      let selectiveJoined: string | undefined

      const targetIds = useJoinedOverride
        ? ['p.joined']
        : segments.filter(seg => seg.id.startsWith('p.b')).map(seg => seg.id)

      for (const segId of targetIds) {
        const segOriginal = originalById.get(segId) ?? ''
        const segFindings: PrivacyWireFinding[] = []
        const localExcluded = new Set<number>()
        for (let globalIdx = 0; globalIdx < allFindings.length; globalIdx++) {
          const item = allFindings[globalIdx]
          if (item === undefined || item.segment_id !== segId) continue
          if (globalExcluded.has(globalIdx)) {
            localExcluded.add(segFindings.length)
          }
          segFindings.push(item)
        }
        const masked = applySelectiveMask(segOriginal, segFindings, localExcluded)
        recheckSegments.push({ id: segId, role: input.role, text: masked })
        if (segId === 'p.joined') {
          selectiveJoined = masked
        } else {
          const idx = Number.parseInt(segId.slice(3), 10)
          if (Number.isInteger(idx)) selectivePerBlock.set(idx, masked)
        }
      }

      let recheck
      try {
        recheck = await runtime.inspectText({
          request_id: `recheck-${randomUUID()}`,
          profile: 'moran-desktop',
          direction: 'input',
          mode: 'server_only',
          scope: {
            tenant_id: 'local',
            user_id: ownerIdOfSource(input.source),
            session_id: sessionId,
          },
          segments: recheckSegments,
          offset_unit: 'utf16',
          include_findings: true,
          require_ner: runtime.requireNer,
        }, {
          priority: 'gate',
          ...(input.signal === undefined ? {} : { signal: input.signal }),
        })
      } catch {
        notifyLiteracyWithheld(runtime.ctx, input.session, rawJoined, '')
        return {
          kind: 'refuse',
          reason: 'privacy-shield/engine-unavailable',
          message: '선택적 가림 재검사에 실패해 전송이 차단되었습니다(fail-closed).',
        }
      }
      if (recheck.decision === 'block' || containsHighRiskCategory(recheck.findings_summary, recheck.findings)) {
        notifyLiteracyWithheld(runtime.ctx, input.session, rawJoined, '')
        return {
          kind: 'refuse',
          reason: 'privacy-shield/blocked',
          message: '선택적 가림 후에도 고위험 항목이 남아 있어 전송할 수 없습니다.',
        }
      }
      const selectiveContent = rewriteContentBlocks(
        input.content,
        selectivePerBlock,
        useJoinedOverride ? selectiveJoined : undefined,
      )
      for (const seg of extractInspectSegmentsFromBlocks(selectiveContent, 'p', input.role)) {
        recordRawScopes(seg.text)
      }
      recordRawScopes(rawJoinedText(selectiveContent))
      recordImageApprovals(runtime, sessionId, postPolicyDigest, selectiveContent)
      return { kind: 'allow', content: selectiveContent }
    }
  }

  for (const seg of extractInspectSegmentsFromBlocks(rewrittenContent, 'p', input.role)) {
    runtime.ledger.recordSanitized(sessionId, postPolicyDigest, seg.text)
  }
  runtime.ledger.recordSanitized(sessionId, postPolicyDigest, sanitizedJoined)
  recordImageApprovals(runtime, sessionId, postPolicyDigest, rewrittenContent)
  return { kind: 'allow', content: rewrittenContent }
}

/**
 * Adapter connecting {@link protectPromptContent} to `SessionController.registerPromptTransform`.
 * @param runtime - Host privacy-shield capabilities.
 * @param request - pending prompt or queue edit transform request.
 * @returns allow/refuse transform decision.
 */
export async function handlePromptTransform(
  runtime: PrivacyGuardRuntime,
  request: PromptTransformRequest,
): Promise<PromptTransformDecision> {
  return await protectPromptContent(runtime, {
    session: request.session,
    source: request.source,
    role: 'user',
    content: request.content,
    ...(request.requestId === undefined ? {} : { requestId: request.requestId }),
    ...(request.messageId === undefined ? {} : { messageId: request.messageId }),
    ...(request.signal === undefined ? {} : { signal: request.signal }),
  })
}

/**
 * `agent/pre-step` `{ prepend: true }` waterfall handler safeguarding direct `agent.followup()` /
 * `agent.steer()` inputs while respecting downstream rejections and preserving `startsRequestSeries`.
 * @param runtime - Host privacy-shield capabilities.
 * @param payload - pre-step event payload.
 * @param next - downstream pre-step continuation.
 * @returns original rejection or sanitized enter decision.
 */
export async function handlePreStep(
  runtime: PrivacyGuardRuntime,
  payload: {
    readonly agent: { readonly session: Session }
    readonly messages: UserMessage[]
    readonly signal: AbortSignal
  },
  next: () => Promise<PreStepDecision>,
): Promise<PreStepDecision> {
  const decision = await next()
  if (decision.kind === 'reject') return decision
  if (!runtime.getSettings().enabled) return decision

  const nextMessages: UserMessage[] = []
  let anyChanged = false
  for (const message of decision.messages) {
    // `runtime-context` is recomputed after pre-step by AgentLoop; final egress gates inspect it.
    if ((message.source.kind as string) === 'runtime-context') {
      nextMessages.push(message)
      continue
    }
    const transformed = await protectPromptContent(runtime, {
      session: payload.agent.session,
      source: message.source,
      role: 'user',
      content: message.content,
      messageId: message.id,
      signal: payload.signal,
    })
    if (transformed.kind === 'refuse') {
      return { kind: 'reject' }
    }
    if (transformed.content !== undefined && transformed.content !== message.content) {
      nextMessages.push(freezeUserMessage({
        ...message,
        content: [...transformed.content],
      }))
      anyChanged = true
    } else {
      nextMessages.push(message)
    }
  }

  return anyChanged
    ? { ...decision, messages: nextMessages }
    : decision
}

/**
 * Compute an HMAC digest of one prompt's raw joined text (helper reused by tests).
 * @param runtime - Host privacy-shield runtime facade holding the ledger key.
 * @param blocks - ordered prompt content blocks.
 * @returns 64-character lowercase hex HMAC digest.
 */
export function promptTextDigest(runtime: PrivacyGuardRuntime, blocks: readonly ContentBlock[]): string {
  return hmacDigest(runtime.ledger.secretKey, 'review-original', rawJoinedText(blocks))
}
