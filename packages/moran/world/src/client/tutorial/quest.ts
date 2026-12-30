/**
 * 마을 탐험 화면의 길 안내 한 벌을 만든다: 목적지 건물의 자리, 왼쪽 위 현재 위치 표시, 모모의 안내창. 진행 상태와 지금 형편,
 * 광장에 선 건물만 보고 정하며, 문구는 넘겨받은 `t`로 푼다. 화면과 서비스를 모르는 순수 모듈이다.
 */
import { BUILDINGS, EXPLORE_BY_ID, LOTS, type PlaceId } from '../engine/map.ts'
import type { WorldKey } from '../locales.ts'
import type { WorldBuilding } from '../service.ts'
import { greenhouseOf } from '../town.ts'
import { chapterOf, stepAt, type ChapterIcon, type CourseStep } from './course.ts'
import type { TutorialKey } from './locales/index.ts'
import type { TutorialState } from './state.ts'
import { placeKey, townTalk, type TownAction, type TutorialLive } from './talk.ts'

/** 마을 사전을 푸는 함수(마을 문구와 튜토리얼 문구). */
export type QuestTranslate = (key: WorldKey | TutorialKey, params?: Record<string, string | number>) => string

/** 목적지 건물의 지도 자리. */
export interface QuestTarget {
  /** 광장 대상 id(걸어가고 닿는 대상). */
  readonly id: PlaceId
  /** 문 앞에 서는 점. */
  readonly spot: { readonly x: number; readonly y: number }
  /** 간판 가운데. */
  readonly badge: { readonly x: number; readonly y: number }
  /** 출입 영역: 가운데 x·y와 너비·높이. */
  readonly door: readonly [number, number, number, number]
}

/**
 * 걸음이 든 장의 목적지. 식물 온실은 빈터의 초가집이고, 온실 플러그인이 꺼져 있으면 그 자리의 닫힌 온실이 대상이다.
 * @param item - 걸음.
 * @param buildings - 광장에 선 등록 건물.
 * @returns 목적지의 대상 id와 자리.
 */
export function targetOf(item: CourseStep, buildings: readonly WorldBuilding[]): QuestTarget {
  const site = chapterOf(item).site
  if (site === 'greenhouse') {
    const lot = LOTS['east-lawn']
    return { id: greenhouseOf(buildings)?.id ?? 'closed-greenhouse', spot: lot.spot, badge: lot.badge, door: lot.door }
  }
  if (site === 'fountain') {
    const fountain = EXPLORE_BY_ID.get('fountain')
    if (fountain) {
      const [w, h] = fountain.hit ?? [125, 76]
      return { id: 'fountain', spot: fountain.spot, badge: fountain.badge, door: [fountain.badge.x, fountain.badge.y, w, h] }
    }
  }
  // 장의 곳은 모두 처음부터 있는 건물이다.
  const building = BUILDINGS.find(entry => entry.id === site) as (typeof BUILDINGS)[number]
  return { id: building.id, spot: building.spot, badge: building.badge, door: building.door }
}

/** 왼쪽 위 현재 위치 표시의 세 줄. */
export interface QuestInfo {
  readonly icon: ChapterIcon
  /** ‘1장 · 첫 앱 만들기’. */
  readonly chapter: string
  /** ‘1/5걸음 · 부탁하기’. */
  readonly step: string
  /** ‘목적지 · 작업 공방’. */
  readonly goal: string
}

/** 모모의 안내창. */
export interface QuestTalk {
  /** 이름 옆 작은 줄. */
  readonly where: string
  /** 도착(또는 마침) 표시로 그릴지. */
  readonly arrived: boolean
  readonly text: string
  /** 큰 단추. */
  readonly label: string
  readonly action: TownAction
  /** ‘나중에 할게요’를 같이 보일지. */
  readonly later: boolean
  readonly folded: boolean
}

