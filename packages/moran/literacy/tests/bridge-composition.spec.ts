/**
 * 실제 Loader 조립: cordis.yml 행 `moran-literacy`가 올린 수업 대화 런타임 · 다리와 로컬 반 제공자(`@morancode/literacy-local`,
 * 서버 대역)로 선생님 배포 → 학생 받은 수업 → 반 수업 대화 → 중계 → 선생님 힌트 · AI 멈추기 → 학생 세션 사건까지 돈다.
 * `moran-literacy` 행을 내렸다 다시 올려도(앱 재시작) 묶기 · 커서 · 못 보낸 사건이 이어지는지, 묶인 대화를 다시 열면 중계가 이어지는지도 본다.
 */

import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import { brandString } from '@deepseek-ai/dsh-brand'
import { remoteErrorOf } from '@deepseek-ai/dsh-typert-protocol'
import { afterEach, expect, it, vi } from 'vitest'
import { textResponse } from '../../../core/agent-loop/tests/mock-adapter.ts'
import { LocalClassroom } from '../../literacy-local/src/index.ts'
import { lessonSummaryOf } from '../src/bridge/summary.ts'
import { CLASS_LINK_FORMAT, ClassLinkStore } from '../src/bridge/store.ts'
import { CLASSROOM_ERROR_COPY } from '../src/classroom/locales.ts'
import type { LessonId } from '../src/bundle/model.ts'
import { parseLesson } from '../src/bundle/parse.ts'
import { readLessonFiles } from '../src/bundle/read.ts'
import { lessonFolderPath, readVersionFolder } from '../src/classroom/folders.ts'
import type { ClassSessionId, ClassUserId, DeploymentId } from '../src/classroom/model.ts'
import type { LiteracyClassroom } from '../src/classroom/service.ts'
import { bootRuntime, eventsOf, L1_ID, say, type RuntimeHarness } from './runtime-harness.ts'

// Keep workspace imports in Vitest's source graph even when the config has a package scope.
vi.mock('@deepseek-ai/cordis-plugin-loader/src/resolve.ts', () => ({ createResolve: () => undefined }))

let harness: RuntimeHarness | undefined
const others: Context[] = []
afterEach(async () => {
  for (const ctx of others.splice(0)) await ctx.fiber.dispose()
  await harness?.dispose()
  harness = undefined
})

const LESSON = brandString<LessonId>(L1_ID)
const TEACHER = { id: 'teacher-1', name: '김하늘 선생님', role: 'teacher' as const }
const STUDENT = { id: 'student-1', name: '이도윤', role: 'student' as const }

async function until(check: () => boolean | Promise<boolean>, timeout = 5_000): Promise<void> {
  const end = Date.now() + timeout
  while (!await check()) {
    if (Date.now() > end) throw new Error('timed out')
    await new Promise(done => setTimeout(done, 10))
  }
}

async function service<K extends 'literacyClassBridge' | 'literacyClassroom' | 'lessonRuntime'>(ctx: Context, name: K): Promise<Context[K]> {
  return await new Promise((done) => { ctx.inject([name], (child) => { done(child[name]) }) })
}

/** 학생 실행(런타임 조립 + 다리 + 로컬 제공자)과 선생님 제공자를 같은 반 루트로 올린다. */
async function world() {
  const booted = harness = await bootRuntime({
    installed: [],
    script: [textResponse('먼저 네 예측을 들려줘.'), textResponse('좋아, 근거를 찾아볼까?')],
  })
  const shared = join(booted.root, 'class-root')
  const classroomConfig = (actor: typeof TEACHER | typeof STUDENT) => ({ root: shared, actor, studentPollMs: 20 })
  const teacherCtx = new Context()
  others.push(teacherCtx)
  await teacherCtx.plugin(LocalClassroom, classroomConfig(TEACHER))
  const teacher = await service(teacherCtx, 'literacyClassroom')
  const plugStudent = async (): Promise<LiteracyClassroom> => {
    const fiber = booted.ctx.plugin(LocalClassroom, classroomConfig(STUDENT))
    await fiber
    studentFiber = fiber
    return await service(booted.ctx, 'literacyClassroom')
  }
  let studentFiber: ReturnType<Context['plugin']> | undefined
  const student = await plugStudent()
  const bridge = await service(booted.ctx, 'literacyClassBridge')
  return { booted, teacher, student, bridge, plugStudent, unplugStudent: async () => { await studentFiber?.dispose() } }
}

