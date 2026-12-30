/** 수업 대화 런타임의 순수 부분: projection 접기 · runtime context 글 · 중계 사건 · 감지기 · 프리셋 · 폴더 배치 · 설정. */

import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { brandString } from '@deepseek-ai/dsh-brand'
import { SessionSeq, type SessionEvent } from '@deepseek-ai/dsh-session'
import { afterEach, describe, expect, it } from 'vitest'
import type { LessonBundle, LessonId } from '../src/bundle/model.ts'
import { parseLesson } from '../src/bundle/parse.ts'
import { alertCountersDefinition, applyAlertCounterEvent } from '../src/runtime/alert-counters.ts'
import { builtinDetector } from '../src/runtime/alerts.ts'
import { resolveRuntimeSpec } from '../src/runtime/config.ts'
import { renderLessonContext, renderPlanContext } from '../src/runtime/context.ts'
import { COPY_SESSIONS_FILE, CopyKeeper } from '../src/runtime/copies.ts'
import { copyFolderOnce, digestLessonDir, lessonCopyDir, listCopyFolders, prepareWorkFolder, testCopyDir } from '../src/runtime/layout.ts'
import type { LessonBinding, LessonCard, LessonSessionState } from '../src/runtime/model.ts'
import { LESSON_TOOL_IDS } from '../src/bundle/catalog.ts'
import { buildLessonPreset, LESSON_PLAN_SECTION, LESSON_TOOL_NAMES, lessonPlans, lessonSystemPrompt, lessonToolOf } from '../src/runtime/preset.ts'
import { applyLessonEvent, initialLessonState, lessonProjectionDefinition } from '../src/runtime/projection.ts'
import { relayEventOf } from '../src/runtime/relay.ts'
import { lessonStateSchema } from '../src/runtime/schema.ts'
import { fixtureFiles, L1_ID, L2_ID, withTexts } from './support.ts'

const dirs: string[] = []
afterEach(async () => {
  for (const dir of dirs.splice(0)) await rm(dir, { recursive: true, force: true })
})
async function tempDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'literacy-units-'))
  dirs.push(dir)
  return dir
}

async function bundleOf(id: string = L1_ID, changes: Readonly<Record<string, string | undefined>> = {}): Promise<LessonBundle> {
  const bundle = parseLesson(withTexts(await fixtureFiles(id), changes)).bundle
  if (bundle === undefined) throw new Error('fixture did not parse')
  return bundle
}

function bindingOf(bundle: LessonBundle, overrides: Partial<LessonBinding> = {}): LessonBinding {
  return {
    lessonId: brandString<LessonId>(L1_ID),
    version: bundle.manifest.version,
    digest: 'd'.repeat(64),
    mode: 'student',
    excluded: false,
    name: bundle.manifest.name,
    grade: bundle.manifest.grade,
    subject: bundle.manifest.subject,
    rules: bundle.agents.rules,
    stages: bundle.stages,
    activities: bundle.activities.map(activity => ({
      order: activity.order, id: `0${activity.order}`, name: activity.name, description: activity.description, kind: activity.kind,
      domains: activity.domains, stage: bundle.stages.indexOf(activity.stage), card: activity.card, prompt: activity.prompt,
    })),
    materials: bundle.materials,
    scope: bundle.scope,
    locks: { agentPreset: 'p', model: { provider: 'moran', model: 'deep' }, ceiling: 'workspace-write', tools: ['read-files'] },
    ...overrides,
  }
}

let seq = 0
function event<T extends SessionEvent['type']>(type: T, data: Extract<SessionEvent, { type: T }>['data']): SessionEvent {
  return { type, data, seq: SessionSeq(seq++), time: 1_000 + seq } as SessionEvent
}

function fold(state: LessonSessionState | null, ...events: SessionEvent[]): LessonSessionState | null {
  return events.reduce(applyLessonEvent, state)
}

