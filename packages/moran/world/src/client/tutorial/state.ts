/**
 * 튜토리얼 진행 상태. 마을 탐험과 나란히 실습이 같은 저장소 하나를 읽고 쓴다: 지금 걸음, 끝낸 걸음, 쓰던 문장과 커서,
 * 실습 대화와 앱 파일, 실전 연동 상태(`live` vs `sim`), 보낸 뒤 기다리는 요청. 기기 로컬(localStorage)에 남아 앱을 다시 열어도 이어진다.
 */
import { createSnapshotStore, type SnapshotStore } from '@deepseek-ai/dsh-client-store'
import { EMPTY_ATLAS, readAtlas, type AtlasProgress } from './atlas.ts'
import {
  CHAPTER_IDS, chapterCleared, chapterIndexOf, chapterOf, CHAPTERS, firstStepOf, stepIndexOf, STEP_KEYS, stepAt, STEPS,
  type ChapterId, type StepKey,
} from './course.ts'

/** 저장 형식 판. v2에서 개편된 v3(7장 34걸음)로 옮겨 온다. */
export const TUTORIAL_STATE_VERSION = 3

const CH5_KEYS: readonly StepKey[] = [
  'introSkill', 'enableInterview', 'interview', 'draftPrd', 'approvePrd', 'usePrd',
]

/** 5장 오프라인 모의 연습에서 선택하는 메모 안내 문구 방식. */
export type SimInterviewMemoChoice = 'color' | 'action' | 'custom'

/** 5·6·7장 오프라인 모의 연습(`sim`) 전용 인터뷰·PRD 상태(실전 파일·플러그인과 분리). */
export interface SimInterviewState {
  /** 18걸음 비교 문제 통과 여부. */
  readonly step18Checked: boolean
  /** 19걸음 모의 인터뷰 플러그인 켜짐 여부. */
  readonly enabled: boolean
  /** 20걸음 현재 진행 중인 모의 질문 번호(1~4). */
  readonly currentQuestion: number
  /** 20걸음 학생 기록 공개 방식 답안. */
  readonly visibilityAnswer: string
  /** 20걸음 선택한 메모 안내 유형. */
  readonly memoChoice: SimInterviewMemoChoice | null
  /** 20걸음 확정한 메모 안내 문구 원문. */
  readonly memoText: string
  /** 20걸음 보류 기록 예시. */
  readonly deferredTopic: string
  /** 20걸음 이전 결정 수정 경험 여부. */
  readonly revisedOnce: boolean
  /** 21걸음 모의 PRD 초안 생성 여부. */
  readonly draftGenerated: boolean
  /** 22걸음 모의 PRD 직접 수정 경험 여부. */
  readonly draftEdited: boolean
  /** 22·30걸음 승인한 모의 PRD 버전 (`0` = 미승인, `1` = 5장 승인, `2` = 7장 확장 승인). */
  readonly approvedVersion: number
  /** 마지막 승인한 모의 PRD 마크다운 스냅샷. */
  readonly approvedMarkdown: string
  /** 23·25걸음 구현 요청에 선택된 요구사항 코드. */
  readonly selectedReqIds: readonly string[]
  /** 23걸음 '승인만 하고 여기서 마치기' 체험 여부. */
  readonly finishedDesignOnlyOnce: boolean
  /** 23걸음 6장 전달 준비 완료 여부. */
  readonly handoffPrepared: boolean
  /** 30걸음 7장 지도 확장 모의 PRD 승인 여부. */
  readonly ch7ExtendedApproved: boolean
  /** 30걸음 모의 지도 탐구 질문 문구. */
  readonly ch7MapQuestion: string
}

