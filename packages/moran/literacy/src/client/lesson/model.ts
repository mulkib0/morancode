/**
 * 수업 대화 화면이 projection `literacyLesson`과 대화 기록에서 값을 뽑는 순수 함수.
 * 화면 글은 고르지 않고 사전 키와 값만 돌려준다.
 */

import type {
  BoundActivity, ClaimVerdict, ComposerLock, LessonCard, LessonCardKind, LessonMilestone, LessonSessionState, QuestionCondition, TaskOwner,
} from '@morancode/literacy/types'
import type { LessonKey } from './locales.ts'

/** 이 화면 사전의 번역 함수. */
export type LessonT = (key: LessonKey, params?: Record<string, string | number>) => string

/** 질문 다듬기 조건, 시안 칩 순서. */
export const QUESTION_CONDITIONS: readonly QuestionCondition[] = ['target', 'length', 'evidence', 'format']

/** 검증 판정, 시안 순서. */
export const VERDICTS: readonly ClaimVerdict[] = ['supported', 'wrong', 'check-source']

/** 맡길 일 주인, 시안 순서. */
export const OWNERS: readonly TaskOwner[] = ['me', 'together', 'ai']

/**
 * 지금 활동의 사본.
 * @param state - 수업 대화 상태.
 * @returns 지금 활동. 시작 전이면 `null`.
 */
export function currentActivity(state: LessonSessionState): BoundActivity | null {
  return state.activity === null ? null : state.binding.activities[state.activity - 1] ?? null
}

/**
 * 활동 하나에 남긴 마지막 카드.
 * @param state - 수업 대화 상태.
 * @param activity - 활동 번호.
 * @param kind - 카드 종류.
 * @returns 카드와 시각. 없으면 `undefined`.
 */
export function latestCard<K extends LessonCardKind>(
  state: LessonSessionState, activity: number, kind: K,
): { readonly time: number; readonly card: Extract<LessonCard, { kind: K }> } | undefined {
  for (let index = state.cards.length - 1; index >= 0; index -= 1) {
    const entry = state.cards[index] as LessonSessionState['cards'][number]
    if (entry.activity !== activity || entry.card.kind !== kind) continue
    return { time: entry.time, card: entry.card as Extract<LessonCard, { kind: K }> }
  }
  return undefined
}

/**
 * 활동 하나가 대화를 보기 시작하는 시각: 앞 활동에 남긴 마지막 카드의 시각. 앞 카드가 없으면 0.
 * @param state - 수업 대화 상태.
 * @param activity - 활동 번호.
 * @returns Unix ms.
 */
export function activitySince(state: LessonSessionState, activity: number): number {
  return state.cards.reduce((since, entry) => entry.activity < activity && entry.time > since ? entry.time : since, 0)
}

/** 묻고 답한 한 쌍. */
export interface Exchange {
  readonly question: string
  readonly answer: string | null
}

/**
 * 묻고 답한 한 쌍: 학생 말과, 그 뒤 다음 학생 말 전에 온 마지막 AI 답.
 * @param transcript - 대화 기록.
 * @param after - 이 시각 뒤의 말만 본다.
 * @returns 쌍, 시간 순. 답이 아직 없으면 `answer`가 `null`.
 */
export function exchangesAfter(transcript: LessonTranscript, after: number): Exchange[] {
  const pairs: { question: string; answer: string | null }[] = []
  for (const message of transcript.messages) {
    if (message.time <= after) continue
    if (message.role === 'user') pairs.push({ question: message.text, answer: null })
    else if (pairs.length > 0) (pairs[pairs.length - 1] as { answer: string | null }).answer = message.text
  }
  return pairs
}

/**
 * 남긴 카드 한 줄(시안 `done()`)의 사전 키.
 * @param card - 남긴 카드.
 * @returns 사전 키.
 */
export function resolvedKey(card: LessonCard): LessonKey {
  if (card.kind === 'criteria-plan' && card.approved) return 'done.criteria-plan.approved'
  return `done.${card.kind}`
}

/**
 * 대화 머리 칩의 글과 도움말 키. 단계와 알림은 보는 범위와 상관없이 늘 올라간다(공통 규칙 결정 기록).
 * @param state - 수업 대화 상태.
 * @returns 칩 글 키와 도움말 키.
 */
