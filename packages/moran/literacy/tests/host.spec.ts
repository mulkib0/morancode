/** Host 얼굴: 설정 풀기, 계정 어댑터, 수업 루트 읽기, Remote 서비스. */

import { chmod, cp, mkdir, mkdtemp, realpath, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import { remoteErrorOf } from '@deepseek-ai/dsh-typert-protocol'
import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { readLiteracyAccount } from '../src/account.ts'
import type { LessonId } from '../src/bundle/model.ts'
import { Config, resolveLiteracySpec } from '../src/config.ts'
import LiteracyService from '../src/index.ts'
import { listLessonSummaries, readLessonDetail } from '../src/lessons.ts'
import { FIXTURE_ROOT, L1_ID, L2_ID } from './support.ts'

async function tempDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'literacy-host-'))
  onTestFinished(async () => { await rm(dir, { recursive: true, force: true }) })
  return dir
}

async function writeCredentials(dir: string, fields: Record<string, unknown>): Promise<string> {
  const path = join(dir, 'credentials.json')
  await writeFile(path, JSON.stringify({ version: 1, token: 'secret', publicUrl: 'https://www.moran.school', ...fields }))
  return path
}

afterEach(() => { vi.unstubAllEnvs() })

describe('resolveLiteracySpec', () => {
  it('places both lesson roots under the MoRanCode documents folder and finds credentials in the MoRan home', () => {
    expect(resolveLiteracySpec({}, {}, '/home/kim')).toEqual({
      lessonsRoot: '/home/kim/Documents/MoRanCode/lesson-plugins',
      studentLessonsRoot: '/home/kim/Documents/MoRanCode/lessons',
      credentialsPath: '/home/kim/.moran/credentials.json',
    })
    expect(resolveLiteracySpec({}, { MORAN_DOCUMENTS_DIR: '/iso/docs', MORAN_HOME: '~/m' }, '/home/kim')).toEqual({
      lessonsRoot: '/iso/docs/MoRanCode/lesson-plugins',
      studentLessonsRoot: '/iso/docs/MoRanCode/lessons',
      credentialsPath: '/home/kim/m/credentials.json',
    })
    expect(resolveLiteracySpec({}, { QWEN_HOME: '/q' }, '/h').credentialsPath).toBe('/q/credentials.json')
  })

  it('keeps a lesson root left in the earlier documents folder until the current one has it', async () => {
    const dir = await tempDir()
    const env = { MORAN_DOCUMENTS_DIR: join(dir, 'OneDrive'), MORAN_LEGACY_DOCUMENTS_DIR: join(dir, 'Documents') }
    await mkdir(join(dir, 'Documents/MoRanCode/lesson-plugins'), { recursive: true })
    expect(resolveLiteracySpec({}, env, dir)).toMatchObject({
      lessonsRoot: join(dir, 'Documents/MoRanCode/lesson-plugins'),
      studentLessonsRoot: join(dir, 'OneDrive/MoRanCode/lessons'),
    })
    await mkdir(join(dir, 'OneDrive/MoRanCode/lesson-plugins'), { recursive: true })
    expect(resolveLiteracySpec({}, env, dir).lessonsRoot).toBe(join(dir, 'OneDrive/MoRanCode/lesson-plugins'))
  })

  it('keeps configured roots and the role override, and rejects relative paths at load', () => {
    expect(resolveLiteracySpec({ lessonsRoot: '/t', studentLessonsRoot: '/s', moranHome: '/m', roleOverride: 'student' }, {}, '/h')).toEqual({
      lessonsRoot: '/t', studentLessonsRoot: '/s', credentialsPath: '/m/credentials.json', roleOverride: 'student',
    })
    expect(() => resolveLiteracySpec({ lessonsRoot: 'lessons' }, {}, '/h')).toThrow(/lessonsRoot must be an absolute path/)
    expect(() => Config({ roleOverride: 'admin' as 'teacher' })).toThrow()
  })
})

