/** 로컬 반 제공자: 계약 표, 사람 정하기, 설정, 상태 파일 잠금, 자료 사본 대조. */

import { mkdir, mkdtemp, readFile, rm, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context, Service } from '@deepseek-ai/cordis'
import { LiteracyClassroom, type LiteracyRole } from '@morancode/literacy'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { resolveLocalClassroomSpec, type Config, type LocalActorConfig } from '../src/config.ts'
import LocalClassroom from '../src/index.ts'
import { emptyLocalState, LocalStateFile } from '../src/state.ts'
import { activityMinutes, buildReflection, suggestLevels } from '../src/views.ts'
import { classroomContract, expectCode, LESSON_FILES, lessonSummary, type ClassroomWorld } from './contract.ts'

const roots: string[] = []
const contexts: Context[] = []

afterEach(async () => {
  for (const ctx of contexts.splice(0)) await ctx.fiber.dispose()
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true })
})

async function tempRoot(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'literacy-local-'))
  roots.push(root)
  return root
}

async function provider(config: Config, setup?: (ctx: Context) => void | Promise<void>): Promise<LiteracyClassroom> {
  const ctx = new Context()
  contexts.push(ctx)
  await setup?.(ctx)
  await ctx.plugin(LocalClassroom, LocalClassroom.Config(config))
  const classroom = ctx.get('literacyClassroom')
  if (classroom === undefined) throw new Error('literacy-local did not load')
  return classroom
}

const person = (id: string, name: string, role: LiteracyRole): LocalActorConfig => ({ id, name, role })

/** 같은 루트를 쓰는 네 사람. */
export async function localWorld(root: string): Promise<ClassroomWorld> {
  const world = {
    teacher: await provider({ root, actor: person('t1', '김선생', 'teacher') }),
    teacher2: await provider({ root, actor: person('t2', '이선생', 'teacher') }),
    student: await provider({ root, actor: person('s1', '학생 하나', 'student') }),
    student2: await provider({ root, actor: person('s2', '학생 둘', 'student') }),
    dispose: async () => {},
  }
  for (const who of [world.teacher, world.teacher2, world.student, world.student2]) await who.profile()
  return world
}

describe('local provider contract', () => {
  classroomContract(async () => await localWorld(await tempRoot()))
})

interface AccountFacts {
  userId: string | null
  username: string
  name: string | null
  role: LiteracyRole
}

/** `moranAccount` 대역. */
class FakeAccount extends Service {
  constructor(ctx: Context, private readonly snapshot: AccountFacts | undefined) {
    super(ctx, 'moranAccount')
  }

  async current() {
    return this.snapshot === undefined ? undefined : { ...this.snapshot, organization: null, classroom: null }
  }
}

/** `literacy` 서비스 대역: `spec.roleOverride`만 읽힌다. */
class FakeLiteracy extends Service {
  constructor(ctx: Context, readonly spec: { roleOverride?: LiteracyRole }) {
    super(ctx, 'literacy')
  }
}

describe('who is asking', () => {
  it('uses the MoRan account, then the literacy role override, and is signed out without either', async () => {
    const root = await tempRoot()
    const account = await provider({ root }, ctx => void ctx.plugin(FakeAccount, { userId: 'u1', username: 'kim', name: null, role: 'student' }))
    expect((await account.profile()).user).toEqual({ id: 'u1', username: 'kim', role: 'student' })
    const noId = await provider({ root }, (ctx) => {
      ctx.plugin(FakeAccount, { userId: null, username: 'lee', name: '이', role: 'student' })
      ctx.plugin(FakeLiteracy, { roleOverride: 'teacher' })
    })
    expect((await noId.profile()).user).toEqual({ id: 'user:lee', username: 'lee', role: 'teacher' })
    const overrideTeacher = await provider({ root }, ctx => void ctx.plugin(FakeLiteracy, { roleOverride: 'teacher' }))
    expect((await overrideTeacher.profile()).user).toEqual({ id: 'local-teacher', username: 'local-teacher', role: 'teacher' })
    const overrideStudent = await provider({ root }, (ctx) => {
      ctx.plugin(FakeAccount, undefined)
      ctx.plugin(FakeLiteracy, { roleOverride: 'student' })
    })
    expect((await overrideStudent.profile()).classroom).not.toBeNull()
    await expectCode(provider({ root }).then(classroom => classroom.profile()), 'signed_out')
    await expectCode(provider({ root }, ctx => void ctx.plugin(FakeLiteracy, {})).then(classroom => classroom.inbox()), 'signed_out')
    const state = JSON.parse(await readFile(join(root, 'state.json'), 'utf8')) as { users: { id: string; name: string; number: number | null }[] }
    expect(state.users.map(user => [user.id, user.name, user.number])).toEqual([
      ['u1', 'kim', 1], ['user:lee', '이', null], ['local-teacher', '선생님', null], ['local-student', '학생', 2],
    ])
  })
})

