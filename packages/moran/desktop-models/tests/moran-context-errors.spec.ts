/** MoRan 컨텍스트 초과 오류 분류(한국어·413·Anthropic/Gemini 문구) 및 캐시 쓰기 사용량 매핑. */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { CONTEXT_WINDOW_EXCEEDED_CODE, isContextWindowExceededError } from '@deepseek-ai/dsh-llm'
import { cleanup, mockGateway, moranHome, mount, run, sse, TOKEN } from './support.ts'

afterEach(() => {
  vi.restoreAllMocks()
  return cleanup()
})

describe('context window exceeded classification', () => {
  it.each([
    ['Anthropic prompt too long', 'invalid_request_error prompt is too long: 215432 tokens > 200000 maximum'],
    ['Gemini input token count exceeds', 'The input token count (142000) exceeds the maximum number of tokens allowed (128000).'],
    ['Structured prompt_too_long code', 'prompt_too_long request rejected'],
    ['Structured input_too_long code', 'input_too_long request rejected'],
  ])('detects %s via shared isContextWindowExceededError', (_label, detail) => {
    expect(isContextWindowExceededError(detail)).toBe(true)
  })

  it('does not misclassify rate-limit TPM or unrelated parameter errors as context overflow', () => {
    expect(isContextWindowExceededError('Rate limit reached: tokens per min (TPM) exceeded')).toBe(false)
    expect(isContextWindowExceededError('max_tokens: 999999 > 64000 is invalid')).toBe(false)
    expect(isContextWindowExceededError('Invalid API key provided')).toBe(false)
  })

  it.each([
    [400, { error: { code: 'invalid_request_error', message: '보낸 대화가 너무 길어요. 대화를 압축한 뒤 다시 보내 주세요.' } }],
    [400, { error: { message: '입력 토큰이 모델 한도를 초과했습니다.' } }],
    [400, { error: { message: '컨텍스트 길이를 초과했습니다.' } }],
    [413, { error: { message: 'Payload Too Large' } }],
    [502, { error: { code: 'upstream_rejected', message: 'prompt is too long: 210000 tokens > 200000 maximum' } }],
  ])('maps gateway HTTP %i overflow response %j to CONTEXT_WINDOW_EXCEEDED', async (status, body) => {
    const gateway = mockGateway()
    gateway.chat = () => new Response(JSON.stringify(body), { status })
    const ctx = await mount({ MORAN_HOME: await moranHome() })
    const result = await run(ctx, { model: 'basic' })
    expect(result.finish).toMatchObject({
      kind: 'error',
      failure: { code: CONTEXT_WINDOW_EXCEEDED_CODE, status },
    })
  })

  it('maps in-band Korean overflow errors to CONTEXT_WINDOW_EXCEEDED and logs non-sensitive size diagnostics', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const gateway = mockGateway()
    gateway.chat = () => sse([
      { error: { code: 'bad_request', message: '보낸 대화가 너무 길어요. 대화를 압축한 뒤 다시 보내 주세요.' } },
    ], false)
    const ctx = await mount({ MORAN_HOME: await moranHome() })
    const secretPrompt = 'SECRET_USER_PROMPT_BODY_DO_NOT_LOG'
    const result = await run(ctx, {
      model: 'basic',
      messages: [{ role: 'user', content: [{ type: 'text', text: secretPrompt }] }],
    })
    expect(result.finish).toMatchObject({
      kind: 'error',
      failure: { code: CONTEXT_WINDOW_EXCEEDED_CODE },
    })
    expect(warn).toHaveBeenCalledWith(
      '[moran-models] context window exceeded',
      expect.objectContaining({
        model: 'basic',
        status: 'stream',
        messageCount: 1,
        nonSystemMessageChars: secretPrompt.length,
        largestMessageRole: 'user',
        largestMessageChars: secretPrompt.length,
        toolsCount: 0,
        toolsChars: 0,
      }),
    )
    const logged = JSON.stringify(warn.mock.calls)
    expect(logged).not.toContain(secretPrompt)
    expect(logged).not.toContain(TOKEN)
  })

  it('classifies non-JSON 413 and plain-text overflow responses without leaking raw body into user message', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const gateway = mockGateway()
    gateway.chat = () => new Response('<html>413 Request Entity Too Large</html>', {
      status: 413,
      headers: { 'x-request-id': 'req-413-test' },
    })
    const ctx = await mount({ MORAN_HOME: await moranHome() })
    const result413 = await run(ctx, {
      model: 'basic',
      system: 'SYSTEM_SECRET_DO_NOT_LOG',
      tools: [{ name: 'inspect', description: 'Inspect workspace', parameters: { type: 'object' } }],
    })
    expect(result413.finish).toMatchObject({
      kind: 'error',
      failure: { code: CONTEXT_WINDOW_EXCEEDED_CODE, status: 413 },
    })
    if (result413.finish?.kind === 'error') {
      expect(result413.finish.failure.message).not.toContain('<html>')
    }
    expect(warn).toHaveBeenCalledWith(
      '[moran-models] context window exceeded',
      expect.objectContaining({
        model: 'basic',
        status: 413,
        requestId: 'req-413-test',
        systemChars: 'SYSTEM_SECRET_DO_NOT_LOG'.length,
        toolsCount: 1,
      }),
    )
    expect(JSON.stringify(warn.mock.calls)).not.toContain('SYSTEM_SECRET_DO_NOT_LOG')

    gateway.chat = () => new Response('보낸 대화가 너무 길어요. 대화를 압축한 뒤 다시 보내 주세요.', { status: 400 })
    const resultPlain = await run(ctx, { model: 'basic' })
    expect(resultPlain.finish).toMatchObject({
      kind: 'error',
      failure: { code: CONTEXT_WINDOW_EXCEEDED_CODE, status: 400 },
    })
  })
})

describe('cache token usage mapping', () => {
  it('records Anthropic-style cache_creation_input_tokens and cache_read_input_tokens without double-counting inputTokens', async () => {
    const gateway = mockGateway()
    gateway.chat = () => sse([
      { choices: [{ delta: { content: 'ok' }, finish_reason: 'stop' }] },
      {
        choices: [],
        usage: {
          prompt_tokens: 1_000,
          completion_tokens: 100,
          total_tokens: 1_100,
          cache_read_input_tokens: 600,
          cache_creation_input_tokens: 250,
        },
      },
    ])
    const ctx = await mount({ MORAN_HOME: await moranHome() })
    const result = await run(ctx, { model: 'basic' })
    expect(result.usage).toEqual({
      inputTokens: 150,
      outputTokens: 100,
      totalTokens: 1_100,
      cacheReadTokens: 600,
      cacheWriteTokens: 250,
    })
  })

  it('records prompt_tokens_details.cache_creation_tokens alongside cached_tokens', async () => {
    const gateway = mockGateway()
    gateway.chat = () => sse([
      { choices: [{ delta: { content: 'ok' }, finish_reason: 'stop' }] },
      {
        choices: [],
        usage: {
          prompt_tokens: 500,
          completion_tokens: 50,
          total_tokens: 550,
          prompt_tokens_details: { cached_tokens: 200, cache_creation_tokens: 100 },
        },
      },
    ])
    const ctx = await mount({ MORAN_HOME: await moranHome() })
    const result = await run(ctx, { model: 'basic' })
    expect(result.usage).toEqual({
      inputTokens: 200,
      outputTokens: 50,
      totalTokens: 550,
      cacheReadTokens: 200,
      cacheWriteTokens: 100,
    })
  })
})
