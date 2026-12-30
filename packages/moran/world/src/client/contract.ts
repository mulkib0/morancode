/**
 * 마을이 슬롯에 넘기는 값과 동작의 모양, 사전 이름공간과 `ctx.world` 선언.
 */
import type { ObservableSnapshot } from '@deepseek-ai/dsh-client-store'
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
// Type-only: pulls the `sidebar.extra` SlotMap entry and the `window.moran` bridge type.
import type {} from '@morancode/desktop-shell/client'
// Type-only: pulls the `main.above` and `shell.overlay` SlotMap entries and the `usePanelInfo` standard prop.
import type {} from '@deepseek-ai/dsh-client-ui-layout/client'
// Type-only: pulls the `sidebar.panellist` SlotMap entry.
import type {} from '@deepseek-ai/dsh-client-ui-sidebar/client'
// Type-only: pulls the locale plugin's Context merge (ctx.locale) and the SlotRegistry service merge (ctx.slots).
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
// Type-only: pulls the `ctx.workspaces`, `ctx.sessions`, `ctx.uiWorkspace`, and `ctx.conversation` Context merges.
import type {} from '@deepseek-ai/dsh-api-workspace-controller/client'
import type {} from '@deepseek-ai/dsh-api-session-controller/client'
import type {} from '@deepseek-ai/dsh-client-ui-workspace/client'
import type {} from '@deepseek-ai/dsh-client-ui-conversation/client'
// Type-only: pulls the `plugins.item` and `conversation.chat.turnTail` SlotMap entries.
import type {} from '@deepseek-ai/dsh-client-ui-plugin-manager/client'
import type {} from '@deepseek-ai/dsh-client-ui-chat/client'
import type { PlazaLink } from './link.ts'
import type { AreaId, PlaceId } from './engine/map.ts'
import type { WorldKey } from './locales.ts'
import type { WorldBuilding, WorldNotice, WorldSpeech } from './service.ts'
import type { ExhibitInput, HeroPlace, QuestId, WorldState, WorldView } from './state.ts'
import type { Town } from './town.ts'
import type { TutorialActions } from './tutorial/contract.ts'
import type { TutorialKey } from './tutorial/locales/index.ts'
import type { TutorialState } from './tutorial/state.ts'
import type { TutorialLive } from './tutorial/talk.ts'

declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface LocaleNamespaceMap {
    /** 모란 마을 문구와 그 안의 튜토리얼 문구. */
    'moran-world': WorldKey | TutorialKey
  }
}

/** 사이드바 빠른 이동의 두 곳. */
export type QuickPlace = 'library' | 'exhibit'

/** 마을 대화상자 다섯 가지: 마을 지도, 선착장 배 타기, 대화 서재, 전시관, 이용 안내. */
export type WorldDialogKind = 'places' | 'pier' | 'library' | 'exhibit' | 'help'

/** 광장과 전환 줄이 받는 값과 동작. */
export interface WorldAboveInjected {
  readonly hooks: {
    /** 저장된 마을 상태. */
    readonly world: ObservableSnapshot<WorldState>
    /** 광장에 실제로 선 등록 건물(빈터마다 하나). */
    readonly buildings: ObservableSnapshot<readonly WorldBuilding[]>
    /** 작업 폴더·대화 목록으로 계산한 공방과 ‘제작 중…’ 간판. */
    readonly town: ObservableSnapshot<Town>
    /** 열린 말풍선. */
    readonly speech: ObservableSnapshot<WorldSpeech | null>
    /** 떠 있는 알림. */
    readonly notice: ObservableSnapshot<WorldNotice | null>
    /** 이름표의 계정 이름. 모르면 null. */
    readonly accountName: ObservableSnapshot<string | null>
    /** 주 화면에 글이 오간 대화가 열려 있다(함께 보기에서 광장이 대화 칸을 더 남긴다). */
    readonly chatOpen: ObservableSnapshot<boolean>
    /** 튜토리얼 진행 상태(진행 중이면 전환 줄이 마을 탐험·나란히 실습 두 칸이 된다). */
    readonly tutorial: ObservableSnapshot<TutorialState>
    /** 튜토리얼의 지금 형편(목적지 앞인지, 걷는 중인지). */
    readonly live: ObservableSnapshot<TutorialLive>
  }
  /** 튜토리얼 동작. */
  readonly tutorial: TutorialActions
  /** 걷기 시작했을 때: 대상에게 걸어가면 그 id, 바닥이나 방향키면 빈 문자열. */
  readonly walk: (toward: PlaceId | '') => void
  /** 광장 엔진을 바깥 동작(순간 이동·반짝임·멈춤)에 잇는 고리. */
  readonly link: PlazaLink
  /** 전환 줄의 세 칸. */
  readonly chooseView: (view: WorldView) => void
  /** 함께 보기의 광장 높이를 남긴다(null이면 기본 높이로). chat이면 대화가 열린 화면의 높이로 따로 남긴다. */
  readonly setSplitSize: (size: number | null, chat: boolean) => void
  /** 확대 배율을 남긴다. */
  readonly setZoom: (zoom: number) => void
  /** 멈춘 자리를 남긴다. */
  readonly saveHero: (hero: HeroPlace) => void
  /** 가까이서 Space를 누른 대상, 걸어가 닿은 대상. */
  readonly use: (id: PlaceId) => void
  /** 말풍선을 닫는다(닫기 단추, 걷기 시작). */
  readonly closeSpeech: () => void
  /** 열린 말풍선의 단추를 누른다(Space·Enter). 말풍선이 없으면 false. */
  readonly confirm: () => boolean
  /** 곁에 대상이 없는데 Space를 눌렀을 때. */
  readonly nothingNear: () => void
  /** 광장 안 Esc. */
  readonly escape: () => void
  /** 광장 바닥의 Tab. */
  readonly tab: () => void
  /** 작업 탭의 ‘대화 서재 ▾’. */
  readonly openLibrary: () => void
  /** ‘분수 광장 ▾’(장소 이동). */
  readonly openPlaces: () => void
  /** ‘?’(이용 안내). */
  readonly openHelp: () => void
  /** ‘마을 지도’(M). */
  readonly openMap?: (() => void) | undefined
  /** 서 있는 구역이 바뀌었을 때 상태·방문 기록을 갱신한다. */
  readonly onArea?: ((area: AreaId) => void) | undefined
}