describe('configuration', () => {
  it('fills defaults from DSH_HOME and rejects relative roots and zero intervals', () => {
    expect(resolveLocalClassroomSpec({}, { DSH_HOME: '/tmp/dsh' })).toMatchObject({
      root: '/tmp/dsh/literacy-local', actor: null, organizationName: '로컬 학교', classroomName: '로컬 반',
      studentPollMs: 5000, teacherPollMs: 3000, joinUrlBase: 'https://www.moran.school/literacy/join', lockTimeoutMs: 5000,
    })
    expect(resolveLocalClassroomSpec({ root: '/r', studentPollMs: 10, teacherPollMs: 20, lockTimeoutMs: 30, joinUrlBase: 'x', organizationName: 'o', classroomName: 'c' }, {}))
      .toMatchObject({ root: '/r', studentPollMs: 10, teacherPollMs: 20, lockTimeoutMs: 30, joinUrlBase: 'x', organizationName: 'o', classroomName: 'c' })
    expect(() => resolveLocalClassroomSpec({ root: 'relative' }, {})).toThrow(/absolute path/)
    expect(() => resolveLocalClassroomSpec({ teacherPollMs: 0 }, {})).toThrow(/teacherPollMs must be at least 1/)
  })

  it('reports the poll intervals and the join URL it was given', async () => {
    const root = await tempRoot()
    const teacher = await provider({ root, actor: person('t', 'T', 'teacher'), joinUrlBase: 'https://example.test/join', teacherPollMs: 7, classroomName: '1반' })
    const student = await provider({ root, actor: person('s', 'S', 'student'), studentPollMs: 9 })
    const profile = await teacher.profile()
    expect(profile.classrooms?.[0]?.name).toBe('1반')
    const lesson = await teacher.createLesson('L')
    const version = await teacher.publishVersion(lesson.id, { changes: '', summary: lessonSummary('conversation'), files: [...LESSON_FILES] })
    const deployment = await teacher.deploy({ versionId: version.id, classroomIds: [profile.classrooms![0]!.id], opensAt: null })
    expect(deployment.joinUrl).toBe(`https://example.test/join?code=${deployment.code}`)
    expect((await teacher.live(deployment.id, {})).nextPollMs).toBe(7)
    await student.addLesson(deployment.id)
    const session = await student.startSession({ deploymentId: deployment.id, clientSessionId: 'c' })
    expect((await student.sync(session.id, { events: [], controlCursor: null })).nextPollMs).toBe(9)
  })
})

describe('state file', () => {
  it('times out on a held lock and clears a stale one', async () => {
    const root = await tempRoot()
    const file = new LocalStateFile(root, 40, () => emptyLocalState({ id: 'o', name: 'o' }, { id: 'c', name: 'c' }))
    await mkdir(join(root, 'state.lock'))
    const future = new Date(Date.now() + 60_000)
    await utimes(join(root, 'state.lock'), future, future)
    await expectCode(file.transact(() => 1), 'backend_unavailable')
    const old = new Date(Date.now() - 60_000)
    await utimes(join(root, 'state.lock'), old, old)
    expect(await file.transact(state => state.classroom.id)).toBe('c')
  })

  it('refuses a state file of another format and leaves the file alone when a change throws', async () => {
    const root = await tempRoot()
    const file = new LocalStateFile(root, 1000, () => emptyLocalState({ id: 'o', name: 'o' }, { id: 'c', name: 'c' }))
    await file.transact((state) => { state.nextCursor = 5 })
    await expect(file.transact((state) => {
      state.nextCursor = 9
      throw new Error('boom')
    })).rejects.toThrow('boom')
    expect(await file.transact(state => state.nextCursor)).toBe(5)
    await writeFile(join(root, 'state.json'), JSON.stringify({ version: 2 }))
    await expectCode(file.transact(() => 1), 'backend_unavailable')
  })

  it('waits for a lock another run releases', async () => {
    const root = await tempRoot()
    const file = new LocalStateFile(root, 2000, () => emptyLocalState({ id: 'o', name: 'o' }, { id: 'c', name: 'c' }))
    await mkdir(join(root, 'state.lock'))
    setTimeout(() => void rm(join(root, 'state.lock'), { recursive: true }), 30)
    expect(await file.transact(() => 'ok')).toBe('ok')
  })
})

