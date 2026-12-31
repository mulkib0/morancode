/**
 * 환영 창의 MoRan 로그인 흐름: 교사·학생(반 포함) 저장, 그 밖의 역할 거절(새 토큰을 끊고 파일을 그대로 둠), 만료, 취소, 링크 복사.
 * 서버는 픽스처 꼴로 답하는 모의 fetch이고 파일은 임시 폴더에만 쓴다.
 */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { WelcomeLoginView } from '../src/welcome-api.ts'
import { moranCredentialsPath, readMoranCredentials, writeMoranCredentials } from '../src/moran/credentials.ts'
import { MoranLoginController } from '../src/moran/login-controller.ts'
import { formatMoranMessage, moranMessages } from '../src/moran/messages.ts'

const ORIGIN = 'http://127.0.0.1:5031'
const roots: string[] = []
afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }) })

type Reply = { status: number; body: unknown }
const deviceCode: Reply = { status: 200, body: {
  device_code: 'dvc_secret', user_code: 'WDJB-MJHT', verification_uri: `${ORIGIN}/cli/connect`,
  verification_uri_complete: `${ORIGIN}/cli/connect?code=WDJB-MJHT`, expires_in: 900, interval: 5,
} }
const pending: Reply = { status: 400, body: { error: 'authorization_pending' } }
const token = (value: string): Reply => ({ status: 200, body: { access_token: value, token_type: 'bearer', moran: { username: 'u', role: 'teacher', name: '모란 선생님' } } })
const session = (username: string, role: string, classroom: unknown = null, id: unknown = '1'): Reply => ({ status: 200, body: {
  user: { id, username, role }, organization: role === 'teacher' ? { name: '모란중학교' } : null, classroom, aliases: [{ alias: 'basic', label: '기본' }],
} })

/** 경로별로 차례로 답한다. 토큰 끊기는 늘 200이고 어떤 토큰을 끊었는지 남긴다. */
function server(routes: Record<string, Reply[]>) {
  const revoked: string[] = []
  const fetchImpl = vi.fn((url: string, init?: RequestInit) => {
    const path = new URL(url).pathname
    if (path === '/api/cli/tokens/self') {
      revoked.push(new Headers(init?.headers).get('authorization')?.replace('Bearer ', '') ?? '')
      return Promise.resolve(Response.json({ ok: true }))
    }
    const next = routes[path]?.shift()
    if (next === undefined) return Promise.reject(new Error(`unexpected ${path}`))
    return Promise.resolve(Response.json(next.body, { status: next.status }))
  })
  return { fetchImpl, revoked }
}

function setup(routes: Record<string, Reply[]>, hold = false) {
  const root = mkdtempSync(join(tmpdir(), 'moran-login-'))
  roots.push(root)
  const credentialsPath = moranCredentialsPath(join(root, 'home'))
  const { fetchImpl, revoked } = server(routes)
  const views: WelcomeLoginView[] = []
  const opened: string[] = []
  const clipboard: string[] = []
  let time = 0
  let settle: () => void = () => {}
  const settled = new Promise<void>((resolve) => { settle = resolve })
  const controller = new MoranLoginController({
    publicUrl: ORIGIN, credentialsPath, fetchImpl,
    openExternal: (url) => { opened.push(url); return Promise.resolve() },
    writeClipboard: (text) => { clipboard.push(text) },
    publish: (view) => {
      views.push(view)
      if (view.attempt !== null && ['succeeded', 'failed', 'expired', 'cancelled'].includes(view.attempt.phase)) settle()
    },
    now: () => time,
    // hold: 승인을 기다리는 동안 멈춰 두고 취소(abort)로만 풀린다.
    sleep: (ms, signal) => {
      if (hold) return new Promise<void>((_resolve, reject) => { signal?.addEventListener('abort', () => { reject(new Error('aborted')) }) })
      time += ms
      return Promise.resolve()
    },
    clientName: 'test',
  })
  return { controller, credentialsPath, revoked, views, opened, clipboard, settled, phases: () => views.map(view => view.attempt?.phase) }
}