/** 5·6·7장 실전 연동(`live`) 인터뷰·디스크 PRD 브리지 상태. */
export interface LiveInterviewBridgeState {
  /** 18걸음 사전 질문 이유 점검 완료 여부. */
  readonly introChecked: boolean
  /** 실제 `@morancode/interview` 플러그인 활성화 확인 여부. */
  readonly pluginEnabled: boolean
  /** 실제 인터뷰 워크플로 단계. */
  readonly phase: string
  /** 실제 세션에서 기록된 결정 건수. */
  readonly decisionCount: number
  /** 실제 목표 PRD 상대 경로 (`school-bio-atlas-plan/PRD.md`). */
  readonly prdPath: string
  /** 디스크 PRD 존재 여부. */
  readonly prdExists: boolean
  /** 현재 디스크 PRD SHA-256. */
  readonly prdSha256: string | null
  /** 승인된 최신 버전 번호. */
  readonly approvedVersion: number
  /** 승인된 버전의 SHA-256. */
  readonly approvedSha256: string | null
  /** 승인 후 디스크 PRD가 외부에서 변경됐는지 여부. */
  readonly externalModified: boolean
  /** 디스크 PRD에서 읽은 고정 메모 안내 문구 원문. */
  readonly memoGuidanceCopy: string
  /** 디스크 PRD 요구사항 개수. */
  readonly requirementsCount: number
  /** 디스크 PRD 완료 기준 개수. */
  readonly criteriaCount: number
  /** 승인 후 6장으로 전달 준비를 마쳤는지 여부. */
  readonly handedOffToCh6: boolean
  /** 실제 구현 요청 전송 횟수. */
  readonly handoffSentCount: number
  /** 승인 전 `school-bio-atlas/index.html` 해시 기록(불변 검증용). */
  readonly appHashBeforeApproval: string | null
  /** 7장 확장 버전 승인 번호. */
  readonly ch7ExtendedApprovedVersion: number
}

/** 기본 오프라인 모의 인터뷰 상태. */
export const INITIAL_SIM_INTERVIEW: SimInterviewState = {
  step18Checked: false,
  enabled: false,
  currentQuestion: 1,
  visibilityAnswer: '',
  memoChoice: null,
  memoText: '',
  deferredTopic: '',
  revisedOnce: false,
  draftGenerated: false,
  draftEdited: false,
  approvedVersion: 0,
  approvedMarkdown: '',
  selectedReqIds: ['R1', 'R2', 'R3', 'R4'],
  finishedDesignOnlyOnce: false,
  handoffPrepared: false,
  ch7ExtendedApproved: false,
  ch7MapQuestion: '',
}

/** 기본 실전 인터뷰 브리지 상태. */
export const INITIAL_LIVE_INTERVIEW: LiveInterviewBridgeState = {
  introChecked: false,
  pluginEnabled: false,
  phase: 'idle',
  decisionCount: 0,
  prdPath: 'school-bio-atlas-plan/PRD.md',
  prdExists: false,
  prdSha256: null,
  approvedVersion: 0,
  approvedSha256: null,
  externalModified: false,
  memoGuidanceCopy: '',
  requirementsCount: 0,
  criteriaCount: 0,
  handedOffToCh6: false,
  handoffSentCount: 0,
  appHashBeforeApproval: null,
  ch7ExtendedApprovedVersion: 0,
}

/**
 * 튜토리얼이 어디까지 왔는지.
 * - `new`: 아직 시작도 건너뛰기도 하지 않았다(모모가 권한다).
 * - `active`: 진행 중. 상단 전환 줄이 마을 탐험·나란히 실습 두 칸이 된다.
 * - `paused`: 잠시 멈췄다. 진행은 남고 화면은 평소대로 돌아간다.
 * - `skipped`: 건너뛰었다. 언제든 다시 시작할 수 있다.
 * - `finished`: 실전 과정을 다 마쳤다.
 */
export type TutorialStatus = 'new' | 'active' | 'paused' | 'skipped' | 'finished'

/** 튜토리얼의 두 화면: 마을 탐험(B)과 나란히 실습(C). */
export type TutorialMode = 'town' | 'studio'

