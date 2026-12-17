/**
 * 튜토리얼 진행 상태. 마을 탐험과 나란히 실습이 같은 저장소 하나를 읽고 쓴다: 지금 걸음, 끝낸 걸음, 쓰던 문장과 커서,
 * 실습 대화와 앱 파일, 보낸 뒤 기다리는 요청. 기기 로컬(localStorage)에 통째로 남아 앱을 다시 열어도 이어진다.
 * 마을 상태(`../state.ts`)와 따로 두어, 튜토리얼을 건너뛰거나 초기화해도 마을 자리·첫걸음·전시 작품은 그대로다.
 */
import { createSnapshotStore, type SnapshotStore } from '@deepseek-ai/dsh-client-store'
import {
  CHAPTER_IDS, chapterOf, CHAPTERS, firstStepOf, STEP_KEYS, stepAt, STEPS, type ChapterId, type StepKey,
} from './course.ts'

/** 저장 형식 판. */
export const TUTORIAL_STATE_VERSION = 1

/**
 * 튜토리얼이 어디까지 왔는지.
 * - `new`: 아직 시작도 건너뛰기도 하지 않았다(모모가 권한다).
 * - `active`: 진행 중. 상단 전환 줄이 마을 탐험·나란히 실습 두 칸이 된다.
 * - `paused`: 잠시 멈췄다. 진행은 남고 화면은 평소대로 돌아간다.
 * - `skipped`: 건너뛰었다. 언제든 다시 시작할 수 있다.
 * - `finished`: 여섯 장을 다 마쳤다.
 */
export type TutorialStatus = 'new' | 'active' | 'paused' | 'skipped' | 'finished'

/** 튜토리얼의 두 화면: 마을 탐험(B)과 나란히 실습(C). */
export type TutorialMode = 'town' | 'studio'

/** 첫 프롬프트의 세 단계: 목표 쓰기, 기능 덧붙이기, 보내기 전 확인. */
export type AskPhase = 0 | 1 | 2

/** 마지막 요청이 걸음을 끝내지 못한 까닭. */
export type TutorialTrouble =
  /** 오류로 끝났다(네트워크, 로그인 만료 등). */
  | 'failed'
  /** 사용자가 멈췄다. */
  | 'cancelled'
  /** 끝났지만 열어 볼 파일이 없다. */
  | 'nofile'

/** 보낸 뒤 결과를 기다리는 요청. */
export interface PendingRequest {
  readonly step: StepKey
  readonly sessionId: string
  /** 보낸 글(실패하면 입력창에 되돌려 놓는다). */
  readonly text: string
  /** 보낸 시각(ms). */
  readonly since: number
}

/** 저장되는 튜토리얼 상태 전체. */
export interface TutorialState {
  version: typeof TUTORIAL_STATE_VERSION
  status: TutorialStatus
  mode: TutorialMode
  /** 지금 걸음(전체 순서). */
  step: number
  /** 걸음마다 처음 끝낸 시각(ms). 직접 해낸 걸음에만 남는다. */
  done: Readonly<Partial<Record<StepKey, number>>>
  /** 장마다 목적지 건물에 닿은 적이 있는지. */
  arrived: Readonly<Partial<Record<ChapterId, true>>>
  /** 장의 마지막 걸음을 끝내고 돌아보기 화면에 있는지. */
  chapterEnd: boolean
  askPhase: AskPhase
  /** 걸음마다 쓰던 문장. 보낸 뒤에도 그 걸음이 끝날 때까지 둔다. */
  drafts: Readonly<Partial<Record<StepKey, string>>>
  /** 걸음마다 마지막 커서(선택 시작·끝). */
  carets: Readonly<Partial<Record<StepKey, readonly [number, number]>>>
  pending: PendingRequest | null
  trouble: TutorialTrouble | null
  /** 실습 대화. 한 대화에서 고치기까지 이어 간다. */
  sessionId: string | null
  /** 실습 대화가 든 작업 폴더. */
  workspaceId: string | null
  /** 실습 앱 파일(절대 경로). 1장에서 만든 기포 카운터, 6장에서는 내 단원 앱. */
  appPath: string | null
  /** 이 걸음에서 앱을 미리보기로 열었는지(열어야 ‘눌러 봤어요’를 받을 수 있다). */
  opened: boolean
  /** 마을의 모모 안내창을 접었는지. */
  talkFolded: boolean
}

/** 처음 여는 사람의 상태. */
export const DEFAULT_TUTORIAL_STATE: TutorialState = {
  version: TUTORIAL_STATE_VERSION,
  status: 'new',
  mode: 'town',
  step: 0,
  done: {},
  arrived: {},
  chapterEnd: false,
  askPhase: 0,
  drafts: {},
  carets: {},
  pending: null,
  trouble: null,
  sessionId: null,
  workspaceId: null,
  appPath: null,
  opened: false,
  talkFolded: false,
}

const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value)
const text = (value: unknown): value is string => typeof value === 'string'
const record = (value: unknown): Record<string, unknown> =>
  typeof value === 'object' && value !== null ? value as Record<string, unknown> : {}
