/**
 * @license
 * Copyright 2026 MoRan (dorm-edu)
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * MoRan 기기 로그인(RFC 8628) 클라이언트.
 * 원본: morancode `packages/cli/src/moran/device-flow.ts`(`requestDeviceCode`, `pollDeviceToken`, `fetchMoranSession`),
 * `logout.ts`(`revokeMoranToken`), `account-dir.ts`(`moranAccountKey`).
 * 바꾼 것: `@morancode/core`·`t()`·`remote-policy`·`task-tab`·`model-aliases` 의존을 뗐다. 오류는 코드만 두고 화면 문구는 셸이 고른다.
 * 세션 조회는 데스크톱이 쓰는 사용자·학교·반만 읽고, 모델 목록(`aliases`)이 비어도 실패로 보지 않는다(모델은 Host 플러그인이 따로 읽는다).
 *
 *   POST <origin>/api/cli/device/code   → { device_code, user_code, verification_uri, … }
 *   브라우저: <origin>/cli/connect?code=<user_code>
 *   POST <origin>/api/cli/device/token  { device_code } → { access_token, token_type: 'bearer' }
 *   GET  <origin>/api/cli/session       (Bearer) → user / organization / …
 *   DELETE <origin>/api/cli/tokens/self (Bearer)
 *
 * 오류 문자열은 RFC 8628 §3.5(`authorization_pending`, `slow_down`, `access_denied`, `expired_token`)를 따른다.
 * https://www.rfc-editor.org/rfc/rfc8628#section-3.5
 */

import { createHash } from 'node:crypto'
import { hostname } from 'node:os'
import { getMoranPublicUrl } from './config.ts'
import { moranClassroomOf, type MoranClassroom } from './credentials.ts'

/** 코드 요청 응답. `device_code`는 폴링에만 쓰고 화면에 내보내지 않는다. */
export interface MoranDeviceAuthorization {
  readonly device_code: string
  readonly user_code: string
  readonly verification_uri: string
  readonly verification_uri_complete: string
  readonly expires_in: number
  readonly interval: number
}

/** 토큰 응답. */
export interface MoranTokenResponse {
  readonly access_token: string
  readonly token_type: string
  readonly moran?: {
    readonly username?: string
    readonly role?: 'student' | 'teacher'
    readonly name?: string | null
  }
}

/** 데스크톱이 쓰는 `/api/cli/session` 필드. */
export interface MoranSession {
  /** `role`은 서버가 `teacher`·`student` 밖의 값을 보내면 null이다. 원본처럼 학생으로 바꾸지 않는다(학생 계정을 열었으므로). */
  readonly user: { readonly id: string; readonly username: string; readonly role: 'student' | 'teacher' | null }
  /** 계정이 속한 가장 최근 학교. */
  readonly organization: { readonly name: string } | null
  /** 학생이 든 반. 교사, 반이 없는 학생, 반을 보내지 않는 옛 서버는 null이다. */
  readonly classroom: MoranClassroom | null
}

/** 원본과 같은 오류 코드. */
export type MoranDeviceFlowErrorCode =
  | 'access_denied'
  | 'expired_token'
  | 'invalid_grant'
  | 'rate_limited'
  | 'endpoint_retired'
  | 'classroom_inactive'
  | 'network'
  | 'server'
  | 'cancelled'

/** 기기 로그인 실패. `message`는 진단용 영어이고 화면 문구는 `code`로 고른다. */
export class MoranDeviceFlowError extends Error {
  readonly code: MoranDeviceFlowErrorCode
  readonly status: number | undefined

  /**
   * @param code - 실패 종류.
   * @param message - 진단용 설명(토큰을 넣지 않는다).
   * @param status - HTTP 상태.
   */
  constructor(code: MoranDeviceFlowErrorCode, message: string, status?: number) {
    super(message)
    this.name = 'MoranDeviceFlowError'
    this.code = code
    this.status = status
  }
}

type FetchLike = (input: string, init?: RequestInit) => Promise<Response>

/** 모든 요청이 받는 선택값. */
export interface MoranDeviceFlowOptions {
  readonly publicUrl?: string
  readonly fetchImpl?: FetchLike
  readonly signal?: AbortSignal
}

const DEFAULT_INTERVAL_S = 5
const SLOW_DOWN_INCREMENT_S = 5
const MAX_BACKOFF_S = 60
const DEFAULT_EXPIRES_S = 900
const REVOKE_TIMEOUT_MS = 5_000

