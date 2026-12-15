/**
 * 연수 코드로 시작: 입력 정규화·표기, 교환 클라이언트의 오류 분기, 환영 창 컨트롤러의 `credentials.json` 쓰기, 시작 판정의 기간 검사.
 * 서버는 계약(moran `docs/morancode-training-code-2026-12-11.md`) 꼴로 답하는 모의 fetch이고 파일은 임시 폴더에만 쓴다.
 */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { decideMoranStartup } from '../src/moran/account.ts'
import { moranCredentialsPath, readMoranCredentials, writeMoranCredentials, type MoranCredentials } from '../src/moran/credentials.ts'
import { MoranLoginController } from '../src/moran/login-controller.ts'
import { saveTrainingProfile } from '../src/moran/save-training-profile.ts'
import { trainingProfile } from '../src/moran/training-profile.ts'
import { normalizeTrainingCode, trainingCodeInput } from '../src/moran/training-code.ts'
import { MoranTrainingError, redeemTrainingCode, trainingErrorCodeOf } from '../src/moran/training-redeem.ts'

const participant = { name: '김하늘', affiliation: '모란초등학교' }
const ORIGIN = 'http://127.0.0.1:5031'
const NOW = Date.parse('2026-12-11T03:00:00.000Z')
const EXPIRES = '2027-01-10T03:00:00.000Z'
const roots: string[] = []
afterEach(() => {
  vi.restoreAllMocks()
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
})

function tempDir(): string {
  const root = mkdtempSync(join(tmpdir(), 'moran-training-'))
  roots.push(root)
  return root
}

const granted = (overrides: Record<string, unknown> = {}): Record<string, unknown> => ({
  access_token: 'mrn_training_secret', token_type: 'bearer', expires_at: EXPIRES,
  moran: { username: 'training-0a1b2c3d', role: 'teacher', name: null },
  training: { label: '12월 WOW 직무연수', expires_at: EXPIRES },
  ...overrides,
})

const failure = (status: number, code?: string): Response =>
  Response.json(code === undefined ? {} : { error: { message: '서버 글', type: 'invalid_request_error', code } }, { status })

describe('연수 코드 입력', () => {
  it.each([
    ['abc-123', 'ABC123'],
    ['ABC123', 'ABC123'],
    [' a b c 1 2 3 ', 'ABC123'],
    ['abc–123', 'ABC123'],
    ['abc 123', 'ABC123'],
    // 한글 자판 상태로 친 글자: 낱자, 조합된 음절, 겹받침.
    ['ㅁㅠㅊ-123', 'ABC123'],
    ['뮻123', 'ABC123'],
    ['ㅂㅈㄷㄱㅅㅛ', 'QWERTY'],
    ['갃12', 'RKRT12'],
    ['ㅙ1234', 'HO1234'],
  ])('normalizes %j to %j', (input, expected) => {
    expect(normalizeTrainingCode(input)).toBe(expected)
  })

  it.each(['', 'ABC12', 'ABC1234', 'AB.123', 'ABC_123', 'ABC/123', '가나다라마바사'])('rejects %j', (input) => {
    expect(normalizeTrainingCode(input)).toBeUndefined()
  })

  it.each([
    ['', ''],
    ['a', 'A'],
    ['abc', 'ABC'],
    ['abc1', 'ABC-1'],
    ['abc-123', 'ABC-123'],
    ['ABC-123XYZ', 'ABC-123'],
    ['ab c.1', 'ABC-1'],
    ['abc--12', 'ABC-12'],
    ['뮻2', 'ABC-2'],
  ])('shows %j in the field as %j', (input, expected) => {
    expect(trainingCodeInput(input)).toBe(expected)
  })

  it('keeps a formatted value stable when it is typed again', () => {
    expect(trainingCodeInput(trainingCodeInput('xyz789'))).toBe('XYZ-789')
  })
})

