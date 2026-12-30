/** 반 서비스 정의: 계약 규칙, 파일 규칙, 실패, 제공자 없음, 수업 폴더, Remote 묶음. */

import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import { remoteErrorOf } from '@deepseek-ai/dsh-typert-protocol'
import { afterEach, describe, expect, it } from 'vitest'
import {
  checkVersionFiles,
  classroomErrorOf,
  CLASSROOM_ERROR_COPY,
  CLASSROOM_SERVER_ERROR_CODES,
  compareCursor,
  compareVersionLabels,
  CONTRACT_LIMITS,
  controlReaches,
  extensionOf,
  foldClassState,
  generateLessonCode,
  lessonFileKind,
  lessonFolderPath,
  LiteracyClassroom,
  LiteracyClassroomError,
  measureBytes,
  nextSeoulMidnight,
  nextVersionLabel,
  normalizeLessonCode,
  normalizeLessonPath,
  pollClassroom,
  readClassroomAvailability,
  readVersionFolder,
  requireClassroom,
  watchAccepts,
  writeVersionFolder,
  type ClassroomErrorCode,
} from '../src/classroom/index.ts'
import type { VersionContent, VersionFile } from '../src/classroom/model.ts'
import LiteracyService from '../src/index.ts'
import { FIXTURE_ROOT, L1_ID } from './support.ts'

const temps: string[] = []
afterEach(async () => {
  for (const dir of temps.splice(0)) await rm(dir, { recursive: true, force: true })
})
async function temp(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'literacy-classroom-'))
  temps.push(dir)
  return dir
}

const id = (value: string): never => value as never

describe('contract rules', () => {
  it('draws, normalizes, and refuses lesson codes', () => {
    expect(generateLessonCode(max => max - 1)).toBe('999-999')
    expect(generateLessonCode(() => 0)).toBe('AAA-AAA')
    expect(normalizeLessonCode(' k7q 2-mp ')).toBe('K7Q-2MP')
    expect(normalizeLessonCode('K7Q-2M')).toBeNull()
    expect(normalizeLessonCode('K7Q-2M0')).toBeNull()
  })

  it('names versions and orders labels numerically', () => {
    expect(nextVersionLabel(null, 'major')).toBe('1.0')
    expect(nextVersionLabel('1.9', 'minor')).toBe('1.10')
    expect(nextVersionLabel('1.9', 'major')).toBe('2.0')
    expect(() => nextVersionLabel('v1', 'minor')).toThrow(/major>.<minor/)
    expect(['1.10', '1.9', '2.0', '1.0'].toSorted(compareVersionLabels)).toEqual(['1.0', '1.9', '1.10', '2.0'])
    expect(compareVersionLabels('2', '1')).toBe(1)
  })

  it('accepts relay events by watch scope', () => {
    const table = (['submissions', 'milestones', 'conversation'] as const).map(watch =>
      (['stage', 'alert', 'milestone', 'message'] as const).map(type => watchAccepts(watch, type)))
    expect(table).toEqual([[true, true, false, false], [true, true, true, false], [true, true, true, true]])
  })

  it('folds class-wide controls and ignores hints', () => {
    expect(foldClassState([
      { type: 'pause_ai' }, { type: 'tool_on', tool: 'b' }, { type: 'tool_on', tool: 'a' }, { type: 'hint', text: 'x' },
      { type: 'goto_activity', activityId: '02' }, { type: 'tool_off', tool: 'b' },
    ])).toEqual({ aiPaused: true, activityOverride: '02', toolGrants: ['a'] })
    expect(foldClassState([{ type: 'pause_ai' }, { type: 'resume_ai' }, { type: 'tool_on', tool: 'a' }, { type: 'clear' }]))
      .toEqual({ aiPaused: false, activityOverride: null, toolGrants: [] })
  })

  it('reaches students, classrooms, and the whole deployment', () => {
    const student = { kind: 'student', studentId: id('s'), classroomId: id('c') } as const
    const codeStudent = { kind: 'student', studentId: id('s'), classroomId: null } as const
    expect(controlReaches({ kind: 'deployment' }, codeStudent)).toBe(true)
    expect(controlReaches({ kind: 'student', studentId: id('s') }, student)).toBe(true)
    expect(controlReaches({ kind: 'student', studentId: id('t') }, student)).toBe(false)
    expect(controlReaches({ kind: 'student', studentId: id('s') }, { kind: 'deployment' })).toBe(false)
    expect(controlReaches({ kind: 'classroom', classroomId: id('c') }, student)).toBe(true)
    expect(controlReaches({ kind: 'classroom', classroomId: id('c') }, codeStudent)).toBe(false)
    expect(controlReaches({ kind: 'classroom', classroomId: id('c') }, { kind: 'classroom', classroomId: id('c') })).toBe(true)
    expect(controlReaches({ kind: 'classroom', classroomId: id('c') }, { kind: 'deployment' })).toBe(false)
  })

  it('ends class-wide controls at the next Seoul midnight and compares cursors as integers', () => {
    expect(nextSeoulMidnight(new Date('2026-12-01T14:59:00Z')).toISOString()).toBe('2026-12-01T15:00:00.000Z')
    expect(nextSeoulMidnight(new Date('2026-12-01T15:00:00Z')).toISOString()).toBe('2026-12-02T15:00:00.000Z')
    expect([compareCursor('9', '10'), compareCursor('10', '9'), compareCursor('7', '7')]).toEqual([-1, 1, 0])
  })

  it('polls at the interval each answer asks for until stopped', async () => {
    const stop = new AbortController()
    const seen: number[] = []
    await pollClassroom(async () => {
      seen.push(Date.now())
      if (seen.length === 3) stop.abort()
      return { nextPollMs: 20 }
    }, stop.signal)
    expect(seen).toHaveLength(3)
    expect(seen[1]! - seen[0]!).toBeGreaterThanOrEqual(15)
    const failing = pollClassroom(async () => Promise.reject(new Error('down')), new AbortController().signal)
    await expect(failing).rejects.toThrow('down')
    const waiting = new AbortController()
    const pending = pollClassroom(async () => ({ nextPollMs: 60_000 }), waiting.signal)
    setTimeout(() => {
      waiting.abort()
    }, 10)
    await pending
  })
})