describe('readLiteracyAccount', () => {
  it('reads role, name, username, and school, never the token', async () => {
    const dir = await tempDir()
    const path = await writeCredentials(dir, { role: 'student', name: ' 이하린 ', username: 'harin', organization: '모란중학교' })
    const account = await readLiteracyAccount(path)
    expect(account).toEqual({ role: 'student', roleSource: 'account', name: '이하린', username: 'harin', organization: '모란중학교' })
    expect(JSON.stringify(account)).not.toContain('secret')
    expect(await readLiteracyAccount(path, 'teacher')).toMatchObject({ role: 'teacher', roleSource: 'override', name: '이하린' })
  })

  it('marks a training-code account and only that', async () => {
    const dir = await tempDir()
    const training = await writeCredentials(dir, { role: 'teacher', username: 'training-0a1b', organization: '12월 WOW 직무연수', kind: 'training' })
    expect(await readLiteracyAccount(training)).toEqual({
      role: 'teacher', roleSource: 'account', name: null, username: 'training-0a1b', organization: '12월 WOW 직무연수', training: true,
    })
    expect(await readLiteracyAccount(await writeCredentials(dir, { role: 'teacher', kind: 'device' }))).not.toHaveProperty('training')
  })

  it('reads a signed-out account from missing, malformed, or unknown-role files', async () => {
    const dir = await tempDir()
    const signedOut = { role: null, roleSource: 'none', name: null, username: null, organization: null }
    expect(await readLiteracyAccount(join(dir, 'none.json'))).toEqual(signedOut)
    await writeFile(join(dir, 'bad.json'), '{')
    expect(await readLiteracyAccount(join(dir, 'bad.json'))).toEqual(signedOut)
    await writeFile(join(dir, 'null.json'), 'null')
    expect(await readLiteracyAccount(join(dir, 'null.json'))).toEqual(signedOut)
    await writeFile(join(dir, 'v2.json'), JSON.stringify({ version: 2, token: 't' }))
    expect(await readLiteracyAccount(join(dir, 'v2.json'))).toEqual(signedOut)
    await writeFile(join(dir, 'blank.json'), JSON.stringify({ version: 1, token: ' ' }))
    expect(await readLiteracyAccount(join(dir, 'blank.json'))).toEqual(signedOut)
    await writeFile(join(dir, 'nt.json'), JSON.stringify({ version: 1, token: 3 }))
    expect(await readLiteracyAccount(join(dir, 'nt.json'))).toEqual(signedOut)
    const admin = await writeCredentials(dir, { role: 'admin', name: '', organization: 7 })
    expect(await readLiteracyAccount(admin)).toEqual(signedOut)
    expect(await readLiteracyAccount(await writeCredentials(dir, { role: 'teacher' }))).toMatchObject({ role: 'teacher', roleSource: 'account' })
  })
})

describe('lesson roots', () => {
  it('lists the design lessons by name with their validation status', async () => {
    const root = await tempDir()
    await cp(FIXTURE_ROOT, root, { recursive: true })
    await mkdir(join(root, '.trash'))
    await mkdir(join(root, '깨진 수업'))
    await writeFile(join(root, '깨진 수업', 'lesson.yml'), 'name: x\n')
    await writeFile(join(root, 'loose.txt'), '')
    const lessons = await listLessonSummaries(root)
    expect(lessons.map(lesson => [lesson.id, lesson.name, lesson.status])).toEqual([
      ['AI-답-믿어도-될까', 'AI 답, 믿어도 될까?', 'ready'],
      ['AI에게-맡겨-웹-도구-만들기', 'AI에게 맡겨 웹 도구 만들기', 'ready'],
      ['깨진 수업', '깨진 수업', 'invalid'],
    ])
    expect(lessons[0]).toMatchObject({ grade: '2학년', subject: '정보', sessions: 2, version: '1.0', author: '김하늘 선생님', domains: ['d1', 'd2'], errors: 0, warnings: 0 })
    expect(lessons[2]).toMatchObject({ grade: null, domains: [], errors: expect.any(Number) as number })
  })

  it('counts warnings and reports a lesson with warnings', async () => {
    const root = await tempDir()
    await cp(join(FIXTURE_ROOT, L1_ID), join(root, L1_ID), { recursive: true })
    await writeFile(join(root, L1_ID, 'activities', 'readme.md'), '')
    const detail = await readLessonDetail(root, L1_ID)
    expect(detail.summary).toMatchObject({ status: 'warnings', errors: 0, warnings: 1 })
    expect(detail.bundle?.manifest.name).toBe('AI 답, 믿어도 될까?')
  })

  it('treats a missing root as no lessons and refuses ids that leave the root', async () => {
    const root = await tempDir()
    expect(await listLessonSummaries(join(root, 'none'))).toEqual([])
    await writeFile(join(root, 'file'), '')
    await expect(listLessonSummaries(join(root, 'file', 'below'))).resolves.toEqual([])
    for (const id of ['', '../x', 'a/b', 'a\\b', '.hidden']) {
      const failure = await readLessonDetail(root, id).catch((error: unknown) => error)
      expect(remoteErrorOf(failure)).toMatchObject({ code: 'literacy/lesson-id-invalid', details: { lessonId: id } })
    }
    const missing = await readLessonDetail(root, 'nothing').catch((error: unknown) => error)
    expect(remoteErrorOf(missing)).toMatchObject({ code: 'literacy/lesson-not-found', details: { lessonId: 'nothing' } })
  })

  it('passes through failures other than a missing folder', async () => {
    const root = await tempDir()
    const lesson = join(root, 'locked')
    await mkdir(lesson, { mode: 0o000 })
    onTestFinished(async () => { await chmod(lesson, 0o755) })
    await expect(readLessonDetail(root, 'locked')).rejects.toMatchObject({ code: 'EACCES' })
    await mkdir(join(root, 'closed'), { mode: 0o000 })
    onTestFinished(async () => { await chmod(join(root, 'closed'), 0o755) })
    await expect(listLessonSummaries(join(root, 'closed'))).rejects.toMatchObject({ code: 'EACCES' })
  })
})