function cancelled(): MoranDeviceFlowError {
  return new MoranDeviceFlowError('cancelled', 'Sign-in cancelled.')
}

function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) throw cancelled()
}

async function readJson(res: Response): Promise<Record<string, unknown>> {
  try {
    const body: unknown = await res.json()
    return typeof body === 'object' && body !== null ? body as Record<string, unknown> : {}
  } catch (_notJson: unknown) {
    // 본문이 JSON이 아니면 오류 코드 없이 상태만 본다.
    return {}
  }
}

function errorCodeOf(body: Record<string, unknown>): string | undefined {
  const raw = body.error
  if (typeof raw === 'string') return raw
  if (typeof raw === 'object' && raw !== null) {
    const code = (raw as Record<string, unknown>).code
    if (typeof code === 'string') return code
  }
  return undefined
}

function describeStatus(status: number, code: string | undefined): string {
  return code === undefined ? `MoRan sign-in service returned ${String(status)}.`
    : `MoRan sign-in service returned ${String(status)} (${code}).`
}

/**
 * MoRan 기기 목록에 보이는 이 컴퓨터의 이름. 원본은 `MoRanCode`를 붙이고 데스크톱은 `MoRanCode Desktop`을 붙인다.
 * @param host - 컴퓨터 이름.
 * @returns 100자 안의 이름.
 */
export function defaultClientName(host: string = hostname()): string {
  return `${host.trim() || 'unknown-host'} · MoRanCode Desktop`.slice(0, 100)
}

/**
 * 기기 코드를 받는다.
 * @param options - 원점·fetch·취소 신호와 기기 이름.
 * @returns 화면에 보일 `user_code`와 폴링 값.
 */
export async function requestDeviceCode(
  options: MoranDeviceFlowOptions & { readonly clientName?: string } = {},
): Promise<MoranDeviceAuthorization> {
  const fetchImpl = options.fetchImpl ?? fetch
  const origin = options.publicUrl ?? getMoranPublicUrl()
  throwIfAborted(options.signal)
  let res: Response
  try {
    res = await fetchImpl(`${origin}/api/cli/device/code`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ client_name: options.clientName ?? defaultClientName() }),
      ...(options.signal === undefined ? {} : { signal: options.signal }),
    })
  } catch (error) {
    throwIfAborted(options.signal)
    throw new MoranDeviceFlowError('network', `Could not reach ${origin}: ${error instanceof Error ? error.message : String(error)}`)
  }
  const body = await readJson(res)
  if (res.status === 429) throw new MoranDeviceFlowError('rate_limited', 'Too many sign-in attempts.', res.status)
  if (res.status === 410) throw new MoranDeviceFlowError('endpoint_retired', 'This build is too old for the MoRan sign-in service.', res.status)
  if (!res.ok) throw new MoranDeviceFlowError('server', describeStatus(res.status, errorCodeOf(body)), res.status)
  const deviceCode = body.device_code
  const userCode = body.user_code
  const verificationUri = body.verification_uri
  if (typeof deviceCode !== 'string' || typeof userCode !== 'string' || typeof verificationUri !== 'string') {
    throw new MoranDeviceFlowError('server', 'MoRan sign-in service returned an incomplete device authorization.', res.status)
  }
  const expectedUrl = URL.parse(origin)
  const isLoopbackHost = (hostname: string): boolean => {
    const clean = hostname.toLowerCase().replace(/\.+$/u, '')
    return clean === 'localhost' || clean === '127.0.0.1' || clean === '[::1]'
  }
  const canonicalHost = (hostname: string): string => hostname.toLowerCase().replace(/^www\./u, '')
  const validateVerificationUrl = (raw: string): string => {
    const parsed = URL.parse(raw)
    if (parsed === null
      || expectedUrl === null
      || (parsed.protocol !== 'https:' && parsed.protocol !== 'http:')
      || parsed.username !== ''
      || parsed.password !== '') {
      throw new MoranDeviceFlowError('server', 'MoRan sign-in service returned an invalid verification URL.', res.status)
    }
    const sameLoopback = isLoopbackHost(expectedUrl.hostname)
      && isLoopbackHost(parsed.hostname)
      && parsed.port === expectedUrl.port
    const sameOriginHost = parsed.protocol === expectedUrl.protocol
      && parsed.port === expectedUrl.port
      && canonicalHost(parsed.hostname) === canonicalHost(expectedUrl.hostname)
    if (!sameLoopback && !sameOriginHost) {
      throw new MoranDeviceFlowError('server', 'MoRan sign-in service returned an invalid verification URL.', res.status)
    }
    return parsed.href
  }
  const safeVerificationUri = validateVerificationUrl(verificationUri)
  const safeVerificationUriComplete = typeof body.verification_uri_complete === 'string'
    ? validateVerificationUrl(body.verification_uri_complete)
    : `${safeVerificationUri}?code=${encodeURIComponent(userCode)}`
  const expiresIn = Number(body.expires_in)
  const interval = Number(body.interval)
  return {
    device_code: deviceCode,
    user_code: userCode,
    verification_uri: safeVerificationUri,
    verification_uri_complete: safeVerificationUriComplete,
    expires_in: Number.isFinite(expiresIn) && expiresIn > 0 ? expiresIn : DEFAULT_EXPIRES_S,
    interval: Number.isFinite(interval) && interval > 0 ? interval : DEFAULT_INTERVAL_S,
  }
}