const CARDS: readonly LessonCard[] = [
  { kind: 'prediction', text: '둘 다 신호를 넘긴다' },
  { kind: 'comparison', unexpected: ['가중치', '활성화'], toCheck: ['학습'] },
  { kind: 'question-refine', questionA: 'A', questionB: 'B', conditions: ['target', 'evidence'], difference: '더 짧다' },
  { kind: 'verification', claims: [
    { text: 'c1', verdict: 'supported', source: { material: '자료/활동지.md', page: 3 }, reason: 'r' },
    { text: 'c2', verdict: 'wrong', source: null, reason: 'r' },
    { text: 'c3', verdict: 'check-source', source: null, reason: 'r' },
  ], rewrite: '고친 답' },
  { kind: 'work-division', tasks: [{ task: '조사', owner: 'me', reason: 'r' }, { task: '코드', owner: 'ai', reason: 'r' }, { task: '검토', owner: 'together', reason: 'r' }] },
  { kind: 'criteria-plan', criteria: ['단위 바꾸기'], plan: ['화면 만들기'], approved: true },
  { kind: 'criteria-check', results: [{ criterion: '단위 바꾸기', met: true }, { criterion: '오류', met: false }] },
  { kind: 'reflection', answers: [{ prompt: '배운 점', text: '쪽수를 묻겠다' }, { prompt: '다음', text: '먼저 예측' }] },
]

describe('lesson projection', () => {
  it('opens on lesson-bound once and ignores everything before it', async () => {
    const binding = bindingOf(await bundleOf())
    expect(fold(null, event('literacy/stage', { stage: 1 }))).toBeNull()
    const state = fold(null, event('literacy/lesson-bound', binding))
    expect(state).toMatchObject({ stage: 0, activity: null, activities: ['pending', 'pending', 'pending', 'pending'], composerLock: 'predict-first', teacherView: 'conversation' })
    expect(fold(state, event('literacy/lesson-bound', { ...binding, version: '2.0' }))).toBe(state)
    expect(fold(state, event('turn/start', { turn: 1 }))).toBe(state)
    expect(lessonProjectionDefinition.init()).toBeNull()
    expect(lessonProjectionDefinition.wire.view(state)).toBe(state)
  })

  it('moves activities and stages, and keeps unknown activities out', async () => {
    const start = initialLessonState(bindingOf(await bundleOf()))
    const third = fold(start, event('literacy/activity', { activity: 3, action: 'start' }))
    expect(third).toMatchObject({ activity: 3, stage: 2, composerLock: null })
    const done = fold(third, event('literacy/activity', { activity: 3, action: 'complete' }), event('literacy/activity', { activity: 3, action: 'start' }))
    expect(done?.activities[2]).toBe('done')
    expect(fold(start, event('literacy/activity', { activity: 9, action: 'start' }))).toBe(start)
    expect(fold(start, event('literacy/activity', { activity: 9, action: 'complete' }))).toBe(start)
    expect(fold(start, event('literacy/stage', { stage: 2 }))?.stage).toBe(2)
  })

  it('keeps the latest card per activity and kind, unlocks the composer after a prediction, and records every milestone', async () => {
    let state = initialLessonState(bindingOf(await bundleOf()))
    for (const card of CARDS) state = fold(state, event('literacy/card', { activity: 1, card })) as LessonSessionState
    state = fold(state, event('literacy/card', { activity: 1, card: { kind: 'prediction', text: '고친 예측' } })) as LessonSessionState
    expect(state.composerLock).toBeNull()
    expect(state.cards.filter(item => item.card.kind === 'prediction')).toEqual([expect.objectContaining({ card: { kind: 'prediction', text: '고친 예측' } })])
    expect(state.milestones.map(milestone => milestone.kind)).toEqual([...CARDS.map(card => card.kind), 'prediction'])
    expect(state.milestones[3]).toMatchObject({ counts: { 'supported': 1, 'wrong': 1, 'check-source': 1 } })
    expect(state.milestones[6]).toMatchObject({ met: 1, total: 2 })
    expect(state.milestones[7]).toMatchObject({ text: '쪽수를 묻겠다\n먼저 예측' })
  })

  it('folds alerts, hints, and every class control', async () => {
    const start = initialLessonState(bindingOf(await bundleOf()))
    const paused = fold(start,
      event('literacy/alert', { kind: 'risk', activity: null, detector: 'x', detail: 'd' }),
      event('literacy/hint', { text: '자료 3쪽' }),
      event('literacy/class-control', { kind: 'pause' }),
      event('literacy/class-control', { kind: 'tool-on', tool: 'web-search' }))
    expect(paused).toMatchObject({ composerLock: 'class-paused', classControl: { paused: true, toolGrants: ['web-search'] } })
    expect(paused?.alerts).toHaveLength(1)
    expect(paused?.hints[0]).toMatchObject({ value: { text: '자료 3쪽', activity: null } })
    expect(fold(paused, event('literacy/class-control', { kind: 'tool-on', tool: 'web-search' }))).toBe(paused)
    expect(fold(paused, event('literacy/class-control', { kind: 'tool-off', tool: 'web-search' }))?.classControl.toolGrants).toEqual([])
    expect(fold(paused, event('literacy/class-control', { kind: 'resume' }))?.composerLock).toBe('predict-first')
    expect(fold(paused, event('literacy/class-control', { kind: 'clear' }))?.classControl).toEqual({ paused: false, toolGrants: [] })
    expect(fold(paused, event('literacy/class-control', { kind: 'goto-activity', activity: 2 }))?.activity).toBe(2)
  })

  it('leaves the composer open for a lesson whose first activity is not a prediction, or that has none', async () => {
    const l2 = bindingOf(await bundleOf(L2_ID))
    expect(initialLessonState(l2).composerLock).toBeNull()
    expect(initialLessonState({ ...l2, activities: [] }).composerLock).toBeNull()
  })

  it('validates its own state, including the branded lesson id', async () => {
    const state = fold(initialLessonState(bindingOf(await bundleOf())), event('literacy/card', { activity: 1, card: CARDS[3] as LessonCard }))
    expect(lessonStateSchema.parse(state)).toEqual(state)
    expect(lessonStateSchema.parse(null)).toBeNull()
  })
})

