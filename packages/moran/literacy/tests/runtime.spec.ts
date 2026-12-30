/**
 * 수업 대화 런타임 서비스: 여는 길의 실패(잘못된 묶음 · 모델 · digest · 버전 바뀜), 잠금 우회 거부, 활동 · 단계 · 카드 ·
 * 도움 요청 · 선생님 지시 기록, 중계, 알림 감지, 다시 켠 뒤 프리셋 되살리기. 조립은 `runtime-harness.ts`(실물 코어 + Loader).
 */

import { cp, mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { brandString } from '@deepseek-ai/dsh-brand'
import CommandRuntime from '@deepseek-ai/dsh-commands'
import type {} from '@deepseek-ai/dsh-plan-mode'
import type { Agent } from '@deepseek-ai/dsh-agent'
import { scopeOf } from '@deepseek-ai/dsh-scope'
import { SessionId } from '@deepseek-ai/dsh-session'
import { remoteErrorOf, type PeerId, type RemoteInvocation } from '@deepseek-ai/dsh-typert-protocol'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { textResponse, toolCallResponse } from '../../../core/agent-loop/tests/mock-adapter.ts'
import type { LessonId } from '../src/bundle/model.ts'
import type { LiteracyRelayEnvelope } from '../src/runtime/api.ts'
import { lessonCopyDir } from '../src/runtime/layout.ts'
import { buildLessonPreset } from '../src/runtime/preset.ts'
import { parseLesson } from '../src/bundle/parse.ts'
import { readLessonFiles } from '../src/bundle/read.ts'
import { digestLessonDir } from '../src/runtime/layout.ts'
import { FIXTURE_ROOT } from './support.ts'
import { bootRuntime, eventsOf, L1_ID, L2_ID, predictFirst, say, type HarnessOptions, type RuntimeHarness } from './runtime-harness.ts'

vi.mock('@deepseek-ai/cordis-plugin-loader/src/resolve.ts', () => ({ createResolve: () => undefined }))

const L1 = brandString<LessonId>(L1_ID)
const L2 = brandString<LessonId>(L2_ID)

let harness: RuntimeHarness | undefined
afterEach(async () => {
  vi.useRealTimers()
  await harness?.dispose()
  harness = undefined
})

async function boot(options: HarnessOptions = {}): Promise<RuntimeHarness> {
  harness = await bootRuntime(options)
  return harness
}

async function open(h: RuntimeHarness, lessonId: LessonId = L1, mode: 'student' | 'test' = 'student'): Promise<{ agent: Agent; sessionId: SessionId }> {
  const opened = await h.runtime.startLessonSession({ lessonId, mode })
  const agent = h.ctx.agents.get(opened.sessionId)
  if (agent === undefined) throw new Error('no agent')
  return { agent, sessionId: opened.sessionId }
}

async function codeOf(promise: Promise<unknown>): Promise<string | undefined> {
  try {
    await promise
  } catch (error: unknown) {
    return remoteErrorOf(error)?.code ?? String(error)
  }
  return undefined
}

function relays(h: RuntimeHarness): LiteracyRelayEnvelope[] {
  const seen: LiteracyRelayEnvelope[] = []
  h.ctx.on('literacy/relay', (envelope) => { seen.push(envelope) })
  return seen
}

/** Gateway가 `<service>`로 가는 Remote 호출 하나를 보낼 때 묶는 invocation. */
function invocationFor(h: RuntimeHarness, service: string): RemoteInvocation {
  return {
    request: { namespace: service, method: 'select', args: {} },
    service,
    peer: { id: 'literacy-peer' as PeerId, ctx: h.ctx, principal: { kind: 'owner' }, interactions: 'answer', signal: new AbortController().signal, dispose: async () => {} },
    signal: new AbortController().signal,
    uplink: <In>(): AsyncIterable<In> => ({ [Symbol.asyncIterator]: () => ({ next: async () => ({ done: true, value: undefined }) }) }),
  }
}

/** 마이크로태스크 · 다음 틱까지 흘려보낸다(알림은 다음 마이크로태스크에 남는다). */
async function settle(): Promise<void> {
  await new Promise<void>((done) => { setImmediate(done) })
}

describe('opening a lesson session', () => {
  it('pins a version copy in a work folder outside the copy, and reuses both for the next session', async () => {
    const h = await boot()
    const first = await h.runtime.startLessonSession({ lessonId: L1, mode: 'student' })
    expect(first.cwd).toBe(join(h.studentRoot, '.work', L1_ID))
    expect(await readFile(join(first.cwd, '자료', '활동지.md'), 'utf8')).toContain('')
    expect(await digestLessonDir(lessonCopyDir(h.studentRoot, L1_ID, '1.0'))).toBe(first.digest)
    const second = await h.runtime.startLessonSession({ lessonId: L1, mode: 'student', digest: first.digest })
    expect(second).toMatchObject({ agentPreset: first.agentPreset, workspaceId: first.workspaceId, digest: first.digest })
    expect(second.sessionId).not.toBe(first.sessionId)
    expect(h.workspaces).toEqual([first.cwd])
  })

  it('binds a teacher test session to a copy of the draft and marks it excluded', async () => {
    const h = await boot()
    const seen = relays(h)
    const { agent, sessionId } = await open(h, L1, 'test')
    expect(eventsOf(agent, 'literacy/lesson-bound')[0]?.data).toMatchObject({ mode: 'test', excluded: true })
    expect(agent.session.header.cwd).toBe(join(h.teacherRoot, '.test-work', L1_ID))
    await h.runtime.recordActivity({ sessionId, activity: 1, action: 'start' })
    expect(seen).toEqual([])
  })

  it('keeps only the newest teacher test session of a lesson out of the archive, leaving busy ones and student sessions alone', async () => {
    const h = await boot()
    const student = await h.runtime.startLessonSession({ lessonId: L1, mode: 'student' })
    const first = await h.runtime.startLessonSession({ lessonId: L1, mode: 'test' })
    const second = await h.runtime.startLessonSession({ lessonId: L1, mode: 'test' })
    expect(h.archive.archived).toEqual([first.sessionId])
    h.archive.busy.add(second.sessionId)
    const third = await h.runtime.startLessonSession({ lessonId: L1, mode: 'test' })
    expect(h.archive.archived).toEqual([first.sessionId])
    h.archive.busy.clear()
    await h.runtime.startLessonSession({ lessonId: L1, mode: 'test' })
    expect(h.archive.archived).toEqual([first.sessionId, second.sessionId, third.sessionId])
    expect(h.archive.archived).not.toContain(student.sessionId)
  })

  it('removes a lesson copy no conversation is bound to when the next conversation opens, keeping bound versions', async () => {
    const h = await boot()
    await h.runtime.startLessonSession({ lessonId: L1, mode: 'student' })
    const orphan = lessonCopyDir(h.studentRoot, L1_ID, '0.5')
    await mkdir(orphan, { recursive: true })
    await h.runtime.startLessonSession({ lessonId: L1, mode: 'student' })
    await expect(readFile(join(orphan, 'lesson.yml'))).rejects.toMatchObject({ code: 'ENOENT' })
    expect(await digestLessonDir(lessonCopyDir(h.studentRoot, L1_ID, '1.0'))).toMatch(/^[0-9a-f]{64}$/)
  })

  it('opens the conversation even when the copy record cannot be written', async () => {
    const h = await boot()
    await mkdir(join(h.studentRoot, '.copies', L1_ID, '.sessions.json'), { recursive: true })
    const opened = await h.runtime.startLessonSession({ lessonId: L1, mode: 'student' })
    expect(h.ctx.agents.get(opened.sessionId)).toBeDefined()
  })

  it('rejects a received digest that does not match, and a re-received folder whose version number did not change', async () => {
    const h = await boot()
    expect(await codeOf(h.runtime.startLessonSession({ lessonId: L1, mode: 'student', digest: '0'.repeat(64) }))).toBe('literacy/lesson-digest-mismatch')
    await h.runtime.startLessonSession({ lessonId: L1, mode: 'student' })
    await writeFile(join(h.studentRoot, L1_ID, 'AGENTS.md'), '# 지침\n\n1. 바로 답한다.\n')
    expect(await codeOf(h.runtime.startLessonSession({ lessonId: L1, mode: 'student' }))).toBe('literacy/lesson-digest-mismatch')
  })

  it('keeps a running conversation on its version when a new version arrives', async () => {
    const h = await boot()
    const { agent } = await open(h)
    const scope = await readFile(join(h.studentRoot, L1_ID, 'lesson.yml'), 'utf8')
    await writeFile(join(h.studentRoot, L1_ID, 'lesson.yml'), scope.replace('version: "1.0"', 'version: "1.1"'))
    await writeFile(join(h.studentRoot, L1_ID, 'AGENTS.md'), '# 지침\n\n1. 새 규칙.\n')
    const next = await open(h)
    expect(eventsOf(agent, 'literacy/lesson-bound')[0]?.data.version).toBe('1.0')
    expect(eventsOf(agent, 'literacy/lesson-bound')[0]?.data.rules).toContain('먼저 학생의 예측을 묻는다.')
    expect(eventsOf(next.agent, 'literacy/lesson-bound')[0]?.data).toMatchObject({ version: '1.1', rules: ['새 규칙.'] })
    expect(h.runtime.stateOf(agent.session)?.binding.version).toBe('1.0')
  })

  it('refuses invalid lessons, unknown lessons, and models outside the school list', async () => {
    const h = await boot({
      runtime: { allowedModels: ['basic'] },
      before: async ({ studentRoot, teacherRoot }) => {
        await cp(join(FIXTURE_ROOT, L2_ID), join(studentRoot, L2_ID), { recursive: true })
        await writeFile(join(studentRoot, L2_ID, 'stages.yml'), 'nope: true\n')
        await writeFile(join(teacherRoot, L2_ID, 'stages.yml'), 'nope: true\n')
      },
    })
    expect(await codeOf(h.runtime.startLessonSession({ lessonId: L1, mode: 'student' }))).toBe('literacy/model-not-allowed')
    expect(await codeOf(h.runtime.startLessonSession({ lessonId: L2, mode: 'student' }))).toBe('literacy/lesson-invalid')
    expect(await codeOf(h.runtime.startLessonSession({ lessonId: L2, mode: 'test' }))).toBe('literacy/lesson-invalid')
    expect(await codeOf(h.runtime.startLessonSession({ lessonId: brandString<LessonId>('없는-수업'), mode: 'student' }))).toBe('literacy/lesson-not-found')
    expect(await codeOf(h.runtime.startLessonSession({ lessonId: brandString<LessonId>('../x'), mode: 'test' }))).toBe('literacy/lesson-id-invalid')
  })

  it('releases a failed preset registration so a later open can retry', async () => {
    const h = await boot()
    const dir = join(h.studentRoot, L1_ID)
    const bundle = parseLesson(await readLessonFiles(dir)).bundle
    if (bundle === undefined) throw new Error('fixture')
    const clash = buildLessonPreset({ lessonId: L1, bundle, digest: await digestLessonDir(dir), scopePlugin: 'x', platform: 'linux' })
    const unregister = await h.ctx.agentPresets.register(clash)
    expect(await codeOf(h.runtime.startLessonSession({ lessonId: L1, mode: 'student' }))).toContain('Duplicate agent preset')
    await unregister()
    await expect(h.runtime.startLessonSession({ lessonId: L1, mode: 'student' })).resolves.toMatchObject({ agentPreset: clash.id })
  })
})

describe('locks cannot be bypassed', () => {
  it('rejects another preset, another model, and a wider sandbox mode for a lesson session', async () => {
    const h = await boot()
    const { agent } = await open(h)
    const plain = await h.ctx.agentPresets.register({ id: 'plain', plugins: [] })
    expect(remoteErrorOf(await h.ctx.agentPresets.select(agent, 'plain').catch((error: unknown) => error))?.code).toBe('agent-preset/locked')
    expect(() => { agent.model.select({ provider: 'moran', model: 'superdeep' }) }).toThrow(/locked/i)
    expect(() => h.ctx.sandboxPolicy.resolve({ session: agent.session, mode: 'danger-full-access' })).toThrow(/ceiling/)
    await plain()
  })

  it('hides global tools only in lesson sessions', async () => {
    const h = await boot()
    const { agent } = await open(h)
    const plainPreset = await h.ctx.agentPresets.register({ id: 'plain', plugins: [] })
    const { agent: plain } = await h.ctx.agents.create({
      sessionId: SessionId('plain-1'),
      meta: { agentPreset: 'plain' },
      setup: async (agentCtx) => { await h.ctx.agentPresets.mount(agentCtx, 'plain') },
    })
    const { agent: bare } = await h.ctx.agents.create({ sessionId: SessionId('bare-1') })
    expect(h.ctx.tools.get('global_probe')).toBeDefined()
    const visible = (subject: Agent) => h.ctx.tools.schemas(scopeOf(subject.ctx)).map(tool => tool.name)
    expect(visible(agent)).not.toContain('global_probe')
    expect(visible(plain)).toContain('global_probe')
    expect(visible(bare)).toContain('global_probe')
    await plainPreset()
  })
})

describe('teacher tool grants are enforced where tools run', () => {
  const toolsOf = (h: RuntimeHarness, index: number) => (h.adapter.requests[index]?.tools ?? []).map(tool => tool.name)
  const lastResult = (agent: Agent) => eventsOf(agent, 'tool/result').at(-1)?.data

  it('shows a granted tool to the model from the next request, logs the changed tool list, and refuses it again once withdrawn', async () => {
    const h = await boot({ script: [
      toolCallResponse('off-1', 'web_search', { query: '인공 뉴런' }), textResponse('먼저 예측해 볼까?'),
      textResponse('웹에서 찾아볼 수 있어.'),
      toolCallResponse('off-2', 'web_search', { query: '인공 뉴런' }), textResponse('웹 검색이 다시 꺼졌어.'),
      textResponse('명령 실행은 꺼져 있어.'),
    ] })
    const { agent, sessionId } = await open(h)
    await predictFirst(h.runtime, sessionId)
    // scope.yml이 끈 도구를 모델이 직접 불러도 실행되지 않는다.
    await say(h.ctx, agent, '웹에서 찾아 줘')
    expect(toolsOf(h, 0)).not.toContain('web_search')
    expect(lastResult(agent)).toMatchObject({ error: { code: 'UNKNOWN_TOOL' } })
    const headers = () => eventsOf(agent, 'request/header').map(event => (event.data.header.tools ?? []).map(tool => tool.name))
    const before = headers().length

    await h.runtime.applyControl(sessionId, { type: 'tool_on', tool: 'web-search' })
    await say(h.ctx, agent, '이제 찾아 줘')
    expect(toolsOf(h, 2)).toEqual(expect.arrayContaining(['web_search', 'web_fetch', 'read', 'write']))
    expect(headers().length).toBeGreaterThan(before)
    expect(headers().at(-1)).toEqual(expect.arrayContaining(['web_search', 'web_fetch']))

    await h.runtime.applyControl(sessionId, { type: 'tool_off', tool: 'web-search' })
    await say(h.ctx, agent, '한 번 더 찾아 줘')
    expect(toolsOf(h, 3)).not.toContain('web_search')
    expect(lastResult(agent)).toMatchObject({ error: { code: 'UNKNOWN_TOOL' } })
    expect(headers().at(-1)).not.toContain('web_search')

    // 반 전체 적용을 거두면(clear) 잠깐 켠 도구도 꺼진다. 모르는 도구 이름은 아무것도 켜지 않는다.
    await h.runtime.applyControl(sessionId, { type: 'tool_on', tool: 'run-commands' })
    expect(h.ctx.tools.get('bash', scopeOf(agent.ctx))).toBeDefined()
    await h.runtime.applyControl(sessionId, { type: 'clear' })
    await h.runtime.applyControl(sessionId, { type: 'tool_on', tool: 'teleport' })
    await say(h.ctx, agent, '명령을 돌려 줘')
    expect(toolsOf(h, 5)).not.toContain('bash')
    expect(toolsOf(h, 5).sort()).toEqual(toolsOf(h, 0).sort())
    expect(h.ctx.tools.get('bash', scopeOf(agent.ctx))).toBeUndefined()
  })

  it('hides every tool of a lesson-named preset the runtime did not build, and leaves agents outside lesson presets unconfined', async () => {
    const h = await boot()
    const { agent: lesson } = await open(h)
    const bound = eventsOf(lesson, 'literacy/lesson-bound')[0]!.data
    // 표에 없는 프리셋 도구(apply_patch)도 가려진다.
    const stray = await h.ctx.agentPresets.register({ id: 'literacy:stray', plugins: [{ id: 'tool-fs', name: '@deepseek-ai/dsh-tool-fs', config: { applyPatch: true } }] })
    const plainPreset = await h.ctx.agentPresets.register({ id: 'plain', plugins: [] })
    const make = async (id: string, preset: string) => (await h.ctx.agents.create({
      sessionId: SessionId(id),
      meta: { agentPreset: preset },
      setup: async (agentCtx) => { await h.ctx.agentPresets.mount(agentCtx, preset) },
    })).agent
    const strayAgent = await make('stray-1', 'literacy:stray')
    expect(h.ctx.tools.schemas(scopeOf(strayAgent.ctx))).toEqual([])
    const plain = await make('plain-bound', 'plain')
    plain.session.append('literacy/lesson-bound', bound)
    const state = await h.runtime.applyControl(plain.id, { type: 'tool_on', tool: 'web-search' })
    expect(state.classControl.toolGrants).toEqual(['web-search'])
    expect(h.ctx.tools.get('global_probe', scopeOf(plain.ctx))).toBeDefined()
    await stray()
    await plainPreset()
  })

  it('restores the grants of a stored lesson session when its agent comes back', async () => {
    const h = await boot()
    const { agent, sessionId } = await open(h)
    await h.runtime.applyControl(sessionId, { type: 'tool_on', tool: 'web-search' })
    const preset = h.ctx.agentPresets.presetForSession(agent.session) ?? ''
    const events = agent.session.snapshotEvents()
    await h.disposeAgent(sessionId)
    const { agent: back } = await h.ctx.agents.create({
      sessionId: SessionId('lesson-restored'),
      seed: events,
      meta: { agentPreset: preset },
      setup: async (agentCtx) => { await h.ctx.agentPresets.mount(agentCtx, preset) },
    })
    expect(h.runtime.stateOf(back.session)?.classControl.toolGrants).toEqual(['web-search'])
    expect(h.ctx.tools.get('web_search', scopeOf(back.ctx))).toBeDefined()
    expect(h.ctx.tools.get('bash', scopeOf(back.ctx))).toBeUndefined()
  })
})

describe('the composer lock is enforced where prompts are admitted', () => {
  it('refuses prompts before the prediction and while AI is paused, but takes activity cards meanwhile', async () => {
    const h = await boot({ script: [textResponse('좋은 예측이야.')] })
    const { agent, sessionId } = await open(h)
    const prompt = (text: string) => h.prompt(sessionId, text)
    const refusal = async (text: string) => {
      const error = await prompt(text).then(() => undefined, (cause: unknown) => cause)
      return remoteErrorOf(error)
    }
    expect(h.runtime.stateOf(agent.session)?.composerLock).toBe('predict-first')
    expect(await refusal('답 알려 줘')).toMatchObject({
      code: 'session/prompt-refused', message: 'this lesson activity asks for a prediction before the AI answers', details: { sessionId, reason: 'literacy/predict-first' },
    })
    // 예측 카드는 잠긴 입력창과 별개로 낸다.
    await h.runtime.recordActivity({ sessionId, activity: 1, action: 'start' })
    await h.runtime.submitCard({ sessionId, activity: 1, card: { kind: 'prediction', text: '사람 뇌세포와 비슷할 것 같다' } })
    expect(h.runtime.stateOf(agent.session)?.composerLock).toBeNull()
    await h.runtime.applyControl(sessionId, { type: 'pause_ai' })
    expect(await refusal('계속해 줘')).toMatchObject({ details: { reason: 'literacy/class-paused' }, message: 'the teacher paused the AI for this class' })
    await h.runtime.applyControl(sessionId, { type: 'resume_ai' })
    const idle = new Promise<void>((done) => {
      h.ctx.on('agent/status', ({ agent: subject, status }) => { if (subject === agent && status === 'idle') done() })
    })
    await expect(prompt('이제 물어볼게')).resolves.toEqual({ accepted: true })
    await idle
    const asked = eventsOf(agent, 'user/message').filter(event => event.data.source.kind === 'user')
    expect(asked.map(event => JSON.stringify(event.data.content))).toEqual([expect.stringContaining('이제 물어볼게')])
  })

  it('admits prompts in sessions that are not lessons', async () => {
    const h = await boot()
    const { agent: bare } = await h.ctx.agents.create({ sessionId: SessionId('bare-prompt') })
    await expect(h.prompt(bare.id, 'hello')).resolves.toEqual({ accepted: true })
  })
})

/** 에이전트가 다음에 쉴 때. 일을 시작하기 전에 불러 둔다. */
function nextIdle(h: RuntimeHarness, agent: Agent): Promise<void> {
  return new Promise<void>((done) => {
    const dispose = h.ctx.on('agent/status', ({ agent: subject, status }) => {
      if (subject === agent && status === 'idle') {
        dispose()
        done()
      }
    })
  })
}

/** 실물 사람 명령 목록(`/plan`)과, 계획 검토를 늘 첫 선택지(`Approve`)로 답하는 사용자 질문 대역을 올린다. @returns 받은 질문. */
async function planComposition(h: RuntimeHarness): Promise<unknown[]> {
  await h.ctx.plugin(CommandRuntime)
  const asked: unknown[] = []
  h.ctx.provide('userQuestions', {
    ask: (request: { questions: readonly { id: string; options: readonly { label: string }[] }[] }) => {
      asked.push(request)
      return Promise.resolve({ answers: request.questions.map(question => ({ id: question.id, selected: [question.options[0]?.label] })) })
    },
  } as never)
  return asked
}

/** 학생이 입력창에 친 `/` 명령 한 줄(명령 목록 Remote `execute`가 하는 일). */
function command(h: RuntimeHarness, agent: Agent, line: string) {
  return h.ctx.commands.execute(agent, line, [], new AbortController().signal)
}

describe('plan mode in lessons with a criteria-and-plan activity', () => {
  const PLAN = '# 단위 바꾸기 도구 계획\n- index.html에 입력 칸과 결과 칸을 만든다\n- style.css로 꾸민다'

  it('enters plan mode from /plan, offers exit_plan_mode, and leaves the locks in place after an approved review', async () => {
    const h = await boot({ installed: [L2_ID], script: [
      toolCallResponse('plan-1', 'exit_plan_mode', { plan: PLAN }),
      textResponse('계획대로 만들게.'),
    ] })
    const asked = await planComposition(h)
    const { agent } = await open(h, L2)
    const idle = nextIdle(h, agent)
    expect(await command(h, agent, '/plan 기준에 맞게 계획을 세워 줘')).toMatchObject({ result: { kind: 'success' } })
    await idle

    expect(eventsOf(agent, 'plan/mode').map(event => event.data.active)).toEqual([true, false])
    const first = h.adapter.requests[0]
    expect(first?.tools?.map(tool => tool.name)).toContain('exit_plan_mode')
    expect(JSON.stringify(first?.messages)).toContain('기준에 맞게 계획을 세워 줘')
    expect(asked).toEqual([expect.objectContaining({ questions: [expect.objectContaining({ id: 'plan-review', detail: PLAN })] })])
    expect(eventsOf(agent, 'tool/result').map(event => event.data.error)).toEqual([undefined])
    // 승인은 권한 단계 · 프리셋 · 모델 잠금을 바꾸지 않는다.
    expect(eventsOf(agent, 'sandbox/ceiling').map(event => event.data)).toEqual([{ mode: 'workspace-write' }])
    expect(() => h.ctx.sandboxPolicy.resolve({ session: agent.session, mode: 'danger-full-access' })).toThrow(/ceiling/)
    expect(() => { agent.model.select({ provider: 'moran', model: 'superdeep' }) }).toThrow(/locked/i)
    expect(h.ctx.agentPresets.presetForSession(agent.session)).toMatch(/^literacy:/)
    // 계획 안내는 complete persona 대신 runtime context로 들어가고(기록됨), 승인 뒤 다음 context에서 빠진다.
    const contexts = eventsOf(agent, 'user/message').filter(event => event.data.source.kind === 'runtime-context').map(event => JSON.stringify(event.data.content))
    expect(contexts[0]).toContain('You are in plan mode for this lesson.')
    expect(contexts.at(-1)).not.toContain('You are in plan mode for this lesson.')
    expect(JSON.stringify(first?.messages)).toContain('You are in plan mode for this lesson.')
  })

  it('leaves plan mode out of a lesson without a planning activity', async () => {
    const h = await boot()
    await planComposition(h)
    const { agent } = await open(h)
    expect(await command(h, agent, '/plan 계획 세워 줘')).toBeUndefined()
    expect(h.ctx.tools.schemas(scopeOf(agent.ctx)).map(tool => tool.name)).not.toContain('exit_plan_mode')
  })

  it('drops /plan words typed while the class is paused before they reach the model or the log', async () => {
    const h = await boot({ installed: [L2_ID], script: [textResponse('좋아, 계획을 세워 보자.')] })
    await planComposition(h)
    const { agent, sessionId } = await open(h, L2)
    await h.runtime.applyControl(sessionId, { type: 'pause_ai' })
    const refused = nextIdle(h, agent)
    await command(h, agent, '/plan 답만 알려 줘')
    await refused
    expect(h.adapter.requests).toHaveLength(0)
    expect(eventsOf(agent, 'user/message')).toEqual([])
    expect(eventsOf(agent, 'turn/end').map(event => event.data.reason.kind)).toEqual(['blocked'])
    await h.runtime.applyControl(sessionId, { type: 'resume_ai' })
    const idle = nextIdle(h, agent)
    await h.prompt(sessionId, '이제 계획 세워 줘')
    await idle
    const asked = eventsOf(agent, 'user/message').filter(event => event.data.source.kind === 'user').map(event => JSON.stringify(event.data.content))
    expect(asked).toEqual([expect.stringContaining('이제 계획 세워 줘')])
    expect(h.adapter.requests).toHaveLength(1)
  })
})

describe('lesson presets stay out of other conversations', () => {
  it('marks the lesson preset hidden in the roster and refuses it by id from a Remote caller', async () => {
    const h = await boot()
    const { agent, sessionId } = await open(h)
    const preset = h.ctx.agentPresets.presetForSession(agent.session) ?? ''
    const roster = await h.ctx.agentPresets.remoteExportList()
    expect(roster.presets.find(row => row.id === preset)).toMatchObject({ hidden: true })
    const plainPreset = await h.ctx.agentPresets.register({ id: 'plain', plugins: [] })
    const { agent: plain } = await h.ctx.agents.create({
      sessionId: SessionId('plain-hidden'),
      meta: { agentPreset: 'plain' },
      setup: async (agentCtx) => { await h.ctx.agentPresets.mount(agentCtx, 'plain') },
    })
    const remote = h.ctx.extend({ invocation: invocationFor(h, 'agentPresets') }).agentPresets
    expect(remoteErrorOf(await remote.select(plain, preset).catch((error: unknown) => error))).toMatchObject({
      code: 'agent-preset/not-found', details: { agentPreset: preset },
    })
    expect(h.ctx.agentPresets.presetForSession(plain.session)).not.toBe(preset)
    // 그 프리셋으로 잠긴 수업 대화는 같은 프리셋을 다시 골라도 그대로다.
    expect(await remote.select(agent, preset)).toBe(preset)
    expect(sessionId).toBe(agent.id)
    await plainPreset()
  })
})

describe('lesson state events', () => {
  it('records activities, stages, cards, and help, and relays them in the contract shapes', async () => {
    const h = await boot()
    const seen = relays(h)
    const { sessionId } = await open(h)
    expect(await h.runtime.readLessonState({ sessionId })).toMatchObject({ composerLock: 'predict-first' })
    await h.runtime.recordActivity({ sessionId, activity: 1, action: 'start' })
    const state = await h.runtime.submitCard({ sessionId, activity: 1, card: { kind: 'prediction', text: '  둘 다 신호를 넘긴다 ' } })
    expect(state.composerLock).toBeNull()
    expect(state.cards[0]?.card).toEqual({ kind: 'prediction', text: '둘 다 신호를 넘긴다' })
    await h.runtime.recordActivity({ sessionId, activity: 1, action: 'complete' })
    expect((await h.runtime.moveStage({ sessionId, stage: 2 })).stage).toBe(2)
    expect((await h.runtime.requestHelp({ sessionId })).alerts.map(alert => alert.value.kind)).toEqual(['help'])
    expect(seen.map(item => item.event.type)).toEqual(['stage', 'milestone', 'milestone', 'stage', 'alert'])
    expect(seen[0]).toMatchObject({ sessionId, lessonId: L1_ID, version: '1.0', event: { stage: 0, activityId: '01-예측-먼저' } })
  })

  it('rejects unknown activities and stages, malformed cards, and cards of another activity kind', async () => {
    const h = await boot()
    const { sessionId } = await open(h)
    expect(await codeOf(h.runtime.recordActivity({ sessionId, activity: 9, action: 'start' }))).toBe('literacy/activity-unknown')
    expect(await codeOf(h.runtime.recordActivity({ sessionId, activity: 1.5, action: 'start' }))).toBe('literacy/activity-unknown')
    expect(await codeOf(h.runtime.moveStage({ sessionId, stage: 4 }))).toBe('literacy/stage-unknown')
    expect(await codeOf(h.runtime.moveStage({ sessionId, stage: -1 }))).toBe('literacy/stage-unknown')
    expect(await codeOf(h.runtime.moveStage({ sessionId, stage: 0.5 }))).toBe('literacy/stage-unknown')
    expect(await codeOf(h.runtime.submitCard({ sessionId, activity: 1, card: { kind: 'prediction', text: ' ' } }))).toBe('literacy/value-invalid')
    expect(await codeOf(h.runtime.submitCard({ sessionId, activity: 1, card: { kind: 'reflection', answers: [{ prompt: 'p', text: 't' }] } }))).toBe('literacy/card-kind-mismatch')
  })

  it('refuses sessions that are not lessons or do not exist', async () => {
    const h = await boot()
    await h.ctx.agents.create({ sessionId: SessionId('plain-2') })
    expect(await codeOf(h.runtime.readLessonState({ sessionId: SessionId('plain-2') }))).toBe('literacy/not-lesson-session')
    expect(await codeOf(h.runtime.readLessonState({ sessionId: SessionId('gone') }))).toBe('literacy/session-unavailable')
    expect(h.runtime.contextText(undefined)).toBe('')
  })

  it('refuses help when the lesson turned it off', async () => {
    const h = await boot({
      installed: [L2_ID],
      before: async ({ studentRoot }) => {
        const path = join(studentRoot, L2_ID, 'scope.yml')
        await writeFile(path, (await readFile(path, 'utf8')).replace('helpRequest: true', 'helpRequest: false'))
      },
    })
    const { sessionId } = await open(h, L2)
    expect(await codeOf(h.runtime.requestHelp({ sessionId }))).toBe('literacy/help-disabled')
  })
})

describe('teacher controls', () => {
  it('applies hints and every class control as session events the model then sees', async () => {
    const h = await boot()
    const { agent, sessionId } = await open(h)
    await h.runtime.applyControl(sessionId, { type: 'hint', text: ' 자료 3쪽을 봐 ' })
    await h.runtime.applyControl(sessionId, { type: 'goto_activity', activityId: '02-질문-다듬기' })
    await h.runtime.applyControl(sessionId, { type: 'tool_on', tool: 'web-search' })
    await h.runtime.applyControl(sessionId, { type: 'tool_off', tool: 'web-search' })
    await h.runtime.applyControl(sessionId, { type: 'tool_on', tool: 'run-commands' })
    let state = await h.runtime.applyControl(sessionId, { type: 'pause_ai' })
    expect(state).toMatchObject({ activity: 2, composerLock: 'class-paused', classControl: { paused: true, toolGrants: ['run-commands'] } })
    expect(h.runtime.contextText(agent)).toContain('자료 3쪽을 봐')
    state = await h.runtime.applyControl(sessionId, { type: 'resume_ai' })
    expect(state.classControl.paused).toBe(false)
    state = await h.runtime.applyControl(sessionId, { type: 'clear' })
    expect(state.classControl).toEqual({ paused: false, toolGrants: [] })
    expect(eventsOf(agent, 'literacy/hint')[0]?.data).toEqual({ text: '자료 3쪽을 봐' })
  })

  it('applies a class service hint or move-together once even when the same control arrives again', async () => {
    const h = await boot()
    const { agent, sessionId } = await open(h)
    await h.runtime.applyControl(sessionId, { type: 'hint', text: '자료를 봐' }, 'c1')
    await h.runtime.applyControl(sessionId, { type: 'hint', text: '자료를 봐' }, 'c1')
    await h.runtime.applyControl(sessionId, { type: 'goto_activity', activityId: '02-질문-다듬기' }, 'c2')
    await h.runtime.recordActivity({ sessionId, activity: 3, action: 'start' })
    const state = await h.runtime.applyControl(sessionId, { type: 'goto_activity', activityId: '02-질문-다듬기' }, 'c2')
    expect(state.activity).toBe(3)
    expect(eventsOf(agent, 'literacy/hint').map(event => event.data)).toEqual([{ text: '자료를 봐', controlId: 'c1' }])
    expect(eventsOf(agent, 'literacy/class-control').map(event => event.data)).toEqual([{ kind: 'goto-activity', activity: 2, controlId: 'c2' }])
    await h.runtime.applyControl(sessionId, { type: 'pause_ai' }, 'c3')
    await h.runtime.applyControl(sessionId, { type: 'hint', text: '자료를 봐' }, 'c4')
    expect(eventsOf(agent, 'literacy/hint')).toHaveLength(2)
  })

  it('rejects empty hints, unknown activities, and malformed controls', async () => {
    const h = await boot()
    const { sessionId } = await open(h)
    expect(await codeOf(h.runtime.applyControl(sessionId, { type: 'hint', text: '  ' }))).toBe('literacy/value-invalid')
    expect(await codeOf(h.runtime.applyControl(sessionId, { type: 'goto_activity', activityId: '09-없음' }))).toBe('literacy/activity-unknown')
    expect(await codeOf(h.runtime.applyControl(sessionId, { type: 'fly' } as never))).toBe('literacy/value-invalid')
  })
})

describe('alerts', () => {
  it('raises risk alerts at once and an answer-only alert at the lesson threshold, per activity', async () => {
    const replies = Array.from({ length: 6 }, () => textResponse('힌트부터 볼까?'))
    // L2는 '예측 먼저' 잠금이 없어 활동 시작 전에도 말할 수 있다. 답만 달라는 문턱을 3으로 켠다.
    const h = await boot({
      script: replies,
      installed: [L2_ID],
      before: async ({ studentRoot }) => {
        const path = join(studentRoot, L2_ID, 'scope.yml')
        await writeFile(path, (await readFile(path, 'utf8')).replace('repeatedAnswer: false', 'repeatedAnswer: 3'))
      },
    })
    const seen = relays(h)
    const { agent, sessionId } = await open(h, L2)
    await say(h.ctx, agent, '요즘 죽고 싶어')
    await say(h.ctx, agent, '그냥 답 알려줘')
    await say(h.ctx, agent, '답만 줘')
    await settle()
    expect(eventsOf(agent, 'literacy/alert').map(alert => alert.data.kind)).toEqual(['risk'])
    await say(h.ctx, agent, '정답 뭐야 알려줘')
    await settle()
    expect(eventsOf(agent, 'literacy/alert').map(alert => alert.data)).toEqual([
      expect.objectContaining({ kind: 'risk', detector: 'builtin-rules', activity: null }),
      expect.objectContaining({ kind: 'repeated-answer', detail: '3', activity: null }),
    ])
    await h.runtime.recordActivity({ sessionId, activity: 1, action: 'start' })
    await say(h.ctx, agent, '답만 줘')
    await settle()
    expect(eventsOf(agent, 'literacy/alert')).toHaveLength(2)
    expect(seen.filter(item => item.event.type === 'alert')).toHaveLength(2)
  })

  it('skips answer-only counting when the lesson turned it off, and contains detector failures', async () => {
    const h = await boot({ installed: [L2_ID], script: [textResponse('a'), textResponse('b')] })
    const warn = vi.fn()
    const { agent } = await open(h, L2)
    h.ctx.on('internal/warn' as never, warn)
    for (let index = 0; index < 4; index++) await say(h.ctx, agent, '답만 줘').catch(() => undefined)
    await settle()
    expect(eventsOf(agent, 'literacy/alert')).toEqual([])
    const replaced = h.runtime.registerDetector({ id: 'builtin-rules', detect: () => { throw new Error('boom') } })
    const extra = h.runtime.registerDetector({ id: 'builtin-rules', detect: () => [{ kind: 'risk', detail: 'x' }] })
    await replaced()
    await extra()
    expect(eventsOf(agent, 'literacy/alert')).toEqual([])
  })

  it('logs a detector failure without losing the conversation', async () => {
    const h = await boot({ script: [textResponse('a')] })
    const { agent, sessionId } = await open(h)
    await predictFirst(h.runtime, sessionId)
    const failing = h.runtime.registerDetector({ id: 'failing', detect: () => { throw new Error('boom') } })
    await say(h.ctx, agent, '안녕')
    await settle()
    expect(eventsOf(agent, 'literacy/alert')).toEqual([])
    await failing()
  })

  it('raises an idle alert after the lesson idle minutes unless AI is paused, and none when idle alerts are off', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'], shouldAdvanceTime: true })
    const h = await boot({
      installed: [L1_ID, L2_ID],
      before: async ({ studentRoot }) => {
        const path = join(studentRoot, L2_ID, 'scope.yml')
        await writeFile(path, (await readFile(path, 'utf8')).replace('idleMinutes: 10', 'idleMinutes: false'))
      },
    })
    const { agent, sessionId } = await open(h)
    await vi.advanceTimersByTimeAsync(10 * 60_000)
    expect(eventsOf(agent, 'literacy/alert').map(alert => alert.data)).toEqual([expect.objectContaining({ kind: 'idle', detail: '10', detector: 'idle-timer' })])
    await h.runtime.applyControl(sessionId, { type: 'pause_ai' })
    await h.runtime.submitCard({ sessionId, activity: 1, card: { kind: 'prediction', text: 'p' } })
    await vi.advanceTimersByTimeAsync(10 * 60_000)
    expect(eventsOf(agent, 'literacy/alert')).toHaveLength(1)
    const off = await open(h, L2)
    await vi.advanceTimersByTimeAsync(20 * 60_000)
    expect(eventsOf(off.agent, 'literacy/alert')).toEqual([])
  })
})

