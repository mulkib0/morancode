/** 오류 분류, 계정 대조, 기본 모델 저장, 토큰 비노출. */
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import type { AgentDefaultModelConfig } from '@deepseek-ai/dsh-agent-default-model'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { accountKeyOfDesktopHome, moranAccountKey } from '../src/credentials.ts'
import type { ContractName } from './support.ts'
import {
  cleanup, contractResponse, defaultCredentials, mockGateway, moranHome, mount, ORIGIN, run, sse, TOKEN, writeCredentials,
} from './support.ts'

afterEach(cleanup)

describe('chat error classification', () => {
  it.each([
    ['chat_401_invalid_token', 'ACCOUNT_TOKEN_INVALID', 401, 'MoRan 로그인이 만료됐어요. 앱에서 다시 로그인해 주세요.'],
    ['chat_402_moran_budget_exhausted', 'QUOTA', 402, '이번 달 MoRan 사용 한도(0크레딧)를 모두 사용했습니다. 다음 달에 다시 시작돼요.'],
    ['chat_402_delegated_student_monthly', 'QUOTA', 402, '이번 달에 쓸 수 있는 사용량을 다 썼어요. 더 필요하면 선생님께 말씀드려 주세요.'],
    ['chat_400_unknown_alias', 'MODEL_UNSUPPORTED', 400, '알 수 없는 모델입니다. 사용 가능: basic'],
    ['chat_502_upstream_error', 'SERVER', 502, 'AI 모델 서버에 연결하지 못했어요. 잠시 뒤 다시 보내 주세요.'],
    ['chat_502_upstream_rejected', 'CONTEXT_WINDOW_EXCEEDED', 502, 'AI 모델이 이 요청을 처리하지 못했어요. 계속되면 /clear로 새 대화를 시작해 보세요.'],
  ] as const)('maps %s to %s', async (fixture: ContractName, code, status, message) => {
    const gateway = mockGateway()
    gateway.chat = () => contractResponse(fixture)
    const ctx = await mount({ MORAN_HOME: await moranHome() })
    expect((await run(ctx, { model: 'basic' })).finish).toEqual({ kind: 'error', failure: { code, status, message } })
  })

  it('keeps a non-context upstream rejection out of retries with a desktop message', async () => {
    const gateway = mockGateway()
    gateway.chat = () => new Response(JSON.stringify({ error: { code: 'upstream_rejected', message: '/clear 안내', detail: 'bad request' } }), { status: 502 })
    const ctx = await mount({ MORAN_HOME: await moranHome() })
    expect((await run(ctx, { model: 'basic' })).finish).toMatchObject({
      kind: 'error', failure: { code: 'HTTP_502', message: 'AI 모델이 이 요청을 처리하지 못했어요. 계속되면 새 대화를 시작해 보세요.' },
    })
  })

  it.each([
    [429, { 'retry-after': '3' }, { code: 'RATE_LIMIT', providerRetryAfterMs: 3_000 }],
    [403, {}, { code: 'HTTP_403', message: '수업이 잠시 멈춰 있어 MoRan을 쓸 수 없어요. 선생님께 물어보세요.' }],
    [503, {}, { code: 'SERVER', message: 'MoRan 요청이 실패했어요(503).' }],
  ] as const)('maps HTTP %i', async (status, headers, failure) => {
    const gateway = mockGateway()
    const body = status === 403 ? { error: { code: 'classroom_inactive', message: 'paused' } } : {}
    gateway.chat = () => new Response(JSON.stringify(body), { status, headers })
    const ctx = await mount({ MORAN_HOME: await moranHome() })
    expect((await run(ctx, { model: 'basic' })).finish).toMatchObject({ kind: 'error', failure: { status, ...failure } })
  })

  it.each([
    // 서버 글이 있으면 그대로(QUOTA 고정 문구·예산 카드로 덮이지 않게 HTTP_402), 없으면 앱 글.
    [{ error: { code: 'training_limit', type: 'invalid_request_error', message: '심화 모델 한도($20)를 다 썼어요. 빠름 모델은 계속 쓸 수 있어요.' } },
      '심화 모델 한도($20)를 다 썼어요. 빠름 모델은 계속 쓸 수 있어요.'],
    [{ error: { code: 'training_limit' } }, '이 모델의 연수 코드 한도를 다 썼어요. 다른 모델은 계속 쓸 수 있어요.'],
  ])('maps a training-code limit 402 to HTTP_402 with the server text: %j', async (body, message) => {
    const gateway = mockGateway()
    gateway.chat = () => new Response(JSON.stringify(body), { status: 402 })
    const ctx = await mount({ MORAN_HOME: await moranHome() })
    expect((await run(ctx, { model: 'deep' })).finish).toEqual({ kind: 'error', failure: { code: 'HTTP_402', status: 402, message } })
  })

  it.each([
    [{ error: { code: 'training_expired', message: '연수 코드로 쓸 수 있는 기간(14일)이 끝났어요.' } }, '연수 코드로 쓸 수 있는 기간(14일)이 끝났어요.'],
    [{ error: { code: 'training_expired' } }, '연수 코드로 쓸 수 있는 기간(30일)이 끝났어요.'],
  ])('maps an expired training code to the re-sign-in code with the period message: %j', async (body, message) => {
    const gateway = mockGateway()
    gateway.chat = () => new Response(JSON.stringify(body), { status: 401 })
    const ctx = await mount({ MORAN_HOME: await moranHome() })
    expect((await run(ctx, { model: 'deep' })).finish).toEqual({
      kind: 'error', failure: { code: 'ACCOUNT_TOKEN_INVALID', status: 401, message },
    })
  })

  it('reads credentials on every call, so a CLI re-login is used without a restart', async () => {
    const gateway = mockGateway()
    const home = await moranHome()
    const ctx = await mount({ MORAN_HOME: home })
    await run(ctx, { model: 'basic' })
    await writeCredentials(home, defaultCredentials({ token: 'mrc_fixture_SECOND_token' }))
    await run(ctx, { model: 'basic' })
    const chats = gateway.seen.filter(request => request.path === '/api/cli/chat/completions')
    expect(chats.map(request => request.headers.get('authorization'))).toEqual([`Bearer ${TOKEN}`, 'Bearer mrc_fixture_SECOND_token'])
  })
})

