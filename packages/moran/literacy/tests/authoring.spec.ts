/** 수업 만들기 · 수업 편집 Host(`src/authoring/`): 틀로 만들기, 판에서 저장, 폴더 감시, `check_lesson`, 제작 프리셋과 스킬. */

import { chmod, cp, mkdir, mkdtemp, readdir, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import { HarnessError } from '@deepseek-ai/dsh-error'
import { remoteErrorOf } from '@deepseek-ai/dsh-typert-protocol'
import { describe, expect, it, onTestFinished, vi } from 'vitest'
import type { LessonBundle, LessonId } from '../src/bundle/model.ts'
import { checkLessonFolder, checkLessonTool, LESSON_FOLDER_MISSING, LESSON_PATH_INVALID, renderLessonCheck } from '../src/authoring/check-tool.ts'
import { createLesson, draftLesson, lessonFolderName } from '../src/authoring/create.ts'
import * as authoring from '../src/authoring/index.ts'
import { AUTHORING_PERSONA, AUTHORING_PLUGIN, LESSON_AUTHORING_PRESET, lessonAuthoringPreset } from '../src/authoring/preset.ts'
import type { LiteracyAuthoringRemote } from '../src/authoring/remote.ts'
import { lessonRevision, readLessonDraft, saveLessonDraft } from '../src/authoring/save.ts'
import type { LessonWatchFrame } from '../src/authoring/model.ts'
import { watchLesson } from '../src/authoring/watch.ts'
import LiteracyService from '../src/index.ts'
import { fixtureFiles, FIXTURE_ROOT, L1_ID } from './support.ts'

async function tempDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'literacy-authoring-'))
  onTestFinished(async () => {
    await chmod(dir, 0o700)
    await rm(dir, { recursive: true, force: true })
  })
  return dir
}

async function copyL1(): Promise<string> {
  const root = await tempDir()
  await cp(join(FIXTURE_ROOT, L1_ID), join(root, L1_ID), { recursive: true })
  return root
}

const REQUEST = { name: 'AI 답, 믿어도 될까?', grade: '2학년', subject: '정보', template: 'verify-answer', author: '선생님' } as const

describe('수업 만들기', () => {
  it('수업 이름에서 폴더 이름 한 토막을 만든다', () => {
    expect(lessonFolderName('AI 답, 믿어도 될까?')).toBe('AI-답-믿어도-될까')
    expect(lessonFolderName('  ../a/b  ')).toBe('a-b')
    expect(lessonFolderName('?!.,')).toBe('')
  })

  it('틀의 단계 · 활동 · 영역으로 초안을 만든다', () => {
    const draft = draftLesson(REQUEST, '김하늘')
    expect(draft.manifest).toMatchObject({ name: REQUEST.name, version: '0.1', author: '김하늘', template: 'verify-answer', domains: ['d1', 'd2'], sessions: 1 })
    expect(draft.stages).toEqual(['예측하기', '시도하기', '설명하기', '돌아보기'])
    expect(draft.activities.map(activity => activity.file)).toEqual([
      'activities/01-예측-먼저.md', 'activities/02-질문-다듬기.md', 'activities/03-AI-답-검증.md', 'activities/04-돌아보기.md',
    ])
    expect(draft.scope.tools['web-search']).toBe(false)
    expect(draftLesson({ ...REQUEST, template: 'blank' }, '').manifest.domains).toEqual(['d1'])
    expect(draftLesson({ ...REQUEST, template: 'change-rules' }, '').manifest.domains).toEqual(['d1', 'd4'])
  })

  it('나눈 수업이 필요한 틀과 모르는 틀은 거절한다', () => {
    for (const template of ['remix', 'nope']) {
      let failure: unknown
      try {
        draftLesson({ ...REQUEST, template: template as 'remix' }, '')
      } catch (error) {
        failure = error
      }
      expect(remoteErrorOf(failure)).toMatchObject({ code: 'literacy/template-unavailable', details: { template } })
    }
  })

  it('수업 루트에 수업 폴더를 쓰고, 그 폴더는 경고 하나(빈 지침)만 남는다', async () => {
    const root = join(await tempDir(), 'lesson-plugins')
    const created = await createLesson(root, REQUEST, '김하늘')
    expect(created).toEqual({ id: 'AI-답-믿어도-될까', path: join(root, 'AI-답-믿어도-될까') })
    const draft = await readLessonDraft(root, created.id)
    expect(draft.detail.summary.status).toBe('warnings')
    expect(draft.detail.diagnostics.map(item => item.code)).toEqual(['agents-empty'])
    expect((await readdir(join(created.path, 'activities'))).length).toBe(4)
  })

  it('빈 이름 · 있는 폴더 · 쓸 수 없는 루트를 알린다', async () => {
    const root = await tempDir()
    await expect(createLesson(root, REQUEST, ' ')).rejects.toSatisfy(error => remoteErrorOf(error)?.code === 'literacy/lesson-author-missing')
    await expect(createLesson(root, { ...REQUEST, name: '?' }, 'a')).rejects.toSatisfy(error => remoteErrorOf(error)?.code === 'literacy/lesson-name-invalid')
    await createLesson(root, REQUEST, 'a')
    await expect(createLesson(root, REQUEST, 'a')).rejects.toSatisfy(error => remoteErrorOf(error)?.code === 'literacy/lesson-exists')
    await chmod(root, 0o500)
    await expect(createLesson(root, { ...REQUEST, name: '다른 수업' }, 'a')).rejects.toMatchObject({ code: 'EACCES' })
  })
})