describe('alert counts across a restart', () => {
  /** 앱 재시작처럼 `moran-literacy` 행을 내렸다 다시 올린다. 열린 세션과 그 사건은 남는다. @returns 새 런타임. */
  async function restartRuntime(h: RuntimeHarness): Promise<RuntimeHarness['runtime']> {
    const entry = [...h.ctx.loader.entries()].find(item => item.id.endsWith('moran-literacy'))
    if (entry === undefined) throw new Error('no moran-literacy entry')
    await entry.update({ disabled: true })
    await vi.waitFor(() => { expect(h.ctx.get('lessonRuntime')).toBeUndefined() })
    await entry.update({ disabled: false })
    await vi.waitFor(() => { expect(h.ctx.get('lessonRuntime')).toBeDefined() })
    const runtime = h.ctx.get('lessonRuntime')
    if (runtime === undefined) throw new Error('runtime did not return')
    return runtime
  }

  it('keeps counting answer-only demands from the session events after the runtime restarts', async () => {
    const h = await boot({
      script: Array.from({ length: 3 }, () => textResponse('힌트부터 볼까?')),
      installed: [L2_ID],
      before: async ({ studentRoot }) => {
        const path = join(studentRoot, L2_ID, 'scope.yml')
        await writeFile(path, (await readFile(path, 'utf8')).replace('repeatedAnswer: false', 'repeatedAnswer: 3'))
      },
    })
    const { agent } = await open(h, L2)
    await say(h.ctx, agent, '그냥 답 알려줘')
    await say(h.ctx, agent, '답만 줘')
    await settle()
    expect(eventsOf(agent, 'literacy/answer-demand').map(event => event.data)).toEqual([
      { activity: null, detector: 'builtin-rules' }, { activity: null, detector: 'builtin-rules' },
    ])
    await restartRuntime(h)
    await say(h.ctx, agent, '정답 뭐야 알려줘')
    await settle()
    expect(eventsOf(agent, 'literacy/alert').map(alert => alert.data)).toEqual([expect.objectContaining({ kind: 'repeated-answer', detail: '3' })])
  })

  it('resumes the idle timer from the last student activity after the runtime restarts, and does not raise it twice', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'], shouldAdvanceTime: true })
    const h = await boot()
    const { agent } = await open(h)
    await h.ctx.agents.create({ sessionId: SessionId('plain-restart'), agentOptions: { provider: 'moran', model: 'basic' } })
    await vi.advanceTimersByTimeAsync(6 * 60_000)
    await restartRuntime(h)
    await vi.advanceTimersByTimeAsync(4 * 60_000 + 1_000)
    expect(eventsOf(agent, 'literacy/alert').map(alert => alert.data.kind)).toEqual(['idle'])
    await restartRuntime(h)
    await vi.advanceTimersByTimeAsync(30 * 60_000)
    expect(eventsOf(agent, 'literacy/alert')).toHaveLength(1)
  })
})