/** 광장이 그리는 길 안내 한 벌. */
export interface PlazaQuest {
  /** 목적지. 시작 전에는 null(금빛 길과 현재 위치 표시 없이 모모의 권유만 뜬다). */
  readonly target: QuestTarget | null
  /** 목적지 이름. */
  readonly place: string
  /** 캐릭터가 목적지 문 앞에 서 있는지(금빛 길을 걷고 간판을 도착 상태로 바꾼다). */
  readonly arrived: boolean
  readonly info: QuestInfo | null
  readonly talk: QuestTalk
}

/**
 * 길 안내 한 벌을 만든다. 시작 전(`new`)과 잠시 멈춘 동안(`paused`)에는 모모의 권유만, 진행 중에는 목적지·현재 위치·
 * 상황별 안내를 낸다. 건너뛰었거나 다 마친 뒤에는 아무것도 그리지 않는다.
 * @param t - 마을 사전.
 * @param state - 진행 상태.
 * @param live - 지금 형편.
 * @param buildings - 광장에 선 등록 건물.
 * @returns 길 안내. 그릴 것이 없으면 null.
 */
export function questOf(
  t: QuestTranslate, state: TutorialState, live: TutorialLive, buildings: readonly WorldBuilding[],
): PlazaQuest | null {
  if (state.status !== 'active' && state.status !== 'new' && state.status !== 'paused') return null
  const item = stepAt(state.step)
  const chapter = chapterOf(item)
  const place = t(placeKey(chapter.site))
  const title = t(`tutorial.chapter.${chapter.id}.title`)
  const talk = townTalk(state, live)
  const quest: QuestTalk = {
    where: state.status === 'active' ? t('tutorial.info.chapter', { n: item.chapter + 1, title }) : t(talk.where.key, { place }),
    arrived: talk.where.arrived,
    text: t(talk.text, { place, title: t(`tutorial.step.${item.key}.title`) }),
    label: talk.action === 'go' && item.order === 0 ? t('tutorial.atlas.startChapter', { n: item.chapter + 1 }) : t(talk.label, { place }),
    action: talk.action,
    later: talk.later,
    folded: state.talkFolded,
  }
  if (state.status !== 'active') return { target: null, place, arrived: false, info: null, talk: quest }
  const short = t(`tutorial.step.${item.key}.short`)
  return {
    target: targetOf(item, buildings),
    place,
    arrived: live.atDoor && !live.moving,
    info: {
      icon: chapter.icon,
      chapter: t('tutorial.info.chapter', { n: item.chapter + 1, title }),
      step: state.chapterEnd
        ? t('tutorial.info.review')
        : t('tutorial.info.step', { order: item.order + 1, count: chapter.steps.length, short }),
      goal: t('tutorial.info.goal', { place }),
    },
    talk: quest,
  }
}

/** 광장이 길 안내를 그릴 때 쓰는 문구와 동작. */
export interface PlazaQuestActions {
  /** 캐릭터 발밑 이름표(‘나’). */
  readonly meLabel: string
  /** 현재 위치 표시의 설명. */
  readonly infoLabel: string
  /** 가장자리 안내의 설명. */
  readonly edgeLabel: string
  /** 안내창 닫기 단추의 설명(‘안내 접기’). */
  readonly foldLabel: string
  /** 접힌 안내창을 다시 여는 단추(‘모모의 길 안내’). */
  readonly unfoldLabel: string
  /** 작은 글 단추(‘나중에 할게요’). */
  readonly laterLabel: string
  /** 현재 위치 표시를 눌렀을 때(전체 여정). */
  readonly onInfo: () => void
  /** 가장자리 안내를 눌렀을 때(목적지로 걸어간다). */
  readonly onGo: () => void
  /** 안내창의 큰 단추. */
  readonly onAction: () => void
  /** ‘나중에 할게요’. */
  readonly onLater: () => void
  /** 안내창을 접거나 편다. */
  readonly onFold: (folded: boolean) => void
}
