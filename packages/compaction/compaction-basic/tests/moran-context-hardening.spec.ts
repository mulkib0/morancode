import { describe, expect, it } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import { agentEvents, type Agent } from '@deepseek-ai/dsh-agent'
import AgentLoop from '@deepseek-ai/dsh-agent-loop'
import { mountAgentLoopTestDependencies, unsupportedInbox, unsupportedModel } from '@deepseek-ai/dsh-agent-loop-testkit'
import { BasicCompactionEngine } from '@deepseek-ai/dsh-compaction-basic'
import ToolResultPruner from '@deepseek-ai/dsh-compaction-tool-result-pruner'
import LlmRuntime, {
  CONTEXT_WINDOW_EXCEEDED_CODE,
  LlmAdapter,
  LlmError,
  ToolCallId,
  createAssistantMessage,
  createSystemMessage,
  createToolResultMessage,
  createUserMessage,
  type GenerateOptions,
  type LlmResolvedModelInfo,
  type StreamChunk,
} from '@deepseek-ai/dsh-llm'
import * as LlmRetry from '@deepseek-ai/dsh-llm-retry'
import SessionStore, { Session, SessionId } from '@deepseek-ai/dsh-session'
import SessionProjectionRegistry from '@deepseek-ai/dsh-session-projection'
import TokenMeter from '@deepseek-ai/dsh-token-meter'
import { defineContentToolFixture } from '@deepseek-ai/dsh-tool-testkit'
import type { SummarizationInput, SummaryResult } from '../src/summarizer.ts'

const SIGNAL = new AbortController().signal

class RecordingModelAdapter extends LlmAdapter {
  readonly seenOptions: GenerateOptions[] = []
  constructor(
    private readonly models: Readonly<Record<string, { contextWindow: number; defaultMaxTokens?: number }>>,
    private readonly onStream?: (options: GenerateOptions, callIndex: number) => AsyncIterable<StreamChunk> | undefined,
  ) {
    super()
  }

  override resolveModel(provider: string, model: string): Promise<LlmResolvedModelInfo> {
    const spec = this.models[model] ?? this.models[provider] ?? { contextWindow: 100_000 }
    return Promise.resolve({
      provider,
      id: model,
      name: model,
      ...(spec.defaultMaxTokens === undefined ? {} : { defaultMaxTokens: spec.defaultMaxTokens }),
      context: { contextWindow: spec.contextWindow },
    })
  }

  override async * stream(options: GenerateOptions): AsyncIterable<StreamChunk> {
    const index = this.seenOptions.length
    this.seenOptions.push(options)
    const custom = this.onStream?.(options, index)
    if (custom !== undefined) {
      yield* custom
      return
    }
    yield { type: 'block-start', index: 0, blockType: 'text' }
    yield { type: 'block-end', index: 0, block: { type: 'text', text: '## Primary Request and Intent\n- Compact checkpoint' } }
    yield { type: 'finish', reason: { kind: 'stop' } }
  }
}

class ExcerptInspectionEngine extends BasicCompactionEngine {
  readonly seenInputs: SummarizationInput[] = []
  constructor(
    ctx: Context,
    private readonly maxSerializedChars: number,
  ) {
    super(ctx, { auto: false, headroomTokens: 0, maxTokens: 4096 })
  }

  override async summarize(input: SummarizationInput): Promise<SummaryResult> {
    this.seenInputs.push(input)
    const serialized = JSON.stringify({ tools: input.tools ?? [], messages: input.messages })
    if (serialized.length > this.maxSerializedChars) {
      throw new LlmError('context length exceeded', CONTEXT_WINDOW_EXCEEDED_CODE)
    }
    return {
      summary: [{ type: 'text', text: 'compact summary' }],
      provider: 'mock',
      model: 'mock',
    }
  }
}

