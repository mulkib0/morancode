/**
 * 모모의 상황별 안내를 고른다. 진행 상태와 지금 형편(목적지 앞인지, 걷는 중인지, AI가 일하는 중인지)만 보고 마을 안내창과
 * 실습 화면의 안내 카드가 보여 줄 것을 정한다. 문구는 사전 키로만 돌려주고, 화면과 서비스를 모르는 순수 모듈이다.
 */
import type { WorldKey } from '../locales.ts'
import { chapterOf, stepAt, type ChapterId, type CourseStep, type StepKey, type TutorialSite } from './course.ts'
import type { TutorialKey } from './locales/index.ts'
import type { TutorialState, TutorialTrouble } from './state.ts'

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
}

/** 처음 형편. */
export const INITIAL_LIVE: TutorialLive = { moving: false, atDoor: false, running: false, interactive: true, sessionOpen: false }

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

const placeOf = (site: TutorialSite): TalkKey => (site === 'greenhouse' ? 'greenhouse.name' : `place.${site}`)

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
  return item.kind === 'write' && state.pending === null && !state.chapterEnd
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

/** 실습 화면 안내 카드가 지금 보여 줄 장면. */
export type CoachScene =
  /** 첫 프롬프트의 세 단계. */
  | { readonly kind: 'ask'; readonly phase: 0 | 1 | 2 }
  /** 그 밖의 프롬프트 쓰기. */
  | { readonly kind: 'write' }
  /** 보낸 뒤 AI가 일하는 중. */
  | { readonly kind: 'running' }
  /** 요청이 걸음을 끝내지 못했다. */
  | { readonly kind: 'trouble'; readonly trouble: TutorialTrouble }
  /** 만든 앱을 연다. */
  | { readonly kind: 'open' }
  /** 앱을 눌러 보고 확인해 준다. */
  | { readonly kind: 'try' }
  /** 앱 밖에서 한 일을 확인해 준다. */
  | { readonly kind: 'confirm' }
  /** 전시관에 건다. */
  | { readonly kind: 'exhibit' }
  /** 장을 마쳤다. */
  | { readonly kind: 'end' }

/**
 * 실습 화면 안내 카드의 장면을 고른다.
 * @param state - 진행 상태.
 * @param live - 지금 형편.
 * @returns 장면.
 */
export function coachScene(state: TutorialState, live: TutorialLive): CoachScene {
  if (state.chapterEnd) return { kind: 'end' }
  const item = stepAt(state.step)
  if (item.kind === 'write') {
    if (live.running || state.pending !== null) return { kind: 'running' }
    if (state.trouble !== null) return { kind: 'trouble', trouble: state.trouble }
    return item.key === 'ask' ? { kind: 'ask', phase: state.askPhase } : { kind: 'write' }
  }
  return { kind: item.kind }
}

/**
 * 안내 카드의 큰 글과 작은 글: 첫 프롬프트는 단계마다, 기다리는 중과 막힌 때는 그 사정을, 그 밖에는 걸음의 제목과 안내를 쓴다.
 * @param scene - 지금 장면.
 * @param item - 지금 걸음.
 * @returns 큰 글과 작은 글의 사전 키.
 */
export function coachHeadline(scene: CoachScene, item: CourseStep): readonly [TutorialKey, TutorialKey] {
  if (scene.kind === 'ask') return [`tutorial.ask.${scene.phase}.title`, `tutorial.ask.${scene.phase}.tip`]
  if (scene.kind === 'running') return ['tutorial.run.title', 'tutorial.run.tip']
  if (scene.kind === 'trouble') return [`tutorial.trouble.${scene.trouble}.title`, `tutorial.trouble.${scene.trouble}.tip`]
  if (scene.kind === 'end') return ['tutorial.where.end', 'tutorial.talk.end']
  return [`tutorial.step.${item.key}.title`, `tutorial.step.${item.key}.tip`]
}

/**
 * 이 걸음의 앱을 미리보기로 열어야 다음 행동을 받을 수 있는지(눌러 보기·전시하기).
 * @param item - 걸음.
 * @returns 열어야 하면 true.
 */
export function needsOpenedApp(item: CourseStep): boolean {
  return item.kind === 'try' || item.kind === 'exhibit'
}

/**
 * 전시 작품의 제목 키: 6장은 내 단원 퀴즈, 나머지는 기포 카운터.
 * @param chapter - 장.
 * @returns 사전 키.
 */
export function exhibitTitleKey(chapter: ChapterId): TalkKey {
  return chapter === 'own' ? 'tutorial.exhibit.title.own' : 'tutorial.exhibit.title.first'
}
