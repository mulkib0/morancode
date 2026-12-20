import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  buildImplementationPrompt,
  computePrdDiff,
  parsePrdMarkdown,
  renderPrdMarkdown,
  sha256Hex,
} from '../src/prd.ts'
import { assertSafePrdPath, resolvePrdTarget } from '../src/storage.ts'
import type { InterviewDecision, PrdApprovalRecord, PrdCriterion, PrdRequirement } from '../src/types.ts'

const tempRoots: string[] = []

function makeTempDir(prefix: string): string {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), prefix)))
  tempRoots.push(dir)
  return dir
}

afterEach(() => {
  while (tempRoots.length > 0) {
    const dir = tempRoots.pop()
    if (dir) rmSync(dir, { recursive: true, force: true })
  }
})

describe('prd markdown render, parse, diff, and target resolution', () => {
  it('renders and parses attributed decisions, R#/C# links, verbatim guidance, preserved items, and exclusions', () => {
    const decisions: InterviewDecision[] = [
      {
        id: 'D1',
        topic: '승인 전 공개 범위',
        question: '모둠 제출 기록은 언제 학급 전체에 보이나요?',
        answer: '교사 승인 전까지는 비공개, 제출 모둠만 대기 상태 확인',
        origin: 'userAnswer',
        status: 'confirmed',
        requirementIds: ['R1', 'R2'],
        criterionIds: ['C1', 'C2'],
        updatedAt: 1000,
      },
      {
        id: 'D2',
        topic: '메모 입력 안내 문구',
        question: '학생 메모 입력칸 위에 어떤 안내 문구를 고정할까요?',
        answer: '색과 무늬를 보고 구별하게 하고 싶어요',
        origin: 'userAnswer',
        status: 'confirmed',
        requirementIds: ['R3'],
        criterionIds: ['C4'],
        exactGuidanceCopy: '어떤 색과 무늬가 보이나요?',
        updatedAt: 1001,
      },
      {
        id: 'D3',
        topic: '비밀 키 보호',
        question: '수업 안전 조건 적용',
        answer: '관리자 키 및 학생 개인정보 HTML 노출 금지',
        origin: 'lessonConstraint',
        status: 'confirmed',
        requirementIds: ['R4'],
        criterionIds: ['C6'],
        updatedAt: 1002,
      },
      {
        id: 'D4',
        topic: '추천 정렬',
        question: 'AI 제안: 최신순/이름순 정렬 추가할까요?',
        answer: '화면 확인 후 결정하도록 보류',
        origin: 'aiSuggestion',
        status: 'deferred',
        requirementIds: [],
        criterionIds: [],
        updatedAt: 1003,
      },
    ]

    const requirements: PrdRequirement[] = [
      {
        id: 'R1',
        title: '교사 승인 전 비공개',
        summary: '승인 전 기록은 학급 공동 도감에 공개하지 않고 내 모둠 대기 상태만 표시합니다.',
        origin: 'userAnswer',
        decisionIds: ['D1'],
        criterionIds: ['C1', 'C2'],
      },
      {
        id: 'R3',
        title: '고정 메모 안내 문구',
        summary: '관찰 메모 입력칸 위에 고정 안내를 표시합니다.',
        origin: 'userAnswer',
        decisionIds: ['D2'],
        criterionIds: ['C4'],
        exactGuidanceCopy: '어떤 색과 무늬가 보이나요?',
      },
      {
        id: 'R4',
        title: '비밀 키와 개인정보 분리',
        summary: 'service_role 키나 실명을 HTML에 넣지 않습니다.',
        origin: 'lessonConstraint',
        decisionIds: ['D3'],
        criterionIds: ['C6'],
        preserved: true,
      },
    ]

    const criteria: PrdCriterion[] = [
      { id: 'C1', text: '두 모둠 제출 직후 공동 도감 0건, 검토함 2건 확인', requirementIds: ['R1'], verifiedByUser: false },
      { id: 'C4', text: '입력 중에도 어떤 색과 무늬가 보이나요? 문구가 위에 계속 보임', requirementIds: ['R3'], verifiedByUser: false },
      { id: 'C6', text: 'HTML 소스 내 비밀 키 미포함 검증', requirementIds: ['R4'], verifiedByUser: true },
    ]

    const md = renderPrdMarkdown({
      title: '학급 공동 생물도감 설계서',
      summary: '5장 인터뷰 합의본',
      versionLabel: 'v1',
      decisions,
      requirements,
      preservedFeatures: ['기존 관찰 카드 목록', '분류 필터', '장소 선택'],
      excludedItems: ['실시간 채팅', '점수 랭킹'],
      criteria,
      openQuestions: ['정렬 기준은 6장 구현 후 검토'],
    })

    const parsed = parsePrdMarkdown(md, decisions)
    expect(parsed.title).toBe('학급 공동 생물도감 설계서')
    expect(parsed.requirements).toHaveLength(3)
    expect(parsed.requirements[0]).toMatchObject({
      id: 'R1',
      origin: 'userAnswer',
      decisionIds: ['D1'],
      criterionIds: ['C1', 'C2'],
    })
    expect(parsed.requirements[1]?.exactGuidanceCopy).toBe('어떤 색과 무늬가 보이나요?')
    expect(parsed.requirements[2]?.origin).toBe('lessonConstraint')
    expect(parsed.requirements[2]?.preserved).toBe(true)
    expect(parsed.confirmedGuidanceCopy).toContain('어떤 색과 무늬가 보이나요?')
    expect(parsed.preservedFeatures).toEqual(['기존 관찰 카드 목록', '분류 필터', '장소 선택'])
    expect(parsed.excludedItems).toEqual(['실시간 채팅', '점수 랭킹'])
    expect(parsed.criteria.map(c => `${c.id}:${String(c.verifiedByUser)}`)).toEqual([
      'C1:false',
      'C4:false',
      'C6:true',
    ])
    expect(parsed.openQuestions).toEqual(['정렬 기준은 6장 구현 후 검토'])
  })

  it('computes empty diff for identical approved markdown and line diff after edits', () => {
    const base = '# 설계서\n\n## 요구사항\n- **R1. 안내** [사용자 답 · 기준: C1]: 설명\n'
    const unapproved = computePrdDiff(null, base, null, 'PRD.md')
    expect(unapproved.hasApprovedBaseline).toBe(false)
    expect(unapproved.changedSinceApproval).toBe(false)

    const same = computePrdDiff(base, base, 1, 'PRD.md')
    expect(same.hasApprovedBaseline).toBe(true)
    expect(same.changedSinceApproval).toBe(false)
    expect(same.unifiedDiff).toBe('')

    const edited = `${base}- **R2. 추가 기능** [사용자 답 · 기준: C2]: 계절 필터\n`
    const changed = computePrdDiff(base, edited, 1, 'school-bio-atlas-plan/PRD.md')
    expect(changed.changedSinceApproval).toBe(true)
    expect(changed.addedLines).toBeGreaterThan(0)
    expect(changed.unifiedDiff).toContain('+ - **R2. 추가 기능**'.replace('+ -', '+-'))
  })

  it('builds complete scoped implementation prompt preserving verbatim guidance and exclusions', () => {
    const md = renderPrdMarkdown({
      title: '공동 도감',
      requirements: [
        {
          id: 'R1',
          title: '승인 대기',
          summary: '승인 전 비공개',
          origin: 'userAnswer',
          decisionIds: ['D1'],
          criterionIds: ['C1'],
        },
        {
          id: 'R2',
          title: '메모 고정 안내',
          summary: '입력칸 위 고정 문구 표시',
          origin: 'userAnswer',
          decisionIds: ['D2'],
          criterionIds: ['C2'],
          exactGuidanceCopy: '무엇을 하고 있었나요?',
        },
      ],
      preservedFeatures: ['기존 생물 카드 목록'],
      excludedItems: ['실시간 채팅'],
      criteria: [
        { id: 'C1', text: '0 -> 1 -> 2 전환', requirementIds: ['R1'], verifiedByUser: false },
        { id: 'C2', text: '무엇을 하고 있었나요? 라벨 확인', requirementIds: ['R2'], verifiedByUser: false },
      ],
    })
    const parsedDisk = parsePrdMarkdown(md)
    const approval: PrdApprovalRecord = {
      version: 2,
      filePath: 'school-bio-atlas-plan/PRD.md',
      sha256: sha256Hex(md),
      approvedAt: 2000,
      summary: 'v2',
      requirements: parsedDisk.requirements,
      criteria: parsedDisk.criteria,
      excludedItems: parsedDisk.excludedItems,
      preservedFeatures: parsedDisk.preservedFeatures,
      openQuestions: parsedDisk.openQuestions,
      confirmedGuidanceCopy: parsedDisk.confirmedGuidanceCopy,
      markdown: md,
    }

    const scopedPrompt = buildImplementationPrompt({
      approval,
      parsedDisk,
      selectedRequirementIds: ['R2'],
      extraExcludedItems: ['리더보드'],
      note: '모바일에서도 안내 문구가 잘리게 하지 마세요.',
      isTutorialMode: true,
    })

    expect(scopedPrompt).toContain('school-bio-atlas/index.html')
    expect(scopedPrompt).toContain('v2')
    expect(scopedPrompt).toContain('R2 (메모 고정 안내)')
    expect(scopedPrompt).not.toContain('- R1 (승인 대기)')
    expect(scopedPrompt).toContain('"무엇을 하고 있었나요?"')
    expect(scopedPrompt).toContain('기존 생물 카드 목록')
    expect(scopedPrompt).toContain('- 실시간 채팅')
    expect(scopedPrompt).toContain('- 리더보드')
    expect(scopedPrompt).toContain('C2: 무엇을 하고 있었나요? 라벨 확인')
    expect(scopedPrompt).not.toContain('C1: 0 -> 1 -> 2 전환')
    expect(scopedPrompt).toContain('모바일에서도 안내 문구가 잘리게 하지 마세요.')

    const generalPrompt = buildImplementationPrompt({
      approval: { ...approval, filePath: 'PRD.md' },
      parsedDisk,
      isTutorialMode: false,
    })
    expect(generalPrompt).toContain('`PRD.md`은 이미 사용자 승인을 마친 기준 문서입니다.')
    expect(generalPrompt).not.toContain('school-bio-atlas/index.html')
  })

  it('isolates tutorial PRD paths from school-bio-atlas and rejects escaping paths', () => {
    const ws = makeTempDir('prd-target-')
    const appDir = join(ws, 'school-bio-atlas')
    mkdirSync(appDir, { recursive: true })

    const general = resolvePrdTarget(ws, undefined, 'general')
    expect(general.prdRelativePath).toBe('PRD.md')
    expect(general.prdAbsolutePath).toBe(join(ws, 'PRD.md'))

    const lifted = resolvePrdTarget(appDir, undefined, 'tutorial')
    expect(lifted.workspaceRoot).toBe(ws)
    expect(lifted.prdRelativePath).toBe('school-bio-atlas-plan/PRD.md')
    expect(lifted.prdAbsolutePath).toBe(join(ws, 'school-bio-atlas-plan', 'PRD.md'))

    expect(() => resolvePrdTarget(ws, '/etc/passwd', 'general')).toThrow(/relative/)
    expect(() => resolvePrdTarget(ws, '../outside.md', 'general')).toThrow(/escapes/)
    expect(() => resolvePrdTarget(ws, 'school-bio-atlas/PRD.md', 'tutorial')).toThrow(/never be placed inside/)
  })

  it('merges child bullets under ### R# headings without creating duplicate requirements', () => {
    const headingMd = [
      '# 학급 독서 동아리 기록장 — 한 줄 독후감 PRD 초안',
      '',
      '## 2. 현재 화면과 유지 기능',
      '- 책 제목 검색어를 입력하면 기존처럼 책 목록을 거르는 기능',
      '',
      '## 3. 요구사항',
      '',
      '### R1. 교사 확인 전 비공개 및 작성자 대기 상태 표시 (D1)',
      '- 한 줄 독후감은 교사가 확인하기 전까지 학급 전체에 공개하지 않는다.',
      '- 작성한 학생은 자신의 감상에 대한 대기 상태를 볼 수 있다.',
      '',
      '### R2. 입력칸 위 고정 안내 문구 (D2)',
      '- 한 줄 독후감 입력칸 위에 `가장 기억에 남는 문장은 무엇인가요?` 문구를 고정해 표시한다.',
      '- 확정된 안내 문구 원문: `가장 기억에 남는 문장은 무엇인가요?`',
      '',
      '## 4. 완료 기준',
      '- **C1 (R1)**: 교사 확인 전 감상은 작성자 본인에게만 대기 상태로 보인다.',
      '- **C2 (R2)**: 입력칸 위에 `가장 기억에 남는 문장은 무엇인가요?` 문구가 표시된다.',
      '',
      '## 5. 이번 범위에서 제외 (D3)',
      '- 실시간 채팅',
      '',
      '## 8. 승인 전 유의 사항',
      '- 승인 전에는 코드를 수정하지 않는다.',
      '',
    ].join('\n')

    const parsed = parsePrdMarkdown(headingMd)
    expect(parsed.requirements.map(r => r.id)).toEqual(['R1', 'R2'])
    expect(parsed.requirements[0]?.decisionIds).toEqual(['D1'])
    expect(parsed.requirements[0]?.summary).toContain('대기 상태를 볼 수 있다.')
    expect(parsed.requirements[1]?.exactGuidanceCopy).toBe('가장 기억에 남는 문장은 무엇인가요?')
    expect(parsed.confirmedGuidanceCopy).toEqual(['가장 기억에 남는 문장은 무엇인가요?'])
    expect(parsed.criteria.map(c => c.id)).toEqual(['C1', 'C2'])
    expect(parsed.criteria[0]?.requirementIds).toEqual(['R1'])
    expect(parsed.excludedItems).toEqual(['실시간 채팅'])
    expect(parsed.openQuestions).toEqual([])
  })

  it('parses em-dash requirement bullets, ignores status sub-bullets in guidance, and recovers Markdown decision tables', () => {
    const md = [
      '# 학급 독서 동아리 기록장 — 한 줄 독후감 기능 설계서 (초안)',
      '',
      '## 2. 결정 사항 요약',
      '| ID | 결정 | 출처 | 상태 |',
      '|---|---|---|---|',
      '| D1 | 한 줄 독후감은 교사 확인 전까지 비공개 | userAnswer | confirmed |',
      '| D2 | 입력칸 바로 위에 `가장 기억에 남는 문장은 무엇인가요?` 고정 표시 | userAnswer | confirmed |',
      '| D3 | 책 목록 정렬 순서는 보류 | aiSuggestion | deferred |',
      '',
      '## 3. 요구사항 (R#)',
      '- **R1. 한 줄 독후감 입력과 고정 안내 문구** — 입력칸 위에 안내 문구를 고정한다. (결정 D2, 완료 기준 C1)',
      '  - 고정 안내 문구 원문: `가장 기억에 남는 문장은 무엇인가요?`',
      '- **R2. 교사 확인 전 비공개** — 확인 전까지 비공개. (결정 D1, 완료 기준 C2)',
      '- **R3. 작성자 본인에게 확인 대기 상태 표시** — 확인 대기 상태를 보여준다. (결정 D1, 완료 기준 C3)',
      '  - 상태 문구 원문: `확인 대기 중`',
      '- **R4. 교사 확인 절차** — 확인 대기 독후감을 공개 전환한다. (결정 D1, 완료 기준 C4)',
      '- **R5. 기존 책 제목 검색과 책 목록 유지** — 기존 검색과 목록 유지. (완료 기준 C5)',
      '',
      '## 4. 완료 기준 (C#)',
      '- **C1.** 입력칸 바로 위에 "가장 기억에 남는 문장은 무엇인가요?" 표시. (R1)',
      '- **C4.** 교사가 확인하면 공개 전환. (R4)',
      '',
    ].join('\n')

    const parsed = parsePrdMarkdown(md)
    expect(parsed.decisions.map(d => `${d.id}:${d.origin}:${d.status}`)).toEqual([
      'D1:userAnswer:confirmed',
      'D2:userAnswer:confirmed',
      'D3:aiSuggestion:deferred',
    ])
    expect(parsed.requirements.map(r => r.id)).toEqual(['R1', 'R2', 'R3', 'R4', 'R5'])
    expect(parsed.requirements[0]?.decisionIds).toEqual(['D2'])
    expect(parsed.requirements[2]?.summary).toContain('확인 대기 중')
    expect(parsed.requirements[3]?.title).toBe('교사 확인 절차')
    expect(parsed.confirmedGuidanceCopy).toEqual(['가장 기억에 남는 문장은 무엇인가요?'])
    expect(parsed.criteria.map(c => c.id)).toEqual(['C1', 'C4'])
    expect(parsed.criteria[1]?.requirementIds).toEqual(['R4'])
  })

  it('canonicalizes symlinked workspace roots so symlink vs realpath resolve to one targetKey', () => {
    const parent = makeTempDir('prd-symlink-')
    const realWs = join(parent, 'real-ws')
    const linkWs = join(parent, 'link-ws')
    mkdirSync(realWs, { recursive: true })
    symlinkSync(realWs, linkWs, 'dir')

    const fromReal = resolvePrdTarget(realWs, 'school-bio-atlas-plan/PRD.md', 'tutorial')
    const fromLink = resolvePrdTarget(linkWs, 'school-bio-atlas-plan/PRD.md', 'tutorial')
    expect(fromLink.targetKey).toBe(fromReal.targetKey)
    expect(fromLink.workspaceRoot).toBe(fromReal.workspaceRoot)
    expect(fromLink.prdAbsolutePath).toBe(fromReal.prdAbsolutePath)
  })

  it('rejects non-markdown, .git, case-insensitive app-dir, and symlink-escaping PRD paths', () => {
    const ws = makeTempDir('prd-safe-')
    const outside = makeTempDir('prd-outside-')
    const outsideFile = join(outside, 'secret.md')
    writeFileSync(outsideFile, '# outside\n', 'utf8')

    expect(() => resolvePrdTarget(ws, 'notes.txt', 'general')).toThrow(/\.md/)
    expect(() => resolvePrdTarget(ws, '.git/PRD.md', 'general')).toThrow(/\.git/)
    expect(() => resolvePrdTarget(ws, 'School-Bio-Atlas/PRD.md', 'tutorial')).toThrow(/school-bio-atlas/)

    const target = resolvePrdTarget(ws, 'PRD.md', 'general')
    symlinkSync(outsideFile, target.prdAbsolutePath)
    expect(() => { assertSafePrdPath(target.workspaceRoot, target.prdAbsolutePath) }).toThrow(/symbolic link/)
  })

  it('scopes exact guidance to selected requirements, rejects empty selection, and uses neutral non-tutorial copy', () => {
    const md = renderPrdMarkdown({
      title: '독서 기록장',
      requirements: [
        {
          id: 'R1',
          title: '기본 목록',
          summary: '목록을 보여준다',
          origin: 'userAnswer',
          decisionIds: ['D1'],
          criterionIds: ['C1'],
        },
        {
          id: 'R2',
          title: '메모 안내',
          summary: '메모 위 안내',
          origin: 'userAnswer',
          decisionIds: ['D2'],
          criterionIds: ['C2'],
          exactGuidanceCopy: '선택되지 않은 안내 문구',
        },
      ],
      preservedFeatures: [],
      excludedItems: [],
      criteria: [
        { id: 'C1', text: '목록 표시', requirementIds: ['R1'], verifiedByUser: false },
        { id: 'C2', text: '안내 표시', requirementIds: ['R2'], verifiedByUser: false },
      ],
    })
    const parsed = parsePrdMarkdown(md)
    const approval: PrdApprovalRecord = {
      version: 1,
      filePath: 'PRD.md',
      sha256: sha256Hex(md),
      approvedAt: 1000,
      summary: 'v1',
      markdown: md,
      requirements: parsed.requirements,
      criteria: parsed.criteria,
      preservedFeatures: parsed.preservedFeatures,
      excludedItems: parsed.excludedItems,
      openQuestions: parsed.openQuestions,
      confirmedGuidanceCopy: ['선택되지 않은 안내 문구'],
    }
    const r1Only = buildImplementationPrompt({
      approval,
      parsedDisk: parsed,
      selectedRequirementIds: ['R1'],
      isTutorialMode: false,
    })
    expect(r1Only).not.toContain('선택되지 않은 안내 문구')
    expect(r1Only).not.toContain('생물도감')
    expect(r1Only).toContain('기존 화면과 저장된 데이터 동작을 임의로 삭제하지 않고 유지합니다.')

    expect(() => buildImplementationPrompt({
      approval,
      parsedDisk: parsed,
      selectedRequirementIds: ['R999'],
      isTutorialMode: false,
    })).toThrow(/승인된 PRD\.md에 없습니다/)
  })
})