describe('LiteracyService', () => {
  async function mount(config: Config): Promise<Context> {
    const ctx = new Context()
    onTestFinished(async () => { await ctx.fiber.dispose() })
    await ctx.plugin(LiteracyService, LiteracyService.Config(config))
    return ctx
  }

  it('reads the teacher root for teachers and the student root for students', async () => {
    const home = await tempDir()
    await writeCredentials(home, { role: 'teacher', organization: '모란중학교' })
    const studentRoot = join(home, 'student')
    await cp(join(FIXTURE_ROOT, L2_ID), join(studentRoot, L2_ID), { recursive: true })
    const teacher = await mount({ moranHome: home, lessonsRoot: FIXTURE_ROOT, studentLessonsRoot: studentRoot })
    expect(await teacher.literacy.account()).toMatchObject({ role: 'teacher', organization: '모란중학교' })
    const listing = await teacher.literacy.listLessons()
    expect(listing).toMatchObject({ role: 'teacher', root: FIXTURE_ROOT })
    expect(listing.lessons.map(lesson => lesson.id)).toEqual([L1_ID, L2_ID])
    expect((await teacher.literacy.readLesson(L1_ID as LessonId)).bundle?.activities).toHaveLength(4)

    const student = await mount({ moranHome: home, lessonsRoot: FIXTURE_ROOT, studentLessonsRoot: studentRoot, roleOverride: 'student' })
    expect(await student.literacy.listLessons()).toMatchObject({ role: 'student', root: await realpath(studentRoot), lessons: [{ id: L2_ID }] })
    await expect(student.literacy.readLesson(L1_ID as LessonId)).rejects.toMatchObject({ code: 'literacy/lesson-not-found' })
  })

  it('lists lessons under the real path when a lesson root is reached through a symbolic link', async () => {
    const home = await tempDir()
    const real = join(home, 'real')
    await cp(join(FIXTURE_ROOT, L1_ID), join(real, 'plugins', L1_ID), { recursive: true })
    await symlink(real, join(home, 'link'))
    const teacher = await mount({ moranHome: home, lessonsRoot: join(home, 'link', 'plugins'), studentLessonsRoot: join(home, 'link', 'lessons', 'not-yet') })
    const listing = await teacher.literacy.listLessons()
    expect(listing.root).toBe(join(await realpath(real), 'plugins'))
    expect(listing.lessons.map(lesson => lesson.id)).toEqual([L1_ID])
    expect(teacher.literacy.spec.studentLessonsRoot).toBe(join(await realpath(real), 'lessons', 'not-yet'))
  })

  it('resolves every section from its defaults when the config leaves the sections out', async () => {
    const ctx = new Context()
    const fiber = await ctx.plugin({ apply: (scope: Context) => { void new LiteracyService(scope, { moranHome: '/nowhere' }) } })
    expect(ctx.get('literacy')).toBeInstanceOf(LiteracyService)
    await fiber.dispose()
  })

  it('removes the service when its fiber is disposed', async () => {
    const ctx = new Context()
    const fiber = await ctx.plugin(LiteracyService, LiteracyService.Config({ moranHome: '/nowhere' }))
    expect(ctx.get('literacy')).toBeInstanceOf(LiteracyService)
    await fiber.dispose()
    expect(ctx.get('literacy')).toBeUndefined()
  })
})