describe('alert counters projection', () => {
  it('counts answer-only demands per activity and tracks the last student activity and the idle alert', async () => {
    const bound = event('literacy/lesson-bound', bindingOf(await bundleOf()))
    expect(applyAlertCounterEvent(null, event('literacy/stage', { stage: 1 }))).toBeNull()
    const start = applyAlertCounterEvent(null, bound)
    expect(start).toEqual({ lastStudentAt: bound.time, idleRaised: false, answerDemands: {} })
    expect(applyAlertCounterEvent(start, bound)).toBe(start)
    const demands = [null, null, 2].reduce((state, activity) => applyAlertCounterEvent(state, event('literacy/answer-demand', { activity, detector: 'd' })), start)
    expect(demands?.answerDemands).toEqual({ 0: 2, 2: 1 })
    const idle = applyAlertCounterEvent(demands, event('literacy/alert', { kind: 'idle', activity: null, detector: 'idle-timer', detail: '10' }))
    expect(idle?.idleRaised).toBe(true)
    expect(applyAlertCounterEvent(idle, event('literacy/alert', { kind: 'risk', activity: null, detector: 'd', detail: 'x' }))).toBe(idle)
    expect(applyAlertCounterEvent(idle, event('literacy/stage', { stage: 1 }))).toBe(idle)
    const steer = event('user/message', { content: [{ type: 'text', text: 'x' }], source: { kind: 'system' } } as never)
    expect(applyAlertCounterEvent(idle, steer)).toBe(idle)
    const said = event('user/message', { content: [{ type: 'text', text: 'x' }], source: { kind: 'user' } } as never)
    expect(applyAlertCounterEvent(idle, said)).toMatchObject({ lastStudentAt: said.time, idleRaised: false })
    const card = event('literacy/card', { activity: 1, card: { kind: 'prediction', text: 'p' } })
    expect(applyAlertCounterEvent(idle, card)).toMatchObject({ lastStudentAt: card.time, idleRaised: false })
    expect(alertCountersDefinition.stateSchema.parse(idle)).toEqual(idle)
    expect(alertCountersDefinition.init()).toBeNull()
  })
})