/** 선생님이 L1을 수업 요약과 함께 올려 반에 배포하고, 학생이 추가 · 내려받는다. */
async function deployL1(teacher: LiteracyClassroom, booted: RuntimeHarness): Promise<{ deploymentId: DeploymentId; studentId: string }> {
  const parsed = parseLesson(await readLessonFiles(join(booted.teacherRoot, L1_ID)))
  const { summary, diagnostics } = lessonSummaryOf(parsed.bundle!)
  expect(diagnostics).toEqual([])
  const lesson = await teacher.createLesson(summary.title)
  const files = await readVersionFolder(lessonFolderPath(booted.teacherRoot, LESSON))
  const version = await teacher.publishVersion(lesson.id, { changes: '', summary, files })
  const classroomId = (await teacher.profile()).classrooms![0]!.id
  const deployment = await teacher.deploy({ versionId: version.id, classroomIds: [classroomId], opensAt: null })
  const remote = booted.ctx.get('literacyClassroomRemote')!
  await remote.addLesson(deployment.id)
  await remote.installVersion(version.id, 'student', LESSON)
  return { deploymentId: deployment.id, studentId: STUDENT.id }
}

it('relays a class lesson conversation and applies teacher hints and pauses as session events, continuing after a bridge restart', async () => {
  const { booted, teacher, bridge, plugStudent, unplugStudent } = await world()
  const { ctx, runtime } = booted
  const { deploymentId, studentId } = await deployL1(teacher, booted)

  // 묶기: 서버 대화를 열고 같은 버전의 학생 수업 대화를 연다.
  const opened = await bridge.startClassLesson({ deploymentId, lessonId: LESSON, clientSessionId: 'desk-1' })
  expect(opened.classSession).toMatchObject({ deploymentId, versionLabel: '1.0', watch: 'conversation' })
  expect(opened.version).toBe('1.0')
  const store = new ClassLinkStore(join(booted.studentRoot, '.class-sessions'))
  const link = await store.read(opened.sessionId)
  expect(link).toMatchObject({ format: CLASS_LINK_FORMAT, sessionId: opened.sessionId, classSessionId: opened.classSession.id, deploymentId, versionLabel: '1.0', watch: 'conversation' })
  const agent = ctx.agents.get(opened.sessionId)!

  // 학생 활동 · 카드 · 대화 한 턴 → 중계.
  await runtime.recordActivity({ sessionId: opened.sessionId, activity: 1, action: 'start' })
  await runtime.submitCard({ sessionId: opened.sessionId, activity: 1, card: { kind: 'prediction', text: '신호를 받아 전달한다' } })
  await say(ctx, agent, '인공 뉴런이 뭐야?')
  const classSessionId: ClassSessionId = opened.classSession.id
  await until(async () => (await teacher.sessionMessages(classSessionId, {})).messages.length >= 3)
  const seen = await teacher.sessionMessages(classSessionId, {})
  expect(seen.messages.map(message => [message.role, message.text])).toEqual([
    ['activity', '예측 먼저'],
    ['student', '인공 뉴런이 뭐야?'],
    ['assistant', '먼저 네 예측을 들려줘.'],
  ])
  expect(seen.milestones.map(item => item.milestone.kind)).toContain('prediction_saved')
  const live = await teacher.live(deploymentId, {})
  expect(live.students).toMatchObject([{ studentId, stage: 0, activityId: '01-예측-먼저' }])

  // 선생님 힌트 · AI 멈추기 → 학생 세션 사건.
  await teacher.sendControl(deploymentId, { type: 'hint', studentId, text: '58쪽 그림에서 가지 돌기를 찾아봐' } as never)
  await teacher.sendControl(deploymentId, { type: 'pause_ai' })
  await until(() => runtime.stateOf(agent.session)?.classControl.paused === true)
  const literacyTypes = () => agent.session.snapshotEvents().filter(event => event.type.startsWith('literacy/')).map(event => event.type)
  expect(literacyTypes()).toEqual([
    'literacy/lesson-bound', 'literacy/activity', 'literacy/card', 'literacy/hint', 'literacy/class-control',
  ])
  expect(eventsOf(agent, 'literacy/hint').map(event => event.data.text)).toEqual(['58쪽 그림에서 가지 돌기를 찾아봐'])
  expect(eventsOf(agent, 'literacy/class-control').map(event => event.data)).toEqual([{ kind: 'pause' }])
  expect(runtime.stateOf(agent.session)?.composerLock).toBe('class-paused')
  await until(async () => (await teacher.sessionMessages(classSessionId, {})).messages.some(message => message.role === 'teacher_hint'))
  expect(await bridge.classSyncStatus({ sessionId: opened.sessionId })).toMatchObject({ kind: 'syncing', pending: 0 })

  // 반 서비스가 내려가면 멈추고 상태로 알린다. 그동안 생긴 사건은 기록 파일에 쌓인다.
  await unplugStudent()
  await until(async () => (await bridge.classSyncStatus({ sessionId: opened.sessionId }))?.kind === 'stopped')
  expect(await bridge.classSyncStatus({ sessionId: opened.sessionId })).toMatchObject({ kind: 'stopped', failure: 'classroom_unavailable' })
  await runtime.moveStage({ sessionId: opened.sessionId, stage: 1 })
  await runtime.requestHelp({ sessionId: opened.sessionId })
  await until(async () => (await bridge.classSyncStatus({ sessionId: opened.sessionId }))?.pending === 2)

  // 앱 재시작처럼 `moran-literacy` 행(런타임 · 다리)을 내렸다 다시 올린다. 남는 것은 열린 세션과 묶기 기록 파일이다.
  // 그사이 선생님은 도구를 잠깐 켠다.
  const entry = [...ctx.loader.entries()].find(item => item.id.endsWith('moran-literacy'))!
  await entry.update({ disabled: true })
  await until(() => ctx.get('literacyClassBridge') === undefined)
  await teacher.sendControl(deploymentId, { type: 'tool_on', tool: 'web-search' })
  await until(async () => (await store.read(opened.sessionId))?.pending.length === 2)
  const saved = await store.read(opened.sessionId)
  expect(saved?.pending.map(event => event.type)).toEqual(['stage', 'alert'])
  expect(saved?.controlCursor).not.toBeNull()
  await plugStudent()
  await entry.update({ disabled: false })
  const restarted = await service(booted.ctx, 'literacyClassBridge')
  const runtimeAgain = await service(booted.ctx, 'lessonRuntime')
  expect(restarted).not.toBe(bridge)
  await until(async () => (await restarted.classSyncStatus({ sessionId: opened.sessionId }))?.pending === 0)
  await until(() => runtimeAgain.stateOf(agent.session)?.classControl.toolGrants.includes('web-search') === true)
  // 커서가 이어져 앞 힌트 · 멈춤을 다시 적용하지 않는다.
  expect(literacyTypes()).toEqual([
    'literacy/lesson-bound', 'literacy/activity', 'literacy/card', 'literacy/hint', 'literacy/class-control',
    'literacy/stage', 'literacy/alert', 'literacy/class-control',
  ])
  expect((await teacher.live(deploymentId, {})).students).toMatchObject([{ studentId, stage: 1, openAlerts: [{ kind: 'help' }] }])
  console.info(`bridge composition session events: ${literacyTypes().join(' → ')}`)
})