/** 실습 모드: 실전 연동(`live`) vs 오프라인 모의 연습(`sim`). */
export type TutorialTrack = 'live' | 'sim'

/** 마지막 요청이 걸음을 끝내지 못한 까닭. */
export type TutorialTrouble =
  /** 오류로 끝났다(네트워크, 로그인 만료 등). */
  | 'failed'
  /** 사용자가 멈췄다. */
  | 'cancelled'
  /** 끝났지만 열어 볼 파일이 없다. */
  | 'nofile'
  /** 파일은 있지만 현재 걸음의 요구 기능이 빠져 있다. */
  | 'incomplete'
  /** 파일에 비밀 키·민감 정보가 포함되어 차단되었다. */
  | 'secret'

/** 실전 연동 상태(비밀 키·비밀번호는 절대 저장하지 않는다). */
export interface LiveIntegrationState {
  readonly projectDir: string | null
  readonly repoName: string
  readonly repoUrl: string | null
  readonly v1Commit: string | null
  readonly v2Commit: string | null
  readonly vercelProject: string
  readonly vercelUrl: string | null
  readonly vercelPublic: boolean
  readonly supabaseDeployed: boolean
  readonly supabaseRef: string | null
  readonly supabaseUrl: string | null
  readonly classId: string | null
  readonly teacherEmail: string | null
  readonly team1Email: string | null
  readonly team2Email: string | null
}

/** 실전 연동 초기 상태. */
export const EMPTY_LIVE_INTEGRATION: LiveIntegrationState = {
  projectDir: null,
  repoName: 'school-bio-atlas',
  repoUrl: null,
  v1Commit: null,
  v2Commit: null,
  vercelProject: 'school-bio-atlas',
  vercelUrl: null,
  vercelPublic: false,
  supabaseDeployed: false,
  supabaseRef: null,
  supabaseUrl: null,
  classId: null,
  teacherEmail: null,
  team1Email: null,
  team2Email: null,
}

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
  /** 입문을 마친 뒤 직접 연 실습은 다음 실행에 자동으로 열지 않는다. */
  reviewing: boolean
  mode: TutorialMode
  /** 실전 연동('live')과 오프라인 모의 연습('sim')을 명확히 구분한다. */
  track: TutorialTrack
  /** 지금 걸음(전체 순서). */
  step: number
  /** 실전 연동에서 걸음마다 처음 끝낸 시각(ms). */
  done: Readonly<Partial<Record<StepKey, number>>>
  /** 오프라인 모의 연습에서 끝낸 시각(ms). 실전 진도(`done`)와 분리한다. */
  simDone: Readonly<Partial<Record<StepKey, number>>>
  /** 장마다 목적지 건물에 닿은 적이 있는지. */
  arrived: Readonly<Partial<Record<ChapterId, true>>>
  /** 장의 마지막 걸음을 끝내고 돌아보기 화면에 있는지. */
  chapterEnd: boolean
  /** 실전 연동 걸음별 통과 상태. */
  passed: Readonly<Partial<Record<StepKey, true>>>
  /** 오프라인 모의 연습 걸음별 통과 상태. */
  simPassed: Readonly<Partial<Record<StepKey, true>>>
  atlas: AtlasProgress
  live: LiveIntegrationState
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
  /** 실습 앱 파일(절대 경로). 6장까지 같은 도감을 쓴다. */
  appPath: string | null
  /** 이 걸음에서 실제 파일을 미리보기로 열었는지. */
  opened: boolean
  /** 마을의 모모 안내창을 접었는지. */
  talkFolded: boolean
  /** 오프라인 모의 연습(`sim`) 인터뷰 상태. */
  simInterview: SimInterviewState
  /** 실전 연동(`live`) 인터뷰 브리지 상태. */
  liveInterview: LiveInterviewBridgeState
  /** v2 저장에서 v3으로 옮겨 왔는지 여부. */
  v2MigratedNotice: boolean
  /** v2 28걸음 완주자가 새 5장 여섯 걸음만 추가로 진행 중인지 여부. */
  v2CompleterNeedsCh5: boolean
}

