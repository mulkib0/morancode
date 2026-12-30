import { describe, expect, it, onTestFinished } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import { AttachmentId } from '@deepseek-ai/dsh-attachment'
import LlmRuntime, { LlmAdapter, type GenerateOptions, type LlmResolvedModelInfo, type StreamChunk } from '@deepseek-ai/dsh-llm'

class RecordingAdapter extends LlmAdapter {
  readonly requests: GenerateOptions[] = []

  constructor(private readonly inputModalities?: readonly ('text' | 'image')[]) {
    super()
  }

  override resolveModel(provider: string, model: string): Promise<LlmResolvedModelInfo> {
    return Promise.resolve({
      provider,
      id: model,
      name: model,
      ...(this.inputModalities === undefined ? {} : { inputModalities: this.inputModalities }),
    })
  }

  async * stream(options: GenerateOptions): AsyncIterable<StreamChunk> {
    this.requests.push(options)
    yield { type: 'text-delta', index: 0, text: 'ok' }
    yield { type: 'finish', reason: { kind: 'stop' } }
  }
}

async function collect(stream: AsyncIterable<StreamChunk>): Promise<StreamChunk[]> {
  const chunks: StreamChunk[] = []
  for await (const chunk of stream) chunks.push(chunk)
  return chunks
}

async function harness(inputModalities?: readonly ('text' | 'image')[]) {
  const ctx = new Context()
  onTestFinished(() => ctx.fiber.dispose())
  await ctx.plugin(LlmRuntime)
  const adapter = new RecordingAdapter(inputModalities)
  ctx.effect(() => ctx.llm.registerAdapter(['mock'], adapter))
  return { ctx, adapter }
}

describe('LlmRuntime.registerDispatchGuard', () => {
  it('observes projected file handle text and denies before calling adapter.stream()', async () => {
    const { ctx, adapter } = await harness(['text'])
    ctx.provide('attachments', {
      fileHostPath: () => '/host/uploads/김민준_상담.hwp',
    } as never)
    ctx.provide('fs', {
      processPathFromHostPath: (hostPath: string) => hostPath,
    } as never)

    const seenProjected: string[] = []
    ctx.llm.registerDispatchGuard(({ projected }) => {
      const text = JSON.stringify(projected.messages)
      seenProjected.push(text)
      if (text.includes('김민준_상담.hwp')) {
        return {
          kind: 'deny',
          failure: { code: 'PRIVACY_BLOCKED', message: 'Blocked projected file handle.' },
        }
      }
      return { kind: 'allow' }
    })

    const chunks = await collect(ctx.llm.stream({
      provider: 'mock',
      model: 'mock',
      messages: [{
        role: 'user',
        content: [{
          type: 'file',
          attachment: {
            attachmentId: AttachmentId(`sha256:${'a'.repeat(64)}`),
            name: '김민준_상담.hwp',
            bytes: 128,
          },
        }],
      }],
    }))

    expect(seenProjected).toHaveLength(1)
    expect(seenProjected[0]).toContain('/host/uploads/김민준_상담.hwp')
    expect(adapter.requests).toHaveLength(0)
    expect(chunks).toEqual([{
      type: 'finish',
      reason: {
        kind: 'error',
        failure: { code: 'PRIVACY_BLOCKED', message: 'Blocked projected file handle.' },
      },
    }])
  })

  it('observes projected image placeholders for text-only models and fails closed on guard throw', async () => {
    const { ctx, adapter } = await harness(['text'])
    let observed = ''
    ctx.llm.registerDispatchGuard(({ projected }) => {
      observed = JSON.stringify(projected.messages)
      throw new Error('guard crashed')
    })

    const chunks = await collect(ctx.llm.stream({
      provider: 'mock',
      model: 'mock',
      messages: [{
        role: 'user',
        content: [{
          type: 'image',
          attachment: {
            attachmentId: AttachmentId(`sha256:${'b'.repeat(64)}`),
            name: 'student-roster.png',
            mediaType: 'image/png',
            bytes: 256,
            width: 100,
            height: 100,
          },
        }],
      }],
    }))

    expect(observed).toContain('[image omitted because this model accepts text only; attachment sha256:bbbbbbbb]')
    expect(adapter.requests).toHaveLength(0)
    expect(chunks).toHaveLength(1)
    expect(chunks[0]?.type).toBe('finish')
    if (chunks[0]?.type === 'finish') {
      expect(chunks[0].reason.kind).toBe('error')
    }
  })

  it('reports aborted when signal aborts and unregisters when its owning fiber disposes', async () => {
    const { ctx, adapter } = await harness(['text'])
    const controller = new AbortController()
    const fiber = await ctx.plugin({
      inject: ['llm'],
      apply(child: Context) {
        child.llm.registerDispatchGuard(() => {
          controller.abort(new Error('cancelled'))
          return { kind: 'allow' }
        })
      },
    })

    const abortedChunks = await collect(ctx.llm.stream({
      provider: 'mock',
      model: 'mock',
      signal: controller.signal,
      messages: [{ role: 'user', content: [{ type: 'text', text: 'hello' }] }],
    }))
    expect(adapter.requests).toHaveLength(0)
    expect(abortedChunks).toHaveLength(1)
    const abortedLast = abortedChunks[0]
    expect(abortedLast?.type === 'finish' && abortedLast.reason.kind).toBe('aborted')

    await fiber.dispose()

    const allowedChunks = await collect(ctx.llm.stream({
      provider: 'mock',
      model: 'mock',
      messages: [{ role: 'user', content: [{ type: 'text', text: 'hello' }] }],
    }))
    expect(adapter.requests).toHaveLength(1)
    const allowedLast = allowedChunks.at(-1)
    expect(allowedLast?.type === 'finish' && allowedLast.reason.kind).toBe('stop')
  })
})
