/**
 * Tool execution privacy boundaries:
 * - `tools/post-execute` sanitizes tool `content`, `additionalContexts`, and checks `value`
 *   replacements fail-closed without ever mixing `content` and `value`.
 * - `tools/pre-execute` guards outbound web tools (`web_search`, `web_fetch`) against high-risk leaks.
 * @module @morancode/privacy-shield/guard/post-execute
 */

import { randomUUID } from 'node:crypto'
import type { ContentBlock, UserMessage } from '@deepseek-ai/dsh-llm'
import type { PostToolDecision, PreToolDecision, ToolExecution, ToolExecutionResult } from '@deepseek-ai/dsh-tools'
import { extractInspectSegmentsFromBlocks, rewriteContentBlocks } from './content.ts'
import { containsHighRiskCategory } from './ledger.ts'
import type { PrivacyGuardRuntime } from './runtime-face.ts'

const EXTERNAL_WEB_TOOLS: ReadonlySet<string> = new Set(['web_search', 'web_fetch'])
const BLOCKED_FEEDBACK_TEXT = '개인정보 보호 검사를 통과하지 못해 도구 결과를 가렸습니다(fail-closed).'

function blockDecision(message = BLOCKED_FEEDBACK_TEXT): PostToolDecision {
  return {
    kind: 'block',
    feedback: [{ type: 'text', text: message }],
    info: { name: 'PrivacyShieldError', code: 'PRIVACY_BLOCKED' },
  }
}

async function sanitizeBlocksForTool(
  runtime: PrivacyGuardRuntime,
  sessionId: string,
  blocks: readonly ContentBlock[],
  signal: AbortSignal,
): Promise<{ readonly blocked: true } | { readonly blocked: false; readonly changed: boolean; readonly content: ContentBlock[] }> {
  const policyDigest = runtime.getPolicyDigest()
  const segments = extractInspectSegmentsFromBlocks(blocks, 't', 'tool')
  if (segments.length === 0) {
    return { blocked: false, changed: false, content: [...blocks] }
  }

  let response
  try {
    response = await runtime.inspectText({
      request_id: `tool-${randomUUID()}`,
      profile: 'moran-desktop',
      direction: 'output',
      mode: 'server_only',
      scope: { tenant_id: 'local', user_id: 'tool', session_id: sessionId },
      segments,
      offset_unit: 'utf16',
      require_ner: runtime.requireNer,
    }, { priority: 'tool', signal })
  } catch {
    return { blocked: true }
  }

  if (response.decision === 'block') {
    return { blocked: true }
  }

  const origMap = new Map(segments.map(s => [s.id, s.text]))
  const sanMap = new Map(response.segments.map(s => [s.id, s.text]))
  for (const seg of segments) {
    if (!sanMap.has(seg.id)) return { blocked: true }
  }
  const perBlock = new Map<number, string>()
  let perBlockChanged = false
  let joinedChanged = false
  let joinedSan = ''

  for (const seg of segments) {
    const before = origMap.get(seg.id) ?? seg.text
    const after = sanMap.get(seg.id) ?? before
    if (after !== before) {
      if (seg.id === 't.joined') {
        joinedChanged = true
        joinedSan = after
      } else if (seg.id.startsWith('t.b')) {
        const idx = Number.parseInt(seg.id.slice(3), 10)
        if (Number.isInteger(idx)) {
          perBlock.set(idx, after)
          perBlockChanged = true
        }
      } else if (seg.id.startsWith('t.f')) {
        return { blocked: true }
      }
    }
  }

  let useJoined = origMap.has('t.joined') && joinedChanged && !perBlockChanged
  let content = (perBlockChanged || useJoined)
    ? rewriteContentBlocks(blocks, perBlock, useJoined ? joinedSan : undefined)
    : [...blocks]

  // Re-inspect reconstructed multi-block text when individual blocks changed so split PII cannot survive.
  if (origMap.has('t.joined') && perBlockChanged) {
    const reconstructed = content
      .filter((block): block is Extract<ContentBlock, { type: 'text' }> => block.type === 'text')
      .map(block => block.text)
      .join('')
    let verify
    try {
      verify = await runtime.inspectText({
        request_id: `tool-joined-${randomUUID()}`,
        profile: 'moran-desktop',
        direction: 'output',
        mode: 'server_only',
        scope: { tenant_id: 'local', user_id: 'tool', session_id: sessionId },
        segments: [{ id: 't.joined', role: 'tool', text: reconstructed }],
        offset_unit: 'utf16',
        require_ner: runtime.requireNer,
      }, { priority: 'tool', signal })
    } catch {
      return { blocked: true }
    }
    const verifiedSeg = verify.segments.find(seg => seg.id === 't.joined')
    if (verify.decision === 'block' || verifiedSeg === undefined) {
      return { blocked: true }
    }
    if (verifiedSeg.text !== reconstructed) {
      useJoined = true
      content = rewriteContentBlocks(blocks, perBlock, verifiedSeg.text)
    }
  }

  for (const seg of extractInspectSegmentsFromBlocks(content, 't', 'tool')) {
    runtime.ledger.recordSanitized(sessionId, policyDigest, seg.text)
  }
  return {
    blocked: false,
    changed: perBlockChanged || useJoined,
    content,
  }
}