/** `main.above` 자리 컴포넌트의 props. */
export type WorldAboveProps =
  PropsRuntime<'main.above'>
  & InjectFace<WorldAboveInjected>
  & PropsLocale<'moran-world'>

/** 사이드바 첫걸음 섹션이 받는 값과 동작. */
export interface WorldGuideInjected {
  readonly hooks: {
    readonly world: ObservableSnapshot<WorldState>
    /** 튜토리얼 진행 상태(진행 중이면 첫걸음 네 단계를 접고 여섯 장 목록에 자리를 내준다). */
    readonly tutorial: ObservableSnapshot<TutorialState>
  }
  /** 첫걸음 한 줄을 눌렀을 때. */
  readonly openQuest: (id: QuestId) => void
  /** 빠른 이동 한 줄을 눌렀을 때. */
  readonly openDemo: () => void
  readonly openQuick: (place: QuickPlace) => void
  /** 다 끝낸 첫걸음 목록을 펼치거나 접는다. */
  readonly toggleGuide: () => void
}

/** `sidebar.extra` 자리 컴포넌트의 props. */
export type WorldGuideProps =
  PropsRuntime<'sidebar.extra'>
  & InjectFace<WorldGuideInjected>
  & PropsLocale<'moran-world'>

/** 사이드바 ‘마을 탐험’ 섹션이 받는 값과 동작. */
export interface ExploreGuideInjected {
  readonly hooks: {
    readonly world: ObservableSnapshot<WorldState>
  }
  /** 구역을 눌렀을 때 해당 구역으로 걸어가거나 건너간다. */
  readonly goToArea: (area: AreaId) => void
  /** 머리말을 눌렀을 때 마을 지도를 연다. */
  readonly openMap: () => void
}

/** `sidebar.extra` 마을 탐험 섹션의 props. */
export type ExploreGuideProps =
  PropsRuntime<'sidebar.extra'>
  & InjectFace<ExploreGuideInjected>
  & PropsLocale<'moran-world'>

/** 대화 서재 한 줄. */
export interface LibraryRow {
  readonly sessionId: string
  readonly title: string
  /** 대화가 든 작업 폴더 이름. 모르면 null. */
  readonly folder: string | null
  readonly running: boolean
  /** 마지막 갱신 시각(ms). */
  readonly updatedAt: number
}

/** 마을 대화상자가 받는 값과 동작. */
export interface WorldDialogInjected {
  readonly hooks: {
    /** 열린 대화상자. */
    readonly dialog: ObservableSnapshot<WorldDialogKind | null>
    readonly world: ObservableSnapshot<WorldState>
    readonly buildings: ObservableSnapshot<readonly WorldBuilding[]>
    readonly town: ObservableSnapshot<Town>
    /** 대화 서재의 대화들(최근 순). */
    readonly library: ObservableSnapshot<readonly LibraryRow[]>
    /** 지금 열린 대화에서 AI가 만들거나 고친 파일 가운데 디스크에 있는 것(전시관을 열 때 읽는다). */
    readonly hangable: ObservableSnapshot<readonly ExhibitInput[]>
  }
  readonly close: () => void
  /** ‘장소 이동’에서 고른 곳: 그 앞으로 옮기고 그 대상의 동작을 한다. */
  readonly goTo: (id: PlaceId) => void
  /** 지도에서 구역을 눌러 걸어갈 때. */
  readonly walkToArea: (area: AreaId) => void
  /** 지도에서 명소·건물을 눌러 걸어갈 때. */
  readonly walkToSite: (id: PlaceId) => void
  /** 배를 타고 목적지 구역 선착장으로 건너갈 때. */
  readonly sailTo: (area: AreaId) => void
  /** 대화 서재에서 고른 대화를 연다. */
  readonly openSession: (sessionId: string) => void
  /** 대화 서재의 ‘새 대화’. */
  readonly newSession: () => void
  /** 이용 안내의 첫걸음 줄. */
  readonly openQuest: (id: QuestId) => void
  /** 전시관의 ‘첫 활동지 만들기’. */
  readonly startWorksheet: () => void
  /** 전시관의 ‘작품 열기’: 그 대화를 열고 파일 본문을 보여 준다. 파일이 없으면 알리기만 한다. */
  readonly openExhibit: (id: string) => void
  /** 전시관의 ‘전시 내리기’: 기록만 지운다. */
  readonly takeDown: (id: string) => void
  /** ‘걸 수 있는 작품’의 ‘걸기’. */
  readonly hang: (work: ExhibitInput) => void
  /** 시각 표시(앱 언어). */
  readonly formatTime: (ms: number) => string
  /** 작업 폴더 이름. 모르면 빈 글. */
  readonly folderName: (workspaceId: string) => string
}