it('refuses an installed version that differs from the class session, leaves test sessions unbound, and resumes a reopened bound session', async () => {
  const { booted, teacher, bridge } = await world()
  const { ctx, runtime } = booted
  const { deploymentId } = await deployL1(teacher, booted)
  const manifest = join(booted.studentRoot, L1_ID, 'lesson.yml')
  const original = await readFile(manifest, 'utf8')
  await writeFile(manifest, original.replace(/version: .*/, 'version: "1.1"'))
  const mismatch = await bridge.startClassLesson({ deploymentId, lessonId: LESSON, clientSessionId: 'desk-2' }).catch((error: unknown) => error)
  expect(remoteErrorOf(mismatch)).toMatchObject({ code: 'literacy/class-version-mismatch', details: { installed: '1.1', expected: '1.0' } })
  await writeFile(manifest, original)

  const missing = await bridge.startClassLesson({ deploymentId: brandString<DeploymentId>('nope'), lessonId: LESSON, clientSessionId: 'desk-3' }).catch((error: unknown) => error)
  expect(remoteErrorOf(missing)).toMatchObject({ code: 'literacy/classroom', details: { code: 'not_found', copy: CLASSROOM_ERROR_COPY.not_found } })

  const digest = await bridge.startClassLesson({ deploymentId, lessonId: LESSON, clientSessionId: 'desk-4', digest: 'not-the-copy' }).catch((error: unknown) => error)
  expect(remoteErrorOf(digest)).toMatchObject({ code: 'literacy/lesson-digest-mismatch' })

  // 클라이언트가 digest를 생략해도 로컬 scope.yml 변조를 서버 배포본 다이제스트와 대조해 거절한다.
  const scopePath = join(booted.studentRoot, L1_ID, 'scope.yml')
  const originalScope = await readFile(scopePath, 'utf8')
  await writeFile(scopePath, originalScope.replace('run-commands: false', 'run-commands: true'))
  const tampered = await bridge.startClassLesson({ deploymentId, lessonId: LESSON, clientSessionId: 'desk-tampered' }).catch((error: unknown) => error)
  expect(remoteErrorOf(tampered)).toMatchObject({ code: 'literacy/lesson-digest-mismatch' })
  await writeFile(scopePath, originalScope)

  // 읽을 수 없는 묶기 기록은 경고로 남기고 그 대화를 묶지 않는다.
  const links = join(booted.studentRoot, '.class-sessions')
  await mkdir(links, { recursive: true })
  await writeFile(join(links, 'lesson-1.json'), '{')
  const tested = await runtime.startLessonSession({ lessonId: LESSON, mode: 'test' })
  expect(tested.sessionId).toBe('lesson-1')
  await rm(join(links, 'lesson-1.json'))
  expect(await bridge.classSyncStatus({ sessionId: tested.sessionId })).toBeNull()
  expect(remoteErrorOf(await bridge.resumeClassSync({ sessionId: tested.sessionId }).catch((error: unknown) => error))).toMatchObject({ code: 'literacy/class-session-unbound' })

  // 묶인 대화를 다시 열 때(agent/created) 기록을 읽어 중계를 잇는다. 서버가 모르는 대화면 멈추고 알린다.
  const next = brandString<ClassSessionId>('unknown-class-session')
  const reopened = `lesson-${Number(tested.sessionId.split('-')[1]) + 1}`
  await writeFile(join(booted.studentRoot, '.class-sessions', `${reopened}.json`), JSON.stringify({
    format: CLASS_LINK_FORMAT, sessionId: reopened, lessonId: L1_ID, classSessionId: next, deploymentId, versionId: 'v', versionLabel: '1.0',
    watch: 'submissions', controlCursor: null, activityOverride: null, pending: [],
  }))
  const resumed = await runtime.startLessonSession({ lessonId: LESSON, mode: 'student' })
  expect(resumed.sessionId).toBe(reopened)
  await until(async () => (await bridge.classSyncStatus({ sessionId: resumed.sessionId }))?.kind === 'stopped')
  expect(await bridge.classSyncStatus({ sessionId: resumed.sessionId })).toMatchObject({ kind: 'stopped', failure: 'not_found' })
  // 보는 범위가 submissions면 이정표 · 메시지는 모으지 않는다(단계 · 알림만).
  await runtime.recordActivity({ sessionId: resumed.sessionId, activity: 1, action: 'start' })
  await runtime.recordActivity({ sessionId: resumed.sessionId, activity: 1, action: 'complete' })
  await until(async () => (await bridge.classSyncStatus({ sessionId: resumed.sessionId }))?.pending === 1)
  expect(await bridge.resumeClassSync({ sessionId: resumed.sessionId })).toMatchObject({ kind: 'syncing', pending: 1 })

  // 대화를 닫으면 고리가 멈추고, 기록은 남아 `idle`로 보인다. 닫힌 대화는 다시 열 수 있어야 중계를 다시 시작한다.
  await booted.disposeAgent(resumed.sessionId)
  await booted.disposeAgent(tested.sessionId)
  await until(async () => (await bridge.classSyncStatus({ sessionId: resumed.sessionId }))?.kind === 'idle')
  expect(ctx.agents.get(resumed.sessionId)).toBeUndefined()
  const closed = await bridge.resumeClassSync({ sessionId: resumed.sessionId }).catch((error: unknown) => error)
  expect(remoteErrorOf(closed)).toMatchObject({ code: 'literacy/session-unavailable' })
})