describe('연수 코드 교환 클라이언트', () => {
  it('posts the code and client name to the redeem route and reads the grant', async () => {
    const fetchImpl = vi.fn((_url: string, _init?: RequestInit) => Promise.resolve(Response.json(granted())))
    await expect(redeemTrainingCode({ publicUrl: ORIGIN, code: 'ABC123', clientName: 'test', fetchImpl })).resolves.toEqual({
      token: 'mrn_training_secret', expiresAt: EXPIRES, username: 'training-0a1b2c3d', role: 'teacher', name: null, label: '12월 WOW 직무연수',
    })
    const [url, init] = fetchImpl.mock.calls[0]!
    expect(url).toBe(`${ORIGIN}/api/cli/training/redeem`)
    expect(init?.method).toBe('POST')
    expect(new Headers(init?.headers).get('content-type')).toBe('application/json')
    expect(JSON.parse(init?.body as string)).toEqual({ code: 'ABC123', client_name: 'test' })
    expect(new Headers(init?.headers).has('authorization')).toBe(false)
  })

  it('falls back to the training expiry, a teacher role, and no label', async () => {
    const body = granted({ expires_at: undefined, moran: { username: 'training-1', role: 'admin' }, training: { expires_at: '2027-01-10T12:00:00+09:00' } })
    const grant = await redeemTrainingCode({ publicUrl: ORIGIN, code: 'ABC123', fetchImpl: () => Promise.resolve(Response.json(body)) })
    expect(grant).toMatchObject({ expiresAt: '2027-01-10T03:00:00.000Z', role: 'teacher', name: null, label: null })
  })

  it.each([
    [400, 'invalid_code', 'invalid_code'],
    [410, 'code_closed', 'code_closed'],
    [409, 'code_full', 'code_full'],
    [429, 'rate_limited', 'rate_limited'],
    // 본문 코드가 없으면 상태로 고른다.
    [400, undefined, 'invalid_code'],
    [410, undefined, 'code_closed'],
    [409, undefined, 'code_full'],
    [429, undefined, 'rate_limited'],
    // 계약 밖 코드와 상태는 server다.
    [400, 'invalid_request', 'invalid_code'],
    [404, undefined, 'server'],
    [500, 'internal', 'server'],
    [503, undefined, 'server'],
  ] as const)('maps HTTP %i with code %s to %s', async (status, code, expected) => {
    const error = await redeemTrainingCode({ publicUrl: ORIGIN, code: 'ABC123', fetchImpl: () => Promise.resolve(failure(status, code)) })
      .then(() => undefined, (thrown: unknown) => thrown)
    expect(error).toBeInstanceOf(MoranTrainingError)
    expect(error).toMatchObject({ code: expected, status })
  })

  it('reads a string error body and ignores a non-JSON body', () => {
    expect(trainingErrorCodeOf(500, { error: 'code_full' })).toBe('code_full')
    expect(trainingErrorCodeOf(502, {})).toBe('server')
  })

  it('reports an unreachable server as network without the code', async () => {
    const error = await redeemTrainingCode({ publicUrl: ORIGIN, code: 'ABC123', fetchImpl: () => Promise.reject(new Error('ECONNREFUSED')) })
      .then(() => undefined, (thrown: unknown) => thrown)
    expect(error).toMatchObject({ code: 'network', status: undefined })
    expect(String(error)).not.toContain('ABC123')
  })

  it.each([
    ['no token', granted({ access_token: '' })],
    ['no username', granted({ moran: { role: 'teacher' } })],
    ['no expiry', granted({ expires_at: 'soon', training: { label: 'x' } })],
    ['not an object', ['mrn']],
  ])('treats a grant with %s as a server failure', async (_label, body) => {
    const error = await redeemTrainingCode({ publicUrl: ORIGIN, code: 'ABC123', fetchImpl: () => Promise.resolve(Response.json(body)) })
      .then(() => undefined, (thrown: unknown) => thrown)
    expect(error).toMatchObject({ code: 'server', status: 200 })
  })

  it('treats a non-JSON success as a server failure', async () => {
    const error = await redeemTrainingCode({ publicUrl: ORIGIN, code: 'ABC123', fetchImpl: () => Promise.resolve(new Response('ok')) })
      .then(() => undefined, (thrown: unknown) => thrown)
    expect(error).toMatchObject({ code: 'server' })
  })
})