describe('account check', () => {
  it.each(['desktop', 'dsh'])('reads the account key from an <MORAN_HOME>/accounts/<key>/%s home', (name) => {
    expect(accountKeyOfDesktopHome(`/m/accounts/0123456789abcdef/${name}`)).toBe('0123456789abcdef')
    expect(accountKeyOfDesktopHome(`/m/accounts/0123456789abcdef/${name}/`)).toBe('0123456789abcdef')
    expect(accountKeyOfDesktopHome(`/m/other/0123456789abcdef/${name}`)).toBeUndefined()
    expect(accountKeyOfDesktopHome(`/m/accounts/not-a-key/${name}`)).toBeUndefined()
  })

  it('reads no account key from any other home', () => {
    expect(accountKeyOfDesktopHome('/tmp/dev/dsh-home')).toBeUndefined()
    expect(accountKeyOfDesktopHome('/m/accounts/0123456789abcdef/other')).toBeUndefined()
    expect(accountKeyOfDesktopHome('/m/local/desktop')).toBeUndefined()
    expect(accountKeyOfDesktopHome(undefined)).toBeUndefined()
  })

  it('calls the gateway when the signed-in account matches the account home', async () => {
    const gateway = mockGateway()
    const home = await moranHome()
    const runtimeHome = join(home, 'accounts', moranAccountKey(ORIGIN, 'teacher1'), 'desktop')
    await mkdir(runtimeHome, { recursive: true })
    const ctx = await mount({ MORAN_HOME: home, DSH_HOME: runtimeHome })
    expect((await run(ctx, { model: 'basic' })).finish).toEqual({ kind: 'stop' })
    expect(gateway.seen.map(request => request.path)).toEqual(['/api/cli/session', '/api/cli/chat/completions'])
  })

  it.each(['desktop', 'dsh'])('refuses to call when another account signed in during the run of a %s home', async (name) => {
    const gateway = mockGateway()
    const home = await moranHome()
    const runtimeHome = join(home, 'accounts', moranAccountKey(ORIGIN, 'teacher1'), name)
    const ctx = await mount({ MORAN_HOME: home, DSH_HOME: runtimeHome })
    await ctx.llm.listModels('moran')
    await writeCredentials(home, defaultCredentials({ username: 'teacher2', token: 'mrc_fixture_OTHER_account' }))
    expect((await run(ctx, { model: 'basic' })).finish).toEqual({
      kind: 'error', failure: { code: 'ACCOUNT_TOKEN_INVALID', message: '다른 MoRan 계정으로 로그인이 바뀌었어요. 앱을 다시 시작해 주세요.' },
    })
    expect(gateway.seen.filter(request => request.path === '/api/cli/chat/completions')).toHaveLength(0)
  })

  it('skips the check for a development home', async () => {
    mockGateway()
    const ctx = await mount({ MORAN_HOME: await moranHome(defaultCredentials({ username: 'anyone' })), DSH_HOME: '/tmp/p2-models/dsh-home' })
    expect((await run(ctx, { model: 'basic' })).finish).toEqual({ kind: 'stop' })
  })
})

