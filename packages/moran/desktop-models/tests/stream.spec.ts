/** 호출: 요청 꼴, SSE → MoRanCode 청크(글, 추론, 도구 호출 조각, 사용량, 끝난 까닭), 취소. */
import { afterEach, describe, expect, it } from 'vitest'
import { ToolCallId } from '@deepseek-ai/dsh-llm'
import { cleanup, mockGateway, moranHome, mount, run, sse, TOKEN } from './support.ts'
import type { SeenRequest } from './support.ts'

afterEach(cleanup)

describe('request', () => {
  it('posts a CLI-compatible streaming body with the bearer token and the gateway alias', async () => {
    const gateway = mockGateway()
    const ctx = await mount({ MORAN_HOME: await moranHome() })
    await run(ctx, {
      model: 'aux',
      sessionId: 'session-1' as never,
      system: 'one-shot system',
      maxTokens: 512,
      tools: [
        { name: 'write_file', description: 'Write a file', parameters: { type: 'object' } },
        { name: 'later', description: 'Deferred', parameters: {}, deferLoading: true },
      ],
      messages: [
        { role: 'user', content: [{ type: 'text', text: 'write hello.txt' }] },
      ],
    })
    const chat = gateway.seen.find(request => request.path === '/api/cli/chat/completions') as SeenRequest
    expect(chat.method).toBe('POST')
    expect(chat.headers.get('authorization')).toBe(`Bearer ${TOKEN}`)
    expect(chat.headers.get('user-agent')).toMatch(/^MoRanCode-Desktop\/\S+ \(\+https:\/\/www\.moran\.school\)$/)
    expect(chat.body).toEqual({
      model: 'fast',
      messages: [{ role: 'system', content: 'one-shot system' }, { role: 'user', content: 'write hello.txt' }],
      stream: true,
      stream_options: { include_usage: true },
      // 이 라우트는 도구 추가 블록을 읽지 않는다고 알리므로 런타임이 지연 도구까지 펼쳐 보낸다.
      tools: [
        { type: 'function', function: { name: 'write_file', description: 'Write a file', parameters: { type: 'object' } } },
        { type: 'function', function: { name: 'later', description: 'Deferred', parameters: {} } },
      ],
      max_tokens: 512,
      session_id: 'session-1',
    })
  })

  it('replays assistant tool calls, reasoning, tool results, and later system text', async () => {
    const gateway = mockGateway()
    const ctx = await mount({ MORAN_HOME: await moranHome() })
    const call = ToolCallId('call_1')
    const assistant = { role: 'assistant', id: 'a1', source: { kind: 'model', provider: 'moran', model: 'basic' }, content: [
      { type: 'reasoning', text: 'think' },
      { type: 'tool-call', id: call, name: 'write_file', arguments: '{"path":"hello.txt"}' },
    ] } as never
    const tool = { role: 'tool', id: 't1', source: { kind: 'tool' }, toolCallId: call, content: [{ type: 'text', text: 'done' }] } as never
    await run(ctx, {
      model: 'basic',
      messages: [
        { role: 'system', id: 's1', source: { kind: 'system' }, content: [{ type: 'text', text: 'base prompt' }] } as never,
        { role: 'user', content: [{ type: 'text', text: 'go' }] },
        assistant,
        tool,
        { role: 'system', id: 's2', source: { kind: 'system' }, content: [{ type: 'text', text: 'changed' }] } as never,
      ],
    })
    const chat = gateway.seen.find(request => request.path === '/api/cli/chat/completions') as SeenRequest
    expect((chat.body as { messages: unknown[] }).messages).toEqual([
      { role: 'system', content: 'base prompt' },
      { role: 'user', content: 'go' },
      { role: 'assistant', content: '', reasoning_content: 'think', tool_calls: [{ id: 'call_1', type: 'function', function: { name: 'write_file', arguments: '{"path":"hello.txt"}' } }] },
      { role: 'tool', tool_call_id: 'call_1', content: 'done' },
      { role: 'user', content: '<system-reminder>\nchanged\n</system-reminder>' },
    ])
  })
})

