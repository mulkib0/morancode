/** 계정 서비스 `moranAccount`: 계정 사실, 토큰을 실은 요청, 토큰 비노출, fiber와 함께 내려가기. */
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import type { Agent } from '@deepseek-ai/dsh-agent'
import { Session, SessionId } from '@deepseek-ai/dsh-session'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { MoranAccount, MoranAccountError } from '../src/index.ts'
import { moranAccountKey, readMoranCredentials } from '../src/credentials.ts'
import { cleanup, contractBody, defaultCredentials, mockGateway, moranHome, mount, ORIGIN, TOKEN, writeCredentials } from './support.ts'

afterEach(cleanup)

const STUDENT = defaultCredentials({
  username: 'student1', role: 'student', name: '김모란', organization: '모란중학교', userId: 'u-7', classroom: { id: '12', name: '2학년 3반' },
})

/**
 * 이 실행의 계정별 `DSH_HOME`.
 * @param home - MoRan 홈.
 * @param username - 계정 아이디.
 * @returns 경로.
 */
async function accountHome(home: string, username: string): Promise<string> {
  const runtimeHome = join(home, 'accounts', moranAccountKey(ORIGIN, username), 'dsh')
  await mkdir(runtimeHome, { recursive: true })
  return runtimeHome
}

describe('moranAccount.current', () => {
  it('returns the account facts without the token or origin', async () => {
    const home = await moranHome(STUDENT)
    const ctx = await mount({ MORAN_HOME: home, DSH_HOME: await accountHome(home, 'student1') })
    const account = await ctx.get('moranAccount')?.current()
    expect(account).toEqual({
      userId: 'u-7', username: 'student1', name: '김모란', role: 'student', organization: '모란중학교', classroom: { id: '12', name: '2학년 3반' },
    })
    expect(JSON.stringify(account)).not.toContain(TOKEN)
    expect(JSON.stringify(account)).not.toContain(ORIGIN)
  })

  it('fills absent optional facts with null, as in a sign-in the moran CLI wrote', async () => {
    const ctx = await mount({ MORAN_HOME: await moranHome() })
    expect(await ctx.get('moranAccount')?.current()).toEqual({
      userId: null, username: 'teacher1', name: null, role: 'teacher', organization: null, classroom: null,
    })
  })

  it('keeps a classroom without an id', async () => {
    const ctx = await mount({ MORAN_HOME: await moranHome(defaultCredentials({ role: 'student', classroom: { name: ' 1반 ' } })) })
    expect((await ctx.get('moranAccount')?.current())?.classroom).toEqual({ id: null, name: '1반' })
  })

  it.each([
    ['no file', null],
    ['no username', defaultCredentials({ username: ' ' })],
    ['no role', defaultCredentials({ role: undefined })],
    ['another role', defaultCredentials({ role: 'admin' })],
  ])('has no account with %s', async (_label, credentials) => {
    const ctx = await mount({ MORAN_HOME: await moranHome(credentials) })
    expect(await ctx.get('moranAccount')?.current()).toBeUndefined()
  })

  it('follows a CLI re-login and has no account once another account signs in', async () => {
    const home = await moranHome(STUDENT)
    const ctx = await mount({ MORAN_HOME: home, DSH_HOME: await accountHome(home, 'student1') })
    await writeCredentials(home, { ...STUDENT, classroom: undefined, userId: undefined })
    expect((await ctx.get('moranAccount')?.current())?.classroom).toBeNull()
    await writeCredentials(home, defaultCredentials({ username: 'student2', role: 'student' }))
    expect(await ctx.get('moranAccount')?.current()).toBeUndefined()
  })

  it('goes away with the plugin fiber', async () => {
    const ctx = await mount({ MORAN_HOME: await moranHome() })
    expect(ctx.get('moranAccount')).toBeInstanceOf(MoranAccount)
    await ctx.fiber.dispose()
    expect(ctx.get('moranAccount')).toBeUndefined()
  })
})