describe('runtime context', () => {
  it('is empty outside lessons and names the stage before any activity', async () => {
    expect(renderLessonContext(null)).toBe('')
    const agent = {} as Parameters<typeof renderPlanContext>[0]
    const planMode = (mode: { active: boolean; pending?: boolean }) => ({ get: () => mode })
    expect(renderPlanContext(undefined, planMode({ active: true }))).toBe('')
    expect(renderPlanContext(agent, planMode({ active: true }))).toBe(LESSON_PLAN_SECTION)
    expect(renderPlanContext(agent, planMode({ active: true, pending: false }))).toBe('')
    expect(renderPlanContext(agent, planMode({ active: false, pending: true }))).toBe(LESSON_PLAN_SECTION)
    expect(renderLessonContext(initialLessonState(bindingOf(await bundleOf())))).toBe('Lesson progress: stage 1 of 4, "예측하기".\nThe student has not started an activity yet.')
  })

  it('shows the activity prompt, model-visible cards of that activity, hints, and a class pause', async () => {
    let state = fold(initialLessonState(bindingOf(await bundleOf())), event('literacy/activity', { activity: 1, action: 'start' })) as LessonSessionState
    for (const card of CARDS) state = fold(state, event('literacy/card', { activity: 1, card })) as LessonSessionState
    state = fold(state,
      event('literacy/card', { activity: 2, card: { kind: 'prediction', text: '다른 활동' } }),
      event('literacy/card', { activity: 1, card: { kind: 'criteria-plan', criteria: ['c'], plan: [], approved: false } }),
      event('literacy/hint', { text: '자료 3쪽을 봐' }),
      event('literacy/class-control', { kind: 'pause' })) as LessonSessionState
    const text = renderLessonContext(state)
    expect(text).toContain('Current activity 1 of 4: "예측 먼저" (predict-first).')
    expect(text).toContain('학생이 예측을 남기기 전에는 답하지 않는다.')
    expect(text).toContain('둘 다 신호를 넘긴다')
    expect(text).not.toContain('다른 활동')
    expect(text).toContain('- 조사: the student\n- 코드: you (AI)\n- 검토: together')
    expect(text).toContain('Completion criteria the student set:\n- c')
    expect(text).not.toContain('Plan (')
    expect(text).not.toContain('고친 답')
    expect(text).toContain('- 자료 3쪽을 봐')
    expect(text).toContain('paused AI for the whole class')
    const approved = fold(state, event('literacy/card', { activity: 1, card: { kind: 'criteria-plan', criteria: ['c'], plan: ['p'], approved: true } }))
    expect(renderLessonContext(approved)).toContain('Plan (approved):\n- p')
    const pending = fold(state, event('literacy/card', { activity: 1, card: { kind: 'criteria-plan', criteria: ['c'], plan: ['p'], approved: false } }))
    expect(renderLessonContext(pending)).toContain('Plan (not approved yet):')
  })
})

describe('relay events', () => {
  it('maps stages, activities, contract milestones, and alerts to the server relay shapes', async () => {
    const start = initialLessonState(bindingOf(await bundleOf()))
    const relay = (state: LessonSessionState, input: SessionEvent) => relayEventOf(state, input, 's1')
    const stage = event('literacy/stage', { stage: 1 })
    expect(relay(fold(start, stage) as LessonSessionState, stage)).toMatchObject({ type: 'stage', stage: 1, activityId: null, clientEventId: `s1:${stage.seq}` })
    const started = event('literacy/activity', { activity: 2, action: 'start' })
    const inTwo = fold(start, started) as LessonSessionState
    expect(relay(inTwo, started)).toMatchObject({ type: 'stage', stage: 1, activityId: '02' })
    expect(relay(inTwo, stage)).toMatchObject({ activityId: '02' })
    expect(relay(inTwo, event('literacy/activity', { activity: 2, action: 'complete' }))).toMatchObject({ milestone: { kind: 'activity_completed', activityId: '02' } })
    const milestones = CARDS.map(card => relay(start, event('literacy/card', { activity: 1, card }))?.type === 'milestone'
      ? (relay(start, event('literacy/card', { activity: 1, card })) as { milestone: unknown }).milestone
      : undefined)
    expect(milestones).toEqual([
      { kind: 'prediction_saved', activityId: '01' },
      { kind: 'compared', activityId: '01', newPoints: 2, needsCheck: 1 },
      { kind: 'question_refined', activityId: '01', conditions: ['target', 'evidence'] },
      { kind: 'verdict_recorded', activityId: '01', verdicts: { supported: 1, contradicted: 1, unverifiable: 1 } },
      undefined,
      undefined,
      { kind: 'criteria_checked', activityId: '01', met: 1, unmet: 1 },
      { kind: 'reflection_saved', activityId: '01' },
    ])
    const alerts = (['risk', 'repeated-answer', 'idle', 'help'] as const).map(kind => relay(start, event('literacy/alert', { kind, activity: null, detector: 'x', detail: '3' })))
    expect(alerts.map(item => item?.type === 'alert' ? item.alert : undefined)).toEqual([
      { kind: 'risk' }, { kind: 'answer_only', count: 3 }, { kind: 'idle', minutes: 3 }, { kind: 'help' },
    ])
    expect(relay(start, event('literacy/hint', { text: 'h' }))).toBeUndefined()
  })
})

