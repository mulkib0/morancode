/**
 * 모델 요청의 제품 이름 치환: 실제 AgentLoop·SandboxPolicy·프리셋 persona로 나간 요청과 세션 기록을 본다.
 * 기본 원문을 그대로 쓰므로 기본 문구가 바뀌면 여기서 깨진다. 옛 기본 문구(DeepSeek Harness·DSH)도 같은 결과가 나와야 한다.
 */
import { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import { mountAgentLoopTestDependencies, mountAgentLoopTestHarness } from '@deepseek-ai/dsh-agent-loop-testkit'
import { createUserMessage, LlmAdapter } from '@deepseek-ai/dsh-llm'
import type { GenerateOptions, StreamChunk } from '@deepseek-ai/dsh-llm'
import * as Persona from '@deepseek-ai/dsh-persona'
import SandboxPolicy, { setSandboxMode } from '@deepseek-ai/dsh-sandbox-policy'
import { Session, SessionId } from '@deepseek-ai/dsh-session'
import { renderContextSections, renderPrompt } from '@deepseek-ai/dsh-system-prompt'
import { readFileSync } from 'node:fs'
import { describe, expect, it, onTestFinished } from 'vitest'
import * as HostPlugin from '../src/index.ts'

const UPSTREAM_PERSONA = 'You help the user customize MoRanCode itself.'
/** 옛 기본 persona. 이 문장이 와도 결과는 같다. */
const LEGACY_PERSONA = 'You help the user customize DeepSeek Harness itself.'

class RecordingAdapter extends LlmAdapter {
  readonly requests: GenerateOptions[] = []

  override async * stream(options: GenerateOptions): AsyncIterable<StreamChunk> {
    this.requests.push(options)
    yield { type: 'block-start', index: 0, blockType: 'text' }
    yield { type: 'text-delta', index: 0, text: 'ok' }
    yield { type: 'block-end', index: 0, block: { type: 'text', text: 'ok' } }
    yield { type: 'finish', reason: { kind: 'stop' } }
  }
}

async function harness(options: { brand?: boolean } = {}) {
  const ctx = new Context()
  onTestFinished(() => ctx.fiber.dispose())
  await mountAgentLoopTestDependencies(ctx)
  const adapter = new RecordingAdapter()
  ctx.llm.registerAdapter(['p'], adapter)
  await ctx.plugin(SandboxPolicy, { mode: 'workspace-write' })
  const brand = options.brand === false ? undefined : ctx.plugin(HostPlugin)
  await brand
  await mountAgentLoopTestHarness(ctx)
  /** 프리셋처럼 에이전트 범위에 persona를 올린 에이전트. */
  const create = async (id: string, persona: Persona.Config = { prefix: UPSTREAM_PERSONA }, seed?: Parameters<typeof ctx.agents.create>[0]['seed']) => ctx.agents.create({
    sessionId: SessionId(id),
    agentOptions: { provider: 'p', model: 'm' },
    ...seed === undefined ? {} : { seed },
    setup: async (agentCtx) => { await agentCtx.plugin(Persona, persona) },
  })
  return { ctx, adapter, brand, create }
}

async function send(agent: Agent, text = 'hi') {
  agent.followup(createUserMessage({ content: [{ type: 'text', text }], source: { kind: 'user' } }))
  await agent.whenIdle()
}

/** 마지막 요청의 글 전부. */
function lastRequestText(adapter: RecordingAdapter): string {
  return JSON.stringify(adapter.requests.at(-1)?.messages)
}

describe('모델 요청의 제품 이름', () => {
  it('프리셋 범위 persona가 있는 대화의 정체성 줄·persona·샌드박스 정책을 바꾼다', async () => {
    const { adapter, create } = await harness()
    const { agent } = await create('teacher')
    await send(agent)
    const text = lastRequestText(adapter)
    expect(text).toContain('You are an AI agent powered by MoRanCode.')
    expect(text).toContain('You help the user customize MoRanCode itself.')
    expect(text).toContain('Current file policy: workspace-write. Any available operation enforced by the file sandbox may modify files')
    expect(text).not.toMatch(/DeepSeek Harness|DSH/)
  })

  it('기본 구성도 MoRanCode 이름을 쓰고, 정책 글에만 이름이 남는다', async () => {
    const { adapter, create } = await harness({ brand: false })
    const { agent } = await create('upstream')
    await send(agent)
    const text = lastRequestText(adapter)
    expect(text).toContain('You are an AI agent powered by MoRanCode.')
    expect(text).toContain(UPSTREAM_PERSONA)
    expect(text).toContain('Current MoRanCode file policy')
    expect(text).not.toMatch(/DeepSeek Harness|DSH/)
  })

  it('옛 기본 persona 문장도 같은 글로 바꾼다', async () => {
    const { adapter, create } = await harness()
    const { agent } = await create('legacy', { prefix: LEGACY_PERSONA })
    await send(agent)
    const text = lastRequestText(adapter)
    expect(text).toContain(UPSTREAM_PERSONA)
    expect(text).not.toMatch(/DeepSeek Harness|DSH/)
  })

  it('권한 모드가 바뀌면 바뀐 정책도 치환된 글로 나가고, 세션 기록과 같다', async () => {
    const { ctx, adapter, create } = await harness()
    const { agent } = await create('modes')
    await send(agent)
    for (const mode of ['danger-full-access', 'read-only'] as const) {
      setSandboxMode(agent.session, mode)
      await send(agent)
      const text = lastRequestText(adapter)
      expect(text).toContain(`Current file policy: ${mode}.`)
      expect(text).not.toContain('DSH')
    }
    const replay = Session.create(agent.id, agent.session.snapshotEvents())
    expect(adapter.requests.at(-1)?.messages).toEqual(
      replay.deriveMessages().slice(0, adapter.requests.at(-1)?.messages.length),
    )
    const assembled = await ctx.systemPrompt.assemble({ agent, scope: agent })
    const logged = agent.session.snapshotEvents().flatMap(event => event.type === 'user/message' && event.data.source.kind === 'runtime-context' ? [event.data] : [])
    expect(logged).toHaveLength(3)
    expect(logged.at(-1)?.source).toMatchObject({ sections: renderContextSections(assembled) })
    expect(renderPrompt(assembled)).not.toContain('DeepSeek Harness')
  })

  it('기록을 이어 연 대화는 같은 정책을 다시 적지 않는다', async () => {
    const first = await harness()
    const earlier = await first.create('resume')
    await send(earlier.agent)
    const seed = [...earlier.agent.session.snapshotEvents()]
    await earlier.dispose()
    const { agent: resumed } = await first.create('resumed', undefined, seed)
    await send(resumed)
    const contexts = resumed.session.snapshotEvents().filter(event => event.type === 'user/message' && event.data.source.kind === 'runtime-context')
    expect(contexts).toHaveLength(1)
  })

  it('자식 에이전트 요청도 바꾼다', async () => {
    const { ctx, adapter, create } = await harness()
    const { agent: parent } = await create('parent')
    const { agent: child } = await parent.ctx.agents.create({
      sessionId: SessionId('child'), agentOptions: { provider: 'p', model: 'm' },
    })
    expect(ctx.agents.get(child.id)).toBe(child)
    await send(child)
    expect(lastRequestText(adapter)).toContain('Current file policy: workspace-write')
    expect(lastRequestText(adapter)).not.toMatch(/DeepSeek Harness|DSH/)
  })

  it('완전 프롬프트·runtime context를 끈 최소 모드에는 정책이 없다', async () => {
    const { adapter, create } = await harness()
    const { agent } = await create('minimal', { prefix: 'Minimal.', complete: true, includeRuntimeContext: false })
    await send(agent)
    expect(lastRequestText(adapter)).not.toMatch(/file policy|DeepSeek Harness|DSH/)
  })

  it('다른 리스너의 결과에 이어서 바꾸고, 대상이 아니면 그대로 둔다', async () => {
    const { ctx, create } = await harness()
    ctx.on('system-prompt/assemble', async (_assembly, _context, next) => {
      const assembly = await next()
      return { ...assembly, sections: [...assembly.sections, { name: 'other', text: 'DeepSeek Harness stays in other sections.' }] }
    })
    const { agent } = await create('delegate', { prefix: 'A persona about DeepSeek Harness by the teacher.' })
    const text = renderPrompt(await ctx.systemPrompt.assemble({ agent, scope: agent }))
    expect(text).toContain('You are an AI agent powered by MoRanCode.')
    expect(text).toContain('DeepSeek Harness stays in other sections.')
    expect(text).toContain('A persona about DeepSeek Harness by the teacher.')
  })

  it('정책 글의 작업 폴더 경로에 든 DSH는 바꾸지 않는다', async () => {
    const { ctx } = await harness()
    const { agent } = await ctx.agents.create({
      sessionId: SessionId('cwd'), agentOptions: { provider: 'p', model: 'm' },
      meta: { cwd: '/tmp/DSH file notes' },
    })
    const policy = (await ctx.systemPrompt.assemble({ agent, scope: agent })).contexts.find(entry => entry.name === 'sandbox:policy')
    expect(policy?.text).toContain('"/tmp/DSH file notes"')
    expect(policy?.text).toContain('Current file policy')
  })

  it('정책 글에 꼭 필요한 다른 context의 글을 섞지 않는다', async () => {
    const { ctx, create } = await harness()
    ctx.systemPrompt.context({ name: 'required:other', order: 0, required: true, text: 'Required text.' })
    const { agent } = await create('required')
    const contexts = renderContextSections(await ctx.systemPrompt.assemble({ agent, scope: agent }))
    expect(contexts.find(entry => entry.name === 'sandbox:policy')?.text).toMatch(/^Current file policy/)
    expect(contexts.filter(entry => entry.text.includes('Required text.'))).toHaveLength(1)
  })

  it('sandboxPolicy가 없으면 빈 정책 context를 렌더하지 않는다', async () => {
    const ctx = new Context()
    onTestFinished(() => ctx.fiber.dispose())
    await mountAgentLoopTestDependencies(ctx)
    await ctx.plugin(HostPlugin)
    await mountAgentLoopTestHarness(ctx)
    const { agent } = await ctx.agents.create({ sessionId: SessionId('bare'), agentOptions: { provider: 'p', model: 'm' } })
    expect(renderContextSections(await ctx.systemPrompt.assemble({ agent, scope: agent }))).toEqual([])
  })

  it('이미 있는 에이전트에도 걸리고, 에이전트가 끝나거나 플러그인을 내리면 풀린다', async () => {
    const { ctx, create } = await harness({ brand: false })
    const { agent } = await create('live')
    const gone = await create('gone')
    const fiber = ctx.plugin(HostPlugin)
    await fiber
    const policy = async () => (await ctx.systemPrompt.assemble({ agent, scope: agent })).contexts.find(entry => entry.name === 'sandbox:policy')?.text
    expect(await policy()).toContain('Current file policy')
    await gone.dispose()
    await fiber.dispose()
    expect(await policy()).toContain('Current MoRanCode file policy')
    expect(renderPrompt(await ctx.systemPrompt.assemble({ agent, scope: agent }))).toContain('You are an AI agent powered by MoRanCode.')
  })

  it('제작 모드 persona의 기본 원문을 새 문장이나 옛 문장으로 맞춘다', () => {
    const preset = readFileSync(new URL('../../../bundle/web-app/presets/cordis.patch.yml', import.meta.url), 'utf8').replace(/\s+/g, ' ')
    expect([UPSTREAM_PERSONA, LEGACY_PERSONA].some(persona => preset.includes(persona))).toBe(true)
  })
})