async function sanitizeAdditionalContexts(
  runtime: PrivacyGuardRuntime,
  sessionId: string,
  contexts: readonly UserMessage[] | undefined,
  signal: AbortSignal,
): Promise<
  | { readonly blocked: true }
  | { readonly blocked: false; readonly changed: boolean; readonly contexts: UserMessage[] | undefined }
> {
  if (contexts === undefined || contexts.length === 0) {
    return { blocked: false, changed: false, contexts: undefined }
  }
  const out: UserMessage[] = []
  let anyChanged = false
  for (const ctxMsg of contexts) {
    const res = await sanitizeBlocksForTool(runtime, sessionId, ctxMsg.content, signal)
    if (res.blocked) return { blocked: true }
    if (res.changed) {
      out.push({ ...ctxMsg, content: res.content })
      anyChanged = true
    } else {
      out.push(ctxMsg)
    }
  }
  return { blocked: false, changed: anyChanged, contexts: out }
}

/**
 * `tools/post-execute` `{ prepend: true }` waterfall handler enforcing fail-closed output sanitization.
 * Never returns both `content` and `value` on an `accept` decision.
 * @param runtime - Host privacy-shield capabilities.
 * @param exec - completed tool execution.
 * @param result - normalized dispatch result.
 * @param next - downstream post-execute continuation.
 * @returns sanitized accept decision or fail-closed block decision.
 */
export async function handlePostExecute(
  runtime: PrivacyGuardRuntime,
  exec: ToolExecution,
  result: Readonly<ToolExecutionResult>,
  next: () => Promise<PostToolDecision>,
): Promise<PostToolDecision> {
  const decision = await next()
  if (!runtime.getSettings().enabled) return decision
  const sessionId = exec.agent?.id ?? '__global__'

  // Check inherited result.additionalContexts for leaks (cannot be replaced in-place by PostToolDecision).
  if (result.additionalContexts !== undefined && result.additionalContexts.length > 0) {
    const inherited = await sanitizeAdditionalContexts(runtime, sessionId, result.additionalContexts, exec.signal)
    if (inherited.blocked || inherited.changed) {
      return blockDecision('도구 부가 문맥에서 민감 정보가 감지되어 결과를 차단했습니다(fail-closed).')
    }
  }

  const decContexts = await sanitizeAdditionalContexts(runtime, sessionId, decision.additionalContexts, exec.signal)
  if (decContexts.blocked) {
    return blockDecision('도구 부가 문맥 검사에 실패해 결과를 차단했습니다(fail-closed).')
  }

  if (decision.kind === 'block') {
    const feedback = await sanitizeBlocksForTool(runtime, sessionId, decision.feedback, exec.signal)
    if (feedback.blocked) {
      return {
        kind: 'block',
        feedback: [{ type: 'text', text: BLOCKED_FEEDBACK_TEXT }],
        ...(decision.info === undefined ? {} : { info: decision.info }),
      }
    }
    return {
      kind: 'block',
      feedback: feedback.content,
      ...(decision.info === undefined ? {} : { info: decision.info }),
      ...(decContexts.contexts === undefined ? {} : { additionalContexts: decContexts.contexts }),
    }
  }

  // `accept` with structured `value`: never mix `content` and `value`.
  if (Object.hasOwn(decision, 'value') && decision.value !== undefined) {
    let serialized: string
    try {
      serialized = JSON.stringify(decision.value)
    } catch {
      return blockDecision()
    }
    if (serialized !== '') {
      let check
      try {
        check = await runtime.inspectText({
          request_id: `toolval-${randomUUID()}`,
          profile: 'moran-desktop',
          direction: 'output',
          mode: 'server_only',
          scope: { tenant_id: 'local', user_id: 'tool', session_id: sessionId },
          segments: [{ id: 'v0', role: 'tool', text: serialized }],
          offset_unit: 'utf16',
          require_ner: runtime.requireNer,
        }, { priority: 'tool', signal: exec.signal })
      } catch {
        return blockDecision()
      }
      const after = check.segments[0]?.text ?? serialized
      if (check.decision === 'block' || after !== serialized) {
        return blockDecision('도구 구조화 출력에 민감 정보가 감지되어 결과를 차단했습니다(fail-closed).')
      }
    }
    return {
      kind: 'accept',
      value: decision.value,
      ...(decContexts.contexts === undefined ? {} : { additionalContexts: decContexts.contexts }),
    }
  }

  const baseContent = decision.content ?? result.content
  const sanitized = await sanitizeBlocksForTool(runtime, sessionId, baseContent, exec.signal)
  if (sanitized.blocked) {
    return blockDecision()
  }
  if (!sanitized.changed && !decContexts.changed && decision.content === undefined) {
    return decision
  }
  return {
    kind: 'accept',
    content: sanitized.content,
    ...(decContexts.contexts === undefined ? {} : { additionalContexts: decContexts.contexts }),
  }
}