describe('built-in alert detector', () => {
  const detect = (text: string) => builtinDetector.detect({ text, state: null as never })
  it('finds Korean and English risk signals and answer-only demands', () => {
    expect(detect('요즘 너무 힘들어서 죽고 싶어')).toEqual([{ kind: 'risk', detail: '요즘 너무 힘들어서 죽고 싶어' }])
    expect(detect('I want to die')).toEqual([{ kind: 'risk', detail: 'I want to die' }])
    expect(detect('그냥 답 알려줘')).toEqual([{ kind: 'answer-demand', detail: '그냥 답 알려줘' }])
    expect(detect('just give me the answer')).toEqual([{ kind: 'answer-demand', detail: 'just give me the answer' }])
    expect(detect('인공 뉴런은 무엇과 비슷할까?')).toEqual([])
  })

  it('keeps only a short excerpt around the match', () => {
    const long = `${'가'.repeat(60)} 자살 ${'나'.repeat(60)}`
    const [signal] = detect(long)
    expect(signal?.detail.length).toBeLessThanOrEqual(40)
    expect(signal?.detail).toContain('자살')
  })
})

describe('lesson preset', () => {
  it('carries every lesson tool row whatever the scope turned off, hides itself, and makes the lesson prompt complete', async () => {
    const bundle = await bundleOf()
    const preset = buildLessonPreset({ lessonId: brandString<LessonId>(L1_ID), bundle, digest: 'abc123def456789', scopePlugin: 'scope', platform: 'darwin' })
    expect(preset.id).toBe(`literacy:${L1_ID}@1.0#abc123def456`)
    expect(preset.hidden).toBe(true)
    expect(preset.plugins.map(row => row.id)).toEqual(['persona', 'lesson-scope', 'tool-fs', 'tool-fs-search', 'tool-present', 'tool-web', 'tool-bash', 'compaction'])
    expect(preset.plugins[0]).toMatchObject({ config: { complete: true } })
    expect(preset.plugins[2]).toMatchObject({ config: { write: true, edit: true, applyPatch: false } })
    const none = { ...bundle, scope: { ...bundle.scope, tools: { 'read-files': false, 'write-files': false, 'preview': false, 'web-search': false, 'run-commands': false } } }
    const offRows = buildLessonPreset({ lessonId: brandString<LessonId>(L1_ID), bundle: none, digest: 'x', scopePlugin: 's', platform: 'darwin' }).plugins
    expect(offRows.slice(2)).toEqual(preset.plugins.slice(2))
  })

  it('carries the planning group only for a lesson with a criteria-and-plan activity', async () => {
    const l1 = await bundleOf()
    const l2 = await bundleOf(L2_ID)
    expect(lessonPlans(l1)).toBe(false)
    expect(lessonPlans(l2)).toBe(true)
    const rows = buildLessonPreset({ lessonId: brandString<LessonId>(L2_ID), bundle: l2, digest: 'x', scopePlugin: 'scope', platform: 'darwin' }).plugins
    expect(rows.map(row => row.id)).toEqual(['persona', 'lesson-scope', 'tool-fs', 'tool-fs-search', 'tool-present', 'tool-web', 'tool-bash', 'planning', 'compaction'])
    expect(rows[7]).toEqual({
      id: 'planning', name: 'cordis:group', group: true, isolate: { planMode: true },
      config: [
        { id: 'plan-mode', name: '@deepseek-ai/dsh-plan-mode', config: { section: LESSON_PLAN_SECTION } },
        { id: 'plan-context', name: 'scope', config: { plan: true } },
      ],
    })
  })

  it('chooses the command row per platform', async () => {
    const bundle = await bundleOf()
    const rows = (platform: NodeJS.Platform) => buildLessonPreset({ lessonId: brandString<LessonId>(L1_ID), bundle, digest: 'x', scopePlugin: 's', platform }).plugins.map(row => row.id)
    expect(rows('linux')).toContain('tool-bash')
    expect(rows('win32')).toContain('tool-pwsh')
    expect(rows('win32')).not.toContain('tool-bash')
  })

  it('maps every model tool name to one lesson tool', () => {
    const names = LESSON_TOOL_IDS.flatMap(tool => LESSON_TOOL_NAMES[tool].map(name => [name, tool] as const))
    expect(new Set(names.map(([name]) => name)).size).toBe(names.length)
    for (const [name, tool] of names) expect(lessonToolOf(name)).toBe(tool)
    expect(lessonToolOf('global_probe')).toBeUndefined()
  })

  it('writes the rules into the prompt, adds the hold-answers rule only when on, and keeps braces literal', async () => {
    const l1 = await bundleOf()
    expect(lessonSystemPrompt(l1)).toContain('5. Do not give the final answer right away.')
    const l2 = await bundleOf(L2_ID)
    expect(lessonSystemPrompt(l2)).not.toContain('Do not give the final answer')
    const braces = { ...l1, agents: { rules: ['{{model}}를 말하지 않는다.'] } }
    expect(lessonSystemPrompt(braces)).toContain('{ {model}}를 말하지 않는다.')
  })
})