/** 처음 여는 사람의 상태. */
export const DEFAULT_TUTORIAL_STATE: TutorialState = {
  version: TUTORIAL_STATE_VERSION,
  status: 'new',
  reviewing: false,
  mode: 'town',
  track: 'live',
  step: 0,
  done: {},
  simDone: {},
  arrived: {},
  chapterEnd: false,
  passed: {},
  simPassed: {},
  atlas: EMPTY_ATLAS,
  live: EMPTY_LIVE_INTEGRATION,
  drafts: {},
  carets: {},
  pending: null,
  trouble: null,
  sessionId: null,
  workspaceId: null,
  appPath: null,
  opened: false,
  talkFolded: false,
  simInterview: INITIAL_SIM_INTERVIEW,
  liveInterview: INITIAL_LIVE_INTERVIEW,
  v2MigratedNotice: false,
  v2CompleterNeedsCh5: false,
}

const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value)
const text = (value: unknown): value is string => typeof value === 'string'
const record = (value: unknown): Record<string, unknown> =>
  typeof value === 'object' && value !== null ? value as Record<string, unknown> : {}
const STATUSES: readonly TutorialStatus[] = ['new', 'active', 'paused', 'skipped', 'finished']
const TROUBLES: readonly TutorialTrouble[] = ['failed', 'cancelled', 'nofile', 'incomplete', 'secret']
const isStepKey = (value: unknown): value is StepKey => STEP_KEYS.some(key => key === value)

/** 쓰던 문장 하나의 최대 길이. 넘는 글은 잘라 남긴다(저장소가 터지지 않게). */
const DRAFT_LIMIT = 4000

function readOptText(value: unknown, limit = 500): string | null {
  return text(value) && value.trim() !== '' ? value.trim().slice(0, limit) : null
}

function readHttpText(value: unknown): string | null {
  const s = readOptText(value, 400)
  if (s === null) return null
  try {
    const parsed = new URL(s)
    return parsed.protocol === 'https:' || parsed.protocol === 'http:' ? parsed.toString() : null
  } catch {
    // Ignore malformed saved URLs when restoring local state.
    return null
  }
}

function readLiveIntegration(raw: unknown): LiveIntegrationState {
  const v = record(raw)
  const d = EMPTY_LIVE_INTEGRATION
  return {
    projectDir: readOptText(v.projectDir, 1024),
    repoName: readOptText(v.repoName, 80) ?? d.repoName,
    repoUrl: readHttpText(v.repoUrl),
    v1Commit: readOptText(v.v1Commit, 64),
    v2Commit: readOptText(v.v2Commit, 64),
    vercelProject: readOptText(v.vercelProject, 100) ?? d.vercelProject,
    vercelUrl: readHttpText(v.vercelUrl),
    vercelPublic: v.vercelPublic === true,
    supabaseDeployed: v.supabaseDeployed === true,
    supabaseRef: readOptText(v.supabaseRef, 40),
    supabaseUrl: readHttpText(v.supabaseUrl),
    classId: readOptText(v.classId, 80),
    teacherEmail: readOptText(v.teacherEmail, 120),
    team1Email: readOptText(v.team1Email, 120),
    team2Email: readOptText(v.team2Email, 120),
  }
}

function readPending(value: unknown): PendingRequest | null {
  const v = record(value)
  if (!isStepKey(v.step) || !text(v.sessionId) || !text(v.text) || !finite(v.since)) return null
  return { step: v.step, sessionId: v.sessionId, text: v.text.slice(0, DRAFT_LIMIT), since: v.since }
}