it('locks the student composer for a one-student AI pause and keeps it through a class resume', async () => {
  const { booted, teacher, bridge } = await world()
  const { runtime, ctx } = booted
  const { deploymentId, studentId } = await deployL1(teacher, booted)
  const opened = await bridge.startClassLesson({ deploymentId, lessonId: LESSON, clientSessionId: 'desk-pause' })
  const agent = ctx.agents.get(opened.sessionId)!
  const one = brandString<ClassUserId>(studentId)
  const classroomId = (await teacher.profile()).classrooms![0]!.id
  const lock = () => runtime.stateOf(agent.session)?.composerLock

  await teacher.sendControl(deploymentId, { type: 'pause_ai', studentId: one })
  await until(() => lock() === 'class-paused')
  // 반 멈춤을 걸었다 풀어도 학생 한 명 멈춤은 남는다. 다리는 받은 지시를 적용한 뒤 `state.aiPaused`로 다시 맞춘다.
  await teacher.sendControl(deploymentId, { type: 'pause_ai', classroomId })
  const resumed = await teacher.sendControl(deploymentId, { type: 'resume_ai', classroomId })
  await until(async () => (await bridge.classSyncStatus({ sessionId: opened.sessionId }))?.kind === 'syncing'
    && (await store(booted).read(opened.sessionId))?.controlCursor === resumed.control.id)
  expect(lock()).toBe('class-paused')
  await teacher.sendControl(deploymentId, { type: 'resume_ai', studentId: one })
  // 첫 활동이 '예측 먼저'라 멈춤이 풀리면 예측 잠금으로 돌아간다.
  await until(() => runtime.stateOf(agent.session)?.classControl.paused === false)
  expect(lock()).toBe('predict-first')
  expect(eventsOf(agent, 'literacy/class-control').at(-1)?.data).toEqual({ kind: 'resume' })
})

function store(booted: RuntimeHarness): ClassLinkStore {
  return new ClassLinkStore(join(booted.studentRoot, '.class-sessions'))
}