describe('material copies', () => {
  it('refuses a download whose copy is missing or changed', async () => {
    const root = await tempRoot()
    const world = await localWorld(root)
    const lesson = await world.teacher.createLesson('L')
    const version = await world.teacher.publishVersion(lesson.id, { changes: '', summary: lessonSummary('conversation'), files: [...LESSON_FILES] })
    const pdf = LESSON_FILES.find(file => file.kind === 'blob')!
    const state = JSON.parse(await readFile(join(root, 'state.json'), 'utf8')) as { versions: { files: { path: string; sha256: string }[] }[] }
    const sha = state.versions[0]!.files.find(file => file.path === pdf.path)!.sha256
    await writeFile(join(root, 'blobs', sha), 'tampered')
    await expectCode(world.teacher.downloadVersion(version.id), 'download_integrity')
    await rm(join(root, 'blobs', sha))
    await expectCode(world.teacher.downloadVersion(version.id), 'download_integrity')
  })

  it('answers version_not_ready and not_found like the server for odd states', async () => {
    const root = await tempRoot()
    const world = await localWorld(root)
    const lesson = await world.teacher.createLesson('L')
    const version = await world.teacher.publishVersion(lesson.id, { changes: '', summary: lessonSummary('conversation'), files: [...LESSON_FILES] })
    const path = join(root, 'state.json')
    const state = JSON.parse(await readFile(path, 'utf8')) as { versions: { status: string }[] }
    state.versions[0]!.status = 'uploading'
    await writeFile(path, JSON.stringify(state))
    await expectCode(world.teacher.downloadVersion(version.id), 'version_not_ready', 409)
    await expectCode(world.teacher.deploy({ versionId: version.id, classroomIds: [], opensAt: null }), 'version_not_ready', 409)
    await expectCode(world.teacher.downloadVersion('missing' as never), 'not_found', 404)
    await expectCode(world.student.downloadVersion(version.id), 'not_found', 404)
  })

  it('fails closed with backend_unavailable instead of wiping corrupt state.json', async () => {
    const root = await tempRoot()
    const world = await localWorld(root)
    const statePath = join(root, 'state.json')
    await writeFile(statePath, '{corrupt json', 'utf8')
    await expectCode(world.teacher.listLessons(), 'backend_unavailable')
    await expectCode(world.teacher.createLesson('should not overwrite'), 'backend_unavailable')
    expect(await readFile(statePath, 'utf8')).toBe('{corrupt json')
  })
})