const STATUSES: readonly TutorialStatus[] = ['new', 'active', 'paused', 'skipped', 'finished']
const TROUBLES: readonly TutorialTrouble[] = ['failed', 'cancelled', 'nofile']
const isStepKey = (value: unknown): value is StepKey => STEP_KEYS.some(key => key === value)

/** 쓰던 문장 하나의 최대 길이. 넘는 글은 잘라 남긴다(저장소가 터지지 않게). */
const DRAFT_LIMIT = 4000

function readPending(value: unknown): PendingRequest | null {
  const v = record(value)
  if (!isStepKey(v.step) || !text(v.sessionId) || !text(v.text) || !finite(v.since)) return null
  return { step: v.step, sessionId: v.sessionId, text: v.text.slice(0, DRAFT_LIMIT), since: v.since }
}

/**
 * 저장소에서 읽은 값을 지금 판의 상태로 고른다. 판이 다르거나 모양이 깨졌으면 기본값, 칸 하나만 이상하면 그 칸만 기본값.
 * @param raw - localStorage에서 되살린 값.
 * @returns 쓸 수 있는 상태.
 */
export function normalizeTutorialState(raw: unknown): TutorialState {
  if (typeof raw !== 'object' || raw === null) return DEFAULT_TUTORIAL_STATE
  const v = raw as Record<string, unknown>
  if (v.version !== TUTORIAL_STATE_VERSION) return DEFAULT_TUTORIAL_STATE
  const d = DEFAULT_TUTORIAL_STATE
  const done: Partial<Record<StepKey, number>> = {}
  const drafts: Partial<Record<StepKey, string>> = {}
  const carets: Partial<Record<StepKey, readonly [number, number]>> = {}
  const [rawDone, rawDrafts, rawCarets, rawArrived] = [record(v.done), record(v.drafts), record(v.carets), record(v.arrived)]
  for (const key of STEP_KEYS) {
    const at = rawDone[key]
    if (finite(at)) done[key] = at
    const draft = rawDrafts[key]
    if (text(draft)) drafts[key] = draft.slice(0, DRAFT_LIMIT)
    const caret = rawCarets[key]
    if (Array.isArray(caret) && finite(caret[0]) && finite(caret[1]) && caret[0] >= 0 && caret[1] >= caret[0]) {
      carets[key] = [caret[0], caret[1]]
    }
  }
  const arrived: Partial<Record<ChapterId, true>> = {}
  for (const id of CHAPTER_IDS) if (rawArrived[id] === true) arrived[id] = true
  return {
    version: TUTORIAL_STATE_VERSION,
    status: STATUSES.find(item => item === v.status) ?? d.status,
    mode: v.mode === 'studio' ? 'studio' : 'town',
    step: finite(v.step) ? stepAt(v.step).index : 0,
    done,
    arrived,
    chapterEnd: v.chapterEnd === true,
    askPhase: v.askPhase === 1 || v.askPhase === 2 ? v.askPhase : 0,
    drafts,
    carets,
    pending: readPending(v.pending),
    trouble: TROUBLES.find(item => item === v.trouble) ?? null,
    sessionId: text(v.sessionId) && v.sessionId !== '' ? v.sessionId : null,
    workspaceId: text(v.workspaceId) && v.workspaceId !== '' ? v.workspaceId : null,
    appPath: text(v.appPath) && v.appPath !== '' ? v.appPath : null,
    opened: v.opened === true,
    talkFolded: v.talkFolded === true,
  }
}

/**
 * 튜토리얼을 시작하거나 이어 간다. 처음이면 1장 첫 걸음의 마을 화면에서, 멈췄거나 건너뛴 뒤면 하던 걸음에서 이어진다.
 * 다 마친 뒤 다시 부르면 진행을 남긴 채 돌아보기로 들어간다.
 * @param state - 지금 상태.
 * @returns 진행 중 상태. 이미 진행 중이면 같은 객체.
 */
export function withTutorialStarted(state: TutorialState): TutorialState {
  if (state.status === 'active') return state
  return { ...state, status: 'active', mode: 'town', talkFolded: false }
}

/**
 * 튜토리얼을 멈춘다(잠시 멈춤·건너뛰기). 진행·문장·실습 대화는 그대로 둔다.
 * @param state - 지금 상태.
 * @param status - 멈춘 까닭.
 * @returns 바뀐 상태.
 */
export function withTutorialStopped(state: TutorialState, status: 'paused' | 'skipped'): TutorialState {
  if (state.status === status) return state
  // 다 마친 뒤의 건너뛰기는 완료 표시를 지우지 않는다.
  if (state.status === 'finished') return state
  return { ...state, status }
}

/**
 * 처음부터 다시 한다. 진행·문장·기다리던 요청을 지우고 1장 첫 걸음으로 돌아간다. 실습으로 만든 파일과 대화, 전시 작품은
 * 그대로 남는다(이 상태는 그 위치만 잊는다).
 * @param state - 지금 상태.
 * @returns 처음 상태(진행 중이었으면 진행 중으로 남는다).
 */