export function seeKeys(state: LessonSessionState): { readonly label: LessonKey; readonly scope: LessonKey } {
  if (state.binding.excluded) return { label: 'see.test', scope: 'see.scope.test' }
  return { label: 'see.label', scope: `see.scope.${state.teacherView}` }
}

/** 대화의 말 한 줄. */
export interface TranscriptMessage {
  /** 누가 한 말인지. */
  readonly role: 'user' | 'assistant'
  /** 글. */
  readonly text: string
  /** 사건 시각(Unix ms). */
  readonly time: number
}

/** 대화에서 부른 도구 하나. */
export interface TranscriptToolCall {
  /** 도구 이름. */
  readonly name: string
  /** 인자 원문(JSON). */
  readonly args: string
  /** 결과의 글 조각을 이은 것. */
  readonly result: string
  /** 사건 시각(Unix ms). */
  readonly time: number
}

/** 화면이 쓰는 대화 기록 요약. */
export interface LessonTranscript {
  /** 말, 시간 순. */
  readonly messages: readonly TranscriptMessage[]
  /** 도구 호출, 시간 순. */
  readonly tools: readonly TranscriptToolCall[]
}

/** 빈 대화 기록. */
export const EMPTY_TRANSCRIPT: LessonTranscript = { messages: [], tools: [] }

/**
 * 두 대화 기록이 같은지(화면이 다시 그릴지) 본다.
 * @param left - 앞 값.
 * @param right - 새 값.
 * @returns 말과 도구 호출이 모두 같으면 `true`.
 */
export function sameTranscript(left: LessonTranscript, right: LessonTranscript): boolean {
  const sameList = <T>(a: readonly T[], b: readonly T[], eq: (x: T, y: T) => boolean): boolean =>
    a.length === b.length && a.every((item, index) => eq(item, b[index] as T))
  return sameList(left.messages, right.messages, (a, b) => a.role === b.role && a.text === b.text && a.time === b.time)
    && sameList(left.tools, right.tools, (a, b) => a.name === b.name && a.args === b.args && a.result === b.result && a.time === b.time)
}

/**
 * 어떤 시각 뒤의 말만 남긴다.
 * @param transcript - 대화 기록.
 * @param role - 누구의 말.
 * @param after - 이 시각보다 뒤(포함하지 않음).
 * @returns 그 사람이 그 뒤에 한 말, 시간 순.
 */
export function messagesAfter(transcript: LessonTranscript, role: TranscriptMessage['role'], after: number): readonly TranscriptMessage[] {
  return transcript.messages.filter(message => message.role === role && message.time > after)
}

/**
 * AI 답을 문장 단위 주장으로 나눈다. 시안처럼 ①②③ 번호가 있으면 번호로, 없으면 문장 끝(. ! ? 。)으로 나눈다.
 * 모델을 부르지 않으므로 새로 모델이 보는 입력은 없고, 나눈 결과는 학생이 남기는 검증 카드(`literacy/card`)에 기록된다.
 * @param text - AI 답 글(Markdown).
 * @returns 앞뒤 공백을 지운 주장, 빈 글은 뺀다.
 */