describe('file rules', () => {
  const pdf: VersionFile = { path: '자료/a.pdf', kind: 'blob', contentType: 'application/pdf', data: new Uint8Array([1, 2]) }
  const manifest: VersionFile = { path: 'lesson.yml', kind: 'text', content: 'name: x' }
  const code = (files: VersionFile[], limits = CONTRACT_LIMITS): { code: string; path: string | null } | undefined => {
    try {
      checkVersionFiles(files, limits)
      return undefined
    } catch (error) {
      const failure = classroomErrorOf(error)!
      return { code: failure.code, path: failure.path }
    }
  }

  it('classifies extensions and paths', () => {
    expect([extensionOf('a/b.PDF'), extensionOf('.hidden'), extensionOf('noext'), extensionOf('a.b/c')]).toEqual(['.pdf', '', '', ''])
    expect(lessonFileKind('x.md')).toEqual({ kind: 'text' })
    expect(lessonFileKind('x.svg')).toEqual({ kind: 'blob', contentType: 'image/svg+xml' })
    expect(lessonFileKind('x.js')).toBeNull()
    expect(normalizeLessonPath('자료/교과서.pdf'.normalize('NFD'))).toBe('자료/교과서.pdf')
    for (const bad of ['', '/a', 'a//b', 'a/./b', 'a/../b', '.env', 'a\\b', 'a:b', `${'x'.repeat(81)}.md`, `${'a/'.repeat(100)}b`]) {
      expect(normalizeLessonPath(bad)).toBeNull()
    }
    expect(measureBytes(new TextEncoder().encode('abc'))).toEqual({ bytes: 3, sha256: 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad' })
  })

  it('measures files and refuses everything the server would refuse', () => {
    expect(checkVersionFiles([manifest, pdf], CONTRACT_LIMITS).map(file => [file.path, file.bytes])).toEqual([['lesson.yml', 7], ['자료/a.pdf', 2]])
    expect(code([manifest, pdf], { ...CONTRACT_LIMITS, maxFiles: 1 })).toEqual({ code: 'too_many_files', path: null })
    expect(code([manifest, { ...manifest, path: 'LESSON.yml' }])).toEqual({ code: 'invalid_path', path: 'LESSON.yml' })
    expect(code([manifest, { ...pdf, path: 'x.js' }])).toEqual({ code: 'file_type_blocked', path: 'x.js' })
    expect(code([manifest, { ...manifest, path: 'x.pdf' }])).toEqual({ code: 'file_type_blocked', path: 'x.pdf' })
    expect(code([manifest, pdf], { ...CONTRACT_LIMITS, blobExtensions: [] })).toEqual({ code: 'file_type_blocked', path: '자료/a.pdf' })
    expect(code([manifest, { ...pdf, contentType: 'text/html' }])).toEqual({ code: 'file_type_blocked', path: '자료/a.pdf' })
    expect(code([manifest, { ...pdf, data: new Uint8Array() }])).toEqual({ code: 'invalid_request', path: '자료/a.pdf' })
    expect(code([manifest], { ...CONTRACT_LIMITS, maxTextFileBytes: 3 })).toEqual({ code: 'too_large', path: 'lesson.yml' })
    expect(code([manifest, { ...manifest, path: 'b.md' }], { ...CONTRACT_LIMITS, maxTextTotalBytes: 10 })).toEqual({ code: 'too_large', path: 'b.md' })
    expect(code([manifest, pdf], { ...CONTRACT_LIMITS, maxBlobFileBytes: 1 })).toEqual({ code: 'too_large', path: '자료/a.pdf' })
    expect(code([manifest, pdf, { ...pdf, path: 'b.pdf' }], { ...CONTRACT_LIMITS, maxBlobTotalBytes: 3 })).toEqual({ code: 'too_large', path: 'b.pdf' })
    expect(code([pdf, { ...manifest, path: 'sub/lesson.yml' }])).toEqual({ code: 'lesson_manifest_missing', path: null })
  })
})

describe('failures', () => {
  it('carries the Korean copy, status, and path, and recognizes copies of the class by name', () => {
    const error = new LiteracyClassroomError('too_large', { status: 413, path: 'a.pdf' })
    expect([error.name, error.code, error.message, error.status, error.path]).toEqual(['LiteracyClassroomError', 'too_large', CLASSROOM_ERROR_COPY.too_large.ko, 413, 'a.pdf'])
    expect(new LiteracyClassroomError('network')).toMatchObject({ status: null, path: null })
    expect(classroomErrorOf(error)).toBe(error)
    expect(classroomErrorOf(Object.assign(new Error('x'), { name: 'LiteracyClassroomError', code: 'nope' }))).toBeUndefined()
    expect(classroomErrorOf(new Error('x'))).toBeUndefined()
    expect(classroomErrorOf('x')).toBeUndefined()
    for (const code of CLASSROOM_SERVER_ERROR_CODES) expect(CLASSROOM_ERROR_COPY[code].en).toMatch(/^[A-Z]/)
  })
})

/** 메서드마다 받은 인자를 그대로 돌려주는 제공자. */
class EchoClassroom extends LiteracyClassroom {
  readonly provider = 'echo'
  failure: unknown = undefined
  content: VersionContent | undefined
  published: unknown[] = []
  private echo(name: string, ...args: unknown[]): never {
    if (this.failure !== undefined) throw this.failure
    return { name, args } as never
  }

  async profile() { return this.echo('profile') }
  async listLessons() { return this.echo('listLessons') }
  async createLesson(title: string) { return this.echo('createLesson', title) }
  async publishVersion(lessonId: never, request: never) {
    this.published.push(request)
    return this.echo('publishVersion', lessonId)
  }

  async downloadVersion(versionId: never) {
    if (this.failure !== undefined) throw this.failure
    return { ...this.content!, version: { id: versionId } as never }
  }

  async deploy(request: never) { return this.echo('deploy', request) }
  async updateDeployment(deploymentId: never, update: never) { return this.echo('updateDeployment', deploymentId, update) }
  async inbox() { return this.echo('inbox') }
  async redeemCode(code: string) { return this.echo('redeemCode', code) }
  async addLesson(deploymentId: never) { return this.echo('addLesson', deploymentId) }
  async startSession(request: never) { return this.echo('startSession', request) }
  async sync(sessionId: never, request: never) { return this.echo('sync', sessionId, request) }
  async live(deploymentId: never, query: never) { return this.echo('live', deploymentId, query) }
  async sessionMessages(sessionId: never, query: never) { return this.echo('sessionMessages', sessionId, query) }
  async sendControl(deploymentId: never, request: never) { return this.echo('sendControl', deploymentId, request) }
  async submit(sessionId: never, bundle: never) { return this.echo('submit', sessionId, bundle) }
  async mySubmissions() { return this.echo('mySubmissions') }
  async deploymentSubmissions(deploymentId: never) { return this.echo('deploymentSubmissions', deploymentId) }
  async submission(submissionId: never) { return this.echo('submission', submissionId) }
  async review(submissionId: never, request: never) { return this.echo('review', submissionId, request) }
  async reflection(deploymentId: never) { return this.echo('reflection', deploymentId) }
  async share(request: never) { return this.echo('share', request) }
  async listShares(query: never) { return this.echo('listShares', query) }
  async withdrawShare(shareId: never) { this.echo('withdrawShare', shareId) }
  async importShare(shareId: never) { return this.echo('importShare', shareId) }
}

describe('provider presence', () => {
  it('fails loud without a provider and reads availability', async () => {
    const ctx = new Context()
    expect(() => requireClassroom(ctx)).toThrow(LiteracyClassroomError)
    expect(await readClassroomAvailability(undefined)).toEqual({ kind: 'unavailable' })
    await ctx.plugin(EchoClassroom)
    const echo = requireClassroom(ctx) as EchoClassroom
    expect(await readClassroomAvailability(echo)).toEqual({ kind: 'ready', provider: 'echo', profile: { name: 'profile', args: [] } })
    for (const [code, kind] of [['literacy_disabled', 'disabled'], ['signed_out', 'signed-out'], ['account_changed', 'signed-out'], ['invalid_token', 'signed-out']] as const) {
      echo.failure = new LiteracyClassroomError(code)
      expect(await readClassroomAvailability(echo)).toEqual({ kind, provider: 'echo' })
    }
    echo.failure = new LiteracyClassroomError('network')
    await expect(readClassroomAvailability(echo)).rejects.toThrow(LiteracyClassroomError)
    await ctx.fiber.dispose()
  })
})

describe('lesson folders', () => {
  it('reads a lesson folder, skipping hidden entries and tagging unknown files as blobs', async () => {
    const dir = await temp()
    await mkdir(join(dir, '자료'))
    await mkdir(join(dir, '.git'))
    await writeFile(join(dir, 'lesson.yml'), 'name: x\n')
    await writeFile(join(dir, '자료', 'a.pdf'), new Uint8Array([1]))
    await writeFile(join(dir, 'run.sh'), 'echo')
    await writeFile(join(dir, '.DS_Store'), 'x')
    await writeFile(join(dir, '.git', 'HEAD'), 'x')
    expect((await readVersionFolder(dir)).map(file => [file.path, file.kind, file.kind === 'blob' ? file.contentType : file.content])).toEqual([
      ['lesson.yml', 'text', 'name: x\n'],
      ['run.sh', 'blob', 'application/octet-stream'],
      ['자료/a.pdf', 'blob', 'application/pdf'],
    ])
    expect(lessonFolderPath('/root', 'L1')).toBe('/root/L1')
    for (const bad of ['a/b', '..', '.x']) expect(() => lessonFolderPath('/root', bad)).toThrow(LiteracyClassroomError)
  })

  it('writes a downloaded version beside the old folder and swaps it in', async () => {
    const dir = await temp()
    const target = join(dir, 'L')
    await mkdir(target)
    await writeFile(join(target, 'old.md'), 'old')
    const files: VersionContent['files'] = [
      { path: 'lesson.yml', kind: 'text', bytes: 1, sha256: '', content: 'x' },
      { path: '자료/a.pdf', kind: 'blob', bytes: 1, sha256: '', contentType: 'application/pdf', data: new Uint8Array([7]) },
    ]
    await writeVersionFolder(target, files)
    expect((await readdir(target)).toSorted()).toEqual(['lesson.yml', '자료'])
    expect([...await readFile(join(target, '자료', 'a.pdf'))]).toEqual([7])
    await writeVersionFolder(join(dir, 'empty'), [])
    expect(await readdir(join(dir, 'empty'))).toEqual([])
    await expect(writeVersionFolder(target, [{ ...files[0]!, path: '../escape.md' }])).rejects.toMatchObject({ code: 'invalid_path', path: '../escape.md' })
    await expect(writeVersionFolder(target, [{ ...files[0]!, path: '자료/a.pdf'.normalize('NFD') }])).rejects.toMatchObject({ code: 'invalid_path' })
    await expect(writeVersionFolder(target, [{ ...files[0]!, path: 'a.md' }, { ...files[0]!, path: 'a.md/b.md' }])).rejects.toThrow()
    expect((await readdir(target)).toSorted()).toEqual(['lesson.yml', '자료'])
    expect((await readdir(dir)).filter(name => name.includes('.installing-'))).toEqual([])
  })
})

describe('Remote namespace literacyClassroom', () => {
  async function remote(withProvider: boolean) {
    const root = await temp()
    const ctx = new Context()
    if (withProvider) await ctx.plugin(EchoClassroom)
    await ctx.plugin(LiteracyService, LiteracyService.Config({ moranHome: root, lessonsRoot: FIXTURE_ROOT, studentLessonsRoot: join(root, 'students') }))
    return { ctx, root, remote: ctx.get('literacyClassroomRemote')!, echo: ctx.get('literacyClassroom') as EchoClassroom | undefined }
  }

  it('hands every call to the provider', async () => {
    const { ctx, remote: r } = await remote(true)
    const x = id('x')
    const calls = [
      await r.listLessons(), await r.createLesson('t'), await r.deploy(x), await r.updateDeployment(x, x), await r.inbox(),
      await r.redeemCode('c'), await r.addLesson(x), await r.startSession(x), await r.live(x, x), await r.sessionMessages(x, x),
      await r.sendControl(x, x), await r.mySubmissions(), await r.deploymentSubmissions(x), await r.submission(x),
      await r.review(x, x), await r.reflection(x), await r.share(x), await r.listShares(x), await r.importShare(x),
    ] as unknown[] as { name: string }[]
    expect(calls.map(call => call.name)).toEqual([
      'listLessons', 'createLesson', 'deploy', 'updateDeployment', 'inbox', 'redeemCode', 'addLesson', 'startSession', 'live',
      'sessionMessages', 'sendControl', 'mySubmissions', 'deploymentSubmissions', 'submission', 'review', 'reflection',
      'share', 'listShares', 'importShare',
    ])
    // 원시 submit은 @Remote로 노출하지 않아 학생이 LessonSubmit 무결성 검사를 우회할 수 없다.
    expect('submit' in r).toBe(false)
    await expect(r.withdrawShare(x)).resolves.toBeUndefined()
    expect(await r.status()).toMatchObject({ kind: 'ready', provider: 'echo' })
    await ctx.fiber.dispose()
  })

  it('publishes a lesson folder and installs a version into the chosen root', async () => {
    const { ctx, root, remote: r, echo } = await remote(true)
    expect(await r.publishLessonFolder(id('lesson'), id(L1_ID), { changes: '', summary: id('summary') })).toMatchObject({ name: 'publishVersion' })
    const published = echo!.published[0] as { files: VersionFile[]; summary: unknown }
    expect(published.summary).toBe('summary')
    expect(published.files.map(file => file.path)).toContain('lesson.yml')
    echo!.content = {
      version: id('v'), lessonTitle: 'L',
      files: [{ path: 'lesson.yml', kind: 'text', bytes: 1, sha256: '', content: 'name: L' }],
    }
    expect(await r.installVersion(id('v1'), 'student', id('받은-수업'))).toEqual({ version: { id: 'v1' }, lessonTitle: 'L', folder: '받은-수업', files: 1 })
    expect(await readFile(join(root, 'students', '받은-수업', 'lesson.yml'), 'utf8')).toBe('name: L')
    const teacherRoot = await temp()
    await ctx.fiber.dispose()
    const ctx2 = new Context()
    await ctx2.plugin(EchoClassroom)
    ;(ctx2.get('literacyClassroom') as EchoClassroom).content = echo!.content
    await ctx2.plugin(LiteracyService, LiteracyService.Config({ moranHome: root, lessonsRoot: teacherRoot }))
    await ctx2.get('literacyClassroomRemote')!.installVersion(id('v1'), 'teacher', id('가져온-수업'))
    expect(await readFile(join(teacherRoot, '가져온-수업', 'lesson.yml'), 'utf8')).toBe('name: L')
    await ctx2.fiber.dispose()
  })

  it('turns classroom failures into the literacy/classroom Remote failure and lets other errors through', async () => {
    const { ctx, remote: r, echo } = await remote(true)
    echo!.failure = new LiteracyClassroomError('lesson_locked', { status: 403 })
    const locked = remoteErrorOf(await r.inbox().catch((error: unknown) => error))
    expect(locked).toMatchObject({ code: 'literacy/classroom', details: { code: 'lesson_locked', status: 403, path: null, copy: CLASSROOM_ERROR_COPY.lesson_locked } })
    await expect(r.publishLessonFolder(id('l'), id('../x'), { changes: '', summary: id('s') }))
      .rejects.toMatchObject({ code: 'literacy/classroom', details: { code: 'invalid_path' as ClassroomErrorCode } })
    echo!.failure = new Error('bug')
    await expect(r.status()).rejects.toThrow('bug')
    await ctx.fiber.dispose()
  })

  it('reports a missing provider as unavailable and fails the other calls loud', async () => {
    const { ctx, remote: r } = await remote(false)
    expect(await r.status()).toEqual({ kind: 'unavailable' })
    expect(remoteErrorOf(await r.inbox().catch((error: unknown) => error))).toMatchObject({ details: { code: 'classroom_unavailable' } })
    await ctx.fiber.dispose()
    expect(ctx.get('literacyClassroomRemote')).toBeUndefined()
  })
})
