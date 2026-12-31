/** Asynchronous prompt content transform tests over the real AgentLoop and SessionController. */
import { Context } from '@deepseek-ai/cordis'
import AgentLoop from '@deepseek-ai/dsh-agent-loop'
import { mountAgentLoopTestDependencies } from '@deepseek-ai/dsh-agent-loop-testkit'
import { AttachmentId, type FileAttachmentRef } from '@deepseek-ai/dsh-attachment'
import type { FileUploadReceiptId, StagedAttachment } from '@deepseek-ai/dsh-client-file-upload/types'
import { createUserMessage } from '@deepseek-ai/dsh-llm'
import { SessionId } from '@deepseek-ai/dsh-session'
import { describe, expect, it, onTestFinished, vi } from 'vitest'
import { MockAdapter, textResponse } from '../../../core/agent-loop/tests/mock-adapter.ts'
import type { PromptContentTransform } from '../src/index.ts'
import type { SessionPromptRequest, SessionRequestId } from '../src/types.ts'
import { createSessionTestController } from './test-remote.ts'

async function setup(replies: ConstructorParameters<typeof MockAdapter>[0] = [textResponse('done')]) {
  const ctx = new Context()
  onTestFinished(() => ctx.fiber.dispose())
  await mountAgentLoopTestDependencies(ctx)
  await ctx.plugin(AgentLoop, { agents: [] })
  const adapter = new MockAdapter(replies)
  ctx.effect(() => ctx.llm.registerAdapter(['mock'], adapter))
  const staged = new Map<string, StagedAttachment>()
  const boundPrompts: Array<{ receiptIds: readonly string[]; requestId: string }> = []
  const fileUploads = {
    registerAgentResolver: () => () => {},
    resolve: (_agent: unknown, receiptId: string) => staged.get(receiptId),
    bindPrompt: (_agent: unknown, receiptIds: readonly string[], requestId: string) => {
      const committed = { committed: false }
      return {
        commit: () => {
          committed.committed = true
          boundPrompts.push({ receiptIds, requestId })
          for (const id of receiptIds) staged.delete(id)
        },
        [Symbol.dispose]: () => {
          void committed
        },
      }
    },
    retirePrompt: vi.fn(),
  }
  ctx.provide('fileUploads', fileUploads as never)
  const controller = await createSessionTestController(ctx, {
    defaultModelSelection: () => ({ provider: 'mock', model: 'mock' }),
    cwd: '/workspace',
  })
  const agent = await ctx.agentLoop.create(SessionId('transform-session'), { provider: 'mock', model: 'mock' })
  const prompt = (
    id: string,
    content: SessionPromptRequest['content'],
    mode: 'queue' | 'steer' = 'queue',
  ): Promise<unknown> => controller.prompt({
    sessionId: agent.id,
    requestId: id as SessionRequestId,
    content,
    mode,
  } satisfies SessionPromptRequest, new AbortController().signal)
  return { ctx, controller, agent, adapter, staged, boundPrompts, prompt }
}

function fakeFileRef(name: string): FileAttachmentRef {
  return {
    attachmentId: AttachmentId(`sha256:${'ab'.repeat(32)}`),
    bytes: 42,
    name,
  }
}

