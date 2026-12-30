/** 모델 목록: 순서, 숨김, 이름·설명, 캐시, 실패, 알림, fixture 모드. */
import { Context } from '@deepseek-ai/cordis'
import { LlmRuntime } from '@deepseek-ai/dsh-llm'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { aliasDescription, aliasFor, aliasName, defaultAlias, listedAliases, parseSessionAliases } from '../src/aliases.ts'
import { MoranAdapter } from '../src/adapter.ts'
import * as Models from '../src/index.ts'
import { fixtureModeAllowed } from '../src/fixture-mode.ts'
import { cleanup, contractBody, contractResponse, mockGateway, moranHome, mount, ORIGIN } from './support.ts'

afterEach(cleanup)

describe('alias rules', () => {
  it('sorts known aliases by the fixed key, keeps unknown ones in server order, and hides aux and vision', () => {
    const aliases = parseSessionAliases(contractBody('session_200_model_metadata') as Record<string, unknown>) ?? []
    // 서버 순서는 basic, ultrafast, fast(aux) + vision_alias.
    expect(aliases.map(alias => alias.alias)).toEqual(['ultrafast', 'fast', 'basic', 'vision'])
    expect(listedAliases(aliases).map(alias => alias.alias)).toEqual(['ultrafast', 'basic'])
    const unknown = parseSessionAliases({ aliases: [{ alias: 'zeta' }, { alias: 'deep' }, { alias: 'alpha' }, { alias: 'ultrafast' }] }) ?? []
    expect(unknown.map(alias => alias.alias)).toEqual(['ultrafast', 'deep', 'zeta', 'alpha'])
  })

  it('lists only ultrafast, superfast, basic, deep and superdeep in that order, and still resolves fast and unknown aliases for calls', () => {
    const aliases = parseSessionAliases({ aliases: [
      { alias: 'superdeep' }, { alias: 'zeta' }, { alias: 'fast' }, { alias: 'deep' }, { alias: 'basic' }, { alias: 'superfast' },
      { alias: 'ultrafast' },
    ] }) ?? []
    expect(listedAliases(aliases).map(alias => alias.alias)).toEqual(['ultrafast', 'superfast', 'basic', 'deep', 'superdeep'])
    expect(aliasName('superfast')).toBe('SuperFast')
    expect(aliasDescription({ alias: 'superfast', label: 'SuperFast' })).toBe('빠르면서도 한 번 더 생각해요. 수업 자료 정리와 짧은 글쓰기에 알맞아요.')
    // 연수 코드 계정(서버 순서 ultrafast, superfast, deep, fast(aux)): 셋을 올리고 기본은 ultrafast.
    const training = parseSessionAliases({ aliases: [
      { alias: 'ultrafast' }, { alias: 'superfast' }, { alias: 'deep' }, { alias: 'fast', purpose: 'aux' },
    ] }) ?? []
    expect(listedAliases(training).map(alias => alias.alias)).toEqual(['ultrafast', 'superfast', 'deep'])
    expect(defaultAlias(listedAliases(training))?.alias).toBe('ultrafast')
    expect(aliasFor(aliases, 'fast')?.alias).toBe('fast')
    expect(aliasFor(aliases, 'zeta')?.alias).toBe('zeta')
    const partial = parseSessionAliases({ aliases: [{ alias: 'fast' }, { alias: 'deep' }] }) ?? []
    expect(listedAliases(partial).map(alias => alias.alias)).toEqual(['deep'])
  })

  it('maps the virtual aux and vision ids to the purpose aliases and falls back to the first listed alias', () => {
    const aliases = parseSessionAliases(contractBody('session_200_model_metadata') as Record<string, unknown>) ?? []
    expect(aliasFor(aliases, 'aux')?.alias).toBe('fast')
    expect(aliasFor(aliases, 'vision')?.alias).toBe('vision')
    const noAux = parseSessionAliases({ aliases: [{ alias: 'basic' }, { alias: 'deep' }] }) ?? []
    expect(aliasFor(noAux, 'aux')?.alias).toBe('basic')
  })

  it.each([
    [['ultrafast', 'basic', 'deep'], 'basic'],
    [['superdeep', 'basic'], 'basic'],
    // 연수 코드 계정: 비싼 deep이 아니라 ultrafast.
    [['ultrafast', 'deep'], 'ultrafast'],
    [['deep', 'ultrafast', 'fast'], 'ultrafast'],
    [['ultrafast', 'deep', 'superdeep'], 'ultrafast'],
    // basic도 ultrafast도 없으면 정렬한 목록의 첫 것.
    [['superdeep', 'deep'], 'deep'],
    [['superdeep'], 'superdeep'],
  ] as const)('picks basic, else ultrafast, else the first listed alias: %j → %s', (served, expected) => {
    const listed = listedAliases(parseSessionAliases({ aliases: served.map(alias => ({ alias })) }) ?? [])
    expect(defaultAlias(listed)?.alias).toBe(expected)
  })

  it('has no default for an empty list', () => {
    expect(defaultAlias([])).toBeUndefined()
  })
})