describe('판에서 저장', () => {
  it('판(revision)은 글 파일에서만 정해진다', async () => {
    const files = await fixtureFiles()
    expect(lessonRevision(files)).toBe(lessonRevision({ texts: new Map([...files.texts].reverse()), others: [] }))
    expect(lessonRevision(files)).not.toBe(lessonRevision({ texts: new Map([['lesson.yml', '']]), others: [] }))
  })

  it('고친 묶음을 쓰고, 활동 순서를 바꾸면 파일 이름도 바꾸고 옛 파일을 지운다', async () => {
    const root = await copyL1()
    const before = await readLessonDraft(root, L1_ID)
    const bundle = before.detail.bundle as LessonBundle
    const [first, second, ...rest] = bundle.activities
    const changed: LessonBundle = {
      ...bundle,
      agents: { ...bundle.agents, rules: [...bundle.agents.rules, '같은 답을 세 번째 요구하면 교과서 쪽수부터 알려 준다.'] },
      activities: [second, first, ...rest].map(activity => ({ ...activity!, file: 'ignored' })),
    }
    const after = await saveLessonDraft(root, L1_ID, changed, before.revision)
    expect(after.revision).not.toBe(before.revision)
    expect(after.detail.bundle?.agents.rules).toHaveLength(5)
    expect((await readdir(join(root, L1_ID, 'activities'))).sort()).toEqual(['01-질문-다듬기.md', '02-예측-먼저.md', '03-AI-답-검증.md', '04-돌아보기.md'])
    expect(await readFile(join(root, L1_ID, 'AGENTS.md'), 'utf8')).toContain('5. 같은 답을')
  })

  it('판이 낡았으면 쓰지 않는다', async () => {
    const root = await copyL1()
    const before = await readLessonDraft(root, L1_ID)
    await expect(saveLessonDraft(root, L1_ID, before.detail.bundle as LessonBundle, 'old')).rejects.toSatisfy(error => remoteErrorOf(error)?.code === 'literacy/lesson-changed')
  })

  it('오류 진단이 생기거나 쓸 수 없는 값이면 쓰지 않는다', async () => {
    const root = await copyL1()
    const before = await readLessonDraft(root, L1_ID)
    const bundle = before.detail.bundle as LessonBundle
    const badStage = { ...bundle, activities: bundle.activities.map(activity => ({ ...activity, stage: '없는 단계' })) }
    let failure: unknown
    try {
      await saveLessonDraft(root, L1_ID, badStage, before.revision)
    } catch (error) {
      failure = error
    }
    expect(remoteErrorOf(failure)).toMatchObject({ code: 'literacy/lesson-invalid' })
    expect((remoteErrorOf(failure)?.details as { diagnostics: { code: string }[] }).diagnostics[0]?.code).toBe('activity-stage-unknown')
    const { scope: _scope, ...broken } = bundle
    await expect(saveLessonDraft(root, L1_ID, broken as LessonBundle, before.revision)).rejects.toSatisfy(error => (
      remoteErrorOf(error)?.code === 'literacy/lesson-invalid' && (remoteErrorOf(error)?.details as { diagnostics: unknown[] }).diagnostics.length === 0
    ))
    expect((await readLessonDraft(root, L1_ID)).revision).toBe(before.revision)
  })
})