function readSimInterview(value: unknown): SimInterviewState {
  const v = record(value)
  const memoChoice = v.memoChoice === 'color' || v.memoChoice === 'action' || v.memoChoice === 'custom'
    ? v.memoChoice
    : null
  const selected = Array.isArray(v.selectedReqIds)
    ? v.selectedReqIds.filter((item): item is string => text(item) && item !== '')
    : INITIAL_SIM_INTERVIEW.selectedReqIds
  return {
    step18Checked: v.step18Checked === true,
    enabled: v.enabled === true,
    currentQuestion: finite(v.currentQuestion) ? Math.max(1, Math.min(4, Math.floor(v.currentQuestion))) : 1,
    visibilityAnswer: text(v.visibilityAnswer) ? v.visibilityAnswer : '',
    memoChoice,
    memoText: text(v.memoText) ? v.memoText.slice(0, 400) : '',
    deferredTopic: text(v.deferredTopic) ? v.deferredTopic.slice(0, 400) : '',
    revisedOnce: v.revisedOnce === true,
    draftGenerated: v.draftGenerated === true,
    draftEdited: v.draftEdited === true,
    approvedVersion: finite(v.approvedVersion) ? Math.max(0, Math.floor(v.approvedVersion)) : 0,
    approvedMarkdown: text(v.approvedMarkdown) ? v.approvedMarkdown.slice(0, 16000) : '',
    selectedReqIds: selected.length > 0 ? selected : INITIAL_SIM_INTERVIEW.selectedReqIds,
    finishedDesignOnlyOnce: v.finishedDesignOnlyOnce === true,
    handoffPrepared: v.handoffPrepared === true,
    ch7ExtendedApproved: v.ch7ExtendedApproved === true,
    ch7MapQuestion: text(v.ch7MapQuestion) ? v.ch7MapQuestion.slice(0, 400) : '',
  }
}

function readLiveInterview(value: unknown): LiveInterviewBridgeState {
  const v = record(value)
  return {
    introChecked: v.introChecked === true,
    pluginEnabled: v.pluginEnabled === true,
    phase: text(v.phase) ? v.phase : 'idle',
    decisionCount: finite(v.decisionCount) ? Math.max(0, Math.floor(v.decisionCount)) : 0,
    prdPath: text(v.prdPath) ? v.prdPath : INITIAL_LIVE_INTERVIEW.prdPath,
    prdExists: v.prdExists === true,
    prdSha256: readOptText(v.prdSha256, 128),
    approvedVersion: finite(v.approvedVersion) ? Math.max(0, Math.floor(v.approvedVersion)) : 0,
    approvedSha256: readOptText(v.approvedSha256, 128),
    externalModified: v.externalModified === true,
    memoGuidanceCopy: text(v.memoGuidanceCopy) ? v.memoGuidanceCopy.slice(0, 400) : '',
    requirementsCount: finite(v.requirementsCount) ? Math.max(0, Math.floor(v.requirementsCount)) : 0,
    criteriaCount: finite(v.criteriaCount) ? Math.max(0, Math.floor(v.criteriaCount)) : 0,
    handedOffToCh6: v.handedOffToCh6 === true,
    handoffSentCount: finite(v.handoffSentCount) ? Math.max(0, Math.floor(v.handoffSentCount)) : 0,
    appHashBeforeApproval: readOptText(v.appHashBeforeApproval, 128),
    ch7ExtendedApprovedVersion: finite(v.ch7ExtendedApprovedVersion) ? Math.max(0, Math.floor(v.ch7ExtendedApprovedVersion)) : 0,
  }
}

/**
 * 저장소에서 읽은 값을 지금 판(v3)의 상태로 고른다. v2 저장본은 걸음·통과 기록·쓰던 글·대화·실전 연동 상태를
 * 모두 보존한 채 7장 34걸음 인덱스로 안전하게 이전한다.
 * @param raw - localStorage에서 되살린 값.
 * @returns 쓸 수 있는 상태.
 */