describe('listModels', () => {
  it('lists the server aliases in picker order with names and descriptions, and resolves context windows', async () => {
    mockGateway()
    const ctx = await mount({ MORAN_HOME: await moranHome() })
    const models = await ctx.llm.listModels('moran')
    expect(models).toEqual([
      { provider: 'moran', id: 'ultrafast', name: 'Ultrafast', description: '아주 빠르게 답해요. 간단한 정리나 짧은 문장에 알맞아요.', inputModalities: ['text'] },
      { provider: 'moran', id: 'basic', name: 'Basic', description: '속도와 깊이의 균형이 좋아요. 대부분의 수업 준비에 알맞아요.', inputModalities: ['text'] },
    ])
    await expect(ctx.llm.resolveModelInfo('moran', 'basic')).resolves.toMatchObject({ context: { contextWindow: 200_000 } })
    await expect(ctx.llm.resolveModelInfo('moran', 'aux')).resolves.toMatchObject({ id: 'aux', name: 'Fast' })
  })

  it('uses the server description and the SuperDeep name rule', async () => {
    const gateway = mockGateway()
    gateway.session = () => new Response(JSON.stringify({ user: { username: 'teacher1' }, aliases: [{ alias: 'superdeep', description: '  서버 설명  ' }] }), { status: 200 })
    const ctx = await mount({ MORAN_HOME: await moranHome() })
    await expect(ctx.llm.listModels('moran')).resolves.toMatchObject([{ id: 'superdeep', name: 'SuperDeep', description: '서버 설명' }])
  })

  it('caches the list briefly, then refetches and announces a change', async () => {
    const gateway = mockGateway()
    let now = 1_000
    const changes: string[][] = []
    const adapter = new MoranAdapter({
      moranHome: await moranHome(), runtimeHome: undefined, fixture: false, catalogTtlMs: 30_000, failureTtlMs: 5_000,
      onModelsChanged: models => changes.push(models.map(model => model.id)), now: () => now,
    })
    await adapter.listModels('moran')
    await adapter.listModels('moran')
    expect(gateway.seen.filter(request => request.path === '/api/cli/session')).toHaveLength(1)
    now += 30_001
    await adapter.listModels('moran')
    expect(gateway.seen.filter(request => request.path === '/api/cli/session')).toHaveLength(2)
    expect(changes).toEqual([['ultrafast', 'basic']])
    gateway.session = () => new Response(JSON.stringify({ aliases: [{ alias: 'ultrafast' }, { alias: 'basic' }, { alias: 'deep' }] }), { status: 200 })
    now += 30_001
    await expect(adapter.listModels('moran')).resolves.toHaveLength(3)
    expect(changes).toEqual([['ultrafast', 'basic'], ['ultrafast', 'basic', 'deep']])
  })

  it('shares one session request between concurrent callers', async () => {
    const gateway = mockGateway()
    const ctx = await mount({ MORAN_HOME: await moranHome() })
    await Promise.all([ctx.llm.listModels('moran'), ctx.llm.listModels('moran'), ctx.llm.resolveModelInfo('moran', 'basic')])
    expect(gateway.seen.filter(request => request.path === '/api/cli/session')).toHaveLength(1)
  })

  it('emits llm/models-updated for the moran route when the list arrives', async () => {
    mockGateway()
    const ctx = await mount({ MORAN_HOME: await moranHome() })
    const updated = vi.fn()
    ctx.on('llm/models-updated', updated)
    await ctx.llm.listModels('moran')
    expect(updated).toHaveBeenCalledWith('moran')
  })

  it.each([
    ['session_401', 'ACCOUNT_TOKEN_INVALID', 'MoRan 로그인이 만료됐어요. 앱에서 다시 로그인해 주세요.'],
    ['session_401_live', 'ACCOUNT_TOKEN_INVALID', 'MoRan 로그인이 만료됐어요. 앱에서 다시 로그인해 주세요.'],
  ] as const)('fails %s with a re-login message', async (fixture, code, message) => {
    const gateway = mockGateway()
    gateway.session = () => contractResponse(fixture)
    const ctx = await mount({ MORAN_HOME: await moranHome() })
    await expect(ctx.llm.listModels('moran')).rejects.toMatchObject({ code, message, failure: { status: 401 } })
  })

  it('fails a paused classroom with the ask-your-teacher message', async () => {
    const gateway = mockGateway()
    gateway.session = () => new Response(JSON.stringify({ error: { code: 'classroom_inactive', message: 'x' } }), { status: 403 })
    const ctx = await mount({ MORAN_HOME: await moranHome() })
    await expect(ctx.llm.listModels('moran')).rejects.toMatchObject({ code: 'HTTP_403', message: '수업이 잠시 멈춰 있어 MoRan을 쓸 수 없어요. 선생님께 물어보세요.' })
  })

  it('fails a network error with the origin, not the request', async () => {
    const gateway = mockGateway()
    gateway.session = () => { throw new TypeError('fetch failed') }
    const ctx = await mount({ MORAN_HOME: await moranHome() })
    await expect(ctx.llm.listModels('moran')).rejects.toMatchObject({ code: 'TRANSPORT', message: `MoRan 서버(${ORIGIN})에 연결하지 못했어요. 인터넷 연결을 확인해 주세요.` })
  })

  it('fails without credentials before any request', async () => {
    const gateway = mockGateway()
    const ctx = await mount({ MORAN_HOME: await moranHome(null) })
    await expect(ctx.llm.listModels('moran')).rejects.toMatchObject({ code: 'ACCOUNT_TOKEN_INVALID', message: 'MoRan에 로그인해 있지 않아요. 앱에서 다시 로그인해 주세요.' })
    expect(gateway.seen).toHaveLength(0)
  })

  it('drops the previous list after a failure and recovers after the short failure cache', async () => {
    const gateway = mockGateway()
    let now = 0
    const adapter = new MoranAdapter({
      moranHome: await moranHome(), runtimeHome: undefined, fixture: false, catalogTtlMs: 10, failureTtlMs: 5_000,
      onModelsChanged: () => {}, now: () => now,
    })
    await adapter.listModels('moran')
    gateway.session = () => contractResponse('session_401')
    now = 11
    await expect(adapter.listModels('moran')).rejects.toMatchObject({ code: 'ACCOUNT_TOKEN_INVALID' })
    gateway.session = () => contractResponse('session_200')
    now = 1_000
    await expect(adapter.listModels('moran')).rejects.toMatchObject({ code: 'ACCOUNT_TOKEN_INVALID' })
    now = 5_012
    await expect(adapter.listModels('moran')).resolves.toHaveLength(2)
  })

  it('rejects a session without listable aliases', async () => {
    const gateway = mockGateway()
    gateway.session = () => new Response(JSON.stringify({ aliases: [{ alias: 'fast', purpose: 'aux' }] }), { status: 200 })
    const ctx = await mount({ MORAN_HOME: await moranHome() })
    await expect(ctx.llm.listModels('moran')).rejects.toMatchObject({ code: 'INVALID_RESPONSE' })
  })
})