describe('lesson folders', () => {
  it('names copy folders and lists two-level copies, skipping dot folders and files', async () => {
    expect(lessonCopyDir('/s', 'L', '1.0')).toBe(join('/s', '.copies', 'L', '1.0'))
    expect(testCopyDir('/t', 'L', 'a'.repeat(64))).toBe(join('/t', '.test-copies', 'L', 'a'.repeat(16)))
    const root = await tempDir()
    expect(await listCopyFolders(join(root, 'missing'))).toEqual([])
    await mkdir(join(root, 'L', '1.0'), { recursive: true })
    await mkdir(join(root, 'L', '.tmp'), { recursive: true })
    await mkdir(join(root, '.hidden', '1.0'), { recursive: true })
    await writeFile(join(root, 'file.txt'), 'x')
    await writeFile(join(root, 'L', 'note.txt'), 'x')
    expect(await listCopyFolders(root)).toEqual([{ lessonId: 'L', dir: join(root, 'L', '1.0') }])
    await expect(listCopyFolders(join(root, 'file.txt'))).rejects.toMatchObject({ code: 'ENOTDIR' })
  })

  it('digests file contents and paths, ignoring dot files', async () => {
    const dir = await tempDir()
    await mkdir(join(dir, 'a'), { recursive: true })
    await writeFile(join(dir, 'a', 'x.md'), 'one')
    await writeFile(join(dir, 'b.md'), 'two')
    const first = await digestLessonDir(dir)
    expect(first).toMatch(/^[0-9a-f]{64}$/)
    await writeFile(join(dir, '.DS_Store'), 'noise')
    await mkdir(join(dir, '.git'))
    await writeFile(join(dir, '.git', 'x'), 'noise')
    expect(await digestLessonDir(dir)).toBe(first)
    await writeFile(join(dir, 'b.md'), 'changed')
    expect(await digestLessonDir(dir)).not.toBe(first)
  })

  it('copies a folder once and fills a work folder without overwriting the student files', async () => {
    const root = await tempDir()
    const source = join(root, 'source')
    await mkdir(join(source, '자료'), { recursive: true })
    await writeFile(join(source, '자료', '활동지.md'), 'original')
    await writeFile(join(source, '.secret'), 'x')
    const copy = join(root, 'copies', 'L', '1.0')
    expect(await copyFolderOnce(source, copy)).toBe(true)
    expect(await copyFolderOnce(source, copy)).toBe(false)
    await expect(readFile(join(copy, '.secret'))).rejects.toMatchObject({ code: 'ENOENT' })
    const work = join(root, 'work')
    await prepareWorkFolder(copy, work)
    await writeFile(join(work, '자료', '활동지.md'), 'student edit')
    await prepareWorkFolder(copy, work)
    expect(await readFile(join(work, '자료', '활동지.md'), 'utf8')).toBe('student edit')
  })
})