export function normalizeTutorialState(raw: unknown): TutorialState {
  if (typeof raw !== 'object' || raw === null) return DEFAULT_TUTORIAL_STATE
  const v = raw as Record<string, unknown>
  if (v.version !== TUTORIAL_STATE_VERSION && v.version !== 2) return DEFAULT_TUTORIAL_STATE
  const isV2 = v.version === 2
  const d = DEFAULT_TUTORIAL_STATE
  const passed: Partial<Record<StepKey, true>> = {}
  const simPassed: Partial<Record<StepKey, true>> = {}
  const done: Partial<Record<StepKey, number>> = {}
  const simDone: Partial<Record<StepKey, number>> = {}
  const drafts: Partial<Record<StepKey, string>> = {}
  const carets: Partial<Record<StepKey, readonly [number, number]>> = {}
  const [rawDone, rawSimDone, rawDrafts, rawCarets, rawArrived] = [
    record(v.done), record(v.simDone), record(v.drafts), record(v.carets), record(v.arrived),
  ]
  const rawPassed = record(v.passed)
  const rawSimPassed = record(v.simPassed)
  for (const key of STEP_KEYS) {
    if (rawPassed[key] === true) passed[key] = true
    if (rawSimPassed[key] === true) simPassed[key] = true
    const at = rawDone[key]
    if (finite(at)) done[key] = at
    const simAt = rawSimDone[key]
    if (finite(simAt)) simDone[key] = simAt
    const draft = rawDrafts[key]
    if (text(draft)) drafts[key] = draft.slice(0, DRAFT_LIMIT)
    const caret = rawCarets[key]
    if (Array.isArray(caret) && finite(caret[0]) && finite(caret[1]) && caret[0] >= 0 && caret[1] >= caret[0]) {
      carets[key] = [caret[0], caret[1]]
    }
  }
  const arrived: Partial<Record<ChapterId, true>> = {}
  for (const id of CHAPTER_IDS) if (rawArrived[id] === true) arrived[id] = true

  let status = STATUSES.find(item => item === v.status) ?? d.status
  const track = v.track === 'sim' ? 'sim' : 'live'
  const rawStep = finite(v.step) ? Math.floor(v.step) : 0
  let step = stepAt(rawStep).index
  let chapterEnd = v.chapterEnd === true
  let v2MigratedNotice = v.v2MigratedNotice === true
  let v2CompleterNeedsCh5 = v.v2CompleterNeedsCh5 === true

  if (isV2) {
    const hasProgress = status === 'active' || status === 'paused' || status === 'finished'
      || Object.keys(done).length > 0 || Object.keys(simDone).length > 0
      || Object.keys(drafts).length > 0
    if (hasProgress) v2MigratedNotice = true
    const v2Keys = STEP_KEYS.filter(key => !CH5_KEYS.includes(key))
    const doneMap = track === 'sim' ? simDone : done
    const isCompleter = status === 'finished' || v2Keys.every(key => doneMap[key] !== undefined)
    if (isCompleter) {
      const ch5Remaining = CH5_KEYS.some(key => doneMap[key] === undefined)
      if (ch5Remaining) {
        status = 'active'
        step = stepIndexOf('introSkill')
        chapterEnd = false
        v2CompleterNeedsCh5 = true
      }
    } else {
      // v2의 0..16걸음(1~4장)은 그대로 두고, 17..27걸음(구 5·6장)만 6칸(+6) 뒤로 옮긴다.
      const shifted = rawStep >= 17 ? rawStep + CH5_KEYS.length : rawStep
      step = stepAt(shifted).index
      v2CompleterNeedsCh5 = false
    }
  }

  return {
    version: TUTORIAL_STATE_VERSION,
    status,
    reviewing: !isV2 && status === 'active' && v.reviewing === true,
    mode: v.mode === 'studio' ? 'studio' : 'town',
    track,
    step,
    done,
    simDone,
    arrived,
    chapterEnd,
    passed,
    simPassed,
    atlas: readAtlas(v.atlas),
    live: readLiveIntegration(v.live),
    drafts,
    carets,
    pending: readPending(v.pending),
    trouble: TROUBLES.find(item => item === v.trouble) ?? null,
    sessionId: text(v.sessionId) && v.sessionId !== '' ? v.sessionId : null,
    workspaceId: text(v.workspaceId) && v.workspaceId !== '' ? v.workspaceId : null,
    appPath: text(v.appPath) && v.appPath !== '' ? v.appPath : null,
    opened: v.opened === true,
    talkFolded: v.talkFolded === true,
    simInterview: readSimInterview(v.simInterview),
    liveInterview: readLiveInterview(v.liveInterview),
    v2MigratedNotice,
    v2CompleterNeedsCh5,
  }
}