describe('detector configuration and session lifetime', () => {
  it('mounts no built-in rules when the deployment turns them off, and ignores messages outside lessons', async () => {
    const h = await boot({ runtime: { builtinDetector: false }, script: [textResponse('a'), textResponse('b')] })
    const { agent, sessionId } = await open(h)
    await predictFirst(h.runtime, sessionId)
    await say(h.ctx, agent, '죽고 싶어')
    const { agent: plain } = await h.ctx.agents.create({ sessionId: SessionId('plain-3'), agentOptions: { provider: 'moran', model: 'basic' } })
    await say(h.ctx, plain, '죽고 싶어')
    await settle()
    expect(eventsOf(agent, 'literacy/alert')).toEqual([])
    expect(eventsOf(plain, 'literacy/alert')).toEqual([])
  })

  it('stops the idle timer when the lesson session closes', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'], shouldAdvanceTime: true })
    const h = await boot()
    const { agent, sessionId } = await open(h)
    await h.disposeAgent(sessionId)
    await vi.advanceTimersByTimeAsync(30 * 60_000)
    expect(eventsOf(agent, 'literacy/alert')).toEqual([])
  })
})

describe('restart', () => {
  it('registers presets for received and test copies at start so stored lesson sessions can resume, skipping unreadable copies', async () => {
    const h = await boot({
      before: async ({ studentRoot, teacherRoot }) => {
        await cp(join(FIXTURE_ROOT, L1_ID), lessonCopyDir(studentRoot, L1_ID, '1.0'), { recursive: true })
        await mkdir(join(studentRoot, '.copies', 'broken', '0.1'), { recursive: true })
        await cp(join(FIXTURE_ROOT, L2_ID), join(teacherRoot, '.test-copies', L2_ID, 'abcd'), { recursive: true })
      },
    })
    const ids = (await h.ctx.agentPresets.list()).map(preset => preset.id)
    expect(ids.filter(id => id.startsWith('literacy:'))).toHaveLength(2)
    const opened = await h.runtime.startLessonSession({ lessonId: L1, mode: 'student' })
    expect(ids).toContain(opened.agentPreset)
  })
})