describe('moranAccount.fetch', () => {
  it('sends the token only in the authorization header, to the account origin', async () => {
    const gateway = mockGateway()
    const ctx = await mount({ MORAN_HOME: await moranHome() })
    const response = await ctx.moranAccount.fetch('/api/cli/session?x=1', {
      headers: { authorization: 'Bearer caller', 'x-moran-lesson': 'l1' },
    })
    expect(await response.json()).toEqual(contractBody('session_200_model_metadata'))
    const [request] = gateway.seen
    expect(request?.path).toBe('/api/cli/session')
    expect(request?.headers.get('authorization')).toBe(`Bearer ${TOKEN}`)
    expect(request?.headers.get('x-moran-lesson')).toBe('l1')
    expect(request?.headers.get('user-agent')).toMatch(/^MoRanCode-Desktop\/\S+ \(\+https:\/\/www\.moran\.school\)$/)
  })

  it('sends the User-Agent the desktop app passed, without the profile suffix', async () => {
    const gateway = mockGateway()
    const userAgent = 'MoRanCode-Desktop/1.0.61 (+https://www.moran.school)'
    const ctx = await mount({ MORAN_HOME: await moranHome(), DSH_USER_AGENT: userAgent, DSH_USER_AGENT_SUFFIX: 'morancode-profile/desktop' })
    await ctx.moranAccount.fetch('/api/cli/session')
    expect(gateway.seen[0]?.headers.get('user-agent')).toBe(userAgent)
  })

  it('returns a non-2xx response as it is', async () => {
    const gateway = mockGateway()
    gateway.session = () => new Response(null, { status: 401 })
    const ctx = await mount({ MORAN_HOME: await moranHome() })
    expect((await ctx.moranAccount.fetch('/api/cli/session')).status).toBe(401)
  })

  it.each(['https://evil.test/api', '//evil.test/api', '/\\evil.test/api', 'api/cli/session'])('rejects the path %s', async (path) => {
    const gateway = mockGateway()
    const ctx = await mount({ MORAN_HOME: await moranHome() })
    await expect(ctx.moranAccount.fetch(path)).rejects.toMatchObject({ code: 'MORAN_INVALID_PATH' })
    expect(gateway.seen).toEqual([])
  })

  it('fails as signed out without a file, and as changed after another account signs in', async () => {
    mockGateway()
    const signedOut = await mount({ MORAN_HOME: await moranHome(null) })
    await expect(signedOut.moranAccount.fetch('/api/cli/session')).rejects.toBeInstanceOf(MoranAccountError)
    await expect(signedOut.moranAccount.fetch('/api/cli/session')).rejects.toMatchObject({
      code: 'MORAN_SIGNED_OUT', message: 'MoRan에 로그인해 있지 않아요. 앱에서 다시 로그인해 주세요.',
    })
    const home = await moranHome(defaultCredentials({ username: 'student2' }))
    const changed = await mount({ MORAN_HOME: home, DSH_HOME: await accountHome(home, 'student1') })
    await expect(changed.moranAccount.fetch('/api/cli/session')).rejects.toMatchObject({ code: 'MORAN_ACCOUNT_CHANGED' })
  })

  it('reports an unreachable server with the origin only, and passes an abort through', async () => {
    const ctx = await mount({ MORAN_HOME: await moranHome() })
    vi.spyOn(globalThis, 'fetch').mockRejectedValue(new TypeError(`fetch failed ${TOKEN}`))
    const failure = await ctx.moranAccount.fetch('/api/cli/session').catch((error: unknown) => error)
    expect(failure).toMatchObject({ code: 'MORAN_NETWORK', message: `MoRan 서버(${ORIGIN})에 연결하지 못했어요. 인터넷 연결을 확인해 주세요.` })
    expect((failure as Error).message).not.toContain(TOKEN)
    const controller = new AbortController()
    controller.abort()
    const abort = new DOMException('aborted', 'AbortError')
    vi.spyOn(globalThis, 'fetch').mockRejectedValue(abort)
    await expect(ctx.moranAccount.fetch('/api/cli/session', { signal: controller.signal })).rejects.toBe(abort)
  })
})