/**
 * 현재 활성 트랙(`live` 또는 `sim`)의 완료 기록 맵.
 * @param state - 지금 상태.
 * @returns 활성 트랙의 `done` 맵.
 */
export function activeDone(state: TutorialState): Readonly<Partial<Record<StepKey, number>>> {
  return state.track === 'sim' ? state.simDone : state.done
}

/**
 * 현재 활성 트랙(`live` 또는 `sim`)의 통과 기록 맵.
 * @param state - 지금 상태.
 * @returns 활성 트랙의 `passed` 맵.
 */
export function activePassed(state: TutorialState): Readonly<Partial<Record<StepKey, true>>> {
  return state.track === 'sim' ? state.simPassed : state.passed
}

/**
 * 실전 연동(`live`)과 오프라인 모의 연습(`sim`) 트랙을 전환한다.
 * @param state - 지금 상태.
 * @param track - 전환할 트랙.
 * @returns 바뀐 상태.
 */
export function withTrack(state: TutorialState, track: TutorialTrack): TutorialState {
  return state.track === track ? state : { ...state, track, chapterEnd: false, trouble: null }
}

/**
 * 실전 연동 상태(`live`)를 부분 갱신한다.
 * @param state - 지금 상태.
 * @param patch - 바꿀 필드.
 * @returns 바뀐 상태.
 */
export function withLivePatch(state: TutorialState, patch: Partial<LiveIntegrationState>): TutorialState {
  const next = { ...state.live, ...patch }
  return { ...state, live: next }
}

/**
 * 오프라인 모의 인터뷰 상태(`simInterview`)를 부분 갱신한다. 실전 연동 상태에는 손대지 않는다.
 * @param state - 지금 상태.
 * @param patch - 바꿀 필드.
 * @returns 바뀐 상태.
 */
export function withSimInterviewPatch(state: TutorialState, patch: Partial<SimInterviewState>): TutorialState {
  return { ...state, simInterview: { ...state.simInterview, ...patch } }
}

/**
 * 실전 연동 인터뷰 브리지 상태(`liveInterview`)를 부분 갱신한다. 오프라인 모의 상태에는 손대지 않는다.
 * @param state - 지금 상태.
 * @param patch - 바꿀 필드.
 * @returns 바뀐 상태.
 */
export function withLiveInterviewPatch(state: TutorialState, patch: Partial<LiveInterviewBridgeState>): TutorialState {
  return { ...state, liveInterview: { ...state.liveInterview, ...patch } }
}

/**
 * 튜토리얼을 시작하거나 이어 간다. 처음이면 1장 첫 걸음의 마을 화면에서, 멈췄거나 건너뛴 뒤면 하던 걸음에서 이어진다.
 * 다 마친 뒤 다시 부르면 진행을 남긴 채 돌아보기로 들어간다.
 * @param state - 지금 상태.
 * @returns 진행 중 상태. 이미 진행 중이면 같은 객체.
 */
export function withTutorialStarted(state: TutorialState): TutorialState {
  if (state.status === 'active') return state
  return { ...state, status: 'active', mode: 'town', talkFolded: false, reviewing: state.status === 'finished' }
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
  if (state.reviewing) return { ...state, status: 'finished', reviewing: false }
  return { ...state, status }
}