function makeAgent(ctx: Context, session: Session, provider = 'mock', model = 'mock'): Agent {
  return {
    ctx,
    id: session.id,
    options: { provider, model },
    session,
    model: unsupportedModel(),
    inbox: unsupportedInbox(),
    status: 'idle',
    send: () => {},
    followup: () => {},
    steer: () => {},
    inject: () => {},
    cancel() {},
    runMaintenance: task => task(new AbortController().signal),
    whenIdle: () => Promise.resolve(),
  }
}

describe('compaction-basic context hardening', () => {
  it('clamps summarization maxTokens to model defaultMaxTokens and remaining context window', async () => {
    const ctx = new Context()
    await ctx.plugin(LlmRuntime)
    await ctx.plugin(SessionStore)
    await ctx.plugin(SessionProjectionRegistry)
    await ctx.plugin(TokenMeter)
    const adapter = new RecordingModelAdapter({
      tight: { contextWindow: 8_000, defaultMaxTokens: 4_096 },
    })
    ctx.llm.registerAdapter(['mock'], adapter)

    const compact = new BasicCompactionEngine(ctx, { auto: false, headroomTokens: 0, maxTokens: 16_384 })
    const session = ctx.sessions.create(SessionId('clamp-max-tokens'))
    session.append('turn/start', { turn: 1 })
    session.append('request/header', { header: { config: { provider: 'mock', model: 'tight' } }, reason: 'initial' })
    const first = session.append('user/message', createUserMessage({
      // ~6,500 tokens of ASCII so remaining window after instruction is well below 4,096
      content: [{ type: 'text', text: 'A'.repeat(26_000) }],
      source: { kind: 'user' },
    }), { surfaceOp: 'append' }).seq
    session.append('user/message', createUserMessage({
      content: [{ type: 'text', text: 'follow up' }],
      source: { kind: 'user' },
    }), { surfaceOp: 'append' })

    const result = await compact.compactRegion(first, first, makeAgent(ctx, session, 'mock', 'tight'), SIGNAL)
    expect(result.shadowedSeqs).toEqual([first])
    expect(adapter.seenOptions).toHaveLength(1)
    const sentMaxTokens = adapter.seenOptions[0]?.maxTokens
    expect(sentMaxTokens).toBeDefined()
    expect(sentMaxTokens).toBeLessThanOrEqual(4_096)
    expect(sentMaxTokens).toBeGreaterThanOrEqual(256)
    expect(sentMaxTokens).toBeLessThan(2_000)

    await ctx.fiber.dispose()
  })

  it('relaxes retainTokens when an oversized earlier turn straddles retention on model switch and includes breakdown diagnostics on failure', async () => {
    const ctx = new Context()
    await ctx.plugin(LlmRuntime)
    await ctx.plugin(SessionStore)
    await ctx.plugin(SessionProjectionRegistry)
    await ctx.plugin(TokenMeter)
    const adapter = new RecordingModelAdapter({
      big: { contextWindow: 200_000 },
      superfast: { contextWindow: 150_000 },
      tiny: { contextWindow: 45_000 },
    })
    ctx.llm.registerAdapter(['moran'], adapter)
    // Default retainTokens = 32_000; threshold on superfast (150K, 85%) = 127_500.
    new BasicCompactionEngine(ctx, { auto: true, headroomTokens: 0, retainTokens: 32_000, maxTokens: 4_096 })

    const session = ctx.sessions.create(SessionId('straddle-switch'))
    session.append('turn/start', { turn: 1 })
    session.append('request/header', { header: { config: { provider: 'moran', model: 'big' } }, reason: 'initial' })
    session.append('system/message', {
      turn: 1,
      step: 1,
      message: createSystemMessage('System prompt'),
    }, { surfaceOp: 'append' })
    // Turn 1: giant ~140K-token Korean context injection (exceeds superfast 127.5K threshold and 32K retainTokens).
    const giantTurn1 = session.append('user/message', createUserMessage({
      content: [{ type: 'text', text: '가'.repeat(95_000) }],
      source: { kind: 'user' },
    }), { surfaceOp: 'append' }).seq
    // Turn 2: small follow-up (~20 tokens), so walking backward to retain 32K previously absorbed giantTurn1 and returned null.
    const smallTurn2 = session.append('user/message', createUserMessage({
      content: [{ type: 'text', text: '계속 진행해줘' }],
      source: { kind: 'user' },
    }), { surfaceOp: 'append' }).seq

    const switchConfig = { provider: 'moran', model: 'superfast' }
    const agentObj = makeAgent(ctx, session, 'moran', 'big')
    const switched = await agentEvents(ctx, agentObj).waterfall(
      'agent/request',
      { turn: 2, step: 1, signal: SIGNAL },
      () => Promise.resolve(switchConfig),
    )
    expect(switched.model).toBe('superfast')
    // Giant Turn 1 was compacted while small Turn 2 stayed verbatim.
    expect(session.surface.nodes).not.toContain(giantTurn1)
    expect(session.surface.nodes).toContain(smallTurn2)

    // Now test an impossible switch (single node larger than tiny's window) to verify breakdown diagnostics.
    const impossible = ctx.sessions.create(SessionId('impossible-switch'))
    impossible.append('turn/start', { turn: 1 })
    impossible.append('request/header', {
      header: {
        config: { provider: 'moran', model: 'big' },
        tools: [{ name: 'big_tool', description: 't'.repeat(2_000), parameters: { type: 'object' } }],
      },
      reason: 'initial',
    })
    impossible.append('user/message', createUserMessage({
      content: [{ type: 'text', text: 'X'.repeat(200_000) }],
      source: { kind: 'user' },
    }), { surfaceOp: 'append' })
    const tinyConfig = { provider: 'moran', model: 'tiny' }
    await expect(agentEvents(ctx, makeAgent(ctx, impossible, 'moran', 'big')).waterfall(
      'agent/request',
      { turn: 2, step: 1, signal: SIGNAL },
      () => Promise.resolve(tinyConfig),
    )).rejects.toThrow(/no safe compaction range.*system ~\d+, tools ~\d+, messages ~\d+/)

    await ctx.fiber.dispose()
  })

  it('escapes oversized single-node and tiny-prefix + giant-tail sessions in compactNow and context-overflow', async () => {
    const ctx = new Context()
    await ctx.plugin(LlmRuntime)
    await ctx.plugin(SessionStore)
    await ctx.plugin(SessionProjectionRegistry)
    await ctx.plugin(TokenMeter)
    ctx.llm.registerAdapter(['mock'], new RecordingModelAdapter({ mock: { contextWindow: 100_000 } }))
    const compact = new BasicCompactionEngine(ctx, { auto: false, headroomTokens: 0, maxTokens: 4_096 })

    // Case 1: single giant balanced user message (~15K tokens) with manual compactNow
    const single = ctx.sessions.create(SessionId('single-giant-manual'))
    single.append('request/header', { header: { config: { provider: 'mock', model: 'mock' } }, reason: 'initial' })
    single.append('turn/start', { turn: 1 })
    const singleSeq = single.append('user/message', createUserMessage({
      content: [{ type: 'text', text: '문서 내용 '.repeat(3_000) }],
      source: { kind: 'user' },
    }), { surfaceOp: 'append' }).seq
    single.append('turn/end', { turn: 1, reason: { kind: 'completed' } })

    const singleResult = await compact.compactNow(makeAgent(ctx, single), SIGNAL)
    expect(singleResult).not.toBeNull()
    expect(singleResult?.shadowedSeqs).toEqual([singleSeq])

    // Case 2: tiny user message followed by a giant balanced tool-call/result tail
    const tinyPrefix = ctx.sessions.create(SessionId('tiny-prefix-giant-tail'))
    tinyPrefix.append('request/header', { header: { config: { provider: 'mock', model: 'mock' } }, reason: 'initial' })
    tinyPrefix.append('turn/start', { turn: 1 })
    const u1 = tinyPrefix.append('user/message', createUserMessage({
      content: [{ type: 'text', text: 'hi' }],
      source: { kind: 'user' },
    }), { surfaceOp: 'append' }).seq
    tinyPrefix.append('step/start', { turn: 1, step: 1 })
    const a1 = tinyPrefix.append('assistant/message', {
      turn: 1,
      step: 1,
      message: createAssistantMessage({
        content: [{
          type: 'tool-call',
          id: ToolCallId('call-write'),
          name: 'write',
          arguments: JSON.stringify({ path: 'app.ts', content: 'console.log("hello")\n'.repeat(1_000) }),
        }],
        source: { provider: 'mock', model: 'mock' },
      }),
      stream: [],
    }, { surfaceOp: 'append' }).seq
    const t1 = tinyPrefix.append('tool/result', {
      turn: 1,
      step: 1,
      message: createToolResultMessage({
        callId: ToolCallId('call-write'),
        content: [{ type: 'text', text: 'wrote app.ts' }],
        isError: false,
      }),
    }, { surfaceOp: 'append' }).seq
    tinyPrefix.append('step/end', { turn: 1, step: 1 })
    tinyPrefix.append('turn/end', { turn: 1, reason: { kind: 'completed' } })

    const prefixFallbackResult = await compact.compactNow(makeAgent(ctx, tinyPrefix), SIGNAL)
    expect(prefixFallbackResult).not.toBeNull()
    expect(prefixFallbackResult?.shadowedSeqs).toEqual([u1, a1, t1])

    await ctx.fiber.dispose()
  })

  it('strips tools, caps oversized system prompt, and truncates giant tool-call arguments to valid JSON during excerpt fallback', async () => {
    const ctx = new Context()
    await ctx.plugin(LlmRuntime)
    await ctx.plugin(SessionStore)
    await ctx.plugin(SessionProjectionRegistry)
    await ctx.plugin(TokenMeter)
    ctx.llm.registerAdapter(['mock'], new RecordingModelAdapter({ mock: { contextWindow: 100_000 } }))

    const session = ctx.sessions.create(SessionId('excerpt-tool-args'))
    session.append('turn/start', { turn: 1 })
    session.append('request/header', {
      header: {
        config: { provider: 'mock', model: 'mock' },
        tools: [{ name: 'write', description: 'T'.repeat(20_000), parameters: { type: 'object' } }],
      },
      reason: 'initial',
    })
    session.append('system/message', {
      turn: 1,
      step: 1,
      message: createSystemMessage('SYS_'.repeat(5_000)), // 20,000 chars
    }, { surfaceOp: 'append' })
    session.append('step/start', { turn: 1, step: 1 })
    const a1 = session.append('assistant/message', {
      turn: 1,
      step: 1,
      message: createAssistantMessage({
        content: [
          { type: 'reasoning', text: 'R'.repeat(12_000) },
          {
            type: 'tool-call',
            id: ToolCallId('call-big-write'),
            name: 'write',
            arguments: JSON.stringify({ path: 'big.txt', content: 'W'.repeat(30_000) }),
          },
        ],
        source: { provider: 'mock', model: 'mock' },
      }),
      stream: [],
    }, { surfaceOp: 'append' }).seq
    const t1 = session.append('tool/result', {
      turn: 1,
      step: 1,
      message: createToolResultMessage({
        callId: ToolCallId('call-big-write'),
        content: [{ type: 'text', text: 'ok' }],
        isError: false,
      }),
    }, { surfaceOp: 'append' }).seq
    session.append('step/end', { turn: 1, step: 1 })

    const compact = new ExcerptInspectionEngine(ctx, 25_000)
    const result = await compact.compactRegion(a1, t1, makeAgent(ctx, session), SIGNAL)
    expect(result.shadowedSeqs).toEqual([a1, t1])
    expect(compact.seenInputs.length).toBeGreaterThanOrEqual(2)

    const retryInput = compact.seenInputs.at(-1)!
    // Tools are stripped in emergency excerpt mode
    expect(retryInput.tools).toBeUndefined()
    // System prompt is capped to <= 8,000 chars
    const sysBlock = retryInput.messages[0]?.content[0]
    expect(sysBlock?.type).toBe('text')
    if (sysBlock?.type === 'text') {
      expect(sysBlock.text.length).toBeLessThanOrEqual(8_000)
    }
    // Tool-call arguments are truncated AND remain valid JSON
    const assistantMsg = retryInput.messages.find(msg => msg.role === 'assistant')
    const toolCall = assistantMsg?.content.find(block => block.type === 'tool-call')
    expect(toolCall?.type).toBe('tool-call')
    if (toolCall?.type === 'tool-call') {
      const parsed = JSON.parse(toolCall.arguments) as { _truncated_for_summary?: boolean; preview?: string }
      expect(parsed._truncated_for_summary).toBe(true)
      expect(typeof parsed.preview).toBe('string')
      expect(toolCall.arguments.length).toBeLessThan(30_000)
    }

    await ctx.fiber.dispose()
  })

  it('end-to-end: real ReactLoopAgent recovers from a giant Turn 1 overflow and completes the turn', async () => {
    const ctx = new Context()
    await mountAgentLoopTestDependencies(ctx)
    await ctx.plugin(AgentLoop, { agents: [] })
    await ctx.plugin(TokenMeter)
    await ctx.plugin(LlmRetry)
    await ctx.plugin(ToolResultPruner, { thresholdChars: 400, headChars: 120, tailChars: 80 })
    new BasicCompactionEngine(ctx, {
      auto: true,
      headroomTokens: 0,
      retainTokens: 200,
      maxTokens: 1_024,
      compactionRetries: 3,
      maxOverflowRetries: 3,
    })

    const tool = defineContentToolFixture({
      name: 'inspect',
      description: 'Inspect data',
      parameters: {},
      execute: () => Promise.resolve([{ type: 'text', text: '결과 '.repeat(50) }]),
    })
    ctx.tools.register(tool)

    let conversationCalls = 0
    let summaryCalls = 0
    const adapter = new RecordingModelAdapter(
      { basic: { contextWindow: 128_000 } },
      (options) => {
        const trailing = options.messages.at(-1)?.content
          .map(block => (block.type === 'text' ? block.text : ''))
          .join('') ?? ''
        if (trailing.includes('acting as a compaction engine')) {
          summaryCalls += 1
          return (async function* () {
            yield { type: 'block-start', index: 0, blockType: 'text' }
            yield { type: 'block-end', index: 0, block: { type: 'text', text: '요약 완료: Git 연결 요청' } }
            yield { type: 'finish', reason: { kind: 'stop' } }
          })()
        }
        conversationCalls += 1
        if (conversationCalls === 1) {
          // Simulate server rejecting Turn 1 with CONTEXT_WINDOW_EXCEEDED even before usage is reported.
          return (async function* () {
            yield {
              type: 'finish',
              reason: {
                kind: 'error',
                failure: {
                  code: CONTEXT_WINDOW_EXCEEDED_CODE,
                  message: '보낸 대화가 너무 길어요. 대화를 압축한 뒤 다시 보내 주세요.',
                },
              },
            }
          })()
        }
        return (async function* () {
          yield { type: 'block-start', index: 0, blockType: 'text' }
          yield { type: 'block-end', index: 0, block: { type: 'text', text: '압축 후 정상 응답했습니다.' } }
          yield { type: 'finish', reason: { kind: 'stop' } }
        })()
      },
    )
    ctx.llm.registerAdapter(['moran'], adapter)

    const agentObj = await ctx.agentLoop.create(SessionId('e2e-turn1-overflow'), {
      provider: 'moran',
      model: 'basic',
    })
    const idle = new Promise<void>((resolve) => {
      const dispose = ctx.on('agent/status', ({ agent: subject, status }) => {
        if (subject === agentObj && status === 'idle') {
          dispose()
          resolve()
        }
      })
    })

    // Send a giant Turn 1 Korean message (> 1,024 tokens) that overflows on the server.
    agentObj.followup(createUserMessage({
      content: [{ type: 'text', text: '모란월드 튜토리얼 Git 연결하기 긴 컨텍스트 '.repeat(300) }],
      source: { kind: 'user' },
    }))
    await idle

    expect(conversationCalls).toBe(2)
    expect(summaryCalls).toBe(1)
    const turnEnds = agentObj.session.snapshotEvents().filter(event => event.type === 'turn/end')
    expect(turnEnds).toHaveLength(1)
    expect(turnEnds[0]?.data.reason).toEqual({ kind: 'completed' })
    const compactions = agentObj.session.snapshotEvents().filter(event => event.type === 'compaction/summary')
    expect(compactions).toHaveLength(1)

    await ctx.fiber.dispose()
  })

  it('end-to-end: Korean token estimation triggers proactive compaction before exceeding a tight window', async () => {
    const ctx = new Context()
    await mountAgentLoopTestDependencies(ctx)
    await ctx.plugin(AgentLoop, { agents: [] })
    await ctx.plugin(TokenMeter)
    await ctx.plugin(LlmRetry)
    new BasicCompactionEngine(ctx, {
      auto: true,
      headroomTokens: 0,
      thresholdRatio: 0.6,
      retainTokens: 200,
      maxTokens: 512,
    })

    const tool = defineContentToolFixture({
      name: 'korean_read',
      description: 'Read Korean notes',
      parameters: {},
      execute: () => Promise.resolve([{ type: 'text', text: '한국어 수업 자료 본문입니다. '.repeat(120) }]),
    })
    ctx.tools.register(tool)

    let stepCalls = 0
    let summaryCalls = 0
    // 4,000-token window; threshold = 2,400 tokens.
    // Under old ASCII length/4, 2,000 Hangul chars priced at ~500 tokens (never compacted);
    // under script-aware pricing (~1.5 tok/char), it prices at ~3,000 tokens and compacts proactively!
    const adapter = new RecordingModelAdapter(
      { compact: { contextWindow: 4_000 } },
      (options) => {
        const trailing = options.messages.at(-1)?.content
          .map(block => (block.type === 'text' ? block.text : ''))
          .join('') ?? ''
        if (trailing.includes('acting as a compaction engine')) {
          summaryCalls += 1
          return (async function* () {
            yield { type: 'block-start', index: 0, blockType: 'text' }
            yield { type: 'block-end', index: 0, block: { type: 'text', text: '짧은 한국어 요약' } }
            yield { type: 'finish', reason: { kind: 'stop' } }
          })()
        }
        stepCalls += 1
        if (stepCalls === 1) {
          return (async function* () {
            yield { type: 'block-start', index: 0, blockType: 'tool-call' }
            yield { type: 'block-end', index: 0, block: { type: 'tool-call', id: ToolCallId('kr-1'), name: 'korean_read', arguments: '{}' } }
            yield { type: 'finish', reason: { kind: 'tool-calls' } }
          })()
        }
        return (async function* () {
          yield { type: 'block-start', index: 0, blockType: 'text' }
          yield { type: 'block-end', index: 0, block: { type: 'text', text: '완료했습니다.' } }
          yield { type: 'finish', reason: { kind: 'stop' } }
        })()
      },
    )
    ctx.llm.registerAdapter(['moran'], adapter)

    const agentObj = await ctx.agentLoop.create(SessionId('e2e-korean-proactive'), {
      provider: 'moran',
      model: 'compact',
    })
    const idle = new Promise<void>((resolve) => {
      const dispose = ctx.on('agent/status', ({ agent: subject, status }) => {
        if (subject === agentObj && status === 'idle') {
          dispose()
          resolve()
        }
      })
    })

    // First user prompt ~1,500 tokens of Hangul + tool result ~2,700 tokens -> proactive compaction runs before step 2!
    agentObj.followup(createUserMessage({
      content: [{ type: 'text', text: '수업 자료를 읽고 요약해 주세요. '.repeat(80) }],
      source: { kind: 'user' },
    }))
    await idle

    expect(summaryCalls).toBeGreaterThanOrEqual(1)
    expect(agentObj.session.snapshotEvents().some(event => event.type === 'compaction/summary')).toBe(true)
    expect(agentObj.session.snapshotEvents().at(-1)).toMatchObject({
      type: 'turn/end',
      data: { reason: { kind: 'completed' } },
    })

    await ctx.fiber.dispose()
  })

  it('end-to-end: escapes Turn 1 overflow when a trailing injected catalog exceeds server limit', async () => {
    const ctx = new Context()
    await mountAgentLoopTestDependencies(ctx)
    await ctx.plugin(AgentLoop, { agents: [] })
    await ctx.plugin(TokenMeter)
    await ctx.plugin(LlmRetry)
    new BasicCompactionEngine(ctx, {
      auto: true,
      headroomTokens: 0,
      retainTokens: 200,
      maxTokens: 1_024,
      compactionRetries: 3,
      maxOverflowRetries: 3,
    })

    // Simulate a pre-step listener appending a large Korean context message AFTER the short user prompt
    // (exact Turn-1 shape of tool-skill catalog trailing behind a tiny user prompt).
    ctx.on('agent/pre-step', async ({ step }, next) => {
      const decision = await next()
      if (decision.kind !== 'enter' || step !== 1) return decision
      return {
        ...decision,
        messages: [
          ...decision.messages,
          createUserMessage({
            content: [{ type: 'text', text: '<available_skills>\n' + '한국어 스킬 설명 '.repeat(600) + '\n</available_skills>' }],
            source: { kind: 'user' },
          }),
        ],
      }
    })

    let conversationCalls = 0
    let summaryCalls = 0
    const adapter = new RecordingModelAdapter(
      { basic: { contextWindow: 128_000 } },
      (options) => {
        const totalChars = options.messages.reduce(
          (sum, msg) => sum + msg.content.reduce((acc, block) => acc + (block.type === 'text' ? block.text.length : 0), 0),
          0,
        )
        const trailing = options.messages.at(-1)?.content
          .map(block => (block.type === 'text' ? block.text : ''))
          .join('') ?? ''
        if (trailing.includes('acting as a compaction engine')) {
          summaryCalls += 1
          return (async function* () {
            yield { type: 'block-start', index: 0, blockType: 'text' }
            yield { type: 'block-end', index: 0, block: { type: 'text', text: '요약: 짧은 인사 + 스킬 목록 압축' } }
            yield { type: 'finish', reason: { kind: 'stop' } }
          })()
        }
        conversationCalls += 1
        if (totalChars > 3_000) {
          return (async function* () {
            yield {
              type: 'finish',
              reason: {
                kind: 'error',
                failure: {
                  code: CONTEXT_WINDOW_EXCEEDED_CODE,
                  message: '보낸 대화가 너무 길어요. 대화를 압축한 뒤 다시 보내 주세요.',
                },
              },
            }
          })()
        }
        return (async function* () {
          yield { type: 'block-start', index: 0, blockType: 'text' }
          yield { type: 'block-end', index: 0, block: { type: 'text', text: '정상적으로 응답했습니다.' } }
          yield { type: 'finish', reason: { kind: 'stop' } }
        })()
      },
    )
    ctx.llm.registerAdapter(['moran'], adapter)

    const agentObj = await ctx.agentLoop.create(SessionId('e2e-turn1-trailing-catalog'), {
      provider: 'moran',
      model: 'basic',
    })
    const idle = new Promise<void>((resolve) => {
      const dispose = ctx.on('agent/status', ({ agent: subject, status }) => {
        if (subject === agentObj && status === 'idle') {
          dispose()
          resolve()
        }
      })
    })

    agentObj.followup(createUserMessage({
      content: [{ type: 'text', text: '안녕' }],
      source: { kind: 'user' },
    }))
    await idle

    expect(conversationCalls).toBe(2)
    expect(summaryCalls).toBeGreaterThanOrEqual(1)
    expect(agentObj.session.snapshotEvents().at(-1)).toMatchObject({
      type: 'turn/end',
      data: { reason: { kind: 'completed' } },
    })

    await ctx.fiber.dispose()
  })
})