describe('수업 폴더 감시', () => {
  it('ready 뒤에 수업 파일 변경을 알리고 점 파일은 건너뛴다', async () => {
    const root = await copyL1()
    const abort = new AbortController()
    const frames: LessonWatchFrame[] = []
    const iterator = watchLesson(root, L1_ID, abort.signal)[Symbol.asyncIterator]()
    frames.push((await iterator.next()).value as LessonWatchFrame)
    // FSEvents는 감시를 연 직후의 변경을 늦게 붙잡을 수 있어, 알림이 올 때까지 같은 파일을 거듭 쓴다.
    let writes = 0
    const write = async (): Promise<void> => {
      writes += 1
      await writeFile(join(root, L1_ID, '.hidden'), String(writes))
      await writeFile(join(root, L1_ID, 'activities', '01-예측-먼저.md'), `changed ${String(writes)}`)
    }
    await write()
    const timer = setInterval(() => { void write() }, 200)
    let step = await iterator.next()
    while (step.done !== true && (step.value as LessonWatchFrame & { file?: string }).file !== 'activities/01-예측-먼저.md') step = await iterator.next()
    clearInterval(timer)
    frames.push(step.value as LessonWatchFrame)
    abort.abort()
    expect((await iterator.next()).done).toBe(true)
    expect(frames).toEqual([{ kind: 'ready' }, { kind: 'changed', file: 'activities/01-예측-먼저.md' }])
  })

  it('없는 폴더는 lesson-not-found', async () => {
    const iterator = watchLesson(await tempDir(), 'nothing', new AbortController().signal)[Symbol.asyncIterator]()
    expect((await iterator.next()).value).toEqual({ kind: 'ready' })
    await expect(iterator.next()).rejects.toSatisfy(error => remoteErrorOf(error)?.code === 'literacy/lesson-not-found')
  })
})

