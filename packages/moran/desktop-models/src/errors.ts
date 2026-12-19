/**
 * MoRan 게이트웨이 응답 → `LlmError` 분류와 사용자에게 보이는 안내 글.
 * 서버 오류 본문은 `{ error: { message, type, code, detail? } }`(CLI `server-contract.fixtures.json`).
 * 오류 글에는 토큰·요청 헤더를 넣지 않는다. 서버 글도 {@link redactToken}을 거친다.
 * @module @morancode/desktop-models/errors
 */

import { isContextWindowExceededError, LlmError, ProviderRequestId, QUOTA_EXCEEDED_CODE } from '@deepseek-ai/dsh-llm'
import type { BuiltinLlmFailureCode } from '@deepseek-ai/dsh-llm'
import { redactToken } from './credentials.ts'

/** 사용자에게 보이는 안내 글(한국어 우선 알파). */
export const MESSAGES = {
  signedOut: 'MoRan에 로그인해 있지 않아요. 앱에서 다시 로그인해 주세요.',
  tokenInvalid: 'MoRan 로그인이 만료됐어요. 앱에서 다시 로그인해 주세요.',
  // 연수 코드 두 줄: 서버 글이 없을 때 쓴다. 계약은 moran `docs/morancode-training-code-2026-12-11.md`.
  trainingExpired: '연수 코드로 쓸 수 있는 기간(30일)이 끝났어요.',
  trainingLimit: '이 모델의 연수 코드 한도를 다 썼어요. 다른 모델은 계속 쓸 수 있어요.',
  accountChanged: '다른 MoRan 계정으로 로그인이 바뀌었어요. 앱을 다시 시작해 주세요.',
  classroomInactive: '수업이 잠시 멈춰 있어 MoRan을 쓸 수 없어요. 선생님께 물어보세요.',
  quota: '이번 달 MoRan 사용 한도를 모두 썼어요.',
  upstreamRejected: 'AI 모델이 이 요청을 처리하지 못했어요. 계속되면 새 대화를 시작해 보세요.',
  emptySession: 'MoRan이 쓸 수 있는 모델 목록을 보내지 않았어요.',
  fixtureCall: 'fixture 모드에서는 모델을 부를 수 없어요. 화면 확인 전용이에요.',
  aborted: 'MoRan 요청을 취소했어요.',
  // 스트림 오류 세 줄: Gemini 4 Neon Medium(p3-review copy-neon-2.md).
  streamFailed: '답변을 받는 도중 MoRan 서버와의 연결이 끊겼어요. 인터넷 연결을 확인하고 다시 시도해 주세요.',
  streamClosed: 'MoRan 서버가 답변을 끝까지 보내지 않고 연결을 닫았어요. 잠시 후 다시 시도해 주세요.',
  malformed: 'MoRan 서버에서 올바르지 않은 응답을 받았어요. 다시 시도하거나 계속되면 새 대화를 시작해 보세요.',
  network: (origin: string) => `MoRan 서버(${origin})에 연결하지 못했어요. 인터넷 연결을 확인해 주세요.`,
  sessionFailed: (status: number) => `MoRan 모델 목록을 받지 못했어요(${status}).`,
  requestFailed: (status: number) => `MoRan 요청이 실패했어요(${status}).`,
} as const

/** 응답 본문의 `error` 필드. */
interface GatewayError {
  readonly message?: string
  readonly type?: string
  readonly code?: string
  readonly detail?: string
}

/**
 * 응답 본문에서 `error`를 꺼낸다. 문자열 `error`도 코드로 받는다(CLI `errorCodeOf`).
 * @param body - JSON 값.
 * @returns 읽은 필드.
 */
export function gatewayErrorOf(body: unknown): GatewayError {
  if (typeof body !== 'object' || body === null) return {}
  const raw = (body as Record<string, unknown>).error
  if (typeof raw === 'string') return { code: raw }
  if (typeof raw !== 'object' || raw === null) return {}
  const error = raw as Record<string, unknown>
  const result: { -readonly [Key in keyof GatewayError]: GatewayError[Key] } = {}
  for (const key of ['message', 'type', 'code', 'detail'] as const) {
    const value = error[key]
    if (typeof value === 'string' && value !== '') result[key] = value
  }
  return result
}

function retryAfterMs(headers: Headers | undefined): number | undefined {
  const value = headers?.get('retry-after')
  if (value == null) return undefined
  const delay = /^\d+(?:\.\d+)?$/u.test(value) ? Number(value) * 1000 : Date.parse(value) - Date.now()
  return Number.isFinite(delay) && delay > 0 ? delay : undefined
}

/** 어느 요청의 실패인지. 같은 상태라도 목록 조회와 모델 호출의 안내가 다르다. */
export type GatewayOperation = 'session' | 'chat'

/** MoRan 게이트웨이의 한국어 컨텍스트 초과 안내 글 또는 chat 413(Payload Too Large)을 식별한다. */
function isMoranContextOverflow(detail: string, operation: GatewayOperation, status: number | undefined): boolean {
  if (isContextWindowExceededError(detail)) return true
  if (operation === 'chat' && status === 413) return true
  if (operation === 'chat' && /\b(?:payload|request\s+entity)\s+too\s+large\b/i.test(detail)) return true
  return /보낸\s*대화가\s*너무\s*길/u.test(detail)
    || /대화가\s*너무\s*길어/u.test(detail)
    || /컨텍스트.{0,20}(?:초과|넘|한도)/u.test(detail)
    || /입력\s*토큰.{0,20}(?:초과|한도)/u.test(detail)
}

