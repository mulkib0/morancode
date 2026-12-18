/**
 * 모모의 상황별 안내를 고른다. 진행 상태와 지금 형편(목적지 앞인지, 걷는 중인지, AI가 일하는 중인지, 실전 연동 미리보기 상태)만
 * 보고 마을 안내창과 실습 화면의 안내 카드가 보여 줄 것을 정한다. 문구는 사전 키로만 돌려주고, 화면과 서비스를 모르는 순수 모듈이다.
 */
import type { InterviewReadSnapshot } from '@morancode/interview/types'
import type {
  TutorialAppCheck,
  TutorialEnvStatus,
  TutorialGitCompareResult,
  TutorialGitFiles,
  TutorialSupabaseAuditResult,
} from '../../types.ts'
import type { WorldKey } from '../locales.ts'
import { chapterOf, stepAt, type ChapterId, type StepKey, type TutorialSite } from './course.ts'
import type { TutorialKey } from './locales/index.ts'
import { activePassed, type TutorialState } from './state.ts'

/** 실시간 미리보기 iframe 안에서 발생한 상호작용 요약. */
export interface PreviewTelemetryEvent {
  readonly at: number
  readonly event: string
  readonly tag: string
  readonly text: string
  readonly value: string
}

/** 현재 세션 메모리에만 유지되는 수업 실습 계정 정보(디스크/저장소에 저장하지 않음). */
export interface DemoAccountCredentials {
  readonly teacherEmail: string
  readonly teacherPassword: string
  readonly team1Email: string
  readonly team1Password: string
  readonly team2Email: string
  readonly team2Password: string
}

/** 저장되지 않는 지금 형편. */
export interface TutorialLive {
  /** 목적지로 걸어가는 중인지(모모의 단추·간판·핀·가장자리 안내로 출발했다). */
  readonly moving: boolean
  /** 캐릭터가 목적지 문 앞에 서 있는지. */
  readonly atDoor: boolean
  /** 실습 대화에서 AI가 일하는 중인지. */
  readonly running: boolean
  /** 미리보기가 스크립트를 실행하는지(설정의 ‘코딩 보기 표시’). 꺼져 있으면 버튼이 눌리지 않는다. */
  readonly interactive: boolean
  /** 실습 대화가 주 화면에 열려 있는지. */
  readonly sessionOpen: boolean
  readonly chat?: boolean
  /** 실전 연동: 패킹된 실제 앱 미리보기 HTML. */
  readonly previewHtml: string | null
  /** 실전 연동: 파일 수정 시각 기반 미리보기 버전 토큰. */
  readonly previewVersion: number | null
  /** 실전 연동: 현재 걸음 기능 점검 목록. */
  readonly previewChecks: readonly TutorialAppCheck[]
  /** 실전 연동: 부족한 요구사항 코드 목록. */
  readonly missingReasons: readonly string[]
  /** 실전 연동: 감지된 비밀정보 유출 목록. */
  readonly secretIssues: readonly string[]
  /** 실전 연동: 실제 미리보기 안에서 일어난 최근 클릭·입력 기록. */
  readonly previewEvents: readonly PreviewTelemetryEvent[]
  /** 실전 연동: CLI/서비스 인증 상태. */
  readonly env: TutorialEnvStatus | null
  /** 환경 상태 조회 중인지. */
  readonly envBusy: boolean
  /** 실행 중인 실전 연동 작업 이름. */
  readonly actionBusy: string | null
  /** 마지막 실전 연동 작업의 실패 메시지. */
  readonly actionError: string | null
  /** 실전 연동: 프로젝트 파일 분류 목록. */
  readonly gitFiles: TutorialGitFiles | null
  /** 실전 연동: Git v1 vs v2 비교 결과. */
  readonly gitCompare: TutorialGitCompareResult | null
  /** 실전 연동: Supabase DB/Storage/RLS 감사 결과. */
  readonly supabaseAudit: TutorialSupabaseAuditResult | null
  /** 실전 연동: 방금 만든 실습용 교사·모둠 계정(메모리 전용). */
  readonly demoCredentials: DemoAccountCredentials | null
  /** 실전 연동: 실제 `@morancode/interview` 상태 및 디스크 PRD 스냅샷. */
  readonly interviewSnapshot: InterviewReadSnapshot | null
}

/** 처음 형편. */
export const INITIAL_LIVE: TutorialLive = {
  moving: false,
  atDoor: false,
  running: false,
  interactive: true,
  sessionOpen: false,
  previewHtml: null,
  previewVersion: null,
  previewChecks: [],
  missingReasons: [],
  secretIssues: [],
  previewEvents: [],
  env: null,
  envBusy: false,
  actionBusy: null,
  actionError: null,
  gitFiles: null,
  gitCompare: null,
  supabaseAudit: null,
  demoCredentials: null,
  interviewSnapshot: null,
}

/** 마을 안내창의 큰 단추가 하는 일. */
export type TownAction =
  /** 튜토리얼을 시작한다. */
  | 'start'
  /** 목적지로 걸어간다. */
  | 'go'
  /** 걷는 중이라 누를 수 없다. */
  | 'moving'
  /** 실습 화면으로 들어간다. */
  | 'enter'
  /** 장 돌아보기를 연다. */
  | 'result'