/** 폴링 선택값. `sleep`·`now`는 테스트가 시간을 대신 흘리게 한다. */
export interface PollDeviceTokenOptions extends MoranDeviceFlowOptions {
  readonly deviceCode: string
  readonly intervalSeconds?: number
  readonly expiresInSeconds?: number
  readonly sleep?: (ms: number, signal?: AbortSignal) => Promise<void>
  readonly now?: () => number
  /** 매 폴링 전에 이번에 기다린 간격으로 불린다. */
  readonly onPoll?: (info: { intervalSeconds: number; attempt: number }) => void
}

function defaultSleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) { reject(cancelled()); return }
    const onAbort = (): void => {
      clearTimeout(timer)
      reject(cancelled())
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort)
      resolve()
    }, ms)
    signal?.addEventListener('abort', onAbort, { once: true })
  })
}

/**
 * 브라우저 승인을 기다린다. `authorization_pending`은 계속, `slow_down`·429·5xx는 간격 +5초,
 * 연결 오류는 간격 ×2(최대 60초), 기한을 넘기면 `expired_token`. `access_denied`·`expired_token`·`invalid_grant`는 멈춘다.
 * @param options - 기기 코드와 간격·기한.
 * @returns 토큰 응답.
 */
export async function pollDeviceToken(options: PollDeviceTokenOptions): Promise<MoranTokenResponse> {
  const fetchImpl = options.fetchImpl ?? fetch
  const origin = options.publicUrl ?? getMoranPublicUrl()
  const sleep = options.sleep ?? defaultSleep
  const now = options.now ?? Date.now
  let interval = Math.max(1, options.intervalSeconds ?? DEFAULT_INTERVAL_S)
  const deadline = now() + (options.expiresInSeconds ?? DEFAULT_EXPIRES_S) * 1000
  let attempt = 0

  for (;;) {
    throwIfAborted(options.signal)
    if (now() >= deadline) throw new MoranDeviceFlowError('expired_token', 'The sign-in code expired before it was approved.')
    await sleep(interval * 1000, options.signal)
    attempt += 1
    options.onPoll?.({ intervalSeconds: interval, attempt })

    let res: Response
    try {
      res = await fetchImpl(`${origin}/api/cli/device/token`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ device_code: options.deviceCode }),
        ...(options.signal === undefined ? {} : { signal: options.signal }),
      })
    } catch (error) {
      throwIfAborted(options.signal)
      // RFC 8628 §3.5: 연결이 끊기면 간격을 늘린 뒤 다시 묻는다.
      interval = Math.min(MAX_BACKOFF_S, interval * 2)
      if (now() + interval * 1000 >= deadline) {
        throw new MoranDeviceFlowError('network', `Could not reach ${origin}: ${error instanceof Error ? error.message : String(error)}`)
      }
      continue
    }

    const body = await readJson(res)
    if (res.ok) {
      const token = body.access_token
      if (typeof token !== 'string' || token.length === 0) {
        throw new MoranDeviceFlowError('server', 'MoRan sign-in service returned a token response without a token.', res.status)
      }
      const moran = body.moran
      return {
        access_token: token,
        token_type: typeof body.token_type === 'string' ? body.token_type : 'bearer',
        ...(typeof moran === 'object' && moran !== null ? { moran } : {}),
      }
    }

    const code = errorCodeOf(body)
    switch (code) {
      case 'authorization_pending':
        continue
      case 'slow_down':
        interval += SLOW_DOWN_INCREMENT_S
        continue
      case 'access_denied':
        throw new MoranDeviceFlowError('access_denied', 'The sign-in was declined in the browser.', res.status)
      case 'expired_token':
        throw new MoranDeviceFlowError('expired_token', 'The sign-in code expired before it was approved.', res.status)
      case 'invalid_grant':
        throw new MoranDeviceFlowError('invalid_grant', 'This sign-in code is no longer valid.', res.status)
      default:
        // 429와 일시적인 5xx는 코드가 만료될 때까지 계속 묻는다.
        if (res.status === 429 || res.status >= 500) {
          interval += SLOW_DOWN_INCREMENT_S
          continue
        }
        throw new MoranDeviceFlowError('server', describeStatus(res.status, code), res.status)
    }
  }
}