describe('stream conversion', () => {
  it('turns reasoning, text, fragmented tool calls, and usage into harness blocks', async () => {
    const gateway = mockGateway()
    gateway.chat = () => sse([
      { choices: [{ delta: { reasoning_content: 'Plan ' } }] },
      { choices: [{ delta: { reasoning_content: 'it.' } }] },
      { choices: [{ delta: { content: 'Writing ' } }] },
      { choices: [{ delta: { content: 'now.' } }] },
      { choices: [{ delta: { tool_calls: [{ index: 0, id: 'call_a', function: { name: 'write_file', arguments: '{"pa' } }] } }] },
      { choices: [{ delta: { tool_calls: [{ index: 0, function: { arguments: 'th":"hello.txt"}' } }] } }] },
      { choices: [{ delta: { tool_calls: [{ index: 1, id: 'call_b', function: { name: 'list', arguments: '' } }] } }] },
      { choices: [{ delta: {}, finish_reason: 'tool_calls' }] },
      { choices: [], usage: {
        prompt_tokens: 100, completion_tokens: 20, total_tokens: 120,
        prompt_tokens_details: { cached_tokens: 40 }, completion_tokens_details: { reasoning_tokens: 5 },
      } },
    ])
    const ctx = await mount({ MORAN_HOME: await moranHome() })
    const assembled = await run(ctx, { model: 'basic' })
    expect(assembled.blocks()).toEqual([
      { type: 'reasoning', text: 'Plan it.' },
      { type: 'text', text: 'Writing now.' },
      { type: 'tool-call', id: 'call_a', name: 'write_file', arguments: '{"path":"hello.txt"}' },
      { type: 'tool-call', id: 'call_b', name: 'list', arguments: '{}' },
    ])
    expect(assembled.usage).toEqual({ inputTokens: 60, outputTokens: 20, totalTokens: 120, cacheReadTokens: 40, reasoningTokens: 5 })
    expect(assembled.finish).toEqual({ kind: 'tool-calls' })
  })

  it('accepts the OpenRouter `reasoning` delta and maps length and stop', async () => {
    const gateway = mockGateway()
    gateway.chat = () => sse([{ choices: [{ delta: { reasoning: 'hm', content: 'cut' }, finish_reason: 'length' }] }])
    const ctx = await mount({ MORAN_HOME: await moranHome() })
    const cut = await run(ctx, { model: 'basic' })
    expect(cut.blocks()).toEqual([{ type: 'reasoning', text: 'hm' }, { type: 'text', text: 'cut' }])
    expect(cut.finish).toEqual({ kind: 'max-tokens' })
    gateway.chat = () => sse([{ choices: [{ delta: { content: 'hi' }, finish_reason: 'stop' }] }])
    expect((await run(ctx, { model: 'basic' })).finish).toEqual({ kind: 'stop' })
  })

  it('reports an empty completion, invalid tool arguments, and a truncated stream as failures', async () => {
    const gateway = mockGateway()
    const ctx = await mount({ MORAN_HOME: await moranHome() })
    gateway.chat = () => sse([{ choices: [{ delta: {}, finish_reason: 'stop' }] }])
    expect((await run(ctx, { model: 'basic' })).finish).toMatchObject({ kind: 'error', failure: { code: 'EMPTY_RESPONSE' } })
    gateway.chat = () => sse([{ choices: [{ delta: { tool_calls: [{ index: 0, id: 'c', function: { name: 'x', arguments: '{bad' } }] }, finish_reason: 'tool_calls' }] }])
    expect((await run(ctx, { model: 'basic' })).finish).toMatchObject({ kind: 'error', failure: { code: 'INVALID_TOOL_ARGUMENTS' } })
    for (const raw of ['null', '[]', '42']) {
      gateway.chat = () => sse([{ choices: [{ delta: { tool_calls: [{ index: 0, id: 'c', function: { name: 'x', arguments: raw } }] }, finish_reason: 'tool_calls' }] }])
      expect((await run(ctx, { model: 'basic' })).finish).toMatchObject({ kind: 'error', failure: { code: 'INVALID_TOOL_ARGUMENTS' } })
    }
    const policy = ctx.llm.providerRetryPolicy('moran')
    expect(policy.mode === 'normal' ? policy.retryableCodes : []).toContain('INVALID_TOOL_ARGUMENTS')
    gateway.chat = () => sse([{ choices: [{ delta: { tool_calls: [{ index: 0, id: 'c', function: { name: 'x', arguments: '{cut' } }] }, finish_reason: 'length' }] }])
    expect((await run(ctx, { model: 'basic' })).finish).toEqual({ kind: 'max-tokens' })
    gateway.chat = () => new Response('data: {not-json\n\ndata: [DONE]\n\n', { status: 200, headers: { 'content-type': 'text/event-stream' } })
    expect((await run(ctx, { model: 'basic' })).finish).toMatchObject({ kind: 'error', failure: { code: 'MALFORMED_RESPONSE' } })
    gateway.chat = () => sse([{ choices: [{ delta: { content: 'partial' } }] }], false)
    expect((await run(ctx, { model: 'basic' })).finish).toMatchObject({ kind: 'error', failure: { code: 'STREAM_CLOSED' } })
  })

  it('classifies an in-band stream error', async () => {
    const gateway = mockGateway()
    gateway.chat = () => sse([{ error: { message: 'AI 모델 서버에 연결하지 못했어요.', type: 'api_error', code: 'upstream_error' } }], false)
    const ctx = await mount({ MORAN_HOME: await moranHome() })
    expect((await run(ctx, { model: 'basic' })).finish).toMatchObject({ kind: 'error', failure: { code: 'SERVER', message: 'AI 모델 서버에 연결하지 못했어요.' } })
  })

  it('aborts the gateway request when the caller cancels mid-stream', async () => {
    const gateway = mockGateway()
    let requestSignal: AbortSignal | undefined
    gateway.chat = (request) => {
      requestSignal = request.signal
      const encoder = new TextEncoder()
      const body = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(encoder.encode(`data: ${JSON.stringify({ choices: [{ delta: { content: 'first' } }] })}\n\n`))
          request.signal?.addEventListener('abort', () => { controller.error(request.signal?.reason) })
        },
      })
      return new Response(body, { status: 200 })
    }
    const ctx = await mount({ MORAN_HOME: await moranHome() })
    const controller = new AbortController()
    const chunks: string[] = []
    let finish: unknown
    for await (const chunk of ctx.llm.stream({ provider: 'moran', model: 'basic', messages: [], signal: controller.signal })) {
      chunks.push(chunk.type)
      if (chunk.type === 'text-delta') controller.abort()
      if (chunk.type === 'finish') finish = chunk.reason
    }
    expect(chunks).toContain('text-delta')
    expect(requestSignal?.aborted).toBe(true)
    expect(finish).toMatchObject({ kind: 'aborted' })
  })
})