describe('check_lesson', () => {
  it('고정물 수업은 문제가 없다', async () => {
    const value = await checkLessonFolder(join(FIXTURE_ROOT, L1_ID))
    expect(value).toEqual({ status: 'ready', errors: 0, warnings: 0, diagnostics: [] })
    expect(renderLessonCheck(value)).toBe('Lesson check passed: no problems.')
  })

  it('진단을 위치와 함께 모델 글로 쓴다', async () => {
    const root = await copyL1()
    await rm(join(root, L1_ID, 'rubric.md'))
    await writeFile(join(root, L1_ID, 'AGENTS.md'), '# 제목\n')
    const value = await checkLessonFolder(join(root, L1_ID))
    expect(value.status).toBe('invalid')
    const extra = { severity: 'warning', code: 'x', file: 'scope.yml', field: 'model', line: 3, message: 'm' } as const
    expect(renderLessonCheck({ ...value, diagnostics: [...value.diagnostics, extra] }).split('\n')).toEqual([
      'Lesson check: 1 error(s), 1 warning(s).',
      '- warning agents-empty at AGENTS.md: no numbered guideline lines',
      '- error file-missing at rubric.md: rubric.md is missing',
      '- warning x at scope.yml:3 (model): m',
    ])
    expect(renderLessonCheck({ status: 'warnings', errors: 0, warnings: 1, diagnostics: [] })).toBe('Lesson check: 0 error(s), 1 warning(s).')
  })

  it('상대 경로 · 없는 폴더 · 읽을 수 없는 폴더를 가른다', async () => {
    await expect(checkLessonFolder('lesson')).rejects.toSatisfy(error => error instanceof HarnessError && error.code === LESSON_PATH_INVALID)
    const root = await tempDir()
    await expect(checkLessonFolder(join(root, 'none'))).rejects.toSatisfy(error => error instanceof HarnessError && error.code === LESSON_FOLDER_MISSING)
    await writeFile(join(root, 'file'), '')
    await expect(checkLessonFolder(join(root, 'file'))).rejects.toSatisfy(error => error instanceof HarnessError && error.code === LESSON_FOLDER_MISSING)
    await mkdir(join(root, 'locked'), { mode: 0o000 })
    await expect(checkLessonFolder(join(root, 'locked'))).rejects.toMatchObject({ code: 'EACCES' })
    await chmod(join(root, 'locked'), 0o700)
  })

  it('경고만 남으면 warnings이고 도구 값에 진단을 담는다', async () => {
    const root = await copyL1()
    await writeFile(join(root, L1_ID, 'AGENTS.md'), '# 제목\n')
    const value = await checkLessonTool.execute({ path: join(root, L1_ID) }, {} as never)
    expect(value).toMatchObject({ status: 'warnings', errors: 0, warnings: 1, diagnostics: [{ code: 'agents-empty', file: 'AGENTS.md' }] })
  })

  it('도구 정의: 실행 값 · 모델 글 · 카드 요약 · 카드', async () => {
    const path = join(FIXTURE_ROOT, L1_ID)
    expect(checkLessonTool.name).toBe('check_lesson')
    const value = await checkLessonTool.execute({ path }, {} as never)
    expect(value).toEqual({ status: 'ready', errors: 0, warnings: 0, diagnostics: [] })
    expect(checkLessonTool.output.render({ path }, value as never)).toEqual([{ type: 'text', text: 'Lesson check passed: no problems.' }])
    expect(checkLessonTool.output.presentationMeta?.({ path }, value as never)).toEqual({ status: 'ready', errors: 0, warnings: 0 })
    expect(checkLessonTool.presentCall?.({ path })).toEqual({ card: 'generic', title: 'Check lesson files', kind: 'read', locations: [{ path }] })
    expect(checkLessonTool.presentResult?.({ path }, { content: [], isError: false })).toEqual({ card: 'generic', title: 'Checked lesson files' })
    expect(checkLessonTool.presentResult?.({ path }, { content: [], isError: true })).toEqual({ card: 'generic', title: 'Lesson check failed' })
  })
})