/** 교환은 차례로 준 답을 쓰고, 토큰 끊기는 늘 200이며 어떤 토큰을 끊었는지 남긴다. */
function setup(replies: (() => Promise<Response>)[], credentialsPath?: string) {
  const root = tempDir()
  const path = credentialsPath ?? moranCredentialsPath(join(root, 'home'))
  const revoked: string[] = []
  const redeemed: unknown[] = []
  const fetchImpl = vi.fn((url: string, init?: RequestInit) => {
    const route = new URL(url).pathname
    if (route === '/api/cli/tokens/self') {
      revoked.push(new Headers(init?.headers).get('authorization')?.replace('Bearer ', '') ?? '')
      return Promise.resolve(Response.json({ ok: true }))
    }
    if (route !== '/api/cli/training/redeem') return Promise.reject(new Error(`unexpected ${route}`))
    redeemed.push(JSON.parse(init?.body as string))
    const next = replies.shift()
    return next === undefined ? Promise.reject(new Error('no reply')) : next()
  })
  const controller = new MoranLoginController({
    publicUrl: ORIGIN, credentialsPath: path, fetchImpl,
    openExternal: () => Promise.resolve(),
    writeClipboard: () => undefined,
    publish: () => undefined,
    now: () => NOW,
    clientName: 'test',
  })
  return { controller, path, revoked, redeemed, fetchImpl }
}

describe('환영 창 컨트롤러: 연수 코드로 시작', () => {
  it('writes the training credentials, revokes the token it replaces, and resolves the account', async () => {
    const flow = setup([() => Promise.resolve(Response.json(granted()))])
    writeMoranCredentials({ token: 'mrn_old', publicUrl: ORIGIN, username: 'training-old', role: 'teacher', kind: 'training', expiresAt: '2026-12-01T00:00:00.000Z' }, flow.path)
    await expect(flow.controller.redeemTraining(' abc-123 ', participant)).resolves.toEqual({ ok: true })
    expect(flow.redeemed).toEqual([{ code: 'ABC123', client_name: 'test' }])
    expect(flow.revoked).toEqual(['mrn_old'])
    const stored = readMoranCredentials(flow.path)
    expect(stored).toMatchObject({
      version: 1, token: 'mrn_training_secret', publicUrl: ORIGIN, username: 'training-0a1b2c3d', role: 'teacher',
      organization: '12월 WOW 직무연수', kind: 'training', expiresAt: EXPIRES,
    })
    expect(stored).toMatchObject({ name: participant.name, trainingAffiliation: participant.affiliation })
    await expect(flow.controller.signedIn).resolves.toEqual({
      publicUrl: ORIGIN,
      info: {
        name: participant.name, role: 'teacher', username: 'training-0a1b2c3d', organization: '12월 WOW 직무연수', classroom: null,
        training: { expiresAt: EXPIRES, affiliation: participant.affiliation },
      },
    })
  })

  it('refuses a malformed code without calling the server', async () => {
    const flow = setup([])
    await expect(flow.controller.redeemTraining('abc-12', participant)).resolves.toEqual({ ok: false, error: 'invalid_code' })
    expect(flow.fetchImpl).not.toHaveBeenCalled()
  })

  it.each(['invalid_code', 'code_closed', 'code_full', 'rate_limited'] as const)('passes the server refusal %s through and writes nothing', async (code) => {
    const status = { invalid_code: 400, code_closed: 410, code_full: 409, rate_limited: 429 }[code]
    const flow = setup([() => Promise.resolve(failure(status, code))])
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    await expect(flow.controller.redeemTraining('ABC-123', participant)).resolves.toEqual({ ok: false, error: code })
    expect(existsSync(flow.path)).toBe(false)
    expect(flow.revoked).toEqual([])
  })

  it('reports a network failure and lets the next attempt succeed', async () => {
    const flow = setup([() => Promise.reject(new Error('offline')), () => Promise.resolve(Response.json(granted()))])
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    await expect(flow.controller.redeemTraining('ABC-123', participant)).resolves.toEqual({ ok: false, error: 'network' })
    await expect(flow.controller.redeemTraining('ABC-123', participant)).resolves.toEqual({ ok: true })
    expect(flow.redeemed).toHaveLength(2)
  })

  it('sends one request when the code is submitted twice', async () => {
    const reply = Promise.withResolvers<Response>()
    const flow = setup([() => reply.promise])
    const first = flow.controller.redeemTraining('ABC-123', participant)
    const second = flow.controller.redeemTraining('ABC-123', participant)
    reply.resolve(Response.json(granted()))
    await expect(Promise.all([first, second])).resolves.toEqual([{ ok: true }, { ok: true }])
    expect(flow.redeemed).toHaveLength(1)
  })

  it('revokes and refuses a grant that has already ended', async () => {
    const flow = setup([() => Promise.resolve(Response.json(granted({ expires_at: '2026-12-01T00:00:00.000Z' })))])
    await expect(flow.controller.redeemTraining('ABC-123', participant)).resolves.toEqual({ ok: false, error: 'server' })
    expect(flow.revoked).toEqual(['mrn_training_secret'])
    expect(existsSync(flow.path)).toBe(false)
  })

  it('revokes the new token and reports storage when credentials.json cannot be written', async () => {
    const root = tempDir()
    // 홈 자리에 파일이 있어 폴더를 만들 수 없다.
    writeFileSync(join(root, 'home'), 'not a folder')
    const flow = setup([() => Promise.resolve(Response.json(granted()))], moranCredentialsPath(join(root, 'home')))
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    await expect(flow.controller.redeemTraining('ABC-123', participant)).resolves.toEqual({ ok: false, error: 'storage' })
    expect(flow.revoked).toEqual(['mrn_training_secret'])
  })

  it('stops a pending exchange when the window closes', async () => {
    let signal: AbortSignal | undefined
    const flow = setup([])
    flow.fetchImpl.mockImplementationOnce((_url: string, init?: RequestInit) => {
      signal = init?.signal ?? undefined
      return new Promise<Response>((_resolve, reject) => { signal?.addEventListener('abort', () => { reject(new Error('aborted')) }) })
    })
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const result = flow.controller.redeemTraining('ABC-123', participant)
    flow.controller.dispose()
    await expect(result).resolves.toEqual({ ok: false, error: 'network' })
    expect(signal?.aborted).toBe(true)
  })
})

