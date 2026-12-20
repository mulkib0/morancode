/**
 * MoRan 기기 로그인 클라이언트. 응답 본문은 morancode `packages/cli/src/moran/server-contract.fixtures.json`
 * (moran `6fd1ba51c`에서 기록)의 꼴을 그대로 옮겼다. 토큰 값은 픽스처의 가짜 값이다.
 */
import { describe, expect, it, vi } from 'vitest'
import {
  MoranDeviceFlowError,
  defaultClientName,
  fetchMoranSession,
  pollDeviceToken,
  requestDeviceCode,
  revokeMoranToken,
} from '../src/moran/device-flow.ts'

const ORIGIN = 'http://127.0.0.1:5031'
const FIXTURE_TOKEN = 'mrn_000000000000000000000000000000000000000000000000'

const fixtures = {
  device_code_200: { status: 200, body: {
    device_code: 'dvc_0000000000000000000000000000000000000000000000000000000000000000', user_code: 'SQ6T-8QGK',
    verification_uri: 'http://localhost:5031/cli/connect', verification_uri_complete: 'http://localhost:5031/cli/connect?code=SQ6T-8QGK',
    expires_in: 900, interval: 5,
  } },
  device_token_400_authorization_pending: { status: 400, body: { error: 'authorization_pending' } },
  device_token_400_slow_down: { status: 400, body: { error: 'slow_down' } },
  device_token_400_expired_token: { status: 400, body: { error: 'expired_token' } },
  device_token_400_access_denied: { status: 400, body: { error: 'access_denied' } },
  device_token_400_invalid_grant: { status: 400, body: { error: 'invalid_grant' } },
  device_token_200: { status: 200, body: {
    access_token: FIXTURE_TOKEN, token_type: 'bearer', moran: { username: 'e2e_student1', role: 'student', name: null },
  } },
  session_200: { status: 200, body: {
    user: { id: 'dc7cf79f-796f-481e-92f1-2b72b7e8a104', username: 'e2e_student2', role: 'student' }, classroom: null, harness: null,
    aliases: [{ alias: 'basic', label: '기본' }, { alias: 'ultrafast', label: '빠름' }, { alias: 'fast', label: '보조', purpose: 'aux' }],
    budget: { period: '2026-09', budget_usd: 5, spent_usd: 0, remaining_usd: 5, usage_url: 'http://localhost:5031/account/morancode' },
    policy_digest: '927ccec7ebb3eba7b535cc279bb6227470cccba9f2a2ce7ff52f8fd696bd8ffc',
  } },
  // 반에 든 학생: moran `app/api/cli/session/route.ts`의 `classroom: { name }`, `harness: { title, helpLevel }`.
  session_200_student_classroom: { status: 200, body: {
    user: { id: '5b0a3f8e-2c4d-4e1a-9f6b-7d8c9e0a1b2c', username: 'e2e_student1', role: 'student' }, organization: { name: '모란중학교' },
    classroom: { name: '2학년 3반' }, harness: { title: 'AI 리터러시 1차시', helpLevel: null },
    aliases: [{ alias: 'basic', label: '기본' }],
    budget: { period: '2026-12', budget_usd: 5, spent_usd: 0, remaining_usd: 5, usage_url: 'http://localhost:5031/account/morancode' },
    policy_digest: null,
  } },
  session_401: { status: 401, body: { error: { message: '유효하지 않은 토큰입니다.', type: 'invalid_request_error', code: 'invalid_token' } } },
  tokens_self_200: { status: 200, body: { ok: true } },
  tokens_self_401_invalid_token: { status: 401, body: { error: { message: '유효하지 않은 토큰입니다.', type: 'invalid_request_error', code: 'invalid_token' } } },
} as const

/** 요청 본문(JSON 문자열)을 읽는다. */
function bodyOf(init: RequestInit | undefined): unknown {
  return typeof init?.body === 'string' ? JSON.parse(init.body) : undefined
}

function respond(entry: { status: number; body: unknown }): Response {
  return new Response(JSON.stringify(entry.body), { status: entry.status, headers: { 'content-type': 'application/json' } })
}