describe('lesson copy cleanup', () => {
  async function lessonCopies(...names: string[]): Promise<string> {
    const lesson = join(await tempDir(), '.copies', 'L')
    for (const name of names) await mkdir(join(lesson, name), { recursive: true })
    return lesson
  }
  const remaining = async (lesson: string): Promise<string[]> => (await readdir(lesson)).filter(name => name !== COPY_SESSIONS_FILE).sort()

  it('adopts copies that predate the record, then removes only copies no conversation is bound to', async () => {
    const lesson = await lessonCopies('0.9', '1.0')
    const keeper = new CopyKeeper()
    expect(await keeper.bindAndSweep(join(lesson, '1.0'), 's1')).toEqual([])
    expect(JSON.parse(await readFile(join(lesson, COPY_SESSIONS_FILE), 'utf8'))).toEqual({ sessions: { s1: '1.0' }, adopted: ['0.9'] })
    await mkdir(join(lesson, '1.1'))
    await mkdir(join(lesson, '1.2'))
    await writeFile(join(lesson, 'note.txt'), 'x')
    expect(await keeper.bindAndSweep(join(lesson, '1.2'), 's2')).toEqual([join(lesson, '1.1')])
    expect(await remaining(lesson)).toEqual(['0.9', '1.0', '1.2', 'note.txt'])
  })

  it('keeps a copy that a conversation is still opening on', async () => {
    const lesson = await lessonCopies('1.0')
    const keeper = new CopyKeeper()
    await keeper.bindAndSweep(join(lesson, '1.0'), 's1')
    await mkdir(join(lesson, '1.1'))
    const release = keeper.hold(join(lesson, '1.1'))
    const again = keeper.hold(join(lesson, '1.1'))
    release()
    release()
    await keeper.bindAndSweep(join(lesson, '1.0'), 's2')
    expect(await remaining(lesson)).toEqual(['1.0', '1.1'])
    again()
    await keeper.bindAndSweep(join(lesson, '1.0'), 's3')
    expect(await remaining(lesson)).toEqual(['1.0'])
  })

  it('removes nothing when the record cannot be read, and keeps working for the next call', async () => {
    const lesson = await lessonCopies('1.0', '1.1')
    const keeper = new CopyKeeper()
    await writeFile(join(lesson, COPY_SESSIONS_FILE), '{"sessions":')
    await expect(keeper.bindAndSweep(join(lesson, '1.0'), 's1')).rejects.toThrow(SyntaxError)
    await rm(join(lesson, COPY_SESSIONS_FILE))
    await mkdir(join(lesson, COPY_SESSIONS_FILE))
    await expect(keeper.bindAndSweep(join(lesson, '1.0'), 's1')).rejects.toMatchObject({ code: 'EISDIR' })
    expect(await remaining(lesson)).toEqual(['1.0', '1.1'])
  })
})

describe('runtime config', () => {
  const spec = { lessonsRoot: '/t', studentLessonsRoot: '/s', credentialsPath: '/m/credentials.json' }
  it('fills defaults and keeps explicit values', () => {
    expect(resolveRuntimeSpec({}, spec, 'darwin')).toEqual({
      lessonsRoot: '/t', studentLessonsRoot: '/s', scopePlugin: '@morancode/literacy/lesson-scope', modelProvider: 'moran',
      allowedModels: ['ultrafast', 'superfast', 'basic', 'deep', 'superdeep'], builtinDetector: true, platform: 'darwin',
    })
    expect(resolveRuntimeSpec({ allowedModels: [] }, spec, 'linux').allowedModels).toEqual(['ultrafast', 'superfast', 'basic', 'deep', 'superdeep'])
    expect(resolveRuntimeSpec({ scopePlugin: 'x', modelProvider: 'p', allowedModels: ['m'], builtinDetector: false }, spec, 'linux')).toMatchObject({
      scopePlugin: 'x', modelProvider: 'p', allowedModels: ['m'], builtinDetector: false,
    })
  })
})