describe('default model', () => {
  function defaults(provider: string) {
    const saveSelection = vi.fn(async (_selection: { provider: string; model: string }) => {})
    const service = { currentSelection: () => ({ provider, model: 'deepseek-flash' }), saveSelection } as Partial<AgentDefaultModelConfig> as AgentDefaultModelConfig
    return { service, saveSelection }
  }

  it('saves moran/basic once when the stored default is another provider', async () => {
    mockGateway()
    const { service, saveSelection } = defaults('deepseek-official')
    const ctx = await mount({ MORAN_HOME: await moranHome() }, ctx => ctx.provide('agentDefaultModel', service))
    await ctx.llm.listModels('moran')
    await vi.waitFor(() => { expect(saveSelection).toHaveBeenCalledWith({ provider: 'moran', model: 'basic' }) })
    await ctx.llm.listModels('moran')
    expect(saveSelection).toHaveBeenCalledTimes(1)
  })

  it('announces the catalog again after saving, so clients pick up the new default', async () => {
    mockGateway()
    const { service, saveSelection } = defaults('deepseek-official')
    const updated: string[] = []
    const ctx = await mount({ MORAN_HOME: await moranHome() }, (ctx) => {
      ctx.provide('agentDefaultModel', service)
      ctx.on('llm/models-updated', (provider) => { updated.push(saveSelection.mock.calls.length > 0 ? `after-save:${provider}` : `before-save:${provider}`) })
    })
    await ctx.llm.listModels('moran')
    await vi.waitFor(() => { expect(updated).toEqual(['before-save:moran', 'after-save:moran']) })
  })

  it('leaves a moran selection the user already chose', async () => {
    mockGateway()
    const { service, saveSelection } = defaults('moran')
    const ctx = await mount({ MORAN_HOME: await moranHome() }, ctx => ctx.provide('agentDefaultModel', service))
    await ctx.llm.listModels('moran')
    await new Promise(resolve => setTimeout(resolve, 0))
    expect(saveSelection).not.toHaveBeenCalled()
  })

  it('does not save before a list arrives', async () => {
    const gateway = mockGateway()
    gateway.session = () => contractResponse('session_401')
    const { service, saveSelection } = defaults('deepseek-official')
    const ctx = await mount({ MORAN_HOME: await moranHome() }, ctx => ctx.provide('agentDefaultModel', service))
    await expect(ctx.llm.listModels('moran')).rejects.toBeDefined()
    expect(saveSelection).not.toHaveBeenCalled()
  })
})

describe('token exposure', () => {
  it('keeps the token out of errors, failures, logs, chunks, and process.env', async () => {
    const logs: string[] = []
    for (const method of ['log', 'info', 'warn', 'error', 'debug'] as const) {
      vi.spyOn(console, method).mockImplementation((...args: unknown[]) => { logs.push(args.map(String).join(' ')) })
    }
    const gateway = mockGateway()
    const home = await moranHome()
    const ctx = await mount({ MORAN_HOME: home })
    const seen: string[] = []
    // 서버가 토큰을 오류 글에 되비추는 최악의 경우도 지운다.
    gateway.chat = () => new Response(JSON.stringify({ error: { code: 'x', message: `bad token ${TOKEN}` } }), { status: 418 })
    const echoed = await run(ctx, { model: 'basic' })
    seen.push(JSON.stringify(echoed.finish))
    expect(JSON.stringify(echoed.finish)).toContain('[redacted]')
    for (const fixture of ['chat_401_invalid_token', 'chat_402_moran_budget_exhausted', 'chat_502_upstream_error'] as const) {
      gateway.chat = () => contractResponse(fixture)
      seen.push(JSON.stringify((await run(ctx, { model: 'basic' })).finish))
    }
    gateway.chat = () => { throw new TypeError(`connect failed Authorization: Bearer ${TOKEN}`) }
    seen.push(JSON.stringify((await run(ctx, { model: 'basic' })).finish))
    gateway.chat = () => sse([{ error: { message: `in-band ${TOKEN}` } }], false)
    seen.push(JSON.stringify((await run(ctx, { model: 'basic' })).finish))
    gateway.chat = () => sse([{ choices: [{ delta: { content: 'fine' }, finish_reason: 'stop' }] }])
    const ok = await run(ctx, { model: 'basic' })
    seen.push(JSON.stringify(ok.blocks()), JSON.stringify(ok.finish))
    gateway.session = () => { throw new TypeError(`session ${TOKEN}`) }
    const fresh = await mount({ MORAN_HOME: home })
    const listed = await fresh.llm.listModels('moran').catch((error: unknown) => error)
    seen.push(String(listed))
    for (const text of [...seen, ...logs]) expect(text).not.toContain(TOKEN)
    for (const value of Object.values(process.env)) expect(value ?? '').not.toContain(TOKEN)
  })
})