/** 차례로 답하는 fetch. 부른 주소와 요청을 남긴다. */
function scripted(...entries: Array<{ status: number; body: unknown } | Error>) {
  const calls: Array<{ url: string; init: RequestInit | undefined }> = []
  const fetchImpl = vi.fn((url: string, init?: RequestInit) => {
    calls.push({ url, init })
    const next = entries.shift()
    if (next === undefined) throw new Error('unexpected request')
    return next instanceof Error ? Promise.reject(next) : Promise.resolve(respond(next))
  })
  return { fetchImpl, calls }
}

/** 실제로 기다리지 않고 시계만 흘린다. */
function fakeClock() {
  let time = 1_000_000
  const waits: number[] = []
  return {
    now: () => time,
    sleep: (ms: number) => { waits.push(ms); time += ms; return Promise.resolve() },
    waits,
  }
}

describe('requestDeviceCode', () => {
  it('posts the client name and returns the browser code and polling values', async () => {
    const { fetchImpl, calls } = scripted(fixtures.device_code_200)
    const authorization = await requestDeviceCode({ publicUrl: ORIGIN, fetchImpl, clientName: 'Lab-Mac · MoRanCode Desktop' })
    expect(calls[0]?.url).toBe(`${ORIGIN}/api/cli/device/code`)
    expect(calls[0]?.init?.method).toBe('POST')
    expect(bodyOf(calls[0]?.init)).toEqual({ client_name: 'Lab-Mac · MoRanCode Desktop' })
    expect(authorization).toEqual({
      device_code: fixtures.device_code_200.body.device_code,
      user_code: 'SQ6T-8QGK',
      verification_uri: 'http://localhost:5031/cli/connect',
      verification_uri_complete: 'http://localhost:5031/cli/connect?code=SQ6T-8QGK',
      expires_in: 900,
      interval: 5,
    })
  })

  it('builds the complete link and defaults the interval and lifetime when the server omits them', async () => {
    const { fetchImpl } = scripted({ status: 200, body: { device_code: 'd', user_code: 'AB CD', verification_uri: `${ORIGIN}/cli/connect` } })
    const authorization = await requestDeviceCode({ publicUrl: ORIGIN, fetchImpl })
    expect(authorization.verification_uri_complete).toBe(`${ORIGIN}/cli/connect?code=AB%20CD`)
    expect(authorization.interval).toBe(5)
    expect(authorization.expires_in).toBe(900)
  })

  it.each([
    [429, 'rate_limited'],
    [410, 'endpoint_retired'],
    [500, 'server'],
  ] as const)('maps HTTP %i to %s', async (status, code) => {
    const { fetchImpl } = scripted({ status, body: {} })
    await expect(requestDeviceCode({ publicUrl: ORIGIN, fetchImpl })).rejects.toMatchObject({ code })
  })

  it('reports an unreachable server as a network failure', async () => {
    const { fetchImpl } = scripted(new TypeError('fetch failed'))
    await expect(requestDeviceCode({ publicUrl: ORIGIN, fetchImpl })).rejects.toMatchObject({ code: 'network' })
  })

  it('names this computer after its host name, within 100 characters', () => {
    expect(defaultClientName('Lab-Mac')).toBe('Lab-Mac · MoRanCode Desktop')
    expect(defaultClientName('  ')).toBe('unknown-host · MoRanCode Desktop')
    expect(defaultClientName('x'.repeat(200))).toHaveLength(100)
  })
})

