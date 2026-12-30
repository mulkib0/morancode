/** 자격 증명 파일·홈 해석의 경계, 게이트웨이 응답의 드문 꼴, 플러그인 타이머와 기본 모델 저장 실패. */
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import type { AgentDefaultModelConfig } from '@deepseek-ai/dsh-agent-default-model'
import { BlockAssembler } from '@deepseek-ai/dsh-llm'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { MoranAdapter } from '../src/adapter.ts'
import { readMoranCredentials, redactToken, resolveMoranHome } from '../src/credentials.ts'
import {
  cleanup, contractResponse, defaultCredentials, mockGateway, moranHome, mount, run, TOKEN,
} from './support.ts'

afterEach(() => {
  vi.useRealTimers()
  return cleanup()
})

describe('MoRan home', () => {
  it('uses MORAN_HOME, then QWEN_HOME, then ~/.moran, and expands ~ like the CLI', () => {
    expect(resolveMoranHome({ MORAN_HOME: '/srv/moran', QWEN_HOME: '/srv/qwen' }, '/Users/t')).toBe('/srv/moran')
    expect(resolveMoranHome({ QWEN_HOME: '/srv/qwen' }, '/Users/t')).toBe('/srv/qwen')
    expect(resolveMoranHome({ MORAN_HOME: '~' }, '/Users/t')).toBe('/Users/t')
    expect(resolveMoranHome({ MORAN_HOME: '~/a/b' }, '/Users/t')).toBe(join('/Users/t', 'a', 'b'))
    expect(resolveMoranHome({ MORAN_HOME: '~\\a\\b' }, '/Users/t')).toBe(join('/Users/t', 'a', 'b'))
    expect(resolveMoranHome({ MORAN_HOME: 'relative' }, '/Users/t')).toBe(join(process.cwd(), 'relative'))
    expect(resolveMoranHome({}, '/Users/t')).toBe(join('/Users/t', '.moran'))
    expect(resolveMoranHome({}, '')).toBe(join(tmpdir(), '.moran'))
  })
})

describe('credentials.json', () => {
  it.each([
    ['a non-object', '"text"'],
    ['null', 'null'],
    ['another version', JSON.stringify(defaultCredentials({ version: 2 }))],
    ['a blank token', JSON.stringify(defaultCredentials({ token: ' ' }))],
    ['a missing publicUrl', JSON.stringify(defaultCredentials({ publicUrl: undefined }))],
    ['a non-http publicUrl', JSON.stringify(defaultCredentials({ publicUrl: 'ftp://moran.test' }))],
    ['a publicUrl that is not an address', JSON.stringify(defaultCredentials({ publicUrl: 'moran.test' }))],
  ])('reads %s as no sign-in', async (_label, text) => {
    const home = await moranHome(null)
    const { writeFile } = await import('node:fs/promises')
    await writeFile(join(home, 'credentials.json'), text)
    expect(await readMoranCredentials(join(home, 'credentials.json'))).toBeUndefined()
  })

  it('keeps text without a token as it is', () => {
    expect(redactToken(`a ${TOKEN}`, undefined)).toBe(`a ${TOKEN}`)
    expect(redactToken('a', '')).toBe('a')
    expect(redactToken(`a ${TOKEN}`, TOKEN)).toBe('a [redacted]')
  })
})