describe('MoRan login controller', () => {
  it('stores a teacher sign-in, revokes the token it replaces, and resolves the account', async () => {
    const flow = setup({
      '/api/cli/device/code': [deviceCode],
      '/api/cli/device/token': [pending, token('mrn_new')],
      '/api/cli/session': [session('teacher1', 'teacher')],
    })
    writeMoranCredentials({ token: 'mrn_old', publicUrl: ORIGIN, username: 'cli-user', role: 'student' }, flow.credentialsPath)
    const first = await flow.controller.start()
    expect(first.attempt?.phase).toBe('initializing')
    const account = await flow.controller.signedIn
    expect(account).toEqual({ publicUrl: ORIGIN, info: { name: '모란 선생님', role: 'teacher', username: 'teacher1', organization: '모란중학교', classroom: null } })
    expect(flow.phases()).toEqual(['waiting-browser', 'exchanging', 'committing', 'succeeded'])
    expect(flow.views.at(-1)?.status).toBe('signed-in')
    expect(flow.opened).toEqual([`${ORIGIN}/cli/connect?code=WDJB-MJHT`])
    expect(flow.revoked).toEqual(['mrn_old'])
    expect(readMoranCredentials(flow.credentialsPath)).toMatchObject({
      version: 1, token: 'mrn_new', publicUrl: ORIGIN, username: 'teacher1', role: 'teacher', name: '모란 선생님', organization: '모란중학교',
      userId: '1',
    })
    expect(readMoranCredentials(flow.credentialsPath)).not.toHaveProperty('classroom')
  })

  it('stores a student sign-in with the user id and classroom', async () => {
    const flow = setup({
      '/api/cli/device/code': [deviceCode],
      '/api/cli/device/token': [token('mrn_student')],
      '/api/cli/session': [session('student1', 'student', { name: '2학년 3반' }, 'u-7')],
    })
    await flow.controller.start()
    const account = await flow.controller.signedIn
    expect(account.info).toEqual({ name: '모란 선생님', role: 'student', username: 'student1', organization: null, classroom: '2학년 3반' })
    expect(flow.revoked).toEqual([])
    expect(readMoranCredentials(flow.credentialsPath)).toMatchObject({
      version: 1, token: 'mrn_student', username: 'student1', role: 'student', userId: 'u-7', classroom: { name: '2학년 3반' },
    })
  })

  it('leaves out an absent user id', async () => {
    const flow = setup({
      '/api/cli/device/code': [deviceCode],
      '/api/cli/device/token': [token('mrn_student')],
      '/api/cli/session': [session('student1', 'student', null, null)],
    })
    await flow.controller.start()
    await flow.controller.signedIn
    expect(readMoranCredentials(flow.credentialsPath)).not.toHaveProperty('userId')
  })

  it('shows the device code and link but never the device code secret or token', async () => {
    const flow = setup({
      '/api/cli/device/code': [deviceCode],
      '/api/cli/device/token': [token('mrn_new')],
      '/api/cli/session': [session('teacher1', 'teacher')],
    })
    await flow.controller.start()
    await flow.controller.signedIn
    const waiting = flow.views.find(view => view.attempt?.phase === 'waiting-browser')
    expect(waiting?.attempt).toMatchObject({ userCode: 'WDJB-MJHT', verificationUrl: `${ORIGIN}/cli/connect?code=WDJB-MJHT`, expiresAt: 900_000 })
    expect(JSON.stringify(flow.views)).not.toMatch(/dvc_secret|mrn_new/)
  })

  it('revokes the token of any other role, keeps the existing credentials.json, and shows the denied page', async () => {
    const flow = setup({
      '/api/cli/device/code': [deviceCode],
      '/api/cli/device/token': [token('mrn_student')],
      '/api/cli/session': [session('admin1', 'admin')],
    })
    writeMoranCredentials({ token: 'mrn_cli', publicUrl: ORIGIN, username: 'cli-user', role: 'teacher' }, flow.credentialsPath)
    const before = readFileSync(flow.credentialsPath, 'utf8')
    await flow.controller.start()
    await flow.settled
    expect(flow.views.at(-1)?.attempt).toMatchObject({ phase: 'failed', errorCode: 'role-denied' })
    expect(flow.revoked).toEqual(['mrn_student'])
    expect(readFileSync(flow.credentialsPath, 'utf8')).toBe(before)
  })

  it('reports an expired code as expired and revokes nothing', async () => {
    const flow = setup({
      '/api/cli/device/code': [{ status: 200, body: { ...(deviceCode.body as object), expires_in: 10 } }],
      '/api/cli/device/token': [pending, pending],
    })
    await flow.controller.start()
    await flow.settled
    expect(flow.views.at(-1)?.attempt?.phase).toBe('expired')
    expect(flow.revoked).toEqual([])
  })

  it('maps a browser refusal and an unreachable server to failure codes', async () => {
    const denied = setup({ '/api/cli/device/code': [deviceCode], '/api/cli/device/token': [{ status: 400, body: { error: 'access_denied' } }] })
    await denied.controller.start()
    await denied.settled
    expect(denied.views.at(-1)?.attempt).toMatchObject({ phase: 'failed', errorCode: 'access-denied' })
    const offline = setup({})
    await offline.controller.start()
    await offline.settled
    expect(offline.views.at(-1)?.attempt).toMatchObject({ phase: 'failed', errorCode: 'network' })
  })

  it('cancels a waiting attempt and copies only the current link', async () => {
    const flow = setup({ '/api/cli/device/code': [deviceCode] }, true)
    const started = await flow.controller.start()
    await vi.waitFor(() => { expect(flow.controller.view().attempt?.phase).toBe('waiting-browser') })
    const id = started.attempt?.id
    if (id === undefined) throw new Error('missing attempt')
    await flow.controller.copyLink(id)
    expect(flow.clipboard).toEqual([`${ORIGIN}/cli/connect?code=WDJB-MJHT`])
    const cancelled = await flow.controller.cancel(id)
    expect(cancelled.attempt?.phase).toBe('cancelled')
    await expect(flow.controller.copyLink(id)).rejects.toThrow()
    expect(readMoranCredentials(flow.credentialsPath)).toBeUndefined()
  })
})