describe('연수 코드 자격의 시작 판정', () => {
  const training: MoranCredentials = {
    version: 1, token: 'mrn_training', publicUrl: ORIGIN, username: 'training-0a1b2c3d', role: 'teacher',
    organization: '12월 WOW 직무연수', kind: 'training', expiresAt: EXPIRES, savedAt: '2026-12-11T03:00:00.000Z',
  }

  it('opens a grant before it ends with its training facts', () => {
    expect(decideMoranStartup(training, false, NOW)).toEqual({
      kind: 'ready',
      account: {
        publicUrl: ORIGIN,
        info: {
          name: null, role: 'teacher', username: 'training-0a1b2c3d', organization: '12월 WOW 직무연수', classroom: null,
          training: { expiresAt: EXPIRES },
        },
      },
    })
  })

  it('sends an ended grant to the welcome window, or to local mode when that was chosen', () => {
    const ended = Date.parse(EXPIRES)
    expect(decideMoranStartup(training, false, ended)).toEqual({ kind: 'sign-in', reason: 'training-expired' })
    expect(decideMoranStartup(training, true, ended)).toEqual({ kind: 'local' })
  })

  it('leaves a grant without a recorded end to the server', () => {
    const { expiresAt: _ignored, ...noEnd } = training
    expect(decideMoranStartup(noEnd, false, NOW)).toMatchObject({ kind: 'ready', account: { info: { training: { expiresAt: null } } } })
  })

  it('does not add training facts to a device sign-in', () => {
    const { kind: _kind, expiresAt: _expires, ...device } = training
    const decision = decideMoranStartup(device, false, Date.parse('2030-01-01T00:00:00.000Z'))
    expect(decision.kind === 'ready' ? decision.account.info : undefined).not.toHaveProperty('training')
  })
})