export function splitClaims(text: string): string[] {
  const plain = text.replace(/[*_`#>]/g, ' ').replace(/\s+/g, ' ').trim()
  const parts = /[①-⑳]/.test(plain) ? plain.split(/[①-⑳]/) : plain.split(/(?<=[.!?。])\s+/)
  return parts.map(part => part.trim()).filter(part => part !== '')
}

/**
 * 질문 B에서 질문 A에 없던 낱말 자리를 찾는다(시안 `.add` 강조).
 * @param a - 질문 A.
 * @param b - 질문 B.
 * @returns 질문 B를 낱말과 사이 글로 나눈 조각과, 그 조각이 더한 낱말인지.
 */
export function addedSegments(a: string, b: string): { readonly text: string; readonly added: boolean }[] {
  const known = new Set(a.split(/\s+/).filter(word => word !== ''))
  return b.split(/(\s+)/).filter(part => part !== '').map(part => ({ text: part, added: !/^\s+$/.test(part) && !known.has(part) }))
}

/** 이정표 한 줄(시안 `TL`): 시각, 제목 키와 값, 꼬리 글. */
export interface TimelineLine {
  readonly time: number
  readonly title: string
  readonly detail: string
}

/**
 * 이정표를 화면 글로 바꾼다.
 * @param milestone - 이정표.
 * @param t - 번역 함수.
 * @returns 한 줄.
 */
export function timelineLine(milestone: LessonMilestone, t: LessonT): TimelineLine {
  const line = (title: string, detail = ''): TimelineLine => ({ time: milestone.time, title, detail })
  switch (milestone.kind) {
    case 'prediction': return line(t('tl.prediction'), `“${milestone.text}”`)
    case 'comparison': return line(t('tl.comparison'), t('tl.comparison.detail', { count: milestone.unexpected }))
    case 'question-refine': return line(
      t('tl.question-refine'),
      t('tl.question-refine.detail', { conditions: milestone.conditions.map(c => t(`refine.cond.${c}`)).join(' · ') }),
    )
    case 'verification': {
      const total = VERDICTS.reduce((sum, verdict) => sum + milestone.counts[verdict], 0)
      return line(
        t('tl.verification', { count: total }),
        VERDICTS.map(verdict => t('verify.count', { verdict: t(`verdict.${verdict}`), count: milestone.counts[verdict] })).join(' · '),
      )
    }
    case 'work-division': return line(t('tl.work-division', { count: milestone.tasks }))
    case 'criteria-plan': return line(t('tl.criteria-plan', { count: milestone.criteria }))
    case 'criteria-check': return line(t('tl.criteria-check'), t('tl.criteria-check.detail', { met: milestone.met, total: milestone.total }))
    case 'reflection': return line(t('tl.reflection'), `“${milestone.text}”`)
  }
}

/**
 * 기록 탭 줄: 이정표와 선생님 힌트(시안 w10 ③ '기록에도 남아요')를 시간 순으로 잇는다.
 * @param state - 수업 상태.
 * @param t - 번역 함수.
 * @returns 줄 목록, 이른 것부터.
 */
export function timelineOf(state: LessonSessionState, t: LessonT): TimelineLine[] {
  const hints = state.hints.map(hint => ({ time: hint.time, title: t('tl.hint'), detail: `“${hint.value.text}”` }))
  return [...state.milestones.map(milestone => timelineLine(milestone, t)), ...hints].sort((a, b) => a.time - b.time)
}

/**
 * 시각을 시:분으로 쓴다(시안 `TL`의 `10:04`).
 * @param time - Unix ms.
 * @returns 두 자리 시:분.
 */
export function clockOf(time: number): string {
  const date = new Date(time)
  return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`
}

/** 'AI가 한 일' 탭의 도구 갈래. */
export type ToolCategory = 'read' | 'write' | 'edit' | 'preview' | 'search' | 'run' | 'other'

/** 도구 이름 → 갈래. 이름은 MoRanCode 도구(`tool-fs` · `tool-fs-search` · `tool-present` · `web` · `shell`)의 모델 쪽 이름이다. */
const TOOL_CATEGORIES: Readonly<Record<string, ToolCategory>> = {
  read: 'read',
  read_image: 'read',
  glob: 'read',
  grep: 'read',
  write: 'write',
  edit: 'edit',
  apply_patch: 'edit',
  present: 'preview',
  web_search: 'search',
  web_fetch: 'search',
  bash: 'run',
  pwsh: 'run',
}

/** 탭 위 요약 알약의 갈래와 순서(시안 `didPanel()`): 위 표의 갈래 순서에서 '고치기'는 '만들기'에 합친다. */
export const SUMMARY_CATEGORIES: readonly SummaryCategory[] = [...new Set(Object.values(TOOL_CATEGORIES))]
  .filter((category): category is SummaryCategory => category !== 'edit' && category !== 'other')

/** 요약 알약 갈래. */
export type SummaryCategory = Exclude<ToolCategory, 'other' | 'edit'>

/** 'AI가 한 일' 한 줄. */
export interface DidLine {
  readonly category: ToolCategory
  /** 도구 이름. */
  readonly name: string
  /** 대상 경로(인자의 `path` · `file_path`). 없으면 빈 글. */
  readonly target: string
  readonly time: number
  /** 계획에 없던 일인지: 쓰거나 고친 파일 경로가 계획 글에 없다. */
  readonly unplanned: boolean
}

/**
 * 도구 호출을 쉬운 말 한 줄로 바꾼다. 계획 글이 있으면 쓰거나 고친 파일이 계획에 없을 때 `unplanned`.
 * @param call - 도구 호출.
 * @param plan - 승인한 계획 글. 없으면 `null`.
 * @returns 한 줄.
 */
export function didLine(call: TranscriptToolCall, plan: string | null): DidLine {
  const category = TOOL_CATEGORIES[call.name] ?? 'other'
  let target = ''
  try {
    const args = JSON.parse(call.args) as { path?: unknown; file_path?: unknown; files?: unknown }
    // 미리보기(`present`)는 `files[0].path`를 대상으로 보인다.
    const [first] = Array.isArray(args.files) ? args.files as { path?: unknown }[] : []
    const path = args.path ?? args.file_path ?? first?.path
    if (typeof path === 'string') target = path
  } catch {
    // 인자가 아직 흐르는 중이거나 JSON이 아니면 대상 없이 보인다.
  }
  const changes = category === 'write' || category === 'edit'
  const unplanned = plan !== null && changes && target !== '' && !plan.includes(target.split('/').pop() as string)
  return { category, name: call.name, target, time: call.time, unplanned }
}

/** 계획 승인 도구 이름(`@deepseek-ai/dsh-plan-mode`). */
export const PLAN_TOOL = 'exit_plan_mode'

/** 승인된 `exit_plan_mode` 결과 글: plan-mode가 모델에 그리는 고정 문구, 또는 값 `{ approved: true }`. */
const PLAN_APPROVED = /^Plan approved|"approved"\s*:\s*true/

/**
 * 어떤 시각 뒤에 승인된 계획을 찾는다. 승인된 `exit_plan_mode`는 결과가 `{ approved: true }`이고 인자 `plan`에 계획 Markdown을 담는다.
 * @param transcript - 대화 기록.
 * @param after - 이 시각 뒤의 호출만 본다.
 * @returns 계획의 항목 줄(머리말 · 빈 줄 · 목록 기호를 뺀 것). 없으면 `null`.
 */
export function approvedPlanAfter(transcript: LessonTranscript, after: number): string[] | null {
  for (let index = transcript.tools.length - 1; index >= 0; index -= 1) {
    const call = transcript.tools[index] as TranscriptToolCall
    if (call.name !== PLAN_TOOL || call.time <= after || !PLAN_APPROVED.test(call.result)) continue
    let plan = ''
    try {
      const args = JSON.parse(call.args) as { plan?: unknown }
      if (typeof args.plan === 'string') plan = args.plan
    } catch {
      // 인자가 JSON이 아니면 계획 줄 없이 승인만 본다.
    }
    return plan.split('\n').map(line => line.replace(/^\s*(?:#+|[-*]|\d+[.)])\s*/, '').trim()).filter(line => line !== '')
  }
  return null
}

/** 세션 스냅숏의 마지막 전송 실패(`promptError`) 중 이 화면이 읽는 칸. */
export interface PromptFailure {
  readonly error: { readonly code: string; readonly details?: unknown }
}

/** Host 입력 잠금이 거부한 전송의 `details.reason` → 잠금 종류. 이 까닭은 수업 띠가 알리므로 입력창 토스트는 건너뛴다. */
export const REFUSAL_REASONS: Readonly<Record<string, ComposerLock>> = {
  'literacy/predict-first': 'predict-first',
  'literacy/class-paused': 'class-paused',
}

/**
 * 마지막 전송이 수업 입력창 잠금으로 거부됐는지 읽는다(Host `session/prompt-refused`, details `reason`).
 * @param failure - 세션 스냅숏의 `promptError`. 없으면 `null`.
 * @returns 거부한 잠금 종류. 수업 잠금 거부가 아니면 `null`.
 */
export function lessonRefusalOf(failure: PromptFailure | null | undefined): ComposerLock | null {
  if (failure?.error.code !== 'session/prompt-refused') return null
  const details = failure.error.details
  const reason = typeof details === 'object' && details !== null && 'reason' in details ? details.reason : undefined
  return typeof reason === 'string' ? REFUSAL_REASONS[reason] ?? null : null
}