describe('MoRan login controller failures and defaults', () => {
  const finished = (flow: ReturnType<typeof setup>) => flow.settled.then(() => flow.views.at(-1)?.attempt)

  it.each<[string, () => Record<string, Reply[]>]>([
    ['rate-limited', () => ({ '/api/cli/device/code': [{ status: 429, body: {} }] })],
    ['outdated', () => ({ '/api/cli/device/code': [{ status: 410, body: {} }] })],
    ['classroom-inactive', () => ({ '/api/cli/device/code': [deviceCode], '/api/cli/device/token': [token('mrn_x')],
      '/api/cli/session': [{ status: 403, body: { error: 'classroom_inactive' } }] })],
    ['server', () => ({ '/api/cli/device/code': [deviceCode], '/api/cli/device/token': [token('mrn_x')],
      '/api/cli/session': [{ status: 500, body: {} }] })],
  ])('shows %s and revokes a token it did not store', async (errorCode, routes) => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const flow = setup(routes())
    expect(flow.controller.view()).toEqual({ status: 'signed-out', attempt: null })
    await flow.controller.start()
    expect(await finished(flow)).toMatchObject({ phase: 'failed', errorCode })
    expect(flow.revoked).toEqual(errorCode === 'rate-limited' || errorCode === 'outdated' ? [] : ['mrn_x'])
  })

  it('shows a server failure for an error outside the sign-in service', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
    const root = mkdtempSync(join(tmpdir(), 'moran-login-'))
    roots.push(root)
    const views: WelcomeLoginView[] = []
    const controller = new MoranLoginController({
      publicUrl: ORIGIN, credentialsPath: moranCredentialsPath(join(root, 'home')), fetchImpl: server({ '/api/cli/device/code': [deviceCode] }).fetchImpl,
      openExternal: () => Promise.reject(new Error('no browser')), writeClipboard: () => {}, publish: (view) => { views.push(view) },
      // oxlint-disable-next-line typescript/prefer-promise-reject-errors -- a non-Error failure outside sign-in is the scenario.
      sleep: () => Promise.reject('clock stopped'),
    })
    await controller.start()
    await vi.waitFor(() => { expect(views.at(-1)?.attempt).toMatchObject({ phase: 'failed', errorCode: 'server' }) })
    expect(logged).toHaveBeenCalledWith('moran login: sign-in failed', 'clock stopped')
  })

  it('reports a credentials file it cannot write as a storage failure', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
    const flow = setup({ '/api/cli/device/code': [deviceCode], '/api/cli/device/token': [token('mrn_new')], '/api/cli/session': [session('teacher1', 'teacher')] })
    // 폴더 자리에 파일이 있으면 credentials.json을 만들 수 없다.
    const blocked = join(flow.credentialsPath, '..')
    rmSync(blocked, { recursive: true, force: true })
    writeFileSync(blocked, 'not a folder')
    await flow.controller.start()
    expect(await finished(flow)).toMatchObject({ phase: 'failed', errorCode: 'storage' })
    expect(logged).toHaveBeenCalledWith('moran login: could not save credentials', expect.any(String))
    expect(flow.revoked).toEqual(['mrn_new'])
  })

  it('saves no name when the token response has none', async () => {
    const flow = setup({ '/api/cli/device/code': [deviceCode], '/api/cli/device/token': [{ status: 200, body: { access_token: 'mrn_new' } }],
      '/api/cli/session': [session('teacher1', 'teacher')] })
    await flow.controller.start()
    expect((await flow.controller.signedIn).info.name).toBeNull()
    expect(readMoranCredentials(flow.credentialsPath)).not.toHaveProperty('name')
  })

  it('stops without saving when the window closes while the account is looked up', async () => {
    const flow = setup({ '/api/cli/device/code': [deviceCode], '/api/cli/device/token': [token('mrn_new')] })
    const fetchImpl = flow.controller['options'].fetchImpl
    if (fetchImpl === undefined) throw new Error('missing fetch')
    vi.mocked(fetchImpl).mockImplementation((url: string, init?: RequestInit) => {
      const path = new URL(url).pathname
      if (path === '/api/cli/session') {
        flow.controller.dispose()
        return Promise.resolve(Response.json(session('teacher1', 'teacher').body))
      }
      if (path === '/api/cli/tokens/self') {
        flow.revoked.push(new Headers(init?.headers).get('authorization')?.replace('Bearer ', '') ?? '')
        return Promise.resolve(Response.json({ ok: true }))
      }
      return Promise.resolve(Response.json(path === '/api/cli/device/code' ? deviceCode.body : token('mrn_new').body))
    })
    await flow.controller.start()
    await vi.waitFor(() => { expect(flow.revoked).toEqual(['mrn_new']) })
    expect(flow.phases()).not.toContain('committing')
    expect(readMoranCredentials(flow.credentialsPath)).toBeUndefined()
  })

  it('cancels the previous attempt quietly when a new one starts, and ignores stale or finished ids', async () => {
    const flow = setup({ '/api/cli/device/code': [deviceCode, deviceCode] }, true)
    const first = await flow.controller.start()
    await vi.waitFor(() => { expect(flow.controller.view().attempt?.phase).toBe('waiting-browser') })
    const second = await flow.controller.start()
    await vi.waitFor(() => { expect(flow.controller.view().attempt?.phase).toBe('waiting-browser') })
    const firstId = first.attempt?.id
    const secondId = second.attempt?.id
    if (firstId === undefined || secondId === undefined) throw new Error('missing attempt')
    expect(flow.views.filter(view => view.attempt?.id === firstId && view.attempt.phase === 'cancelled')).toEqual([])
    expect((await flow.controller.cancel(firstId)).attempt?.id).toBe(secondId)
    await expect(flow.controller.copyLink(firstId)).rejects.toThrow()
    await flow.controller.cancel(secondId)
    expect((await flow.controller.cancel(secondId)).attempt?.phase).toBe('cancelled')
  })

  it('uses the global fetch, the real clock and waiting, and the default client name when none are given', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    try {
      const root = mkdtempSync(join(tmpdir(), 'moran-login-'))
      roots.push(root)
      const { fetchImpl } = server({
        '/api/cli/device/code': [{ status: 200, body: { ...(deviceCode.body as object), interval: 1 } }],
        '/api/cli/device/token': [token('mrn_new')],
        '/api/cli/session': [session('teacher1', 'teacher')],
      })
      vi.spyOn(globalThis, 'fetch').mockImplementation((input, init) => fetchImpl(input as string, init))
      const controller = new MoranLoginController({
        publicUrl: ORIGIN, credentialsPath: moranCredentialsPath(join(root, 'home')),
        openExternal: () => Promise.resolve(), writeClipboard: () => {}, publish: () => {},
      })
      await controller.start()
      await vi.waitFor(async () => {
        await vi.advanceTimersByTimeAsync(1_000)
        expect(controller.view().status).toBe('signed-in')
      })
      expect(fetchImpl.mock.calls[0]?.[1]?.body).toContain('· MoRanCode')
      expect(fetchImpl.mock.calls[0]?.[1]?.body).not.toContain('MoRanCode Desktop')
    } finally {
      vi.useRealTimers()
      vi.restoreAllMocks()
    }
  })
})

describe('welcome copy for the roles that can sign in', () => {
  it('tells teachers and students they can sign in, in Korean by default and in English for en locales', () => {
    expect(moranMessages('ko').welcome.teacherOnly).toBe('교사 계정과 moran.school 학생 반 계정으로 로그인할 수 있어요.')
    expect(moranMessages('zh-CN').welcome.deniedTitle).toBe('교사·학생 계정으로만 로그인할 수 있어요')
    expect(moranMessages('en').welcome.deniedTitle).toBe('Teacher and student accounts only')
    expect(moranMessages('en-GB').welcome.teacherOnly).toBe('Teacher accounts and moran.school student class accounts can sign in.')
  })

  it('leaves an unknown placeholder in place', () => {
    expect(formatMoranMessage('{name} · {missing}', { name: '모란' })).toBe('모란 · {missing}')
  })
})