describe('pollDeviceToken', () => {
  it('keeps waiting while authorization is pending and returns the token once approved', async () => {
    const clock = fakeClock()
    const { fetchImpl, calls } = scripted(
      fixtures.device_token_400_authorization_pending,
      fixtures.device_token_400_authorization_pending,
      fixtures.device_token_200,
    )
    const token = await pollDeviceToken({ publicUrl: ORIGIN, fetchImpl, deviceCode: 'dvc_x', intervalSeconds: 5, ...clock })
    expect(token).toEqual({ access_token: FIXTURE_TOKEN, token_type: 'bearer', moran: { username: 'e2e_student1', role: 'student', name: null } })
    expect(clock.waits).toEqual([5000, 5000, 5000])
    expect(calls.map(call => bodyOf(call.init))).toEqual([{ device_code: 'dvc_x' }, { device_code: 'dvc_x' }, { device_code: 'dvc_x' }])
  })

  it('adds five seconds to the interval on slow_down, 429 and 5xx', async () => {
    const clock = fakeClock()
    const { fetchImpl } = scripted(
      fixtures.device_token_400_slow_down,
      { status: 429, body: {} },
      { status: 503, body: {} },
      fixtures.device_token_200,
    )
    await pollDeviceToken({ publicUrl: ORIGIN, fetchImpl, deviceCode: 'd', intervalSeconds: 5, ...clock })
    expect(clock.waits).toEqual([5000, 10_000, 15_000, 20_000])
  })

  it('doubles the interval after a connection error', async () => {
    const clock = fakeClock()
    const { fetchImpl } = scripted(new TypeError('offline'), fixtures.device_token_200)
    await pollDeviceToken({ publicUrl: ORIGIN, fetchImpl, deviceCode: 'd', intervalSeconds: 5, ...clock })
    expect(clock.waits).toEqual([5000, 10_000])
  })

  it('stops with expired_token when the code lifetime passes without approval', async () => {
    const clock = fakeClock()
    const pending = fixtures.device_token_400_authorization_pending
    const { fetchImpl } = scripted(pending, pending, pending)
    await expect(pollDeviceToken({ publicUrl: ORIGIN, fetchImpl, deviceCode: 'd', intervalSeconds: 5, expiresInSeconds: 15, ...clock }))
      .rejects.toMatchObject({ code: 'expired_token' })
    expect(fetchImpl).toHaveBeenCalledTimes(3)
  })

  it.each([
    ['device_token_400_access_denied', 'access_denied'],
    ['device_token_400_expired_token', 'expired_token'],
    ['device_token_400_invalid_grant', 'invalid_grant'],
  ] as const)('stops on %s', async (fixture, code) => {
    const { fetchImpl } = scripted(fixtures[fixture])
    await expect(pollDeviceToken({ publicUrl: ORIGIN, fetchImpl, deviceCode: 'd', ...fakeClock() })).rejects.toMatchObject({ code })
  })

  it('stops on an unknown 4xx error code', async () => {
    const { fetchImpl } = scripted({ status: 400, body: { error: 'unsupported_grant_type' } })
    await expect(pollDeviceToken({ publicUrl: ORIGIN, fetchImpl, deviceCode: 'd', ...fakeClock() })).rejects.toMatchObject({ code: 'server' })
  })

  it('reports cancellation when the signal aborts', async () => {
    const controller = new AbortController()
    controller.abort()
    const { fetchImpl } = scripted()
    await expect(pollDeviceToken({ publicUrl: ORIGIN, fetchImpl, deviceCode: 'd', signal: controller.signal, ...fakeClock() }))
      .rejects.toBeInstanceOf(MoranDeviceFlowError)
    await expect(pollDeviceToken({ publicUrl: ORIGIN, fetchImpl, deviceCode: 'd', signal: controller.signal, ...fakeClock() }))
      .rejects.toMatchObject({ code: 'cancelled' })
    expect(fetchImpl).not.toHaveBeenCalled()
  })
})

