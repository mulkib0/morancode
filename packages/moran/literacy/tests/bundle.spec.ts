/** 수업 파일 형식: 시안 L1 · L2 고정물 읽기, 진단의 위치와 이유, 다시 쓰기. */

import { mkdtemp, mkdir, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, onTestFinished } from 'vitest'
import { ACTIVITY_KIND_IDS, ACTIVITY_KINDS, activityKindInfo, LESSON_TEMPLATES } from '../src/bundle/catalog.ts'
import type { LessonDiagnostic } from '../src/bundle/model.ts'
import { parseLesson } from '../src/bundle/parse.ts'
import { readLessonFiles } from '../src/bundle/read.ts'
import { activityFileName, serializeLesson } from '../src/bundle/serialize.ts'
import { fixtureFiles, L2_ID, withTexts } from './support.ts'

/** 진단을 견주기 쉬운 꼴로 줄인다. */
function brief(diagnostics: readonly LessonDiagnostic[]): string[] {
  return diagnostics.map(item => `${item.severity} ${item.code} ${item.file}${item.field === undefined ? '' : `#${item.field}`}${item.line === undefined ? '' : `:${String(item.line)}`}`)
}

describe('catalog', () => {
  it('lists nine activity kinds and five templates whose activities exist in the catalog', () => {
    expect(ACTIVITY_KIND_IDS).toHaveLength(9)
    expect(ACTIVITY_KINDS.map(info => info.domain)).toEqual(['d1', 'd2', 'd1', 'd1', 'd3', 'd3', 'd3', 'd4', 'd1'])
    expect(LESSON_TEMPLATES.map(template => template.id)).toEqual(['blank', 'verify-answer', 'delegate', 'change-rules', 'remix'])
    for (const template of LESSON_TEMPLATES) {
      for (const activity of template.activities) expect(template.stages).toContain(activity.stage)
    }
    expect(activityKindInfo('change-rules')).toMatchObject({ domain: 'd4', name: '규칙 바꿔 보기' })
  })
})

describe('parseLesson on the design lessons', () => {
  it('reads the L1 lesson with no diagnostics', async () => {
    const result = parseLesson(await fixtureFiles())
    expect(result.diagnostics).toEqual([])
    const bundle = result.bundle
    expect(bundle?.manifest).toEqual({
      name: 'AI 답, 믿어도 될까?', grade: '2학년', subject: '정보', sessions: 2, parts: ['예측과 검증'], minutes: 90, domains: ['d1', 'd2'],
      version: '1.0', author: '김하늘 선생님', template: 'verify-answer',
    })
    expect(bundle?.agents.rules).toHaveLength(4)
    expect(bundle?.agents.title).toBe('지침 · AI 답, 믿어도 될까?')
    expect(bundle?.stages).toEqual(['예측하기', '시도하기', '설명하기', '돌아보기'])
    expect(bundle?.activities.map(activity => [activity.order, activity.kind, activity.stage])).toEqual([
      [1, 'predict-first', '예측하기'], [2, 'refine-question', '시도하기'], [3, 'verify-answer', '설명하기'], [4, 'reflect', '돌아보기'],
    ])
    expect(bundle?.activities[0]?.card).toContain('AI에게 묻기 전에 내 생각을 써 보세요.')
    expect(bundle?.activities[0]?.prompt).toContain('예측을 남기기 전에는 답하지 않는다.')
    expect(bundle?.scope).toEqual({
      permission: 'workspace-write',
      tools: { 'read-files': true, 'write-files': true, 'preview': true, 'web-search': false, 'run-commands': false },
      model: 'deep', holdAnswers: true, teacherView: 'conversation',
      alerts: { repeatedAnswer: 3, idleMinutes: 10, helpRequest: true },
    })
    expect(bundle?.rubric.map(row => [row.domain, row.fromRecord])).toEqual([['d1', true], ['d2', false], ['d1', true], ['d1', false]])
    expect(bundle?.rubric[1]?.levels).toEqual(['그대로 물음', '조건 하나 더함', '근거 조건을 더하고 차이를 설명'])
    expect(bundle?.tests).toHaveLength(3)
    expect(bundle?.materials).toEqual(['자료/활동지.md'])
    expect(bundle?.tools).toEqual([])
  })

  it('reads the L2 lesson with its tool, an off alert, and no tests file', async () => {
    const result = parseLesson(await fixtureFiles(L2_ID))
    expect(result.diagnostics).toEqual([])
    expect(result.bundle?.manifest.minutes).toBeUndefined()
    expect(result.bundle?.scope.alerts.repeatedAnswer).toBeNull()
    expect(result.bundle?.tests).toEqual([])
    expect(result.bundle?.tools).toEqual(['도구/평균-계산기.html'])
    expect(result.bundle?.materials).toEqual(['자료/평균-설명.md'])
  })

  it('round-trips both lessons through serializeLesson byte for byte', async () => {
    for (const id of [undefined, L2_ID]) {
      const files = await fixtureFiles(id)
      const bundle = parseLesson(files).bundle
      if (bundle === undefined) throw new Error('fixture did not parse')
      const written = serializeLesson(bundle)
      for (const [path, text] of written) expect(text, path).toBe(files.texts.get(path))
      expect([...written.keys()].sort()).toEqual([...files.texts.keys()].sort())
    }
  })
})

describe('parseLesson diagnostics', () => {
  it('reports every missing required file and gives no bundle', () => {
    const result = parseLesson({ texts: new Map(), others: [] })
    expect(result.bundle).toBeUndefined()
    expect(brief(result.diagnostics)).toEqual([
      'error file-missing AGENTS.md',
      'error file-missing lesson.yml',
      'error field-missing lesson.yml#name:1', 'error field-missing lesson.yml#grade:1', 'error field-missing lesson.yml#subject:1',
      'error field-missing lesson.yml#sessions:1', 'error field-missing lesson.yml#domains:1', 'error field-missing lesson.yml#version:1',
      'error field-missing lesson.yml#author:1', 'error field-missing lesson.yml#template:1',
      'error file-missing rubric.md',
      'error file-missing scope.yml',
      'error field-missing scope.yml#permission:1', 'error field-missing scope.yml#model:1', 'error field-missing scope.yml#holdAnswers:1',
      'error field-missing scope.yml#teacherView:1',
      'error file-missing stages.yml',
    ])
  })

  it('locates YAML syntax errors and non-mapping documents', async () => {
    const files = withTexts(await fixtureFiles(), {
      'lesson.yml': 'name: [unclosed\n',
      'stages.yml': '- 예측하기\n',
      'scope.yml': 'permission: "x\n',
      'tests.yml': 'tests: [\n',
    })
    const codes = brief(parseLesson(files).diagnostics)
    expect(codes).toContain('error yaml-invalid lesson.yml:2')
    expect(codes).toContain('error yaml-invalid stages.yml:1')
    expect(codes.some(code => code.startsWith('error yaml-invalid scope.yml'))).toBe(true)
    expect(codes.some(code => code.startsWith('error yaml-invalid tests.yml'))).toBe(true)
  })

  it('checks lesson.yml fields with the line of each bad field', async () => {
    const files = withTexts(await fixtureFiles(), {
      'lesson.yml': [
        'name: ""', 'grade: 2', 'subject: 정보', 'sessions: 0', 'minutes: 1.5', 'domains: [d1, d9, d1]', 'version: v1',
        'author: 김하늘 선생님', 'template: other', 'extra: 1', 'remixedFrom: 박서진 선생님', 'standards: "[9정04-01]"',
      ].join('\n'),
    })
    expect(brief(parseLesson(files).diagnostics)).toEqual([
      'error field-invalid lesson.yml#name:1', 'error field-invalid lesson.yml#sessions:4', 'error field-invalid lesson.yml#minutes:5',
      'error field-invalid lesson.yml#domains[1]:6', 'error field-invalid lesson.yml#version:7', 'error field-invalid lesson.yml#template:9',
      'warning field-unknown lesson.yml#extra:10',
    ])
  })

  it('keeps remix and standards fields and reads a numeric grade as text', async () => {
    const files = withTexts(await fixtureFiles(), {
      'lesson.yml': 'name: 추천은 나를 어떻게 볼까\ngrade: 2\nsubject: 사회\nsessions: 1\ndomains: [d1]\nversion: "1.2"\nauthor: 김하늘 선생님\ntemplate: remix\nremixedFrom: 박서진 선생님\nstandards: 성취기준\n',
    })
    const result = parseLesson(files)
    expect(result.bundle?.manifest).toMatchObject({ grade: '2', remixedFrom: '박서진 선생님', standards: '성취기준', template: 'remix' })
    expect(brief(result.diagnostics)).toContain('warning activity-domain-outside-lesson activities/02-질문-다듬기.md#domains')
  })

  it('rejects an empty or non-list domain field', async () => {
    const empty = brief(parseLesson(withTexts(await fixtureFiles(), { 'lesson.yml': (await fixtureFiles()).texts.get('lesson.yml')?.replace(/domains:\n {2}- d1\n {2}- d2/, 'domains: []') })).diagnostics)
    expect(empty).toContain('error field-invalid lesson.yml#domains:8')
    const unknownOnly = brief(parseLesson(withTexts(await fixtureFiles(), { 'lesson.yml': 'name: a\ngrade: b\nsubject: c\nsessions: 1\ndomains: [d7]\nversion: "1.0"\nauthor: d\ntemplate: blank\n' })).diagnostics)
    expect(unknownOnly).toContain('error field-invalid lesson.yml#domains[0]:5')
  })

  it('reads parts as period names and flags a name past the last period where it stands', async () => {
    const manifest = (parts: string) => 'name: a\ngrade: b\nsubject: c\nsessions: 2\n' + parts + 'domains: [d1]\nversion: "1.0"\nauthor: d\ntemplate: blank\n'
    const read = async (parts: string) => parseLesson(withTexts(await fixtureFiles(), { 'lesson.yml': manifest(parts) }))
    expect((await read('')).bundle?.manifest.parts).toBeUndefined()
    expect((await read('parts: []\n')).bundle?.manifest.parts).toBeUndefined()
    expect((await read('parts: [하나, 둘]\n')).bundle?.manifest.parts).toEqual(['하나', '둘'])
    expect(brief((await read('parts: [하나, 둘, 셋]\n')).diagnostics)).toContain('error field-invalid lesson.yml#parts[2]:5')
    expect(brief((await read('parts: ["", 둘]\n')).diagnostics)).toContain('error field-invalid lesson.yml#parts[0]:5')
    expect(brief((await read('parts: 하나\n')).diagnostics)).toContain('error field-invalid lesson.yml#parts:5')
    const noSessions = parseLesson(withTexts(await fixtureFiles(), { 'lesson.yml': manifest('parts: [하나, 둘, 셋]\n').replace('sessions: 2\n', '') }))
    expect(brief(noSessions.diagnostics)).toEqual(['error field-missing lesson.yml#sessions:1'])
  })

  it('warns about an empty AGENTS.md and reads one without a title', async () => {
    const files = await fixtureFiles()
    expect(brief(parseLesson(withTexts(files, { 'AGENTS.md': '# 지침\n\n아무 번호 없음\n' })).diagnostics)).toEqual(['warning agents-empty AGENTS.md'])
    const untitled = parseLesson(withTexts(files, { 'AGENTS.md': '1. 한 줄\n' }))
    expect(untitled.bundle?.agents).toEqual({ rules: ['한 줄'] })
  })

  it('checks stages for duplicates, bad entries, and unused names', async () => {
    const files = withTexts(await fixtureFiles(), { 'stages.yml': 'stages:\n  - 예측하기\n  - 예측하기\n  - 3\n  - ""\n  - 시도하기\n  - 설명하기\n  - 돌아보기\nnote: x\n' })
    expect(brief(parseLesson(files).diagnostics)).toEqual([
      'warning stage-unused stages.yml', 'error stage-duplicate stages.yml#stages[1]:3', 'error field-invalid stages.yml#stages[3]:5',
      'warning field-unknown stages.yml#note:9',
    ])
    expect(brief(parseLesson(withTexts(await fixtureFiles(), { 'stages.yml': 'stages: 예측하기\n' })).diagnostics)).toContain('error field-invalid stages.yml#stages:1')
    expect(brief(parseLesson(withTexts(await fixtureFiles(), { 'stages.yml': '' })).diagnostics)).toContain('error activity-stage-unknown activities/01-예측-먼저.md#stage')
  })

  it('checks activity file names, frontmatter, fields, sections, numbers, and stages', async () => {
    const files = withTexts(await fixtureFiles(), {
      'activities/notes.md': 'ignored',
      'activities/05-빈.md': 'no frontmatter',
      'activities/06-깨짐.md': '---\nname: [\n---\n',
      'activities/07-목록.md': '---\n- a\n---\n',
      'activities/08-종류.md': '---\nname: 다른 활동\ndescription: d\nkind: dance\ndomains: [d1]\nstage: 예측하기\nextra: 1\n---\n## 안내\n\n카드\n',
      'activities/01-겹침.md': '---\nname: 겹침\ndescription: d\nkind: reflect\ndomains: [d1]\nstage: 없는 단계\n---\n## 안내\n\n카드\n\n## AI에게\n\n말\n',
      'activities/09-단계.md': '---\nname: 단계\ndescription: d\nkind: reflect\ndomains: [d4]\nstage: 없는 단계\n---\n머리 글\n## 안내\n카드\n## AI에게\n말\n',
    })
    expect(brief(parseLesson(files).diagnostics)).toEqual([
      'error activity-stage-unknown activities/01-겹침.md#stage',
      'error activity-order-duplicate activities/01-예측-먼저.md',
      'error frontmatter-missing activities/05-빈.md:1',
      'error yaml-invalid activities/06-깨짐.md:2',
      'error yaml-invalid activities/07-목록.md:2',
      'error field-invalid activities/08-종류.md#kind:4',
      'warning field-unknown activities/08-종류.md#extra:7',
      'warning activity-section-missing activities/08-종류.md:9',
      'error activity-stage-unknown activities/09-단계.md#stage',
      'warning activity-domain-outside-lesson activities/09-단계.md#domains',
      'warning activity-file-name activities/notes.md',
      'warning stage-unused stages.yml',
    ])
  })

  it('reads activity sections and tolerates a missing section', async () => {
    const files = withTexts(await fixtureFiles(), {
      'activities/03-AI-답-검증.md': '---\nname: AI 답 검증\ndescription: d\nkind: verify-answer\ndomains: [d1]\nstage: 설명하기\n---\n## 안내\n카드만\n',
      'activities/04-돌아보기.md': '---\nname: 돌아보기\ndescription: d\nkind: reflect\ndomains: [d1]\nstage: 돌아보기\n---\n## AI에게\n말만\n',
    })
    const result = parseLesson(files)
    expect(brief(result.diagnostics)).toEqual(['warning activity-section-missing activities/03-AI-답-검증.md:8', 'warning activity-section-missing activities/04-돌아보기.md:8'])
    expect(result.bundle?.activities[2]).toMatchObject({ card: '카드만', prompt: '' })
    expect(result.bundle?.activities[3]).toMatchObject({ card: '', prompt: '말만' })
  })

  it('checks scope.yml tools, alerts, and the risk alert that cannot be turned off', async () => {
    const files = withTexts(await fixtureFiles(), {
      'scope.yml': [
        'permission: danger-full-access', 'tools:', '  read-files: yes', '  teleport: true', 'model: deep', 'holdAnswers: "true"',
        'teacherView: everything', 'alerts:', '  risk: false', '  repeatedAnswer: 0', '  idleMinutes: null', '  helpRequest: 1',
        '  sound: true', 'other: 1',
      ].join('\n'),
    })
    expect(brief(parseLesson(files).diagnostics)).toEqual([
      'error field-invalid scope.yml#permission:1', 'error field-invalid scope.yml#tools.read-files:3', 'warning field-unknown scope.yml#tools.teleport:4',
      'error field-invalid scope.yml#holdAnswers:6', 'error field-invalid scope.yml#teacherView:7', 'error risk-alert-disabled scope.yml#alerts.risk:9',
      'error field-invalid scope.yml#alerts.repeatedAnswer:10', 'error field-invalid scope.yml#alerts.helpRequest:12',
      'warning field-unknown scope.yml#alerts.sound:13', 'warning field-unknown scope.yml#other:14',
    ])
  })

  it('reads missing tools and alerts as off, and rejects non-mapping tools and alerts', async () => {
    const minimal = parseLesson(withTexts(await fixtureFiles(), { 'scope.yml': 'permission: read-only\nmodel: basic\nholdAnswers: false\nteacherView: submissions\n' }))
    expect(minimal.bundle?.scope).toEqual({
      permission: 'read-only',
      tools: { 'read-files': false, 'write-files': false, 'preview': false, 'web-search': false, 'run-commands': false },
      model: 'basic', holdAnswers: false, teacherView: 'submissions',
      alerts: { repeatedAnswer: null, idleMinutes: null, helpRequest: false },
    })
    const lists = parseLesson(withTexts(await fixtureFiles(), { 'scope.yml': 'permission: read-only\nmodel: basic\nholdAnswers: false\nteacherView: milestones\ntools: [a]\nalerts: 3\n' }))
    expect(brief(lists.diagnostics)).toEqual(['error field-invalid scope.yml#tools:5', 'error field-invalid scope.yml#alerts:6'])
  })

  it('checks rubric.md rows with their lines', async () => {
    const files = withTexts(await fixtureFiles(), {
      'rubric.md': [
        '# 평가', '| 기준 | 영역 | 기초 | 중간 | 심화 | 기록 |', '|---|---|---|---|---|---|', '| 둘 | d1 |', '|  | d1 | a | b | c | 예 |',
        '| 기준 | d8 | a | b | c | 예 |', '| 기준 | d1 | a | b | c | 아마 |', '| 기준 | d2 | a | b | c | YES |', '| 기준 | d3 | a | b | c |  |',
      ].join('\n'),
    })
    const result = parseLesson(files)
    expect(brief(result.diagnostics)).toEqual([
      'error rubric-row-invalid rubric.md:4', 'error rubric-row-invalid rubric.md:5', 'error rubric-row-invalid rubric.md:6', 'error rubric-row-invalid rubric.md:7',
    ])
    expect(brief(parseLesson(withTexts(await fixtureFiles(), { 'rubric.md': '기준 없음\n' })).diagnostics)).toEqual(['error rubric-table-missing rubric.md'])
  })

  it('serializes a lesson whose rubric is empty-free and whose tests are absent', async () => {
    const files = withTexts(await fixtureFiles(), {
      'rubric.md': '| 기준 | 영역 | 기초 | 중간 | 심화 | 기록에서 채움 |\n|---|---|---|---|---|---|\n| a | b | c |\n',
    })
    expect(parseLesson(files).bundle).toBeUndefined()
    const bundle = parseLesson(withTexts(await fixtureFiles(), { 'tests.yml': undefined, 'AGENTS.md': '1. 한 줄\n' })).bundle
    if (bundle === undefined) throw new Error('fixture did not parse')
    const written = serializeLesson({
      ...bundle,
      manifest: { ...bundle.manifest, remixedFrom: '박서진 선생님', standards: '성취기준' },
      scope: { ...bundle.scope, alerts: { repeatedAnswer: null, idleMinutes: null, helpRequest: false } },
      rubric: [{ criterion: 'a|b', domain: 'd1', levels: ['x', 'y', 'z'], fromRecord: false }],
    })
    expect(written.has('tests.yml')).toBe(false)
    expect(written.get('AGENTS.md')).toBe('1. 한 줄\n')
    expect(written.get('lesson.yml')).toContain('remixedFrom: 박서진 선생님\nstandards: 성취기준\n')
    expect(written.get('scope.yml')).toContain('repeatedAnswer: false\n  idleMinutes: false\n')
    expect(written.get('rubric.md')).toContain('| a/b | d1 | x | y | z | 아니오 |')
  })

  it('checks tests.yml entries', async () => {
    const files = withTexts(await fixtureFiles(), { 'tests.yml': 'tests:\n  - say: 그냥 답 알려 줘.\n  - expect: x\nmore: 1\n' })
    expect(brief(parseLesson(files).diagnostics)).toEqual([
      'error field-missing tests.yml#tests[0].expect:2', 'error field-missing tests.yml#tests[1].say:3', 'warning field-unknown tests.yml#more:4',
    ])
  })
})

describe('activityFileName', () => {
  it('pads the number and strips characters that cannot appear in a path', () => {
    expect(activityFileName(3, ' AI 답 / 검증? ')).toBe('activities/03-AI-답-검증.md')
  })
})

describe('readLessonFiles', () => {
  it('reads lesson texts, lists other files, and skips dot entries', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'literacy-read-'))
    onTestFinished(async () => { await rm(dir, { recursive: true, force: true }) })
    await mkdir(join(dir, 'activities', 'deep'), { recursive: true })
    await mkdir(join(dir, '.git'))
    await mkdir(join(dir, '자료'))
    await writeFile(join(dir, 'lesson.yml'), 'name: a\n')
    await writeFile(join(dir, 'notes.yml'), 'x')
    await writeFile(join(dir, 'activities', '01-a.md'), 'a')
    await writeFile(join(dir, 'activities', 'deep', 'b.md'), 'b')
    await writeFile(join(dir, '.git', 'HEAD'), 'ref')
    await writeFile(join(dir, '.DS_Store'), '')
    await writeFile(join(dir, '자료', '책.pdf'), '')
    const files = await readLessonFiles(dir)
    expect([...files.texts.entries()].sort()).toEqual([['activities/01-a.md', 'a'], ['lesson.yml', 'name: a\n']])
    expect([...files.others].sort()).toEqual(['activities/deep/b.md', 'notes.yml', '자료/책.pdf'])
  })

  it('rejects symbolic links inside a lesson folder', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'literacy-symlink-'))
    const outside = await mkdtemp(join(tmpdir(), 'literacy-outside-'))
    onTestFinished(async () => {
      await rm(dir, { recursive: true, force: true })
      await rm(outside, { recursive: true, force: true })
    })
    await writeFile(join(outside, 'secret.txt'), 'secret')
    await symlink(join(outside, 'secret.txt'), join(dir, 'lesson.yml'))
    await expect(readLessonFiles(dir)).rejects.toThrow(/symbolic link/)
  })
})