describe('fixture mode', () => {
  it('lists every picker model without credentials or requests when enabled in a checkout', async () => {
    const gateway = mockGateway()
    const ctx = await mount({ MORAN_HOME: await moranHome(null), MORAN_MODELS_FIXTURE: '1', NODE_ENV: 'test' })
    await expect(ctx.llm.listModels('moran')).resolves.toMatchObject([
      { id: 'ultrafast', name: 'Ultrafast' }, { id: 'superfast', name: 'SuperFast' }, { id: 'basic', name: 'Basic' },
      { id: 'deep', name: 'Deep' }, { id: 'superdeep', name: 'SuperDeep' },
    ])
    await expect(ctx.llm.listModels('moran')).resolves.toHaveLength(5)
    const failed = await ctx.llm.stream({ provider: 'moran', model: 'basic', messages: [] })[Symbol.asyncIterator]().next()
    expect(failed.value).toMatchObject({ type: 'finish', reason: { kind: 'error', failure: { code: 'MODEL_UNSUPPORTED' } } })
    expect(gateway.seen).toHaveLength(0)
  })

  it('stays off in production, inside an asar archive, or outside a git checkout', () => {
    const here = new URL(import.meta.url).pathname
    expect(fixtureModeAllowed({ MORAN_MODELS_FIXTURE: '1' }, here)).toBe(true)
    expect(fixtureModeAllowed({ MORAN_MODELS_FIXTURE: '1', NODE_ENV: 'production' }, here)).toBe(false)
    expect(fixtureModeAllowed({ MORAN_MODELS_FIXTURE: '1' }, '/Applications/MoRanCode.app/Contents/Resources/app.asar/lib/index.js')).toBe(false)
    expect(fixtureModeAllowed({ MORAN_MODELS_FIXTURE: '1' }, '/nonexistent-root/plugins/node_modules/@morancode/desktop-models/lib/index.js')).toBe(false)
    expect(fixtureModeAllowed({}, here)).toBe(false)
  })
})

describe('registration', () => {
  it('removes the moran route when the plugin fiber is disposed', async () => {
    vi.stubEnv('MORAN_HOME', await moranHome())
    const ctx = new Context()
    await ctx.plugin(LlmRuntime)
    const fiber = await ctx.plugin(Models)
    expect(ctx.llm.listProviders().map(provider => provider.id)).toContain('moran')
    await fiber.dispose()
    expect(ctx.llm.listProviders().map(provider => provider.id)).not.toContain('moran')
    await ctx.fiber.dispose()
  })
})