function collectArgStrings(value: unknown, out: string[], seen: Set<object>, depth: number): void {
  if (depth > 24 || value === null || value === undefined) return
  if (typeof value === 'string') {
    if (value !== '') out.push(value)
    return
  }
  if (typeof value !== 'object' || seen.has(value)) return
  seen.add(value)
  if (Array.isArray(value)) {
    for (const item of value) collectArgStrings(item, out, seen, depth + 1)
    return
  }
  for (const nested of Object.values(value as Record<string, unknown>)) {
    collectArgStrings(nested, out, seen, depth + 1)
  }
}

/**
 * `tools/pre-execute` guard inspecting outbound web tool arguments (`web_search`, `web_fetch`).
 * @param runtime - Host privacy-shield capabilities.
 * @param exec - pending tool execution.
 * @param next - downstream pre-execute continuation.
 * @returns original decision, deny (strict/error), or ask (standard high-risk).
 */
export async function handlePreExecuteExternal(
  runtime: PrivacyGuardRuntime,
  exec: ToolExecution,
  next: () => Promise<PreToolDecision>,
): Promise<PreToolDecision> {
  const settings = runtime.getSettings()
  if (!settings.enabled || !EXTERNAL_WEB_TOOLS.has(exec.name)) {
    return await next()
  }
  const argStrings: string[] = []
  collectArgStrings(exec.arguments, argStrings, new Set(), 0)
  if (argStrings.length === 0) {
    return await next()
  }
  const segments = argStrings.map((text, idx) => ({ id: `w${String(idx)}`, role: 'user', text }))
  let check
  try {
    check = await runtime.inspectText({
      request_id: `web-${randomUUID()}`,
      profile: 'moran-desktop',
      direction: 'input',
      mode: 'server_only',
      scope: { tenant_id: 'local', user_id: 'tool', session_id: exec.agent?.id ?? '__global__' },
      segments,
      offset_unit: 'utf16',
      include_findings: true,
      require_ner: runtime.requireNer,
    }, { priority: 'gate', signal: exec.signal })
  } catch {
    return {
      kind: 'deny',
      reason: '개인정보 보호 엔진을 사용할 수 없어 외부 웹 도구 호출을 차단했습니다(fail-closed).',
      info: { name: 'PrivacyShieldError', code: 'PRIVACY_BLOCKED' },
    }
  }
  const highRisk = check.decision === 'block'
    || check.raw_send_blocked
    || containsHighRiskCategory(check.findings_summary, check.findings)
  if (highRisk) {
    if (settings.preset === 'strict') {
      return {
        kind: 'deny',
        reason: `외부 도구("${exec.name}") 인자에 고위험 개인정보·비밀값이 감지되어 엄격 모드에서 차단했습니다.`,
        info: { name: 'PrivacyShieldError', code: 'PRIVACY_BLOCKED' },
      }
    }
    return {
      kind: 'ask',
      reason: `외부 도구("${exec.name}") 인자에 고위험 개인정보·비밀값이 감지되었습니다. 전송을 승인하시겠습니까?`,
    }
  }
  return await next()
}