describe('credentials.json optional fields', () => {
  it('drops malformed optional fields', async () => {
    const home = await moranHome(defaultCredentials({ role: 'admin', name: 7, organization: '', userId: ' ', classroom: { id: 3, name: '' } }))
    expect(await readMoranCredentials(join(home, 'credentials.json'))).toEqual({
      token: TOKEN, origin: ORIGIN, publicUrl: ORIGIN, username: 'teacher1',
    })
    await writeCredentials(home, defaultCredentials({ classroom: 'not an object' }))
    expect(await readMoranCredentials(join(home, 'credentials.json'))).not.toHaveProperty('classroom')
  })

  it('rejects tokens containing whitespace or control characters without leaking the raw token', async () => {
    const badToken = 'mrn_bad_SECRET\r\nX-Injected: 1'
    const home = await moranHome(defaultCredentials({ token: badToken }))
    expect(await readMoranCredentials(join(home, 'credentials.json'))).toBeUndefined()
    const ctx = await mount({ MORAN_HOME: home })
    const err = await ctx.moranAccount.fetch('/api/cli/session').catch((e: unknown) => e)
    expect(err).toMatchObject({ code: 'MORAN_SIGNED_OUT' })
    expect(String(err)).not.toContain('mrn_bad_SECRET')
  })
})

describe('student account Full Access ceiling', () => {
  it('enforces workspace-write ceiling and ask approval for student sessions while leaving teacher sessions uncapped', async () => {
    const studentHome = await moranHome(STUDENT)
    const setCeilings: Array<{ session: Session; mode: string }> = []
    const presetCalls: Array<{ session: Session; preset: string }> = []
    const existingSession = Session.create(SessionId('student-existing'))
    const createdSession = Session.create(SessionId('student-created'))
    const readOnlySession = Session.create(SessionId('student-readonly'))

    const ctx = await mount({ MORAN_HOME: studentHome, DSH_HOME: await accountHome(studentHome, 'student1') }, (c) => {
      c.provide('sandboxPolicy', {
        ceilingOf: (s: Session) => (s === readOnlySession ? 'read-only' : undefined),
        setCeiling: (s: Session, mode: string) => { setCeilings.push({ session: s, mode }) },
        resolve: () => ({ mode: 'danger-full-access', workspaceRoot: '/workspace' }),
      } as never)
      c.provide('permissionPresets', {
        names: ['read-only', 'workspace-write', 'danger-full-access'],
        set: (s: Session, preset: string) => { presetCalls.push({ session: s, preset }) },
      } as never)
      c.provide('approval', {
        overrideOf: () => 'never',
      } as never)
      c.provide('agents', {
        list: () => [{ session: existingSession } as Agent],
      } as never)
    })

    await ctx.serial('agent/created', { agent: { session: createdSession } as Agent, source: 'startup' })
    await ctx.serial('agent/created', { agent: { session: readOnlySession } as Agent, source: 'startup' })

    expect(setCeilings).toEqual([
      { session: existingSession, mode: 'workspace-write' },
      { session: createdSession, mode: 'workspace-write' },
    ])
    expect(presetCalls).toEqual([
      { session: existingSession, preset: 'workspace-write' },
      { session: createdSession, preset: 'workspace-write' },
      { session: readOnlySession, preset: 'read-only' },
    ])

    const teacherHome = await moranHome(defaultCredentials({ role: 'teacher' }))
    const teacherCeilings: string[] = []
    const teacherSession = Session.create(SessionId('teacher-sess'))
    const teacherCtx = await mount({ MORAN_HOME: teacherHome }, (c) => {
      c.provide('sandboxPolicy', {
        ceilingOf: () => undefined,
        setCeiling: (_s: Session, mode: string) => { teacherCeilings.push(mode) },
        resolve: () => ({ mode: 'danger-full-access', workspaceRoot: '/workspace' }),
      } as never)
      c.provide('agents', { list: () => [] } as never)
    })
    await teacherCtx.serial('agent/created', { agent: { session: teacherSession } as Agent, source: 'startup' })
    expect(teacherCeilings).toEqual([])
  })
})