/**
 * 게이트웨이 실패를 분류한다.
 * - 401 → `ACCOUNT_TOKEN_INVALID`(다시 로그인 안내. UI가 고정 문구로 바꾸지 않는 코드). `training_expired`면 연수 코드 기간 안내
 * - 402 → `QUOTA`(`status: 402`). `training_limit`(연수 코드 30일 기간 한도, 모델별)은 `HTTP_402`와 서버 글: 채팅 UI가 `QUOTA`를
 *   고정 문구로 바꾸고 예산 카드(`shell.quota-notice`)를 띄우므로, 서버 글이 그대로 보이게 다른 코드로 낸다. 기본 재시도 대상도 아니다
 * - 403 `classroom_inactive` → `HTTP_403`(재시도하지 않고 안내를 그대로 보인다)
 * - 400·403 `unknown_alias`·`alias_forbidden` → `MODEL_UNSUPPORTED`
 * - 컨텍스트 초과 글(영문·한국어)·chat 413 → `CONTEXT_WINDOW_EXCEEDED`(압축이 이어받는다)
 * - 429 → `RATE_LIMIT`, 5xx → `SERVER`(기본 재시도 대상), 502 `upstream_rejected` → `HTTP_502`(재시도 안 함)
 * @param operation - 실패한 요청.
 * @param status - HTTP 상태. 스트림 안 오류면 `undefined`.
 * @param body - 응답 JSON(없으면 `undefined`).
 * @param token - 이번 요청의 토큰. 글에서 지운다.
 * @param headers - 응답 헤더(재시도 대기, 요청 id).
 * @param rawText - JSON이 아닌 응답 본문 앞부분(오류 분류 보조용, 사용자 메시지에는 노출하지 않는다).
 * @returns 던질 오류.
 */
export function gatewayError(
  operation: GatewayOperation,
  status: number | undefined,
  body: unknown,
  token: string | undefined,
  headers?: Headers,
  rawText?: string,
): LlmError {
  const error = gatewayErrorOf(body)
  const serverMessage = error.message === undefined ? undefined : redactToken(error.message, token)
  const detail = `${error.type ?? ''} ${error.code ?? ''} ${error.message ?? ''} ${error.detail ?? ''} ${rawText ?? ''}`
  const fallback = operation === 'session' ? MESSAGES.sessionFailed(status ?? 0) : MESSAGES.requestFailed(status ?? 0)
  let code: BuiltinLlmFailureCode
  let message: string
  if (status === 401) {
    code = 'ACCOUNT_TOKEN_INVALID'
    // 연수 기간은 코드마다 다를 수 있어(`token_ttl_days`) 서버 글을 먼저 쓴다.
    message = error.code === 'training_expired' ? serverMessage ?? MESSAGES.trainingExpired : MESSAGES.tokenInvalid
  } else if (status === 402 && error.code === 'training_limit') {
    code = 'HTTP_402'
    message = serverMessage ?? MESSAGES.trainingLimit
  } else if (status === 402) {
    code = QUOTA_EXCEEDED_CODE
    message = serverMessage ?? MESSAGES.quota
  } else if (error.code === 'classroom_inactive') {
    code = status === undefined ? 'AUTH' : `HTTP_${status}`
    message = MESSAGES.classroomInactive
  } else if (error.code === 'unknown_alias' || error.code === 'alias_forbidden') {
    code = 'MODEL_UNSUPPORTED'
    message = serverMessage ?? fallback
  } else if (isMoranContextOverflow(detail, operation, status)) {
    code = 'CONTEXT_WINDOW_EXCEEDED'
    message = serverMessage ?? MESSAGES.upstreamRejected
  } else if (status === 429) {
    code = 'RATE_LIMIT'
    message = serverMessage ?? fallback
  } else if (error.code === 'upstream_rejected') {
    code = status === undefined ? 'INVALID_REQUEST' : `HTTP_${status}`
    message = MESSAGES.upstreamRejected
  } else if (status === undefined || status >= 500) {
    code = 'SERVER'
    message = serverMessage ?? fallback
  } else if (status === 400 || status === 413) {
    code = 'INVALID_REQUEST'
    message = serverMessage ?? fallback
  } else {
    code = `HTTP_${status}`
    message = serverMessage ?? fallback
  }
  const retryAfter = retryAfterMs(headers)
  const requestId = headers?.get('x-request-id') ?? headers?.get('request-id')
  return new LlmError(message, code, {
    ...status === undefined ? {} : { status },
    ...retryAfter === undefined ? {} : { providerRetryAfterMs: retryAfter },
    ...requestId ? { requestId: ProviderRequestId(requestId) } : {},
  })
}

/**
 * `fetch`가 던진 네트워크 오류. 취소면 `ABORTED`.
 * @param origin - 원점(안내 글에 넣는다. 토큰은 들어가지 않는다).
 * @param signal - 요청 취소 신호.
 * @returns 던질 오류. 원인 객체는 붙이지 않는다(요청 정보가 원인 체인에 남지 않게).
 */
export function transportError(origin: string, signal: AbortSignal | undefined): LlmError {
  if (signal?.aborted === true) return new LlmError(MESSAGES.aborted, 'ABORTED')
  return new LlmError(MESSAGES.network(origin), 'TRANSPORT')
}