describe('SessionController.registerPromptTransform', () => {
  it('rewrites prompt content before inbox splice and user/message persistence', async () => {
    const { controller, agent, adapter, prompt } = await setup()
    controller.registerPromptTransform(({ content }) => ({
      kind: 'allow',
      content: content.map(block => block.type === 'text'
        ? { ...block, text: block.text.replaceAll('김가람', '[ALIAS_PERSON_TEST]') }
        : block),
    }))

    await expect(prompt('req-1', [{ type: 'text', text: '김가람 학생 과제' }])).resolves.toEqual({ accepted: true })
    await agent.whenIdle()

    const allEvents = agent.session.snapshotEvents()
    const serialized = JSON.stringify(allEvents)
    expect(serialized).not.toContain('김가람')
    expect(serialized).toContain('[ALIAS_PERSON_TEST]')
    const userMessage = allEvents.find(event => event.type === 'user/message')
    expect(userMessage?.type === 'user/message' && userMessage.data.content).toEqual([
      { type: 'text', text: '[ALIAS_PERSON_TEST] 학생 과제' },
    ])
    expect(JSON.stringify(adapter.requests[0]?.messages)).not.toContain('김가람')
  })

  it('keeps staged file upload receipts intact when a transform refuses the prompt', async () => {
    const { controller, agent, adapter, staged, boundPrompts, prompt } = await setup()
    const receiptId = 'rcpt-1' as FileUploadReceiptId
    staged.set(receiptId, { type: 'file', attachment: fakeFileRef('notes.txt') })

    let refuse = true
    controller.registerPromptTransform(() => refuse
      ? { kind: 'refuse', reason: 'privacy-shield/edit-requested', message: 'Returned for edit.' }
      : { kind: 'allow' })

    await expect(prompt('req-refused', [
      { type: 'text', text: '비밀' },
      { type: 'file', receiptId },
    ])).rejects.toMatchObject({
      code: 'session/prompt-refused',
      message: 'Returned for edit.',
      details: { sessionId: agent.id, reason: 'privacy-shield/edit-requested' },
    })

    // No inbox splice or user/message recorded, and the upload receipt remains usable.
    expect(agent.session.snapshotEvents().filter(e => e.type === 'agent/inbox/spliced' || e.type === 'user/message')).toHaveLength(0)
    expect(boundPrompts).toHaveLength(0)
    expect(staged.has(receiptId)).toBe(true)
    expect(adapter.requests).toHaveLength(0)

    refuse = false
    await expect(prompt('req-accepted', [
      { type: 'text', text: '정상' },
      { type: 'file', receiptId },
    ])).resolves.toEqual({ accepted: true })
    await agent.whenIdle()
    expect(boundPrompts).toEqual([{ receiptIds: [receiptId], requestId: 'req-accepted' }])
    expect(staged.has(receiptId)).toBe(false)
  })

  it('applies transforms in registration order to queue edits and removes them on fiber disposal', async () => {
    const { ctx, controller, agent, prompt } = await setup()
    const order: string[] = []
    const fiber = await ctx.plugin({
      inject: ['sessionController'],
      apply(child: Context) {
        const first: PromptContentTransform = ({ content }) => {
          order.push('first')
          return {
            kind: 'allow',
            content: content.map(b => b.type === 'text' ? { ...b, text: `${b.text}:1` } : b),
          }
        }
        child.sessionController.registerPromptTransform(first)
      },
    })
    controller.registerPromptTransform(({ content }) => {
      order.push('second')
      return {
        kind: 'allow',
        content: content.map(b => b.type === 'text' ? { ...b, text: `${b.text}:2` } : b),
      }
    })

    // Park one message directly in the inbox for queue editing.
    const parked = createUserMessage({ content: [{ type: 'text', text: 'init' }], source: { kind: 'user' } })
    agent.inbox.append('next-turn', parked)

    await expect(controller.updateQueue({
      sessionId: agent.id,
      itemId: parked.id,
      action: { kind: 'edit', content: [{ type: 'text', text: 'edited' }] },
    })).resolves.toEqual({ accepted: true })

    expect(order).toEqual(['first', 'second'])
    expect(agent.inbox.nextTurn[0]?.content).toEqual([{ type: 'text', text: 'edited:1:2' }])

    // Unloading the plugin removes its transform cleanly.
    await fiber.dispose()
    order.length = 0
    await expect(prompt('req-after-dispose', [{ type: 'text', text: 'hello' }])).resolves.toEqual({ accepted: true })
    await agent.whenIdle()
    expect(order).toEqual(['second'])
  })

  it('forwards AbortSignal and messageId from SessionController.updateQueue to prompt transforms', async () => {
    const { controller, agent } = await setup()
    let seenMessageId: string | undefined
    let seenSignal: AbortSignal | undefined
    controller.registerPromptTransform((request) => {
      seenMessageId = request.messageId
      seenSignal = request.signal
      return { kind: 'allow' }
    })

    const parked = createUserMessage({ content: [{ type: 'text', text: 'init' }], source: { kind: 'user' } })
    agent.inbox.append('next-turn', parked)
    const ac = new AbortController()
    await expect(controller.updateQueue({
      sessionId: agent.id,
      itemId: parked.id,
      action: { kind: 'edit', content: [{ type: 'text', text: 'updated' }] },
    }, ac.signal)).resolves.toEqual({ accepted: true })

    expect(seenMessageId).toBe(parked.id)
    expect(seenSignal).toBe(ac.signal)

    const aborted = new AbortController()
    aborted.abort()
    await expect(controller.updateQueue({
      sessionId: agent.id,
      itemId: parked.id,
      action: { kind: 'edit', content: [{ type: 'text', text: 'never' }] },
    }, aborted.signal)).rejects.toThrow()
  })
})