describe('fetchMoranSession', () => {
  it('sends the bearer token and reads the user, role and school', async () => {
    const { fetchImpl, calls } = scripted(fixtures.session_200)
    const session = await fetchMoranSession({ publicUrl: ORIGIN, fetchImpl, token: FIXTURE_TOKEN })
    expect(calls[0]?.url).toBe(`${ORIGIN}/api/cli/session`)
    expect(new Headers(calls[0]?.init?.headers).get('authorization')).toBe(`Bearer ${FIXTURE_TOKEN}`)
    expect(session).toEqual({ user: { id: 'dc7cf79f-796f-481e-92f1-2b72b7e8a104', username: 'e2e_student2', role: 'student' },
      organization: null, classroom: null })
  })

  it('reads a student classroom as the server sends it', async () => {
    const { fetchImpl } = scripted(fixtures.session_200_student_classroom)
    expect((await fetchMoranSession({ publicUrl: ORIGIN, fetchImpl, token: 't' })).classroom).toEqual({ name: '2학년 3반' })
    const withId = scripted({ status: 200, body: { ...fixtures.session_200.body, classroom: { id: 12, name: '1반' } } })
    expect((await fetchMoranSession({ publicUrl: ORIGIN, fetchImpl: withId.fetchImpl, token: 't' })).classroom).toEqual({ id: '12', name: '1반' })
    const blank = scripted({ status: 200, body: { ...fixtures.session_200.body, classroom: { name: '' } } })
    expect((await fetchMoranSession({ publicUrl: ORIGIN, fetchImpl: blank.fetchImpl, token: 't' })).classroom).toBeNull()
  })

  it('reads a teacher with a school', async () => {
    const { fetchImpl } = scripted({ status: 200, body: { ...fixtures.session_200.body,
      user: { id: 7, username: 'e2e_teacher1', role: 'teacher' }, organization: { name: '모란중학교' } } })
    expect(await fetchMoranSession({ publicUrl: ORIGIN, fetchImpl, token: 't' }))
      .toEqual({ user: { id: '7', username: 'e2e_teacher1', role: 'teacher' }, organization: { name: '모란중학교' }, classroom: null })
  })

  it('reads an unknown role as null instead of a student', async () => {
    const { fetchImpl } = scripted({ status: 200, body: { user: { id: 'x', username: 'u', role: 'admin' } } })
    expect((await fetchMoranSession({ publicUrl: ORIGIN, fetchImpl, token: 't' })).user.role).toBeNull()
  })

  it('maps 401 to invalid_grant and a paused class to classroom_inactive', async () => {
    await expect(fetchMoranSession({ publicUrl: ORIGIN, fetchImpl: scripted(fixtures.session_401).fetchImpl, token: 't' }))
      .rejects.toMatchObject({ code: 'invalid_grant', status: 401 })
    await expect(fetchMoranSession({ publicUrl: ORIGIN, fetchImpl: scripted({ status: 403, body: { error: 'classroom_inactive' } }).fetchImpl, token: 't' }))
      .rejects.toMatchObject({ code: 'classroom_inactive' })
  })

  it('rejects a response without a user', async () => {
    await expect(fetchMoranSession({ publicUrl: ORIGIN, fetchImpl: scripted({ status: 200, body: { aliases: [] } }).fetchImpl, token: 't' }))
      .rejects.toMatchObject({ code: 'server' })
  })
})

describe('revokeMoranToken', () => {
  it('deletes the token it was called with and counts only 2xx as revoked', async () => {
    const ok = scripted(fixtures.tokens_self_200)
    expect(await revokeMoranToken({ publicUrl: ORIGIN, token: FIXTURE_TOKEN, fetchImpl: ok.fetchImpl })).toBe(true)
    expect(ok.calls[0]?.url).toBe(`${ORIGIN}/api/cli/tokens/self`)
    expect(ok.calls[0]?.init?.method).toBe('DELETE')
    expect(new Headers(ok.calls[0]?.init?.headers).get('authorization')).toBe(`Bearer ${FIXTURE_TOKEN}`)
    expect(await revokeMoranToken({ publicUrl: ORIGIN, token: 't', fetchImpl: scripted(fixtures.tokens_self_401_invalid_token).fetchImpl })).toBe(false)
  })

  it('never throws when the server cannot be reached', async () => {
    expect(await revokeMoranToken({ publicUrl: ORIGIN, token: 't', fetchImpl: scripted(new TypeError('offline')).fetchImpl })).toBe(false)
  })
})

