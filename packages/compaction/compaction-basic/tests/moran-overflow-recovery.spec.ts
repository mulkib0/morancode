import { describe, expect, it, vi } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import { unsupportedInbox, unsupportedModel } from '@deepseek-ai/dsh-agent-loop-testkit'
import { BasicCompactionEngine } from '@deepseek-ai/dsh-compaction-basic'
import type { SummarizationInput, SummaryResult } from '../src/summarizer.ts'
import ToolResultPruner from '@deepseek-ai/dsh-compaction-tool-result-pruner'
import LlmRuntime, {
  CONTEXT_WINDOW_EXCEEDED_CODE,
  LlmAdapter,
  LlmError,
  ToolCallId,
  createAssistantMessage,
  createToolResultMessage,
  createUserMessage,
  type LlmResolvedModelInfo,
  type StreamChunk,
} from '@deepseek-ai/dsh-llm'
import SessionStore, { Session, SessionId } from '@deepseek-ai/dsh-session'
import SessionProjectionRegistry from '@deepseek-ai/dsh-session-projection'
import TokenMeter from '@deepseek-ai/dsh-token-meter'

const MODEL = 'mock'
const SIGNAL = new AbortController().signal

class WindowAdapter extends LlmAdapter {
  constructor(private readonly contextWindow = 100_000) {
    super()
  }

  override resolveModel(provider: string, model: string): Promise<LlmResolvedModelInfo> {
    return Promise.resolve({ provider, id: model, name: model, context: { contextWindow: this.contextWindow } })
  }

  override async * stream(): AsyncIterable<StreamChunk> {
    yield { type: 'block-start', index: 0, blockType: 'text' }
    yield { type: 'block-end', index: 0, block: { type: 'text', text: 'ok' } }
    yield { type: 'finish', reason: { kind: 'stop' } }
  }
}

class OverflowingSummarizerEngine extends BasicCompactionEngine {
  readonly seenInputs: SummarizationInput[] = []
  constructor(
    ctx: Context,
    private readonly maxInputChars: number,
  ) {
    super(ctx, { auto: false, headroomTokens: 0, maxTokens: 4096 })
  }

  override async summarize(input: SummarizationInput): Promise<SummaryResult> {
    this.seenInputs.push(input)
    const totalChars = input.messages.reduce(
      (sum, msg) => sum + msg.content.reduce((acc, block) => acc + (block.type === 'text' ? block.text.length : 0), 0),
      0,
    )
    if (totalChars > this.maxInputChars) {
      throw new LlmError('context length exceeded', CONTEXT_WINDOW_EXCEEDED_CODE)
    }
    return {
      summary: [{ type: 'text', text: 'compact summary' }],
      provider: MODEL,
      model: MODEL,
    }
  }
}