describe('수업 제작 프리셋과 스킬', () => {
  it('프리셋은 파일 도구 · 스킬 · check_lesson만 두고 명령 · 웹 · 위임 · 작업 폴더 지침 행을 두지 않는다', () => {
    const preset = lessonAuthoringPreset(AUTHORING_PLUGIN)
    expect(preset.id).toBe(LESSON_AUTHORING_PRESET)
    expect(preset.hidden).toBe(true)
    const names = preset.plugins.map(row => row.name)
    expect(names).toContain(AUTHORING_PLUGIN)
    for (const banned of ['@deepseek-ai/dsh-tool-bash', '@deepseek-ai/dsh-tool-web', '@deepseek-ai/dsh-tool-subagent', '@deepseek-ai/dsh-agent-instructions']) expect(names).not.toContain(banned)
    expect(AUTHORING_PERSONA).toContain('scope.yml')
    expect(AUTHORING_PERSONA).toContain('check_lesson')
  })

  it('스킬 폴더를 정하고 SKILL.md를 나눈다', () => {
    expect(authoring.resolveSkillRoot({})).toMatch(/[\\/]literacy[\\/]assets[\\/]skills[\\/]?$/u)
    expect(authoring.resolveSkillRoot({ skillRoot: '/skills' })).toBe('/skills')
    expect(() => authoring.resolveSkillRoot({ skillRoot: 'skills' })).toThrow(TypeError)
    expect(authoring.parseSkillFile('---\ndescription: d\n---\n\n# Body\n', 'p')).toEqual({ description: 'd', content: '# Body' })
    expect(() => authoring.parseSkillFile('# Body', 'p')).toThrow('p needs frontmatter')
    expect(() => authoring.parseSkillFile('---\nname: x\n---\n', 'p')).toThrow('p needs frontmatter')
  })

  it('플러그인은 스킬 lesson-bundle과 도구를 그 층에 등록한다', async () => {
    const skills = { register: vi.fn(() => () => undefined) }
    const tools = { register: vi.fn((_tool: { name: string }) => () => undefined) }
    const ctx = new Context()
    ctx.provide('skills', skills)
    ctx.provide('tools', tools)
    await authoring.apply(ctx, authoring.Config({}))
    expect(skills.register).toHaveBeenCalledWith(expect.objectContaining({
      name: 'lesson-bundle', source: 'bundled', invocation: { modelInvocable: true, userInvocable: false },
      description: expect.stringContaining('lesson file format') as string,
      content: expect.stringContaining('## scope.yml') as string,
    }))
    expect(tools.register.mock.calls.map(([tool]) => tool.name)).toEqual(['check_lesson', 'review_lesson'])
    expect(authoring.name).toBe('literacy-authoring')
    expect(authoring.inject).toEqual(['tools', 'skills'])
  })

  it('저작 플러그인의 tools.guard는 수업 폴더 밖 write/edit를 차단하고 check_lesson은 루트 밖 경로를 거절한다', async () => {
    const lessonRoot = await copyL1()
    const lessonDir = join(lessonRoot, L1_ID)
    const outsideDir = await tempDir()
    type AuthoringGuard = (exec: {
      name: string
      arguments?: unknown
      agent?: { ctx: Context; session: { header: { cwd?: string } } }
    }) => string | undefined
    const guards: AuthoringGuard[] = []
    const ctx = new Context()
    ctx.provide('skills', { register: vi.fn(() => () => undefined) })
    ctx.provide('tools', {
      register: vi.fn(() => () => undefined),
      guard: vi.fn((fn: AuthoringGuard) => {
        guards.push(fn)
        return () => undefined
      }),
    })
    await authoring.apply(ctx, authoring.Config({}))
    expect(guards).toHaveLength(1)
    const guard = guards[0]!
    const fakeAgent = { ctx, session: { header: { cwd: lessonDir } } }
    expect(guard({ name: 'write', arguments: { file_path: join(lessonDir, 'AGENTS.md') }, agent: fakeAgent })).toBeUndefined()
    expect(guard({ name: 'write', arguments: { file_path: join(outsideDir, 'evil.md') }, agent: fakeAgent })).toMatch(/inside the lesson folder/)
    expect(guard({ name: 'edit', arguments: { file_path: join(outsideDir, 'evil.md') }, agent: fakeAgent })).toMatch(/inside the lesson folder/)
    expect(guard({ name: 'read', arguments: { file_path: join(outsideDir, 'any.md') }, agent: fakeAgent })).toBeUndefined()

    await expect(checkLessonTool.execute(
      { path: outsideDir },
      { agent: fakeAgent } as never,
    )).rejects.toSatisfy(error => error instanceof HarnessError && error.code === LESSON_PATH_INVALID)
  })
})