describe('credentials.json의 연수 코드 칸', () => {
  function stored(fields: Record<string, unknown>): MoranCredentials | undefined {
    const path = moranCredentialsPath(join(tempDir(), 'home'))
    mkdirSync(join(path, '..'), { recursive: true })
    writeFileSync(path, JSON.stringify({ version: 1, token: 'mrn', publicUrl: ORIGIN, savedAt: '', ...fields }))
    return readMoranCredentials(path)
  }

  it('keeps the kind and a readable end, normalized to ISO', () => {
    expect(stored({ kind: 'training', expiresAt: '2027-01-10T12:00:00+09:00' })).toMatchObject({ kind: 'training', expiresAt: EXPIRES })
  })

  it.each([
    [{ kind: 'device', expiresAt: EXPIRES }, false],
    [{ kind: 'training', expiresAt: 'never' }, true],
    [{ kind: 'training', expiresAt: 42 }, true],
    [{ expiresAt: EXPIRES }, false],
  ] as const)('drops fields that do not fit: %j', (fields, training) => {
    const read = stored(fields)
    expect(read).toBeDefined()
    if (!training) expect(read).not.toHaveProperty('kind')
    expect(read).not.toHaveProperty('expiresAt')
  })

  it('writes the fields the CLI ignores without changing the file version', () => {
    const path = moranCredentialsPath(join(tempDir(), 'home'))
    writeMoranCredentials({ token: 'mrn', publicUrl: ORIGIN, username: 'training-1', role: 'teacher', kind: 'training', expiresAt: EXPIRES }, path)
    expect(JSON.parse(readFileSync(path, 'utf8'))).toMatchObject({ version: 1, kind: 'training', expiresAt: EXPIRES })
  })
})

describe('연수 참여자 프로필', () => {
  it('앞뒤 공백을 빼고 소속·성명 외의 값은 버린다', () => {
    expect(trainingProfile({ name: ' 김하늘 ', affiliation: ' 모란초등학교 ', token: 'ignored' })).toEqual(participant)
    for (const input of [null, {}, { ...participant, affiliation: ' ' }, { ...participant, name: ' ' },
      { ...participant, name: 10 }, { ...participant, affiliation: 'x'.repeat(81) }, { ...participant, name: 'x'.repeat(33) }]) {
      expect(trainingProfile(input)).toBeUndefined()
    }
  })

  it('예전 연수 계정도 프로필을 추가하고 수정한 뒤 재실행해도 연수명과 계정 키를 유지한다', () => {
    const path = moranCredentialsPath(tempDir())
    const initial = writeMoranCredentials({
      token: 'original', publicUrl: ORIGIN, role: 'teacher', username: 'training-a', kind: 'training', organization: '겨울 연수',
    }, path)
    const startup = decideMoranStartup(initial)
    if (startup.kind !== 'ready') throw new Error('expected a training account')
    const first = saveTrainingProfile(startup.account, participant, path)
    expect(first?.info.name).toBe('김하늘')
    const edited = saveTrainingProfile(first, { name: '박모란', affiliation: '모란중학교', token: 'ignore' }, path)
    expect(edited?.info).toEqual({
      name: '박모란', username: initial.username, role: 'teacher', classroom: null, organization: '겨울 연수',
      training: { expiresAt: null, affiliation: '모란중학교' },
    })
    const stored = readMoranCredentials(path)
    expect(stored?.token).toBe('original')
    expect(decideMoranStartup(stored)).toEqual({ kind: 'ready', account: edited })
    expect(saveTrainingProfile(edited, { ...participant, name: '' }, path)).toBeUndefined()
    expect(readMoranCredentials(path)).toEqual(stored)
    const { kind: _training, ...device } = initial
    writeMoranCredentials(device, path)
    expect(saveTrainingProfile(edited, participant, path)).toBeUndefined()
    for (const fields of [{ username: 'other' }, { publicUrl: 'https://example.org' }]) {
      const other = writeMoranCredentials({ ...initial, ...fields }, path)
      expect(saveTrainingProfile(edited, participant, path)).toBeUndefined()
      expect(readMoranCredentials(path)?.token).toBe(other.token)
      expect(readMoranCredentials(path)?.name).toBeUndefined()
    }
  })
})