/** 마을 안내창 하나. 글은 사전 키와 채울 값으로 준다. */
export interface TownTalk {
  /** 이름 옆 작은 줄(어디인지). */
  readonly where: { readonly key: TalkKey; readonly arrived: boolean }
  readonly text: TalkKey
  readonly action: TownAction
  readonly label: TalkKey
  /** 작은 글 단추(‘나중에 할게요’). */
  readonly later: boolean
}

/** 안내가 쓰는 사전 키(마을 사전의 `tutorial.*`와 장소 이름). */
export type TalkKey = WorldKey | TutorialKey

const placeOf = (site: TutorialSite): TalkKey => (
  site === 'greenhouse'
    ? 'greenhouse.name'
    : site === 'fountain'
      ? 'site.fountain.name'
      : `place.${site}`
)

/**
 * 장소 이름의 사전 키.
 * @param site - 장이 열리는 곳.
 * @returns 사전 키.
 */
export function placeKey(site: TutorialSite): TalkKey {
  return placeOf(site)
}

/**
 * 지금 걸음에서 프롬프트를 쓰는 중인지: 쓰는 걸음이고 보낸 요청을 기다리지 않는다.
 * @param state - 진행 상태.
 * @returns 쓰는 중이면 true.
 */
export function isWriting(state: TutorialState): boolean {
  const item = stepAt(state.step)
  return item.kind === 'write' && !activePassed(state)[item.key] && state.pending === null && !state.chapterEnd
}

/**
 * 쓰던 문장이 있는지.
 * @param state - 진행 상태.
 * @param key - 걸음.
 * @returns 빈칸이 아닌 글이 남아 있으면 true.
 */
export function hasDraft(state: TutorialState, key: StepKey): boolean {
  return (state.drafts[key] ?? '').trim() !== ''
}

/**
 * 마을의 모모 안내창을 고른다.
 * 1. 시작 전: 튜토리얼을 권한다(잠시 멈춘 뒤에는 이어 하기를 권한다). 2. 장을 마친 뒤: 돌아보기를 권한다. 3. 쓰던 문장이 있으면 어디에 서 있든 이어 쓰기를 권한다.
 * 4. 목적지 앞: 도착 안내. 5. 걷는 중. 6. 그 밖: 금빛 길 끝의 건물로 가자고 한다.
 * @param state - 진행 상태.
 * @param live - 지금 형편.
 * @returns 안내창.
 */
export function townTalk(state: TutorialState, live: TutorialLive): TownTalk {
  if (state.status !== 'active') {
    const paused = state.status === 'paused'
    return {
      where: { key: 'tutorial.welcome.where', arrived: false },
      text: paused ? 'tutorial.notice.paused' : 'tutorial.welcome.text',
      action: 'start', label: paused ? 'tutorial.guide.continue' : 'tutorial.welcome.start', later: state.status === 'new',
    }
  }
  const item = stepAt(state.step)
  const chapter = chapterOf(item)
  if (state.chapterEnd) {
    return {
      where: { key: 'tutorial.where.end', arrived: true }, text: 'tutorial.talk.end',
      action: 'result', label: 'tutorial.cta.result', later: false,
    }
  }
  const here = live.atDoor && !live.moving
  const draft = hasDraft(state, item.key)
  const writing = isWriting(state)
  const arrived = { key: 'tutorial.where.arrived', arrived: true } as const
  const place = { key: placeOf(chapter.site), arrived: false } as const
  if (live.running || state.pending !== null) {
    return { where: here ? arrived : place, text: 'tutorial.talk.running', action: 'enter', label: 'tutorial.cta.resume', later: false }
  }
  if (draft && writing && !live.moving) {
    return { where: here ? arrived : place, text: 'tutorial.talk.arrive.draft', action: 'enter', label: 'tutorial.cta.resumeWriting', later: false }
  }
  if (here) {
    if (item.index === 0) {
      return { where: arrived, text: 'tutorial.talk.arrive.first', action: 'enter', label: 'tutorial.cta.firstPrompt', later: false }
    }
    if (writing) {
      return { where: arrived, text: 'tutorial.talk.arrive.write', action: 'enter', label: 'tutorial.cta.prompt', later: false }
    }
    return { where: arrived, text: `tutorial.step.${item.key}.tip`, action: 'enter', label: 'tutorial.cta.resume', later: false }
  }
  if (live.moving) {
    return {
      where: { key: 'tutorial.where.moving', arrived: false }, text: `tutorial.chapter.${chapter.id}.moving`,
      action: 'moving', label: 'tutorial.cta.moving', later: false,
    }
  }
  const resume = state.arrived[chapter.id] === true || item.order > 0
  return {
    where: place, text: resume ? 'tutorial.talk.resume' : `tutorial.chapter.${chapter.id}.start`,
    action: 'go', label: 'tutorial.cta.go', later: false,
  }
}

/**
 * 전시 작품의 제목 키: 첫 관찰 카드와 완성 도감.
 * @param chapter - 장.
 * @returns 사전 키.
 */
export function exhibitTitleKey(chapter: ChapterId): TalkKey {
  return chapter === 'own' ? 'tutorial.exhibit.title.own' : 'tutorial.exhibit.title.first'
}