export function withTutorialReset(state: TutorialState): TutorialState {
  return { ...DEFAULT_TUTORIAL_STATE, status: state.status === 'new' ? 'new' : 'active' }
}

/**
 * 걸음으로 옮긴다(전체 여정에서 고른 걸음, 이전 걸음). 그 걸음의 세부 상태(열었는지, 막힌 까닭)는 새로 시작하고,
 * 쓰던 문장은 걸음마다 따로 남아 있어 그대로 이어진다.
 * @param state - 지금 상태.
 * @param index - 옮길 걸음(전체 순서).
 * @returns 바뀐 상태.
 */
export function withStep(state: TutorialState, index: number): TutorialState {
  const next = stepAt(index).index
  if (next === state.step && !state.chapterEnd) return state
  return { ...state, step: next, chapterEnd: false, opened: false, trouble: null }
}

/**
 * 걸음을 끝낸 것으로 남기고 다음으로 넘어간다. 장의 마지막 걸음이면 넘어가지 않고 돌아보기 화면을 연다.
 * 한 번 끝낸 걸음의 시각은 고치지 않는다. 지금 걸음이 아닌 걸음을 끝냈다고 하면 표시만 남긴다.
 * @param state - 지금 상태.
 * @param key - 끝낸 걸음.
 * @param now - 지금 시각(ms).
 * @returns 바뀐 상태.
 */
export function withStepDone(state: TutorialState, key: StepKey, now: number): TutorialState {
  const done = state.done[key] === undefined ? { ...state.done, [key]: now } : state.done
  const current = stepAt(state.step)
  const cleared = { ...state, done, pending: state.pending?.step === key ? null : state.pending }
  if (current.key !== key) return cleared
  const { [key]: _sent, ...drafts } = cleared.drafts
  const { [key]: _caret, ...carets } = cleared.carets
  const base = { ...cleared, drafts, carets, trouble: null, opened: false }
  const lastOfChapter = current.order === chapterOf(current).steps.length - 1
  if (lastOfChapter) return { ...base, chapterEnd: true }
  return { ...base, step: current.index + 1 }
}

/**
 * 장을 마친 돌아보기에서 다음 장으로 간다: 다음 장의 첫 걸음, 마을 화면. 마지막 장이면 튜토리얼을 마친 것으로 남긴다.
 * @param state - 지금 상태.
 * @returns 바뀐 상태.
 */
export function withNextChapter(state: TutorialState): TutorialState {
  const chapter = stepAt(state.step).chapter
  if (chapter >= CHAPTERS.length - 1) return { ...state, status: 'finished', chapterEnd: false, mode: 'town' }
  return { ...state, step: firstStepOf(chapter + 1), chapterEnd: false, opened: false, trouble: null, mode: 'town', talkFolded: false }
}

/**
 * 쓰던 문장과 커서를 남긴다.
 * @param state - 지금 상태.
 * @param key - 걸음.
 * @param draft - 입력창의 글.
 * @param caret - 선택 시작·끝. 모르면 그대로 둔다.
 * @returns 바뀐 상태. 같은 값이면 같은 객체.
 */
export function withDraft(
  state: TutorialState, key: StepKey, draft: string, caret?: readonly [number, number],
): TutorialState {
  const body = draft.slice(0, DRAFT_LIMIT)
  const before = state.carets[key]
  const sameCaret = caret === undefined || (before !== undefined && before[0] === caret[0] && before[1] === caret[1])
  if (state.drafts[key] === body && sameCaret) return state
  return {
    ...state,
    drafts: { ...state.drafts, [key]: body },
    carets: caret === undefined ? state.carets : { ...state.carets, [key]: caret },
  }
}

/**
 * 전체 걸음 가운데 끝낸 수.
 * @param state - 지금 상태.
 * @returns 수.
 */
export function doneTotal(state: TutorialState): number {
  return STEPS.filter(item => state.done[item.key] !== undefined).length
}

/**
 * 튜토리얼 상태 저장소를 만든다. 되살린 값을 곧바로 {@link normalizeTutorialState}로 골라 다시 쓴다.
 * @param name - localStorage 키.
 * @returns 저장소.
 */
export function createTutorialStore(name: string): SnapshotStore<TutorialState> {
  const store = createSnapshotStore<TutorialState>(DEFAULT_TUTORIAL_STATE, { persist: { name } })
  const restored = store.getSnapshot()
  const normalized = restored === DEFAULT_TUTORIAL_STATE ? restored : normalizeTutorialState(restored)
  if (normalized !== restored) store.set(normalized)
  return store
}

/**
 * 이 기기의 저장 키. 계정을 알면 계정마다 따로 둔다.
 * @param username - MoRan 계정 id. 모르면 null.
 * @returns localStorage 키.
 */
export function tutorialStorageKey(username: string | null): string {
  return username === null || username === '' ? 'moran.world.tutorial' : `moran.world.tutorial.${username}`
}