/**
 * 새 토큰의 계정을 묻는다. 401은 `invalid_grant`, 403 `classroom_inactive`는 그 코드다.
 * @param options - 원점·fetch·취소 신호와 토큰.
 * @returns 사용자·역할·학교·반.
 */
export async function fetchMoranSession(options: MoranDeviceFlowOptions & { readonly token: string }): Promise<MoranSession> {
  const fetchImpl = options.fetchImpl ?? fetch
  const origin = options.publicUrl ?? getMoranPublicUrl()
  let res: Response
  try {
    res = await fetchImpl(`${origin}/api/cli/session`, {
      method: 'GET',
      headers: { authorization: `Bearer ${options.token}` },
      ...(options.signal === undefined ? {} : { signal: options.signal }),
    })
  } catch (error) {
    throwIfAborted(options.signal)
    throw new MoranDeviceFlowError('network', `Could not reach ${origin}: ${error instanceof Error ? error.message : String(error)}`)
  }
  const body = await readJson(res)
  if (res.status === 403 && errorCodeOf(body) === 'classroom_inactive') {
    throw new MoranDeviceFlowError('classroom_inactive', 'The classroom is paused.', res.status)
  }
  if (!res.ok) {
    throw new MoranDeviceFlowError(res.status === 401 ? 'invalid_grant' : 'server',
      `MoRan session lookup failed with ${String(res.status)}.`, res.status)
  }
  const user = body.user
  if (typeof user !== 'object' || user === null || typeof (user as Record<string, unknown>).username !== 'string') {
    throw new MoranDeviceFlowError('server', 'MoRan session response is missing the user.', res.status)
  }
  const fields = user as Record<string, unknown>
  const organization = body.organization
  return {
    user: {
      id: typeof fields.id === 'string' || typeof fields.id === 'number' ? String(fields.id) : '',
      username: fields.username as string,
      role: fields.role === 'teacher' || fields.role === 'student' ? fields.role : null,
    },
    organization: typeof organization === 'object' && organization !== null
      && typeof (organization as Record<string, unknown>).name === 'string'
      ? { name: (organization as Record<string, unknown>).name as string } : null,
    classroom: moranClassroomOf(body.classroom) ?? null,
  }
}

/**
 * `DELETE /api/cli/tokens/self`: 서버가 이 요청의 토큰을 끊는다. 던지지 않는다. 2xx만 성공이다.
 * @param input - 원점·토큰·fetch·제한 시간.
 * @returns 서버가 끊었다고 답했는지.
 */
export async function revokeMoranToken(input: {
  readonly publicUrl: string
  readonly token: string
  readonly fetchImpl?: FetchLike
  readonly timeoutMs?: number
}): Promise<boolean> {
  const fetchImpl = input.fetchImpl ?? fetch
  try {
    const res = await fetchImpl(`${input.publicUrl}/api/cli/tokens/self`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${input.token}` },
      signal: AbortSignal.timeout(input.timeoutMs ?? REVOKE_TIMEOUT_MS),
    })
    return res.ok
  } catch (_unreachable: unknown) {
    // 끊지 못해도 로컬 정리는 계속한다. 호출한 쪽이 결과로 판단한다.
    return false
  }
}

/**
 * 계정 폴더 키. 토큰이 아니라 원점과 아이디로 정해 새 로그인에도 같은 폴더를 쓴다. CLI와 같은 값이다.
 * @param publicUrl - 토큰을 발급한 원점.
 * @param username - MoRan 아이디.
 * @returns 16자리 16진수.
 */
export function moranAccountKey(publicUrl: string, username: string): string {
  return createHash('sha256').update(`moran-account:${publicUrl}:${username}`).digest('hex').slice(0, 16)
}