describe('rare gateway responses', () => {
  it('classifies a non-JSON error body by its status', async () => {
    const gateway = mockGateway()
    gateway.chat = () => new Response('<html>bad gateway</html>', { status: 503 })
    const ctx = await mount({ MORAN_HOME: await moranHome() })
    expect((await run(ctx, { model: 'basic' })).finish).toMatchObject({ kind: 'error', failure: { code: 'SERVER', status: 503 } })
  })

  it('rejects a session body that is not an object', async () => {
    const gateway = mockGateway()
    gateway.session = () => new Response('null', { status: 200 })
    const ctx = await mount({ MORAN_HOME: await moranHome() })
    await expect(ctx.llm.listModels('moran')).rejects.toMatchObject({ code: 'INVALID_RESPONSE' })
  })

  it('resolves an unknown model and an alias without a context window, and calls an unknown model by its id', async () => {
    const gateway = mockGateway()
    gateway.session = () => contractResponse('session_200')
    const ctx = await mount({ MORAN_HOME: await moranHome() })
    await expect(ctx.llm.resolveModelInfo('moran', 'mystery')).resolves.toEqual(expect.objectContaining({ id: 'mystery', name: 'Mystery' }))
    expect(await ctx.llm.resolveModelInfo('moran', 'basic')).not.toHaveProperty('context')
    await run(ctx, { model: 'mystery' })
    expect(gateway.seen.at(-1)?.body).toMatchObject({ model: 'mystery' })
  })

  it('fails a success without a body as a closed stream', async () => {
    const gateway = mockGateway()
    gateway.chat = () => new Response(null, { status: 200 })
    const ctx = await mount({ MORAN_HOME: await moranHome() })
    expect((await run(ctx, { model: 'basic' })).finish).toMatchObject({ kind: 'error', failure: { code: 'STREAM_CLOSED' } })
  })

  it('fails a body that breaks mid-stream as a transport failure', async () => {
    const gateway = mockGateway()
    gateway.chat = () => new Response(new ReadableStream({ pull(controller) { controller.error(new TypeError(`socket ${TOKEN}`)) } }), { status: 200 })
    const ctx = await mount({ MORAN_HOME: await moranHome() })
    const finish = (await run(ctx, { model: 'basic' })).finish
    expect(finish).toMatchObject({ kind: 'error', failure: { code: 'TRANSPORT' } })
    expect(JSON.stringify(finish)).not.toContain(TOKEN)
  })

  it('streams through the adapter directly', async () => {
    mockGateway()
    const adapter = new MoranAdapter({
      moranHome: await moranHome(), runtimeHome: undefined, fixture: false,
      catalogTtlMs: 1_000, failureTtlMs: 1_000, onModelsChanged: () => {},
    })
    const assembler = new BlockAssembler()
    for await (const chunk of adapter.stream({ provider: 'moran', model: 'basic', messages: [{ role: 'user', content: [{ type: 'text', text: 'hi' }] }] })) {
      assembler.push(chunk)
    }
    expect(assembler.finish).toMatchObject({ kind: 'stop' })
  })

  it('reports a failure outside the gateway as an unknown list failure', async () => {
    mockGateway()
    const adapter = new MoranAdapter({
      moranHome: await moranHome(), runtimeHome: undefined, fixture: false, catalogTtlMs: 1_000, failureTtlMs: 1_000,
      onModelsChanged: (models) => { if (models.length > 0) throw new TypeError('listener failed') },
    })
    await expect(adapter.listModels('moran')).rejects.toMatchObject({ code: 'UNKNOWN', message: 'MoRan 모델 목록을 받지 못했어요(0).' })
  })
})

describe('plugin', () => {
  it('warns that the fixture switch is ignored outside a development checkout', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    mockGateway()
    await mount({ MORAN_HOME: await moranHome(), MORAN_MODELS_FIXTURE: '1', NODE_ENV: 'production' })
    expect(warn).toHaveBeenCalledWith('[moran-models]', 'MORAN_MODELS_FIXTURE is ignored outside a development checkout')
  })

  it('reads the list on the refresh interval and keeps a failed refresh quiet', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] })
    const gateway = mockGateway()
    let answered = 0
    gateway.session = () => { answered += 1; return contractResponse('session_401') }
    await mount({ MORAN_HOME: await moranHome() })
    vi.advanceTimersByTime(300_000)
    await vi.waitFor(() => { expect(answered).toBe(1) })
  })

  it('logs a failed default-model save and keeps going', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    mockGateway()
    const service = {
      currentSelection: () => ({ provider: 'deepseek-official', model: 'deepseek-flash' }),
      saveSelection: () => Promise.reject(new Error('read-only profile')),
    } as Partial<AgentDefaultModelConfig> as AgentDefaultModelConfig
    const ctx = await mount({ MORAN_HOME: await moranHome() }, ctx => ctx.provide('agentDefaultModel', service))
    await ctx.llm.listModels('moran')
    await vi.waitFor(() => { expect(warn).toHaveBeenCalledWith('[moran-models]', 'could not save the default model', 'read-only profile') })
  })

  it('logs a non-Error save failure as text', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    mockGateway()
    const service = {
      currentSelection: () => ({ provider: 'deepseek-official', model: 'deepseek-flash' }),
      // oxlint-disable-next-line typescript/prefer-promise-reject-errors -- a non-Error save failure is the scenario.
      saveSelection: () => Promise.reject('locked'),
    } as Partial<AgentDefaultModelConfig> as AgentDefaultModelConfig
    const ctx = await mount({ MORAN_HOME: await moranHome() }, ctx => ctx.provide('agentDefaultModel', service))
    await ctx.llm.listModels('moran')
    await vi.waitFor(() => { expect(warn).toHaveBeenCalledWith('[moran-models]', 'could not save the default model', 'locked') })
  })

  it('checks the default only once, even when the list changes later', async () => {
    const gateway = mockGateway()
    const currentSelection = vi.fn(() => ({ provider: 'moran', model: 'basic' }))
    const service = { currentSelection, saveSelection: vi.fn() } as Partial<AgentDefaultModelConfig> as AgentDefaultModelConfig
    const ctx = await mount({ MORAN_HOME: await moranHome() }, ctx => ctx.provide('agentDefaultModel', service))
    await ctx.llm.listModels('moran')
    // 채팅의 401이 목록 캐시를 버리게 해, 다음 조회가 실패하며 빈 목록을 알린다.
    gateway.chat = () => contractResponse('chat_401_invalid_token')
    await run(ctx, { model: 'basic' })
    gateway.session = () => contractResponse('session_401')
    const updated = vi.fn()
    ctx.on('llm/models-updated', updated)
    await expect(ctx.llm.listModels('moran')).rejects.toBeDefined()
    expect(updated).toHaveBeenCalledWith('moran')
    expect(currentSelection).toHaveBeenCalledTimes(1)
  })
})