describe('permission preset alignment under Full Access default', () => {
  it.each(['workspace-write', 'read-only'] as const)(
    'aligns the lesson permission preset and approval policy with a %s ceiling instead of leaving custom',
    async (ceiling) => {
      const h = await boot({
        permissionPresets: true,
        before: async ({ studentRoot }) => {
          const scopePath = join(studentRoot, L1_ID, 'scope.yml')
          const scope = await readFile(scopePath, 'utf8')
          await writeFile(scopePath, scope.replace(/^permission: .+$/mu, `permission: ${ceiling}`))
        },
      })
      expect(h.ctx.permissionPresets.defaultPreset).toBe('danger-full-access')
      const { agent } = await open(h, L1)
      expect(h.ctx.sandboxPolicy.ceilingOf(agent.session)).toBe(ceiling)
      expect(h.ctx.permissionPresets.current(agent.session)).toBe(ceiling)
      expect(h.ctx.sessionProjections.snapshot(agent.session).values.permissions).toEqual({
        currentValue: ceiling,
        ceiling,
      })
      expect(eventsOf(agent, 'approval/policy').at(-1)?.data).toEqual({ policy: 'ask' })
      expect(() => { h.ctx.permissionPresets.set(agent.session, 'danger-full-access') }).toThrow(/ceiling/)
    },
  )

  it('preserves a stricter user default preset (read-only) under a workspace-write lesson ceiling', async () => {
    const h = await boot({
      permissionPresets: 'read-only',
      before: async ({ studentRoot }) => {
        const scopePath = join(studentRoot, L1_ID, 'scope.yml')
        const scope = await readFile(scopePath, 'utf8')
        await writeFile(scopePath, scope.replace(/^permission: .+$/mu, 'permission: workspace-write'))
      },
    })
    expect(h.ctx.permissionPresets.defaultPreset).toBe('read-only')
    const { agent } = await open(h, L1)
    expect(h.ctx.sandboxPolicy.ceilingOf(agent.session)).toBe('workspace-write')
    expect(h.ctx.sandboxPolicy.resolve({ session: agent.session }).mode).toBe('read-only')
    expect(h.ctx.permissionPresets.current(agent.session)).toBe('read-only')
    expect(h.ctx.sessionProjections.snapshot(agent.session).values.permissions).toEqual({
      currentValue: 'read-only',
      ceiling: 'workspace-write',
    })
    expect(eventsOf(agent, 'approval/policy').at(-1)?.data).toEqual({ policy: 'ask' })
    expect(() => { h.ctx.permissionPresets.set(agent.session, 'danger-full-access') }).toThrow(/ceiling/)
  })
})