function makeAgent(ctx: Context, session: Session): Agent {
  return {
    ctx,
    id: session.id,
    options: { provider: MODEL, model: MODEL },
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

async function createHarness(withPruner = false) {
  const ctx = new Context()
  await ctx.plugin(LlmRuntime)
  await ctx.plugin(SessionStore)
  await ctx.plugin(SessionProjectionRegistry)
  await ctx.plugin(TokenMeter)
  ctx.llm.registerAdapter([MODEL], new WindowAdapter())
  if (withPruner) {
    await ctx.plugin(ToolResultPruner, { thresholdChars: 400, headChars: 120, tailChars: 80 })
  }
  return ctx
}

describe('compaction-basic overflow deadlock recovery', () => {
  it('shrinks a multi-node range to a balanced prefix when summarization overflows', async () => {
    const ctx = await createHarness()
    const session = ctx.sessions.create(SessionId('overflow-shrink'))
    session.append('turn/start', { turn: 1 })
    session.append('request/header', { header: { config: { provider: MODEL, model: MODEL } }, reason: 'initial' })

    const n1 = session.append('user/message', createUserMessage({
      content: [{ type: 'text', text: 'A'.repeat(2000) }], source: { kind: 'user' },
    }), { surfaceOp: 'append' }).seq
    session.append('step/start', { turn: 1, step: 1 })
    session.append('assistant/message', {
      turn: 1,
      step: 1,
      message: createAssistantMessage({
        content: [{ type: 'tool-call', id: ToolCallId('call-1'), name: 'read', arguments: '{}' }],
        source: { provider: MODEL, model: MODEL },
      }),
      stream: [],
    }, { surfaceOp: 'append' })
    const n3 = session.append('tool/result', {
      turn: 1,
      step: 1,
      message: createToolResultMessage({
        callId: ToolCallId('call-1'),
        content: [{ type: 'text', text: 'B'.repeat(2000) }],
        isError: false,
      }),
    }, { surfaceOp: 'append' }).seq
    session.append('step/end', { turn: 1, step: 1 })
    const n4 = session.append('user/message', createUserMessage({
      content: [{ type: 'text', text: 'C'.repeat(2000) }], source: { kind: 'user' },
    }), { surfaceOp: 'append' }).seq

    // Full range (6000 chars) overflows 2500-char cap; shrinking to n1 (2000 chars) succeeds cleanly.
    const compact = new OverflowingSummarizerEngine(ctx, 2500)
    const result = await compact.compactRegion(n1, n4, makeAgent(ctx, session), SIGNAL)

    expect(compact.seenInputs.length).toBeGreaterThanOrEqual(2)
    expect(result.shadowedRange).toEqual({ start: n1, end: n1 })
    expect(result.shadowedSeqs).toEqual([n1])
    // Tool call/result pair (n2, n3) and n4 remain intact on the surface.
    expect(session.surface.nodes).toContain(n3)
    expect(session.surface.nodes).toContain(n4)

    await ctx.fiber.dispose()
  })

  it('escapes a single oversized node via middle-truncated summarizer excerpt without mutating log', async () => {
    const ctx = await createHarness()
    const session = ctx.sessions.create(SessionId('overflow-single-node'))
    session.append('turn/start', { turn: 1 })
    session.append('request/header', { header: { config: { provider: MODEL, model: MODEL } }, reason: 'initial' })

    const giantText = `HEAD_MARKER_${'X'.repeat(40_000)}_TAIL_MARKER`
    const giantSeq = session.append('user/message', createUserMessage({
      content: [{ type: 'text', text: giantText }], source: { kind: 'user' },
    }), { surfaceOp: 'append' }).seq

    // Only inputs <= 22_000 chars succeed; the first attempt (40k) overflows, second attempt (~20k excerpt) succeeds.
    const compact = new OverflowingSummarizerEngine(ctx, 22_000)
    const result = await compact.compactRegion(giantSeq, giantSeq, makeAgent(ctx, session), SIGNAL)

    expect(compact.seenInputs).toHaveLength(2)
    const retryText = compact.seenInputs[1]?.messages[0]?.content[0]
    expect(retryText?.type).toBe('text')
    if (retryText?.type === 'text') {
      expect(retryText.text).toContain('HEAD_MARKER_')
      expect(retryText.text).toContain('_TAIL_MARKER')
      expect(retryText.text).toContain('[... middle truncated for compaction summary ...]')
      expect(retryText.text.length).toBeLessThanOrEqual(22_000)
    }
    expect(result.shadowedSeqs).toEqual([giantSeq])
    // Original durable event in the session log remains untouched.
    const originalEvent = session.eventAt(giantSeq)
    expect(originalEvent?.type).toBe('user/message')
    if (originalEvent?.type === 'user/message') {
      expect(originalEvent.data.content[0]).toEqual({ type: 'text', text: giantText })
    }

    await ctx.fiber.dispose()
  })

  it('stops cleanly after bounded excerpt retries when every attempt overflows', async () => {
    const ctx = await createHarness()
    const session = ctx.sessions.create(SessionId('overflow-bounded'))
    session.append('turn/start', { turn: 1 })
    session.append('request/header', { header: { config: { provider: MODEL, model: MODEL } }, reason: 'initial' })

    const giantSeq = session.append('user/message', createUserMessage({
      content: [{ type: 'text', text: 'Z'.repeat(40_000) }], source: { kind: 'user' },
    }), { surfaceOp: 'append' }).seq

    const compact = new OverflowingSummarizerEngine(ctx, 100)
    await expect(compact.compactRegion(giantSeq, giantSeq, makeAgent(ctx, session), SIGNAL))
      .rejects.toMatchObject({ code: CONTEXT_WINDOW_EXCEEDED_CODE })
    // 1 initial attempt + 3 excerpt halving retries = 4 total attempts.
    expect(compact.seenInputs.length).toBeLessThanOrEqual(4)

    await ctx.fiber.dispose()
  })

  it('runs toolResultPruner before summarizing in manual compactNow', async () => {
    const ctx = await createHarness(true)
    const session = ctx.sessions.create(SessionId('manual-prune'))
    session.append('request/header', { header: { config: { provider: MODEL, model: MODEL } }, reason: 'initial' })
    session.append('turn/start', { turn: 1 })
    session.append('user/message', createUserMessage({
      content: [{ type: 'text', text: 'read the giant log file'.repeat(30) }], source: { kind: 'user' },
    }), { surfaceOp: 'append' })
    session.append('step/start', { turn: 1, step: 1 })
    session.append('assistant/message', {
      turn: 1,
      step: 1,
      message: createAssistantMessage({
        content: [{ type: 'tool-call', id: ToolCallId('call-big'), name: 'read', arguments: '{}' }],
        source: { provider: MODEL, model: MODEL },
      }),
      stream: [],
    }, { surfaceOp: 'append' })
    session.append('tool/result', {
      turn: 1,
      step: 1,
      message: createToolResultMessage({
        callId: ToolCallId('call-big'),
        content: [{ type: 'text', text: 'LOG_LINE '.repeat(400) }],
        isError: false,
      }),
    }, { surfaceOp: 'append' })
    session.append('step/end', { turn: 1, step: 1 })
    session.append('step/start', { turn: 1, step: 2 })
    session.append('assistant/message', {
      turn: 1,
      step: 2,
      message: createAssistantMessage({
        content: [{ type: 'text', text: 'done reading' }],
        source: { provider: MODEL, model: MODEL },
      }),
      stream: [],
    }, { surfaceOp: 'append' })
    session.append('step/end', { turn: 1, step: 2 })
    session.append('turn/end', { turn: 1, reason: { kind: 'completed' } })

    const pruneSpy = vi.spyOn(ctx.toolResultPruner, 'pruneSession')
    const compact = new OverflowingSummarizerEngine(ctx, 2000)
    const result = await compact.compactNow(makeAgent(ctx, session), SIGNAL)

    expect(pruneSpy).toHaveBeenCalledTimes(1)
    expect(result).not.toBeNull()

    await ctx.fiber.dispose()
  })
})
