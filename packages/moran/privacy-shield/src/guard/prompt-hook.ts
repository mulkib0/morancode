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
  validateSegmentFindingsCoverage,
} from './content.ts'
import { HIGH_RISK_RAW_BLOCK_TYPES, containsHighRiskCategory, hmacDigest } from './ledger.ts'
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
    if (typeof seg.id === 'string' && typeof seg.text === 'string') {
      map.set(seg.id, seg.text)
    }
  }
  return map
}

function findingRiskRank(finding: PrivacyWireFinding): number {
  if (finding.action === 'block') return 5
  if (HIGH_RISK_RAW_BLOCK_TYPES.has(finding.entity_type)) return 4
  if (finding.action === 'redact') return 3
  if (finding.action === 'allow') return 1
  return 2
}

/**
 * Project every per-block finding (`p.b*`) and joined finding (`p.joined`) onto
 * canonical `rawJoined` UTF-16 coordinates and merge overlapping spans, keeping
 * the highest-risk entity/action whenever spans overlap.
 */
function mergeMultiBlockFindings(
  blocks: readonly ContentBlock[],
  rawJoinedLength: number,
  findings: readonly PrivacyWireFinding[],
): PrivacyWireFinding[] {
  const blockStartBySegId = new Map<string, number>()
  let offset = 0
  for (let i = 0; i < blocks.length; i++) {
    const block = blocks[i]
    if (block?.type === 'text' && block.text !== '') {
      blockStartBySegId.set(`p.b${String(i)}`, offset)
      offset += block.text.length
    }
  }

  const projected: PrivacyWireFinding[] = []
  for (const item of findings) {
    let base = 0
    if (item.segment_id === 'p.joined') {
      base = 0
    } else {
      const startOffset = blockStartBySegId.get(item.segment_id)
      if (startOffset === undefined) continue
      base = startOffset
    }
    const start = Math.max(0, Math.min(base + item.start, rawJoinedLength))
    const end = Math.max(start, Math.min(base + item.end, rawJoinedLength))
    if (end <= start) continue
    projected.push({
      ...item,
      segment_id: 'p.joined',
      start,
      end,
    })
  }

  projected.sort((a, b) =>
    a.start - b.start
    || b.end - a.end
    || findingRiskRank(b) - findingRiskRank(a),
  )

  const merged: PrivacyWireFinding[] = []
  for (const item of projected) {
    const prev = merged.at(-1)
    if (prev === undefined || item.start >= prev.end) {
      merged.push(item)
      continue
    }
    const prevRank = findingRiskRank(prev)
    const itemRank = findingRiskRank(item)
    const winner = itemRank > prevRank ? item : prev
    merged[merged.length - 1] = {
      ...winner,
      segment_id: 'p.joined',
      start: prev.start,
      end: Math.max(prev.end, item.end),
      confidence: Math.max(prev.confidence, item.confidence),
    }
  }
  return merged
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
  const perBlockContent = perBlockChanged
    ? rewriteContentBlocks(input.content, perBlockText)
    : [...input.content]
  const useJoinedOverride = hasJoinedSegment && (perBlockChanged || joinedChanged)
  const mergedSummary: Record<string, number> = { ...response.findings_summary }
  let mergedWarnTypes: readonly string[] = response.warn_types
  let mergedRawBlocked = response.raw_send_blocked
  let mergedFindings: readonly PrivacyWireFinding[] = response.findings ?? []

  // For multi-block prompts, project every per-block and joined span onto rawJoined UTF-16
  // coordinates and take their risk-prioritized interval union, then verify fail-closed.
  if (useJoinedOverride) {
    const rawFindings = response.findings ?? []
    const checkIds = [
      ...(joinedChanged ? ['p.joined'] : []),
      ...[...perBlockText.keys()].map(idx => `p.b${String(idx)}`),
    ]
    const incompleteCoverage = checkIds.some((segId) => {
      const segOrig = originalById.get(segId)
      const segSan = sanitizedById.get(segId)
      if (segOrig === undefined || segSan === undefined) return true
      const segF = rawFindings.filter(item => item.segment_id === segId)
      return !validateSegmentFindingsCoverage(segOrig, segSan, segF)
    })
    if (incompleteCoverage) {
      notifyLiteracyWithheld(runtime.ctx, input.session, rawJoined, '')
      return {
        kind: 'refuse',
        reason: 'privacy-shield/engine-unavailable',
        message: '다중 블록 탐지 위치 정보가 불완전하여 전송이 차단되었습니다(fail-closed).',
      }
    }
    const unionFindings = mergeMultiBlockFindings(input.content, rawJoined.length, rawFindings)
    const engineJoined = sanitizedById.get('p.joined') ?? rawJoined
    const unionMasked = unionFindings.length > 0
      ? applySelectiveMask(rawJoined, unionFindings, new Set(), engineJoined)
      : engineJoined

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
        segments: [{ id: 'p.joined', role: input.role, text: unionMasked }],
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
    if (verifySeg.text !== unionMasked) {
      // Unexpected residual hit survived union masking: adopt verified masked text and fail-closed on raw/exclusions.
      sanitizedJoined = verifySeg.text
      sanitizedById.set('p.joined', verifySeg.text)
      mergedRawBlocked = true
      mergedFindings = []
    } else {
      sanitizedJoined = unionMasked
      sanitizedById.set('p.joined', unionMasked)
      mergedFindings = unionFindings
    }
  }

  const rewrittenContent = useJoinedOverride
    ? rewriteContentBlocks(input.content, perBlockText, sanitizedJoined)
    : perBlockContent

  if (perBlockChanged || useJoinedOverride) {
    sanitizedJoined = rawJoinedText(rewrittenContent)
  }

  const changed = perBlockChanged || useJoinedOverride
  const hasHighRisk = containsHighRiskCategory(mergedSummary, mergedFindings)
    || containsHighRiskCategory(response.findings_summary, response.findings)
    || mergedFindings.some(finding => finding.action === 'block')
    || response.findings?.some(finding => finding.action === 'block') === true
  if (!changed) {
    if (hasHighRisk || mergedRawBlocked) {
      notifyLiteracyWithheld(runtime.ctx, input.session, rawJoined, '')
      return {
        kind: 'refuse',
        reason: 'privacy-shield/blocked',
        message: '고위험 항목이 감지되었으나 가림 처리가 완료되지 않아 전송이 차단되었습니다(fail-closed).',
      }
    }
    for (const seg of segments) {
      runtime.ledger.recordSanitized(sessionId, postPolicyDigest, seg.text)
    }
    recordImageApprovals(runtime, sessionId, postPolicyDigest, input.content)
    return { kind: 'allow', content: input.content }
  }


  const allowRawSend = settings.preset !== 'strict'
    && settings.allowRawSendLowRisk
    && !mergedRawBlocked
    && !hasHighRisk

  const isSubagentSession = input.session.header.origin === 'subagent'
  const isUserInteractiveSource = !isSubagentSession
    && (input.source.kind === 'user' || input.source.kind === 'retry')
  const reviewFindings = useJoinedOverride
    ? mergedFindings.filter(finding => finding.segment_id === 'p.joined')
    : mergedFindings

  if (runtime.interactiveReview && (runtime.interactiveReviewForced === true || isUserInteractiveSource)) {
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
      findings: reviewFindings,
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
      if (settings.preset === 'strict' || !settings.allowRawSendLowRisk) {
        notifyLiteracyWithheld(runtime.ctx, input.session, rawJoined, '')
        return {
          kind: 'refuse',
          reason: 'privacy-shield/blocked',
          message: '현재 보호 정책에서는 개별 항목 가림 제외가 허용되지 않습니다.',
        }
      }
      const globalExcluded = new Set(resolution.excludeFindingIndices)
      const allFindings = resolution.review.findings
      const recheckSegments: PrivacySegment[] = []
      const selectivePerBlock = new Map<number, string>()
      let selectiveJoined: string | undefined

      const targetIds = useJoinedOverride
        ? ['p.joined']
        : segments.filter(seg => seg.id.startsWith('p.b')).map(seg => seg.id)

      for (const segId of targetIds) {
        const segOriginal = originalById.get(segId) ?? ''
        const segSanitized = sanitizedById.get(segId)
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
        const masked = applySelectiveMask(segOriginal, segFindings, localExcluded, segSanitized)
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
      const recheckById = mapSegmentTexts(recheck.segments)
      for (const seg of recheckSegments) {
        if (!recheckById.has(seg.id)) {
          notifyLiteracyWithheld(runtime.ctx, input.session, rawJoined, '')
          return {
            kind: 'refuse',
            reason: 'privacy-shield/engine-unavailable',
            message: '선택적 가림 재검사 응답이 불완전하여 전송이 차단되었습니다(fail-closed).',
          }
        }
      }
      if (recheck.decision === 'block' || containsHighRiskCategory(recheck.findings_summary, recheck.findings)
        || recheck.findings?.some(finding => finding.action === 'block')) {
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