describe('Remote literacyAuthoring', () => {
  async function mount(role: 'teacher' | 'student'): Promise<{ ctx: Context; root: string; remote: LiteracyAuthoringRemote; register: ReturnType<typeof vi.fn> }> {
    const root = await tempDir()
    const ctx = new Context()
    onTestFinished(async () => { await ctx.fiber.dispose() })
    const unregister = vi.fn(async () => undefined)
    const register = vi.fn(async () => unregister)
    ctx.provide('agentPresets', { register })
    await ctx.plugin(LiteracyService, LiteracyService.Config({ lessonsRoot: root, moranHome: root, roleOverride: role }))
    await vi.waitFor(() => { expect(ctx.get('literacyAuthoring')).toBeDefined() })
    return { ctx, root, remote: ctx.get('literacyAuthoring') as LiteracyAuthoringRemote, register }
  }

  it('선생님은 만들고 · 읽고 · 쓰고 · 감시하고, 제작 프리셋이 등록된다', async () => {
    const { root, remote, register } = await mount('teacher')
    await vi.waitFor(() => { expect(register).toHaveBeenCalledWith(lessonAuthoringPreset(AUTHORING_PLUGIN)) })
    const created = await remote.createLesson(REQUEST)
    expect(created.path).toBe(join(await realpath(root), created.id))
    const draft = await remote.readDraft(created.id)
    const saved = await remote.saveDraft(created.id, { ...draft.detail.bundle!, agents: { title: '지침', rules: ['답을 바로 주지 않는다.'] } }, draft.revision)
    expect(saved.detail.diagnostics).toEqual([])
    const abort = new AbortController()
    const iterator = remote.watchDraft(created.id, abort.signal)[Symbol.asyncIterator]()
    expect((await iterator.next()).value).toEqual({ kind: 'ready' })
    abort.abort()
    expect((await iterator.next()).done).toBe(true)
    // 세션 컨트롤러가 없는 실행은 수업 제작 대화를 열 수 없다(실물 조립은 authoring-session.spec.ts).
    await expect(remote.openAuthoringSession(created.id)).rejects.toSatisfy(error => remoteErrorOf(error)?.code === 'literacy/authoring-unavailable')
  })

  it('역할을 덮지 않은 실행도 Remote를 올린다', async () => {
    const ctx = new Context()
    onTestFinished(async () => { await ctx.fiber.dispose() })
    const root = await tempDir()
    await ctx.plugin(LiteracyService, LiteracyService.Config({ lessonsRoot: root, moranHome: root }))
    await vi.waitFor(() => { expect(ctx.get('literacyAuthoring')).toBeDefined() })
    const created = await (ctx.get('literacyAuthoring') as LiteracyAuthoringRemote).createLesson(REQUEST)
    expect(created.path).toBe(join(await realpath(root), created.id))
  })

  it('학생 계정은 거절한다', async () => {
    const { remote } = await mount('student')
    const id = 'x' as LessonId
    for (const call of [
      () => remote.createLesson(REQUEST),
      () => remote.readDraft(id),
      () => remote.openAuthoringSession(id),
      () => remote.saveDraft(id, {} as LessonBundle, ''),
      () => remote.watchDraft(id, new AbortController().signal)[Symbol.asyncIterator]().next(),
    ]) {
      await expect(call()).rejects.toSatisfy(error => remoteErrorOf(error)?.code === 'literacy/teacher-only')
    }
  })

  it('계정 이름을 만든이로 쓰고, 이름이 없으면 요청의 만든이를 쓴다', async () => {
    const { root, remote } = await mount('teacher')
    await writeFile(join(root, 'credentials.json'), JSON.stringify({ version: 1, token: 't', role: 'teacher', name: '김하늘' }))
    const named = await remote.createLesson({ ...REQUEST, name: '하나' })
    expect((await remote.readDraft(named.id)).detail.bundle?.manifest.author).toBe('김하늘')
    await rm(join(root, 'credentials.json'))
    const unnamed = await remote.createLesson({ ...REQUEST, name: '둘' })
    expect((await remote.readDraft(unnamed.id)).detail.summary.author).toBe('선생님')
  })
})