/**
 * 처음부터 다시 한다. 진행·문장·기다리던 요청을 지우고 1장 첫 걸음으로 돌아간다. 실습으로 만든 파일과 대화, 전시 작품은
 * 그대로 남는다(이 상태는 그 위치만 잊는다).
 * @param state - 지금 상태.
 * @returns 처음 상태(진행 중이었으면 진행 중으로 남는다).
 */
export function withTutorialReset(state: TutorialState): TutorialState {
  return { ...DEFAULT_TUTORIAL_STATE, status: state.status === 'new' ? 'new' : 'active', track: state.track }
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
 * `sim` 트랙이면 `simDone`에만 남기고 `done`에는 절대 섞지 않는다.
 * @param state - 지금 상태.
 * @param key - 끝낸 걸음.
 * @param now - 지금 시각(ms).
 * @returns 바뀐 상태.
 */
export function withStepDone(state: TutorialState, key: StepKey, now: number): TutorialState {
  const isSim = state.track === 'sim'
  const done = isSim
    ? state.done
    : (state.done[key] === undefined ? { ...state.done, [key]: now } : state.done)
  const simDone = isSim
    ? (state.simDone[key] === undefined ? { ...state.simDone, [key]: now } : state.simDone)
    : state.simDone
  const current = stepAt(state.step)
  const cleared = { ...state, done, simDone, pending: state.pending?.step === key ? null : state.pending }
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
  const doneMap = activeDone(state)
  const interviewChapter = chapterIndexOf('interview')
  const allCleared = STEPS.every(item => doneMap[item.key] !== undefined)
  if (allCleared && (chapter >= CHAPTERS.length - 1 || (chapter === interviewChapter && state.v2CompleterNeedsCh5))) {
    return {
      ...state,
      status: state.track === 'live' ? 'finished' : state.status,
      reviewing: state.track !== 'live' && state.reviewing,
      chapterEnd: false,
      mode: 'town',
      v2CompleterNeedsCh5: false,
    }
  }
  if (chapter >= CHAPTERS.length - 1) {
    const missing = STEPS.find(item => doneMap[item.key] === undefined)
    return missing === undefined ? state : withStep(state, missing.index)
  }
  const ch5StillCleared = chapter === interviewChapter && chapterCleared(interviewChapter, doneMap)
  return {
    ...state,
    step: firstStepOf(chapter + 1),
    chapterEnd: false,
    opened: false,
    trouble: null,
    mode: 'town',
    talkFolded: false,
    v2CompleterNeedsCh5: ch5StillCleared ? false : state.v2CompleterNeedsCh5,
  }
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
 * 현재 활성 트랙에서 전체 걸음 가운데 끝낸 수.
 * @param state - 지금 상태.
 * @returns 수.
 */
export function doneTotal(state: TutorialState): number {
  const doneMap = activeDone(state)
  return STEPS.filter(item => doneMap[item.key] !== undefined).length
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
  // 복습 중 닫았거나 구판 입문을 마쳤다면 다음 실행은 작업에서 시작한다.
  // 구판의 새 5장 위치·안내는 마이그레이션 결과를 그대로 두어 직접 열 수 있게 한다.
  if (normalized.reviewing || (normalized.v2CompleterNeedsCh5 && restored.status === 'finished')) {
    store.set({ ...normalized, status: 'finished', reviewing: false })
  } else if (normalized !== restored) store.set(normalized)
  return store
}

/**
 * 이 기기의 저장 키. 계정을 알면 계정마다 따로 둔다.
 * @param username - MoRan 계정 id. 모르면 null.
 * @returns localStorage 키.
 */
export function tutorialStorageKey(username: string | null): string {
  return username === null || username === '' ? 'moran.world.atlas' : `moran.world.atlas.${username}`
}