/** `shell.overlay` 자리 대화상자 컴포넌트의 props. */
export type WorldDialogProps =
  PropsRuntime<'shell.overlay'>
  & InjectFace<WorldDialogInjected>
  & PropsLocale<'moran-world'>

/** 레일 칸 아이콘이 받는 동작. */
export interface WorldRailInjected {
  /** 마을에서 이 칸을 다시 누르면 마지막 작업 화면으로 돌아간다. */
  readonly leaveWorld: () => void
}

/** `sidebar.panellist` 칸 아이콘의 props. */
export type WorldRailIconProps = PropsRuntime<'sidebar.panellist'> & InjectFace<WorldRailInjected>

/** 플러그인 화면의 ‘식물 온실’ 줄이 받는 값과 동작. */
export interface GreenhouseItemInjected {
  readonly hooks: {
    /** 온실 건물이 광장에 실제로 서 있는지(= 온실 플러그인이 올라와 있는지). */
    readonly on: ObservableSnapshot<boolean>
    /** 켜기·끄기가 진행 중인지(이 화면이나 앱의 플러그인 관리가 바꾸는 중). */
    readonly busy: ObservableSnapshot<boolean>
    /** 모란 마을이 켜져 있는지. 끈 동안에는 광장이 없어 ‘온실로 이동’을 감추고 광장을 말하지 않는 설명을 쓴다. */
    readonly village: ObservableSnapshot<boolean>
  }
  /** 온실 그림 URL. */
  readonly image: string
  /** 켜거나 끈다(앱의 플러그인 켜기·끄기를 부른다). */
  readonly setOn: (on: boolean) => void
  /** ‘온실로 이동’. */
  readonly goToGreenhouse: () => void
}

/** `plugins.item` 자리 ‘식물 온실’ 줄의 props. */
export type GreenhouseItemProps =
  PropsRuntime<'plugins.item'>
  & InjectFace<GreenhouseItemInjected>
  & PropsLocale<'moran-world'>

/** 플러그인 화면 ‘모란 마을’ 줄(`plugins.item`)이 받는 값과 동작. */
export interface TownItemInjected {
  readonly hooks: {
    /** 마을이 켜져 있는지(저장된 켬/끔). */
    readonly on: ObservableSnapshot<boolean>
  }
  /** 마을을 켜거나 끈다. 꺼도 진행·전시·마지막 화면은 남는다. */
  readonly setOn: (on: boolean) => void
  /** ‘마을 보기’: 마을 화면으로 간다. */
  readonly openVillage: () => void
}

/** `plugins.item` 자리 ‘모란 마을’ 줄의 props. */
export type TownItemProps =
  PropsRuntime<'plugins.item'>
  & InjectFace<TownItemInjected>
  & PropsLocale<'moran-world'>

/** 대화 답 아래 ‘내 전시관에 걸기’가 받는 값과 동작. */
export interface ExhibitTailInjected {
  readonly hooks: {
    readonly world: ObservableSnapshot<WorldState>
  }
  /**
   * 그 턴에 AI가 만들거나 고친 파일 가운데 지금 디스크에 있는 것(절대 경로, 처음 본 순서).
   * @param sessionId - 대화.
   * @param turn - 턴 번호.
   * @returns 있는 파일.
   */
  readonly turnFiles: (sessionId: string, turn: number) => Promise<readonly string[]>
  /** 대화가 든 작업 폴더 id. 모르면 null. */
  readonly workspaceOf: (sessionId: string) => string | null
  /** 전시관에 건다. */
  readonly hang: (work: ExhibitInput) => void
  /** 전시관 대화상자를 연다. */
  readonly openGallery: () => void
}

/** `conversation.chat.turnTail` 자리 컴포넌트의 props. */
export type ExhibitTailProps =
  PropsRuntime<'conversation.chat.turnTail'>
  & InjectFace<ExhibitTailInjected>
  & PropsLocale<'moran-world'>