describe('local rules', () => {
  it('validates request sizes the server validates', async () => {
    const world = await localWorld(await tempRoot())
    const { teacher, student } = world
    await expectCode(teacher.createLesson(' '), 'invalid_request', 400)
    await expectCode(teacher.createLesson('x'.repeat(121)), 'invalid_request', 400)
    const lesson = await teacher.createLesson('L')
    await expectCode(teacher.publishVersion(lesson.id, { changes: 'x'.repeat(501), summary: lessonSummary('conversation'), files: [...LESSON_FILES] }), 'invalid_request')
    const version = await teacher.publishVersion(lesson.id, { changes: '', summary: lessonSummary('conversation'), files: [...LESSON_FILES] })
    const classroomId = (await teacher.profile()).classrooms![0]!.id
    await expectCode(teacher.deploy({ versionId: version.id, classroomIds: Array.from({ length: 21 }, () => classroomId), opensAt: null }), 'invalid_request')
    const deployment = await teacher.deploy({ versionId: version.id, classroomIds: [classroomId, classroomId], opensAt: null })
    expect(deployment.classrooms).toHaveLength(1)
    await expectCode(teacher.updateDeployment(deployment.id, {}), 'invalid_request')
    await expectCode(teacher.updateDeployment(deployment.id, { addClassroomIds: ['x' as never] }), 'classroom_forbidden')
    const removed = await teacher.updateDeployment(deployment.id, { removeClassroomIds: [classroomId], opensAt: '2099-01-01T00:00:00.000Z' })
    expect(removed).toMatchObject({ classrooms: [], opensAt: '2099-01-01T00:00:00.000Z' })
    expect((await teacher.updateDeployment(deployment.id, { addClassroomIds: [classroomId], opensAt: null })).classrooms).toHaveLength(1)
    await student.addLesson(deployment.id)
    await expectCode(student.startSession({ deploymentId: deployment.id, clientSessionId: ' ' }), 'invalid_request')
    const session = await student.startSession({ deploymentId: deployment.id, clientSessionId: 'k' })
    const many = Array.from({ length: 101 }, (_, i) => ({ clientEventId: `${i}`, at: new Date().toISOString(), type: 'alert' as const, alert: { kind: 'risk' as const } }))
    await expectCode(student.sync(session.id, { events: many, controlCursor: null }), 'invalid_request')
    await expectCode(teacher.sendControl(deployment.id, { type: 'goto_activity', activityId: '' }), 'invalid_request')
    await expectCode(teacher.sendControl(deployment.id, { type: 'tool_off', tool: '' }), 'invalid_request')
    await expectCode(teacher.sendControl(deployment.id, { type: 'hint', studentId: (await student.profile()).user.id, text: 'x'.repeat(501) }), 'invalid_request')
    await expectCode(teacher.sessionMessages(session.id, { limit: 1.5 }), 'invalid_request')
    await expectCode(teacher.sessionMessages('missing' as never, {}), 'not_found')
    const big = { transcript: [], predictions: [], questionComparisons: [], verifications: [], criteriaChecks: [], reflection: 'x'.repeat(3 * 1024 * 1024) }
    await expectCode(student.submit(session.id, big), 'too_large', 413)
    await expectCode(student.submit('missing' as never, { ...big, reflection: '' }), 'not_found')
  })

  it('lets a code-only student see only deployment-wide controls and counts code students in the roster', async () => {
    const world = await localWorld(await tempRoot())
    const { teacher, student } = world
    const lesson = await teacher.createLesson('L')
    const version = await teacher.publishVersion(lesson.id, { changes: '', summary: lessonSummary('conversation'), files: [...LESSON_FILES] })
    const deployment = await teacher.deploy({ versionId: version.id, classroomIds: [], opensAt: null })
    const item = await student.redeemCode(deployment.code)
    expect(await student.redeemCode(deployment.code)).toEqual(item)
    await student.addLesson(deployment.id)
    const session = await student.startSession({ deploymentId: deployment.id, clientSessionId: 'k' })
    await teacher.sendControl(deployment.id, { type: 'pause_ai' })
    const live = await teacher.live(deployment.id, {})
    expect(live.students.map(row => [row.name, row.via])).toEqual([['학생 하나', 'code']])
    expect((await student.sync(session.id, { events: [], controlCursor: null })).state.aiPaused).toBe(true)
    expect((await teacher.reflection(deployment.id)).students).toBe(1)
    await expectCode(teacher.deploymentSubmissions('missing' as never), 'not_found')
    await expectCode(teacher.review('missing' as never, { levels: {}, comment: '' }), 'not_found')
    await expectCode(teacher.submission('missing' as never), 'not_found')
    await expectCode(teacher.importShare('missing' as never), 'not_found')
  })

  it('expires class-wide controls at Seoul midnight', async () => {
    const world = await localWorld(await tempRoot())
    const { teacher, student } = world
    const lesson = await teacher.createLesson('L')
    const version = await teacher.publishVersion(lesson.id, { changes: '', summary: lessonSummary('conversation'), files: [...LESSON_FILES] })
    const deployment = await teacher.deploy({ versionId: version.id, classroomIds: [], opensAt: null })
    await student.redeemCode(deployment.code)
    await student.addLesson(deployment.id)
    const session = await student.startSession({ deploymentId: deployment.id, clientSessionId: 'k' })
    await teacher.sendControl(deployment.id, { type: 'pause_ai' })
    vi.useFakeTimers({ toFake: ['Date'] })
    try {
      vi.setSystemTime(Date.now() + 25 * 3_600_000)
      const later = await student.sync(session.id, { events: [], controlCursor: null })
      expect(later).toMatchObject({ controls: [], state: { aiPaused: false } })
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('ordering, paging, and closed deployments', () => {
  it('orders lessons and submissions, pages shares, and lets a teacher download a shared version', async () => {
    const world = await localWorld(await tempRoot())
    const { teacher, teacher2, student } = world
    const first = await teacher.createLesson('첫째')
    const versions = []
    for (let i = 0; i < 51; i += 1) {
      versions.push(await teacher.publishVersion(first.id, { changes: '', summary: lessonSummary('conversation'), files: [...LESSON_FILES] }))
    }
    const second = await teacher.createLesson('둘째')
    expect((await teacher.listLessons()).map(lesson => lesson.title)).toEqual(['첫째', '둘째'].toReversed())
    for (const version of versions) await teacher.share({ versionId: version.id, audience: 'all', allowRemix: false })
    const page = await teacher2.listShares({ audience: 'all' })
    expect(page.shares).toHaveLength(50)
    expect(page.cursor).not.toBeNull()
    const rest = await teacher2.listShares({ audience: 'all', cursor: page.cursor! })
    expect(rest).toMatchObject({ cursor: null })
    expect(rest.shares).toHaveLength(1)
    expect((await teacher2.downloadVersion(versions[0]!.id)).version.label).toBe('1.0')

    const classroomId = (await teacher.profile()).classrooms![0]!.id
    const deployment = await teacher.deploy({ versionId: versions[0]!.id, classroomIds: [classroomId], opensAt: null })
    await student.addLesson(deployment.id)
    const bundle = { transcript: [], predictions: [], questionComparisons: [], verifications: [], criteriaChecks: [], reflection: '' }
    const sessionA = await student.startSession({ deploymentId: deployment.id, clientSessionId: 'a' })
    await student.sync(sessionA.id, { controlCursor: null, events: [{ clientEventId: 'x', at: new Date().toISOString(), type: 'alert', alert: { kind: 'risk' } }] })
    await student.submit(sessionA.id, bundle)
    const sessionB = await student.startSession({ deploymentId: deployment.id, clientSessionId: 'b' })
    await student.sync(sessionB.id, { controlCursor: null, events: [
      { clientEventId: 'y', at: new Date().toISOString(), type: 'alert', alert: { kind: 'risk' } },
      { clientEventId: 'z', at: new Date().toISOString(), type: 'stage', stage: 3, activityId: null },
    ] })
    await world.student2.addLesson(deployment.id)
    const sessionC = await world.student2.startSession({ deploymentId: deployment.id, clientSessionId: 'c' })
    await world.student2.sync(sessionC.id, { controlCursor: null, events: [{ clientEventId: 's', at: new Date().toISOString(), type: 'stage', stage: 1, activityId: null }] })
    await new Promise(resolve => setTimeout(resolve, 5))
    await student.submit(sessionB.id, bundle)
    expect((await student.mySubmissions()).map(item => item.sessionId)).toEqual([sessionB.id, sessionA.id])
    const live = await teacher.live(deployment.id, {})
    expect(live.students.map(row => [row.stage, row.submitted, row.openAlerts.length])).toEqual([[3, true, 1], [1, false, 0]])
    expect(live.stageCounts).toEqual([{ stage: 1, count: 1 }, { stage: 3, count: 1 }])
    expect(second.versions).toEqual([])

    await teacher.updateDeployment(deployment.id, { closed: true })
    const closed = await student.sync(sessionA.id, { controlCursor: null, events: [] })
    expect(closed.state).toEqual({ aiPaused: false, activityOverride: null, toolGrants: [] })
  })

  it('shows alerts raised before any stage as open', async () => {
    const world = await localWorld(await tempRoot())
    const { teacher, student } = world
    const lesson = await teacher.createLesson('L')
    const version = await teacher.publishVersion(lesson.id, { changes: '', summary: lessonSummary('conversation'), files: [...LESSON_FILES] })
    const classroomId = (await teacher.profile()).classrooms![0]!.id
    const deployment = await teacher.deploy({ versionId: version.id, classroomIds: [classroomId], opensAt: null })
    await student.addLesson(deployment.id)
    const session = await student.startSession({ deploymentId: deployment.id, clientSessionId: 'a' })
    await student.sync(session.id, { controlCursor: null, events: [{ clientEventId: 'x', at: new Date().toISOString(), type: 'alert', alert: { kind: 'help' } }] })
    expect((await teacher.live(deployment.id, {})).students[0]!.openAlerts).toEqual([{ kind: 'help' }])
  })
})

describe('aggregation rules', () => {
  it('splits time by stage gaps, caps a gap at an hour, and takes the median', () => {
    const t = (m: number): string => new Date(Date.UTC(2026, 0, 1, 0, m)).toISOString()
    const minutes = activityMinutes([
      { sessionId: 'a', at: t(0), activityId: 'x' }, { sessionId: 'a', at: t(4), activityId: null }, { sessionId: 'a', at: t(6), activityId: 'y' },
      { sessionId: 'b', at: t(100), activityId: 'x' }, { sessionId: 'b', at: t(0), activityId: 'x' },
      { sessionId: 'c', at: t(0), activityId: 'x' }, { sessionId: 'c', at: t(2), activityId: 'z' },
    ])
    expect(Object.fromEntries(minutes)).toEqual({ x: { medianMinutes: 4, students: 3 } })
    const even = activityMinutes([
      { sessionId: 'a', at: t(0), activityId: 'x' }, { sessionId: 'a', at: t(3), activityId: null },
      { sessionId: 'b', at: t(0), activityId: 'x' }, { sessionId: 'b', at: t(4), activityId: null },
    ])
    expect(even.get('x')).toEqual({ medianMinutes: 3.5, students: 2 })
  })

  it('counts submissions for the submissions scope and keeps the latest verdict per activity', () => {
    const summary = lessonSummary('submissions')
    const claim = (verdict: 'supported' | 'contradicted') => ({ text: 't', verdict, evidence: '', reason: '' })
    const bundle = {
      transcript: [], predictions: [], criteriaChecks: [], reflection: '',
      questionComparisons: [{ activityId: 'a', questionA: '', questionB: '', conditions: ['길이', '근거'], note: '' }],
      verifications: [{ activityId: 'a', claims: [claim('supported'), claim('contradicted')], rewritten: '' }],
    }
    const reflection = buildReflection({
      deploymentId: 'd' as never, summary, students: 3, started: 2, submitted: 2, stageRows: [], milestones: [], alerts: ['risk', 'risk', 'help'],
      bundles: [{ studentId: 's1', bundle }, { studentId: 's2', bundle: { ...bundle, questionComparisons: [{ ...bundle.questionComparisons[0]!, conditions: ['근거'] }] } }],
    })
    expect(reflection).toMatchObject({
      source: 'submissions', verdicts: { supported: 2, contradicted: 2, unverifiable: 0 },
      conditions: [{ condition: '근거', students: 2 }, { condition: '길이', students: 1 }],
      alerts: [{ kind: 'risk', count: 2 }, { kind: 'help', count: 1 }],
    })
    const milestones = buildReflection({
      deploymentId: 'd' as never, summary: lessonSummary('conversation'), students: 1, started: 1, submitted: 0, stageRows: [], bundles: [], alerts: [],
      milestones: [
        { sessionId: 's', studentId: 'u', milestone: { kind: 'verdict_recorded', activityId: 'a', verdicts: { supported: 1, contradicted: 0, unverifiable: 0 } } },
        { sessionId: 's', studentId: 'u', milestone: { kind: 'verdict_recorded', activityId: 'a', verdicts: { supported: 0, contradicted: 0, unverifiable: 3 } } },
        { sessionId: 's', studentId: 'u', milestone: { kind: 'prediction_saved', activityId: 'a' } },
      ],
    })
    expect(milestones.verdicts).toEqual({ supported: 0, contradicted: 0, unverifiable: 3 })
  })

  it('suggests levels from the share of completed activities in the criterion domain', () => {
    const summary = lessonSummary('conversation')
    expect(suggestLevels(summary, new Set())).toEqual({ c1: 'basic' })
    expect(suggestLevels(summary, new Set(['02-검증']))).toEqual({ c1: 'mid' })
    expect(suggestLevels({ ...summary, rubric: [{ ...summary.rubric[0]!, fromRecord: false }] }, new Set())).toEqual({})
  })
})

it('exports the provider as the default and as a LiteracyClassroom', () => {
  expect(LocalClassroom.prototype).toBeInstanceOf(LiteracyClassroom)
})