describe('uncommon responses and defaults', () => {
  const raw = (status: number, text: string) =>
    vi.fn((_url: string, _init?: RequestInit) => Promise.resolve(new Response(text, { status })))
  const rejecting = (reason: unknown) => vi.fn((_url: string, _init?: RequestInit) =>
    // oxlint-disable-next-line typescript/prefer-promise-reject-errors -- a non-Error network failure is the scenario.
    Promise.reject(reason))

  it('reads a non-JSON or non-object error body as a bare status, and reads an object error code', async () => {
    await expect(requestDeviceCode({ publicUrl: ORIGIN, fetchImpl: raw(500, '<html>') }))
      .rejects.toMatchObject({ code: 'server', message: 'MoRan sign-in service returned 500.' })
    await expect(requestDeviceCode({ publicUrl: ORIGIN, fetchImpl: raw(500, '"down"') }))
      .rejects.toMatchObject({ message: 'MoRan sign-in service returned 500.' })
    await expect(requestDeviceCode({ publicUrl: ORIGIN, fetchImpl: scripted({ status: 500, body: { error: { code: 'maintenance' } } }).fetchImpl }))
      .rejects.toMatchObject({ message: 'MoRan sign-in service returned 500 (maintenance).' })
    await expect(requestDeviceCode({ publicUrl: ORIGIN, fetchImpl: scripted({ status: 500, body: { error: { code: 5 } } }).fetchImpl }))
      .rejects.toMatchObject({ message: 'MoRan sign-in service returned 500.' })
    await expect(requestDeviceCode({ publicUrl: ORIGIN, fetchImpl: scripted({ status: 500, body: { error: null } }).fetchImpl }))
      .rejects.toMatchObject({ message: 'MoRan sign-in service returned 500.' })
  })

  it('rejects an incomplete device authorization and describes a non-Error network failure', async () => {
    await expect(requestDeviceCode({ publicUrl: ORIGIN, fetchImpl: scripted({ status: 200, body: { user_code: 'A' } }).fetchImpl }))
      .rejects.toMatchObject({ code: 'server', message: 'MoRan sign-in service returned an incomplete device authorization.' })
    await expect(requestDeviceCode({ publicUrl: ORIGIN, fetchImpl: rejecting('offline') }))
      .rejects.toMatchObject({ code: 'network', message: `Could not reach ${ORIGIN}: offline` })
  })

  it.each([
    'file:///Applications/Calculator.app',
    'smb://evil.example/share',
    'javascript:alert(1)',
    'https://evil.example/cli/connect',
    'https://user:pass@www.moran.school/cli/connect',
  ])('rejects untrusted verification_uri %s', async (badUri) => {
    const body = { ...fixtures.device_code_200.body, verification_uri: badUri, verification_uri_complete: undefined }
    await expect(requestDeviceCode({
      publicUrl: 'https://www.moran.school',
      fetchImpl: scripted({ status: 200, body }).fetchImpl,
    })).rejects.toMatchObject({ code: 'server' })
  })

  it('rejects untrusted verification_uri_complete even when verification_uri matches', async () => {
    const body = {
      ...fixtures.device_code_200.body,
      verification_uri: 'https://www.moran.school/cli/connect',
      verification_uri_complete: 'https://evil.example/phish',
    }
    await expect(requestDeviceCode({
      publicUrl: 'https://www.moran.school',
      fetchImpl: scripted({ status: 200, body }).fetchImpl,
    })).rejects.toMatchObject({ code: 'server' })
  })

  it('uses the global fetch, the configured origin, and real waiting when no options are given', async () => {
    vi.useFakeTimers()
    try {
      const fetchSpy = vi.spyOn(globalThis, 'fetch')
      fetchSpy.mockResolvedValueOnce(respond({
        ...fixtures.device_code_200,
        body: {
          ...fixtures.device_code_200.body,
          verification_uri: 'https://www.moran.school/cli/connect',
          verification_uri_complete: 'https://www.moran.school/cli/connect?user_code=SQ6T-8QGK',
        },
      }))
      expect((await requestDeviceCode()).user_code).toBe('SQ6T-8QGK')
      expect(fetchSpy.mock.calls[0]?.[0]).toBe('https://www.moran.school/api/cli/device/code')
      fetchSpy.mockResolvedValueOnce(respond({ status: 200, body: { access_token: 'tok' } }))
      const polled = pollDeviceToken({ deviceCode: 'd', intervalSeconds: 1 })
      await vi.advanceTimersByTimeAsync(1_000)
      expect(await polled).toEqual({ access_token: 'tok', token_type: 'bearer' })
      fetchSpy.mockResolvedValueOnce(respond(fixtures.session_200))
      expect((await fetchMoranSession({ token: 't' })).user.username).toBe('e2e_student2')
    } finally {
      vi.useRealTimers()
      vi.restoreAllMocks()
    }
  })

  it('cancels a real wait when the signal aborts, before or during the wait', async () => {
    vi.useFakeTimers()
    try {
      const fetchImpl = vi.fn()
      const during = new AbortController()
      const waiting = pollDeviceToken({ publicUrl: ORIGIN, fetchImpl, deviceCode: 'd', intervalSeconds: 1, signal: during.signal })
      during.abort()
      await expect(waiting).rejects.toMatchObject({ code: 'cancelled' })
      // 기한을 보는 순간 취소되면 기다리기 전에 멈춘다.
      const before = new AbortController()
      let calls = 0
      await expect(pollDeviceToken({ publicUrl: ORIGIN, fetchImpl, deviceCode: 'd', signal: before.signal, now: () => { calls += 1; if (calls === 2) before.abort(); return 0 } }))
        .rejects.toMatchObject({ code: 'cancelled' })
      expect(fetchImpl).not.toHaveBeenCalled()
    } finally {
      vi.useRealTimers()
    }
  })

  it('gives up with a network failure when a connection error leaves no time before the deadline', async () => {
    await expect(pollDeviceToken({ publicUrl: ORIGIN, fetchImpl: rejecting('offline'), deviceCode: 'd', intervalSeconds: 5, expiresInSeconds: 12, ...fakeClock() }))
      .rejects.toMatchObject({ code: 'network', message: `Could not reach ${ORIGIN}: offline` })
    await expect(pollDeviceToken({ publicUrl: ORIGIN, fetchImpl: rejecting(new TypeError('reset')), deviceCode: 'd', intervalSeconds: 5, expiresInSeconds: 12, ...fakeClock() }))
      .rejects.toMatchObject({ code: 'network', message: `Could not reach ${ORIGIN}: reset` })
  })

  it('rejects a token response without a token and keeps the token type and account it sends', async () => {
    await expect(pollDeviceToken({ publicUrl: ORIGIN, fetchImpl: scripted({ status: 200, body: { access_token: '' } }).fetchImpl, deviceCode: 'd', ...fakeClock() }))
      .rejects.toMatchObject({ code: 'server' })
    const { fetchImpl } = scripted({ status: 200, body: { access_token: 'tok', token_type: 'Bearer', moran: 'not an object' } })
    expect(await pollDeviceToken({ publicUrl: ORIGIN, fetchImpl, deviceCode: 'd', ...fakeClock() })).toEqual({ access_token: 'tok', token_type: 'Bearer' })
  })

  it('reports an unreachable or failing session lookup', async () => {
    await expect(fetchMoranSession({ publicUrl: ORIGIN, fetchImpl: rejecting('offline'), token: 't' }))
      .rejects.toMatchObject({ code: 'network', message: `Could not reach ${ORIGIN}: offline` })
    await expect(fetchMoranSession({ publicUrl: ORIGIN, fetchImpl: rejecting(new TypeError('reset')), token: 't' }))
      .rejects.toMatchObject({ code: 'network', message: `Could not reach ${ORIGIN}: reset` })
    const aborted = new AbortController()
    aborted.abort()
    await expect(fetchMoranSession({ publicUrl: ORIGIN, fetchImpl: rejecting(new TypeError('aborted')), token: 't', signal: aborted.signal }))
      .rejects.toMatchObject({ code: 'cancelled' })
    await expect(fetchMoranSession({ publicUrl: ORIGIN, fetchImpl: scripted({ status: 500, body: {} }).fetchImpl, token: 't' }))
      .rejects.toMatchObject({ code: 'server', status: 500 })
    await expect(fetchMoranSession({ publicUrl: ORIGIN, fetchImpl: scripted({ status: 403, body: { error: 'forbidden' } }).fetchImpl, token: 't' }))
      .rejects.toMatchObject({ code: 'server', status: 403 })
  })
})
