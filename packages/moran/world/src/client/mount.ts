/**
 * 모란 마을을 앱에 붙인다: 사전과 광장 글꼴, 마을 상태 저장소, `ctx.world` 서비스, 빈 `main` 패널 `world`,
 * 레일 칸(플러그인 칸 바로 앞), 가운데 위 자리(`main.above`)의 전환 줄·광장, 사이드바 자리(`sidebar.extra`)의 첫걸음,
 * `shell.overlay`의 마을 대화상자. 광장의 건물·주민·첫걸음 줄을 눌렀을 때 하는 일(프리뷰 `interact`·`teleport`·`doIt`)도 여기서
 * 실제 앱 기능(작업 폴더, 대화, 플러그인 화면)에 잇는다.
 *
 * 화면 규칙: 마을 = `activePanelId === 'world'`. 작업·함께 보기는 `selectPanel(null)`로 대화(또는 하던 패널)를 되돌린다.
 * 다른 길로 `world`에서 벗어나면 마지막 작업 화면(`lastWorkView`)으로 돌아온 것으로 본다. 앱을 다시 열면 마지막 화면을 되살린다.
 * 마을에 들어가면 사이드바를 레일만 남기고 접고, 마을이 접은 경우에만 나올 때 다시 편다.
 * 플러그인 화면 맨 위 ‘마을 플러그인’ 묶음에 ‘식물 온실’·‘모란 마을’ 줄을 둔다. ‘모란 마을’을 끄면 위 화면 조각을 모두 떼고,
 * 다시 켜면 저장된 진행·전시·마지막 화면 그대로 붙인다.
 */
import type { Context } from '@deepseek-ai/cordis'
import type { WorkspaceId, WorkspaceView } from '@deepseek-ai/dsh-api-workspace-controller/client'
import { workspaceDisplayTitle } from '@deepseek-ai/dsh-api-workspace-controller/default-workspace'
import type {} from '@deepseek-ai/dsh-api-remotes/client'
import type {} from '@deepseek-ai/dsh-api-workspace-files/remote'
import type {} from '@deepseek-ai/dsh-api-session-controller/remote'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar-right/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { TypertRemoteContribution } from '@deepseek-ai/dsh-typert-protocol'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import { fileAddressFor } from '@deepseek-ai/dsh-util-workspace-path'
import fontFaceCss from 'moran:world-font-face'
import type {
  ExhibitTailInjected, ExploreGuideInjected, GreenhouseItemInjected, LibraryRow, QuickPlace, TownItemInjected,
  WorldAboveInjected, WorldDialogInjected, WorldDialogKind, WorldGuideInjected, WorldRailInjected,
} from './contract.ts'
import { ExhibitTail, GreenhouseItem, TownItem } from './Exhibit.tsx'
import { OnboardingGuides, WorldSidebar, WorldSettings } from './WorldSidebar.tsx'
import greenhouseUrl from './assets/greenhouse.webp'
import {
  areaOfPlace, BUILDINGS, exploreSiteById, LOTS, warpSpotOf, type AreaId, type PlaceId, type ResidentId,
  type SiteFx, type SiteId,
} from './engine/map.ts'
import { createPlazaLink } from './link.ts'
import { de, en, es, fr, ja, ko, NS, pt, ru, zh, type WorldKey } from './locales.ts'
import { ModeBanner } from './ModeBanner.tsx'
import { PLUGINS_PANEL_ID, WORLD_PANEL_ID } from './panels.ts'
import plazaCss from './Plaza.module.css'
import { WorldRailIcon } from './RailIcon.tsx'
import { absolutePath, byDocumentFirst, insideWorkspace, isFinishedWork, objectParticle, turnResults, workCandidates, workTitle, type TurnResult } from './results.ts'
import { createWorldRegistry, standingBuildings, type WorldNotice, type WorldSpeech } from './service.ts'
import {
  createWorldStore, withExhibit, withoutExhibit, withQuest, withVisitedArea, worldStorageKey,
  type ExhibitInput, type QuestId, type WorldView,
} from './state.ts'
import {
  computeTown, EMPTY_TOWN, greenhouseOf, momoStep, sameTown, shopIdOf, workspaceIdOfShop, type Town,
} from './town.ts'
import { WorldAbove, WorldPanel } from './WorldAbove.tsx'
import { WorldDialog } from './WorldDialog.tsx'
import { TUTORIAL_DICTS } from './tutorial/locales/index.ts'
import { Coach } from './tutorial/Coach.tsx'
import { mountTutorial } from './tutorial/controller.ts'
import { TutorialDialog } from './tutorial/TutorialDialog.tsx'

/** 레일 칸 순서: 플러그인(0) 바로 앞. */
const RAIL_ORDER = -10

/** 계정 다리가 이 시간 안에 답하지 않으면 계정 없이 시작한다(ms). */
const ACCOUNT_TIMEOUT = 3000

/** 광장 위 알림이 떠 있는 시간(ms, 프리뷰 `say`). */
const NOTICE_TIME = 3200

/** 새 공방이 작업 폴더 목록에 나타나기를 기다리는 시간(ms). */
const SHOP_WAIT = 4000

/** 입력창에 초점을 다시 주어 보는 횟수(애니메이션 프레임). 새 대화의 입력창이 그려지기를 기다린다. */
const FOCUS_TRIES = 60

/** 식물 온실 묶음(플러그인 화면의 켜기·끄기가 바꾸는 것). */
const GREENHOUSE_PACKAGE = '@morancode/world-greenhouse'

/** 플러그인 화면 맨 위 ‘마을 플러그인’ 묶음(앱의 `plugins.group`). 묶음에 드는 줄의 id는 `<묶음 id>/…`다. */
const PLUGIN_GROUP = 'moran-world'
const PLUGIN_GROUP_ORDER = -10

/** 묶음 안 ‘식물 온실’·‘모란 마을’ 줄의 id와 순서(프리뷰 순서). */
const GREENHOUSE_ITEM = `${PLUGIN_GROUP}/greenhouse`
const GREENHOUSE_ITEM_ORDER = -10
const TOWN_ITEM = `${PLUGIN_GROUP}/town`
const TOWN_ITEM_ORDER = -9

/** 켜거나 끈 온실 건물이 광장에 서거나 사라지기를 기다리는 시간(ms). */
const GREENHOUSE_WAIT = 8000

/** 앱의 사이드바가 레일로 접히는 창 폭(px, ui-layout `SIDEBAR_AUTO_COLLAPSE`와 같은 값). */
const SIDEBAR_AUTO_COLLAPSE = 1024

/** 창이 넓어진 뒤 앱이 새 폭을 재기를 기다리는 시간(ms). */
const WIDEN_SETTLE = 250

/** 대화가 끝난 뒤 턴 끝 기록이 들어오기를 기다리는 시간(ms). */
const TURN_END_WAIT = 4000

/** 파일 하나를 확인하는 데 기다리는 시간(ms). */
const STAT_TIMEOUT = 8000

/** 미리보기 판이 대화 화면에 붙기를 기다리며 다시 해 보는 횟수(애니메이션 프레임). */
const PREVIEW_TRIES = 180

declare module '@deepseek-ai/dsh-api-session-controller/client' {
  interface SessionReferenceSourceMap {
    /** 모란 마을이 끝난 대화의 결과를 읽는 잠깐의 참조. */
    moranWorld: unknown
  }
}

/** 데스크톱 앱이 주는 폴더 선택 다리(ui-directory-picker-native와 같은 길). 브라우저에서는 없다. */
interface DesktopDirectoryPicker {
  pick(): Promise<string | null>
}

/** 이 실행의 MoRan 계정: 저장 키와 이름표에 쓴다. 다리가 없거나(브라우저) 답이 없으면 null. */
async function readAccount(): Promise<{ readonly username: string; readonly name: string | null } | null> {
  const bridge = window.moran
  if (bridge === undefined) return null
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    const account = await Promise.race([
      bridge.account(),
      new Promise<null>((resolve) => { timer = setTimeout(() => { resolve(null) }, ACCOUNT_TIMEOUT) }),
    ])
    return account === null ? null : { username: account.username, name: account.name }
  } catch (error) {
    console.error('moran-world: account bridge failed', error)
    return null
  } finally {
    clearTimeout(timer)
  }
}

/**
 * 마을을 붙인다.
 * @param ctx - Client 플러그인 수명.
 * @param remote - 생성된 Remote 정의(`worldTutorial`). 튜토리얼이 Host에 지금 걸음을 알리는 데 쓴다.
 */
export async function mountWorld(ctx: Context, remote: TypertRemoteContribution): Promise<void> {
  // 튜토리얼 문구는 언어마다 따로 두고(`tutorial/locales/`) 마을 사전에 합쳐 등록한다.
  const tour = TUTORIAL_DICTS
  ctx.effect(() => ctx.locale.register(NS, {
    zh: { ...zh, ...tour.zh }, en: { ...en, ...tour.en }, ko: { ...ko, ...tour.ko }, ja: { ...ja, ...tour.ja },
    es: { ...es, ...tour.es }, fr: { ...fr, ...tour.fr }, de: { ...de, ...tour.de }, ru: { ...ru, ...tour.ru }, pt: { ...pt, ...tour.pt },
  }), 'moran-world: dictionaries')
  ctx.effect(() => {
    const style = document.createElement('style')
    style.setAttribute('data-plugin-css', '@morancode/world/galmuri-font-face')
    style.textContent = fontFaceCss
    document.head.append(style)
    return () => { style.remove() }
  }, 'moran-world: Galmuri font faces')
  const t = ctx.locale.bind(NS)

  const account = await readAccount()
  const store = createWorldStore(worldStorageKey(account?.username ?? null))
  const accountName = createSnapshotStore<string | null>(account?.name ?? null)
  const link = createPlazaLink()
  const speech = createSnapshotStore<WorldSpeech | null>(null)
  const notice = createSnapshotStore<WorldNotice | null>(null)
  const dialog = createSnapshotStore<WorldDialogKind | null>(null)
  const library = createSnapshotStore<readonly LibraryRow[]>([])
  const town = createSnapshotStore<Town>(EMPTY_TOWN)
  /** 사용자가 플러그인 화면에서 마을을 껐는지(저장값). 끈 동안에는 광장·말풍선·알림을 띄우지 않는다. */
  const villageOff = (): boolean => store.getSnapshot().off
  const villageOn = createSnapshotStore(!villageOff())

  // ---- 말풍선과 알림 (프리뷰 `speak`, `say`) ----
  let speechSeq = 0
  let noticeSeq = 0
  let noticeTimer: ReturnType<typeof setTimeout> | undefined
  ctx.effect(() => () => { clearTimeout(noticeTimer) }, 'moran-world: notice timer')
  const closeSpeech = (): void => { if (speech.getSnapshot() !== null) speech.set(null) }
  const say = (text: string): void => {
    if (villageOff()) return
    clearTimeout(noticeTimer)
    noticeSeq += 1
    notice.set({ text, seq: noticeSeq })
    noticeTimer = setTimeout(() => { notice.set(null) }, NOTICE_TIME)
  }
  const FX_COLORS: Readonly<Record<SiteFx, string>> = {
    water: '#a2ffff',
    grain: '#ffdf75',
    light: '#fff3a8',
    stars: '#c6faff',
    fire: '#ffae47',
    petal: '#ffbbdb',
  }
  const AREA_NAME_KEY: Readonly<Record<AreaId, WorldKey>> = {
    center: 'area.center.name',
    west: 'area.west.name',
    east: 'area.east.name',
    north: 'area.north.name',
    island: 'area.island.name',
  }
  const SITE_STORY_KEYS: Readonly<Record<string, readonly [WorldKey, WorldKey]>> = {
    fountain: ['site.fountain.name', 'site.fountain.story'],
    mill: ['site.mill.name', 'site.mill.story'],
    bakery: ['site.bakery.name', 'site.bakery.story'],
    barn: ['site.barn.name', 'site.barn.story'],
    well: ['site.well.name', 'site.well.story'],
    inn: ['site.inn.name', 'site.inn.story'],
    boatshop: ['site.boatshop.name', 'site.boatshop.story'],
    beacon: ['site.beacon.name', 'site.beacon.story'],
    tree: ['site.tree.name', 'site.tree.story'],
    stars: ['site.stars.name', 'site.stars.story'],
    ruin: ['site.ruin.name', 'site.ruin.story'],
    camp: ['site.camp.name', 'site.camp.story'],
    herbs: ['site.herbs.name', 'site.herbs.story'],
    archive: ['site.archive.name', 'site.archive.story'],
    dew: ['site.dew.name', 'site.dew.story'],
    weave: ['site.weave.name', 'site.weave.story'],
    hall: ['site.hall.name', 'site.hall.story'],
    cart: ['site.cart.name', 'site.cart.story'],
    springbath: ['site.springbath.name', 'site.springbath.story'],
    cherry: ['site.cherry.name', 'site.cherry.story'],
    tea: ['site.tea.name', 'site.tea.story'],
    beach: ['site.beach.name', 'site.beach.story'],
    blue: ['site.blue.name', 'site.blue.story'],
    green: ['site.green.name', 'site.green.story'],
  }

  const speak = (speaker: ResidentId, text: string, label?: string, run?: () => void, scene?: string): void => {
    if (villageOff()) return
    showPlaza()
    speechSeq += 1
    speech.set({
      speaker, text, seq: speechSeq,
      ...(scene !== undefined ? { scene } : {}),
      ...(label !== undefined && run !== undefined ? { action: { label, run } } : {}),
    })
    link.whenReady((engine) => { engine.stop(); engine.focus() })
  }
  const speakStory = (title: string, subtitle: string, text: string): void => {
    if (villageOff()) return
    showPlaza()
    speechSeq += 1
    speech.set({ title, subtitle, text, seq: speechSeq })
    link.whenReady((engine) => { engine.stop(); engine.focus() })
  }
  /** 열린 말풍선의 단추를 누른다(Space·Enter). 말풍선이 없으면 false. */
  const confirmSpeech = (): boolean => {
    const open = speech.getSnapshot()
    if (open === null) return false
    closeSpeech()
    open.action?.run()
    return true
  }

  const registry = createWorldRegistry({ speak, say, writeRequest: (text) => { writeRequest(text) } })
  const standing = createSnapshotStore(standingBuildings(registry.buildings.getSnapshot()))
  ctx.effect(() => registry.buildings.subscribe(() => {
    standing.set(standingBuildings(registry.buildings.getSnapshot()))
  }), 'moran-world: standing buildings')
  ctx.effect(() => ctx.reflect.provide('world', registry.service), 'moran-world: service')

  /**
   * 전시·첫걸음처럼 강제 종료에도 남아야 하는 변경 뒤에 부른다. Desktop은 Chromium이 늦게 쓰는 localStorage를 곧바로 디스크에 쓴다.
   * 같은 틱의 다른 저장(화면·캐릭터 자리)까지 담으려고 다음 마이크로태스크에서 부른다. 다리가 없으면(웹) 아무것도 안 한다.
   */
  const saveNow = (): void => {
    queueMicrotask(() => {
      window.moran?.flushStorage?.().catch((error: unknown) => { console.error('moran-world: writing the village to disk failed', error) })
    })
  }

  // ---- 첫걸음 이력 ----
  const recordQuest = (id: QuestId): void => {
    const current = store.getSnapshot()
    const next = withQuest(current, id, Date.now())
    if (next !== current) { store.set(next); saveNow() }
  }
  const recordGreenhouse = (): void => { if (greenhouseOf(standing.getSnapshot()) !== null) recordQuest('greenhouse') }
  ctx.effect(() => standing.subscribe(recordGreenhouse), 'moran-world: greenhouse step')
  recordGreenhouse()

  // ---- 작업 폴더·대화 → 공방, 대화 서재 ----
  const common = ctx.locale.bind('common')
  const folderName = (workspace: WorkspaceView): string => workspaceDisplayTitle(workspace, common('workspace.defaultName'))
  const refreshTown = (): void => {
    const next = computeTown(ctx.workspaces.list.getSnapshot(), ctx.sessions.list.getSnapshot())
    if (!sameTown(town.getSnapshot(), next)) town.set(next)
    if (next.hasStudio) recordQuest('studio')
  }
  const computeLibrary = (): readonly LibraryRow[] => {
    const workspaces = ctx.workspaces.list.getSnapshot()
    const sessions = ctx.sessions.list.getSnapshot()
    const archived = new Set<string>(workspaces.archivedSessionIds)
    const folders = new Map<string, string>()
    for (const item of workspaces.items) for (const id of item.sessionIds) folders.set(id, folderName(item))
    return sessions.ids
      .flatMap(id => sessions.byId[id] ?? [])
      .filter(row => !row.blank && row.origin !== 'subagent' && row.parentId === undefined && !archived.has(row.id))
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .map(row => ({
        sessionId: row.id, title: row.displayTitle, folder: folders.get(row.id) ?? null,
        running: row.running, updatedAt: row.updatedAt,
      }))
  }
  const refreshLists = (): void => {
    refreshTown()
    if (dialog.getSnapshot() === 'library') library.set(computeLibrary())
  }
  ctx.effect(() => ctx.workspaces.list.subscribe(refreshLists), 'moran-world: workspace folders')
  ctx.effect(() => ctx.sessions.list.subscribe(refreshLists), 'moran-world: sessions')
  refreshTown()

  /** 자리에 선 건물들(공방과 등록 건물). */
  const sited = (): { readonly id: string; readonly lot: SiteId }[] => [
    ...town.getSnapshot().shops.map(shop => ({ id: shop.id, lot: shop.lot })),
    ...standing.getSnapshot().map(building => ({ id: building.id, lot: building.lot })),
  ]

  // ---- 화면 ----
  const activePanel = (): string | null => ctx.layout.panelInfo.getSnapshot().activePanelId
  const inWorld = (): boolean => activePanel() === WORLD_PANEL_ID
  const chooseView = (view: WorldView): void => {
    store.update((draft) => {
      draft.view = view
      if (view !== 'world') draft.lastWorkView = view
    })
    ctx.layout.selectPanel(view === 'world' ? WORLD_PANEL_ID : null)
  }
  const leaveWorld = (): void => { ctx.layout.selectPanel(null) }
  /** 광장이 안 보이면 함께 보기로 바꾼다. 마을이면 그대로, 플러그인 화면이면 그 아래에 둔다. */
  const showPlaza = (): void => {
    if (villageOff()) return
    const active = activePanel()
    if (active === WORLD_PANEL_ID) return
    if (active !== null && active !== PLUGINS_PANEL_ID) ctx.layout.selectPanel(null)
    const { view, lastWorkView } = store.getSnapshot()
    if ((view === 'world' ? lastWorkView : view) === 'work') {
      store.update((draft) => { draft.view = 'split'; draft.lastWorkView = 'split' })
    }
  }
  /** 마을 모드면 함께 보기로 내려온다(대화를 열기 전에). */
  const toSplitFromWorld = (): void => { if (inWorld()) chooseView('split') }
  const openPlugins = (): void => {
    closeSpeech()
    if (inWorld()) store.update((draft) => { draft.view = 'split'; draft.lastWorkView = 'split' })
    try {
      ctx.layout.selectPanel(PLUGINS_PANEL_ID)
    } catch (error) {
      console.error('moran-world: the plugin page is not available', error)
    }
  }
  /**
   * 입력창에 초점을 준다. 새로 연 대화의 입력창이 그려질 때까지 몇 프레임 다시 해 본다.
   * @param sessionId - 연 대화. 모르면 화면의 입력창.
   */
  const focusComposer = (sessionId?: string): void => {
    let tries = 0
    const attempt = (): void => {
      if (document.activeElement?.closest('[data-composer-input]') != null) return
      const binding = sessionId === undefined ? undefined : ctx.sessions.binding(sessionId as Parameters<typeof ctx.sessions.binding>[0])
      if (binding === undefined) document.querySelector<HTMLElement>('[data-composer-input]')?.focus({ preventScroll: true })
      else binding.ctx.get('conversation')?.input.for(binding.ctx).focus()
      tries += 1
      if (tries < FOCUS_TRIES) requestAnimationFrame(attempt)
    }
    requestAnimationFrame(attempt)
  }
  /** 작업 폴더를 열고(재사용할 빈 대화 또는 새 대화) 입력창에 초점을 준다. */
  const openFolder = (workspaceId: string): void => {
    closeSpeech()
    toSplitFromWorld()
    let opened: string | undefined
    ctx.uiWorkspace.openWorkspace(workspaceId as WorkspaceId, (sessionId) => { opened = sessionId }).then(
      () => { focusComposer(opened) },
      (error: unknown) => { console.error('moran-world: opening the folder failed', error) },
    )
  }
  /** ‘작업 공방’: 기본 작업 폴더에서 새 대화. 기본 작업 폴더가 아직 없으면 앱이 처음 만드는 것과 같이 만든다. */
  const openBench = async (): Promise<void> => {
    let id = town.getSnapshot().defaultWorkspaceId
    if (id === null) {
      try {
        id = (await ctx.workspaces.initializeDefault())?.workspaceId ?? null
      } catch (error) {
        console.error('moran-world: preparing the default folder failed', error)
      }
    }
    if (id !== null) { openFolder(id); return }
    toSplitFromWorld()
    ctx.uiWorkspace.startSession()
    focusComposer()
  }

  // ---- 옮기기 ----
  const closeDialog = (): void => { if (dialog.getSnapshot() !== null) dialog.set(null) }
  const openDialog = (kind: WorldDialogKind): void => {
    link.engine?.stop()
    closeSpeech()
    if (kind === 'library') library.set(computeLibrary())
    if (kind === 'exhibit') void refreshHangable()
    dialog.set(kind)
  }
  /** 구역 진입을 상태와 방문 기록에 반영한다. 새 구역을 처음 방문했으면 즉시 저장한다. */
  const onArea = (area: AreaId): void => {
    const current = store.getSnapshot()
    const visitedNext = withVisitedArea(current, area)
    const visitedAdded = visitedNext !== current
    if (current.hero.area !== area || visitedAdded) {
      store.update((draft) => {
        draft.hero = { ...draft.hero, area }
        if (visitedAdded) draft.visited = [...visitedNext.visited]
      })
      if (visitedAdded) saveNow()
    }
  }
  const closeDrawerIfNarrow = (): void => {
    const collapsed = ctx.layout.sidebarCollapsed
    if (collapsed === undefined || collapsed.getSnapshot()) return
    if (!window.matchMedia(`(min-width: ${SIDEBAR_AUTO_COLLAPSE}px)`).matches) ctx.layout.toggleSidebar()
  }
  /** 대상 앞으로 옮긴다(동작은 하지 않는다). 광장이 안 보이면 함께 보기로 바꾼다. */
  const moveTo = (id: PlaceId): void => {
    closeDialog()
    closeSpeech()
    showPlaza()
    const spot = warpSpotOf(id, sited())
    if (spot === null) return
    const area = areaOfPlace(id, sited()) ?? 'center'
    const engine = link.engine
    if (engine === null || !engine.warpTo(id)) {
      store.update((draft) => { draft.hero = { x: spot.x, y: spot.y, dir: 0, area } })
      onArea(area)
    }
    link.whenReady((ready) => { ready.focus() })
  }
  const walkToArea = (area: AreaId): void => {
    closeDialog()
    closeSpeech()
    closeDrawerIfNarrow()
    showPlaza()
    link.whenReady((engine) => { engine.focus(); engine.walkToArea(area) })
  }
  const walkToSite = (id: PlaceId): void => {
    closeDialog()
    closeSpeech()
    closeDrawerIfNarrow()
    showPlaza()
    link.whenReady((engine) => { engine.focus(); engine.walkTo(id) })
  }
  const sailTo = (area: AreaId): void => {
    closeDialog()
    closeSpeech()
    closeDrawerIfNarrow()
    showPlaza()
    link.whenReady((engine) => { engine.focus(); engine.sailTo(area) })
  }
  /** 대상 앞으로 옮기고 그 대상의 동작을 한다(프리뷰 `teleport`). */
  const teleport = (id: PlaceId): void => {
    moveTo(id)
    interact(id)
  }
  const burstAt = (x: number, y: number, color?: string): void => {
    link.whenReady((engine) => { engine.burst(x, y, plazaCss.burst ?? '', color) })
  }

  // ---- 작업 폴더 추가 → 공방 ----
  let picking = false
  const waitForTown = (done: (next: Town) => boolean): Promise<void> => new Promise((resolve) => {
    if (done(town.getSnapshot())) { resolve(); return }
    const timer = setTimeout(finish, SHOP_WAIT)
    const off = town.subscribe(() => { if (done(town.getSnapshot())) finish() })
    function finish(): void { clearTimeout(timer); off(); resolve() }
  })
  const pickFolder = (): Promise<string | null> => {
    const desktop = (globalThis as typeof globalThis & { __DSH_DIRECTORY_PICKER__?: DesktopDirectoryPicker }).__DSH_DIRECTORY_PICKER__
    return desktop === undefined ? ctx.uiWorkspace.pickDirectory() : desktop.pick()
  }
  /** 폴더를 골라 작업 폴더로 연결한다. 취소하면 아무것도 바뀌지 않는다. 이미 연결된 폴더면 앱이 그 폴더를 그대로 돌려준다. */
  const addFolder = async (): Promise<void> => {
    closeSpeech()
    if (picking) return
    picking = true
    try {
      const path = await pickFolder()
      if (path === null || path === '') return
      const known = new Set<string>(ctx.workspaces.list.getSnapshot().items.map(item => item.workspaceId))
      const created = await ctx.workspaces.create({ path })
      const shopId = shopIdOf(created.workspaceId)
      await waitForTown(next => next.shops.some(shop => shop.id === shopId))
      chooseView('split')
      const shop = town.getSnapshot().shops.find(item => item.id === shopId)
      if (shop === undefined) {
        say(t(known.has(created.workspaceId) ? 'notice.folderKnown' : 'notice.folderAdded'))
        return
      }
      moveTo(shop.id)
      const lot = LOTS[shop.lot]
      burstAt(lot.x, Math.round(lot.bottom - lot.width * 0.377))
      say(t(known.has(created.workspaceId) ? 'notice.shopKnown' : 'notice.shopBuilt'))
    } catch (error) {
      console.error('moran-world: adding a folder failed', error)
      say(t('notice.folderFailed'))
    } finally {
      picking = false
    }
  }

  // ---- 지금 열린 대화와 요청 초안 ----
  /** 화면에 열린 대화(앱의 작업 폴더 트리와 같은 기준: 주 화면이 붙잡은 대화). */
  const mainSessionId = (): SessionId | undefined => {
    const { byId } = ctx.sessions.list.getSnapshot()
    return Object.values(byId).find(row => (row.retainedBy.mainView ?? 0) > 0)?.id
  }
  const workspaceOf = (sessionId: string): string | null =>
    ctx.workspaces.list.getSnapshot().items.find(item => item.sessionIds.includes(sessionId as SessionId))?.workspaceId ?? null
  const cwdOf = (sessionId: string): string | undefined =>
    ctx.sessions.list.getSnapshot().byId[sessionId as SessionId]?.cwd
  /**
   * 요청 초안을 지금 열린 대화의 입력창에 넣는다(`ctx.world.writeRequest`). 쓰던 글이 있으면 모모가 덧붙일지 묻고,
   * 덧붙이면 쓰던 글 뒤에 붙인다. 보내기는 사용자가 한다(여기서 `submit`을 부르지 않는다).
   */
  function writeRequest(text: string): void {
    closeDialog()
    closeSpeech()
    chooseView('split')
    const sessionId = mainSessionId()
    const binding = sessionId === undefined ? undefined : ctx.sessions.binding(sessionId)
    const input = binding === undefined ? undefined : binding.ctx.get('conversation')?.input.for(binding.ctx)
    if (sessionId === undefined || input === undefined) {
      ctx.uiWorkspace.startSession(undefined, { prompt: text, whenDraftExists: 'keep' })
      focusComposer()
      say(t('notice.sendRequest'))
      return
    }
    const fill = (): void => {
      const draft = input.state.getSnapshot().draft
      input.setDraft(draft.trim() === '' ? text : `${draft.trimEnd()}\n\n${text}`)
      input.focus()
      focusComposer(sessionId)
      say(t('notice.sendRequest'))
    }
    if (input.state.getSnapshot().draft.trim() === '') fill()
    else speak('cat', t('say.cat.append'), t('cta.append'), fill)
  }

  // ---- 파일 확인과 대화 기록 읽기 ----
  let statFile: ((sessionId: SessionId, path: string) => Promise<boolean>) | null = null
  ctx.inject(['remote', 'remote.workspaceFiles'], (scope) => {
    statFile = async (sessionId, path) => {
      const result = await scope.remote.workspaceFiles.stat(sessionId, path, AbortSignal.timeout(STAT_TIMEOUT))
      return result.ok
    }
    scope.effect(() => () => { statFile = null }, 'moran-world: file checks')
  })
  /** 파일 가운데 지금 디스크에 있는 것(같은 순서). 확인할 길이 없으면 하나도 없는 것으로 본다. */
  const existingFiles = async (sessionId: string, paths: readonly string[]): Promise<readonly string[]> => {
    const stat = statFile
    if (stat === null || paths.length === 0) return []
    const found = await Promise.all(paths.map(path => stat(sessionId as SessionId, path).catch(() => false)))
    return paths.filter((_, index) => found[index] === true)
  }
  /** 턴에서 디스크를 확인할 작품 후보(절대 경로, 한 번씩, 문서 꼴 먼저). 셸 후보는 작업 폴더 안의 것만. */
  const candidatePaths = (result: TurnResult, sessionId: string): readonly string[] => {
    const cwd = cwdOf(sessionId)
    const shell = new Set(result.shellFiles)
    return [...new Set(workCandidates(result).flatMap((path) => {
      const absolute = absolutePath(path, cwd)
      return shell.has(path) && !insideWorkspace(absolute, cwd) ? [] : [absolute]
    }))]
  }
  type EventSource = NonNullable<ReturnType<typeof ctx.sessions.binding>>['eventSource']
  /**
   * 대화 기록의 턴 결과. 붙잡힌 대화가 아니면 잠깐 붙잡아 읽는다.
   * @param waitForEnd - 마지막 턴의 끝 기록이 아직 없으면 잠깐 기다린다.
   */
  const readTurns = async (sessionId: SessionId, waitForEnd: boolean): Promise<readonly TurnResult[]> => {
    const read = (source: EventSource): Promise<readonly TurnResult[]> => new Promise((resolve) => {
      const now = (): readonly TurnResult[] =>
        turnResults(source.getSnapshot().entries.flatMap(entry => entry.type === 'event' ? [entry.event] : []))
      const ended = (turns: readonly TurnResult[]): boolean => turns.length === 0 || turns.at(-1)?.end !== null
      const first = now()
      if (!waitForEnd || ended(first)) { resolve(first); return }
      let settled = false
      const finish = (): void => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        off()
        resolve(now())
      }
      const off = source.subscribe(() => { if (ended(now())) finish() })
      const timer = setTimeout(finish, TURN_END_WAIT)
    })
    const binding = ctx.sessions.binding(sessionId)
    if (binding !== undefined) return read(binding.eventSource)
    return ctx.sessions.using(sessionId, { source: 'moranWorld' }, async reference => read((await reference.ready).eventSource))
  }

  // ---- 완료 알림: 대화가 일을 마치고 그 턴에 만든 파일이 디스크에 있을 때 ----
  const announceFinished = (sessionId: string): void => {
    // 마을을 끈 동안 끝난 일은 알리지 않는다(다시 켰을 때 지난 알림이 뜨지 않게).
    if (villageOff()) return
    const workspaceId = workspaceOf(sessionId)
    const current = town.getSnapshot()
    const place: PlaceId = current.shops.find(shop => shop.workspaceId === workspaceId)?.id
      ?? (workspaceId !== null && workspaceId === current.defaultWorkspaceId ? 'bench' : 'exhibit')
    // 광장이 안 보이면 보이는 대로 알린다.
    link.whenReady((engine) => {
      const spot = warpSpotOf(place, sited())
      if (spot !== null) engine.burst(spot.x, spot.y - 80, plazaCss.burst ?? '')
      say(t('notice.workDone'))
    }, Number.POSITIVE_INFINITY)
  }
  const checkFinished = async (sessionId: SessionId): Promise<void> => {
    try {
      const last = (await readTurns(sessionId, true)).at(-1)
      if (!isFinishedWork(last)) return
      const files = await existingFiles(sessionId, candidatePaths(last, sessionId))
      if (files.length === 0) return
      announceFinished(sessionId)
      if (dialog.getSnapshot() === 'exhibit') void refreshHangable()
    } catch (error) {
      console.error('moran-world: reading the finished chat failed', error)
    }
  }
  const runningBefore = new Map<string, boolean>()
  const watchRuns = (): void => {
    const { byId } = ctx.sessions.list.getSnapshot()
    for (const row of Object.values(byId)) {
      const was = runningBefore.get(row.id)
      runningBefore.set(row.id, row.running)
      if (was === true && !row.running && row.origin !== 'subagent' && row.parentId === undefined) void checkFinished(row.id)
    }
  }
  ctx.effect(() => ctx.sessions.list.subscribe(watchRuns), 'moran-world: notice finished chats')
  watchRuns()

  // ---- 전시 ----
  // 전시 기록 id는 이 기기 안에서만 쓴다(crypto.randomUUID는 보안 문맥 밖에서 막힌다).
  const exhibitId = (): string => `exhibit-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`
  /** 지금 열린 대화에서 AI가 만들거나 고친 파일 가운데 디스크에 있는 것(전시관의 ‘걸 수 있는 작품’). */
  const hangable = createSnapshotStore<readonly ExhibitInput[]>([])
  let hangableSeq = 0
  async function refreshHangable(): Promise<void> {
    hangableSeq += 1
    const seq = hangableSeq
    const sessionId = mainSessionId()
    if (sessionId === undefined) { hangable.set([]); return }
    try {
      const turns = await readTurns(sessionId, false)
      const cwd = cwdOf(sessionId)
      const paths = byDocumentFirst([...new Set(turns.flatMap(turn => candidatePaths(turn, sessionId)))])
      const found = await existingFiles(sessionId, paths)
      if (seq !== hangableSeq) return
      const workspaceId = workspaceOf(sessionId) ?? cwd ?? ''
      hangable.set(found.map(path => ({ title: workTitle(path), workspaceId, sessionId, path })))
    } catch (error) {
      console.error('moran-world: reading the chat files failed', error)
      if (seq === hangableSeq) hangable.set([])
    }
  }
  const hungNotice = (title: string): string => {
    const particle = objectParticle(title)
    const key = particle === 'consonant' ? 'notice.hungConsonant' : particle === 'vowel' ? 'notice.hungVowel' : 'notice.hungOther'
    return t(key, { title })
  }
  /** 작품을 건다: 기록을 남기고 함께 보기의 전시관 앞에서 반짝임과 모모의 축하. 같은 파일은 한 건이다. */
  const hangWork = (work: ExhibitInput): void => {
    const result = withExhibit(store.getSnapshot(), work, Date.now(), exhibitId())
    store.set(result.state)
    saveNow()
    closeDialog()
    if (inWorld()) chooseView('split')
    moveTo('exhibit')
    const exhibit = BUILDINGS.find(b => b.id === 'exhibit')
    if (exhibit !== undefined) burstAt(exhibit.badge.x, exhibit.badge.y)
    say(hungNotice(result.exhibit.title))
    speak('cat', t('say.cat.hung'), t('cta.openGallery'), () => { openDialog('exhibit') })
  }
  /** 전시를 내린다: 기록만 지우고 파일과 대화는 그대로 둔다. */
  const takeDown = (id: string): void => {
    const current = store.getSnapshot()
    const next = withoutExhibit(current, id)
    if (next !== current) { store.set(next); saveNow() }
    closeDialog()
    showPlaza()
    say(t('notice.takenDown'))
  }
  /** OS 기본 앱으로 연다(미리보기 판을 쓸 수 없을 때). */
  const openWithSystem = async (path: string): Promise<void> => {
    try {
      const result = await ctx.get('remote')?.session.openWorkspacePath({ path })
      if (result?.ok === true) return
    } catch (error) {
      console.error('moran-world: opening the file in its app failed', error)
    }
    showPlaza()
    say(t('notice.openFailed'))
  }
  /** 대화 화면이 그 대화로 바뀌면 오른쪽 미리보기 판에 파일 본문을 연다. 판을 쓸 수 없으면 OS 기본 앱으로 연다. */
  const showFile = (sessionId: SessionId, path: string): void => {
    let tries = 0
    const attempt = (): void => {
      const sidebar = ctx.get('sidebarRight')
      if (sidebar !== undefined && sidebar.mounted.getSnapshot() === sessionId) {
        try {
          sidebar.openResource(fileAddressFor(sessionId, cwdOf(sessionId), path))
          return
        } catch (error) {
          console.error('moran-world: the preview pane refused the file', error)
          void openWithSystem(path)
          return
        }
      }
      tries += 1
      if (tries < PREVIEW_TRIES) requestAnimationFrame(attempt)
      else void openWithSystem(path)
    }
    requestAnimationFrame(attempt)
  }
  /** 전시관의 ‘작품 열기’: 파일이 있으면 그 대화(지워졌으면 그 작업 폴더)를 열고 파일 본문을 보여 준다. 없으면 알리기만 한다. */
  const openExhibit = async (id: string): Promise<void> => {
    const exhibit = store.getSnapshot().exhibits.find(item => item.id === id)
    if (exhibit === undefined) return
    closeDialog()
    const missing = (): void => { showPlaza(); say(t('notice.workMissing')) }
    try {
      const known = ctx.sessions.list.getSnapshot().ids.includes(exhibit.sessionId as SessionId)
      const sessionId = known
        ? exhibit.sessionId as SessionId
        : await ctx.uiWorkspace.connectWorkspace(exhibit.workspaceId as WorkspaceId)
      const stat = statFile
      if (stat === null || !(await stat(sessionId, exhibit.path).catch(() => false))) { missing(); return }
      if (known) ctx.uiWorkspace.openSession(sessionId)
      else await ctx.uiWorkspace.openWorkspace(exhibit.workspaceId as WorkspaceId)
      if (exhibit.sessionId === tutorial.store.getSnapshot().sessionId) tutorial.injected.showChat(true)
      showFile(mainSessionId() ?? sessionId, exhibit.path)
    } catch (error) {
      console.error('moran-world: opening the exhibit failed', error)
      missing()
    }
  }

  // ---- 첫걸음 4단계: 활동지 만들기 ----
  /**
   * ‘활동지 만들기’: 모모의 단추, 사이드바 4단계, 전시관의 ‘첫 활동지 만들기’가 부른다. 걸 수 있는 결과가 있으면 전시관,
   * 온실이 꺼져 있으면 플러그인 화면에서 켜 보라고 하고, 켜져 있으면 온실 앞으로 가서 온실의 안내를 연다.
   */
  const startWorksheet = (): void => {
    closeDialog()
    // 걸 수 있는 작품 목록은 전시관을 열 때만 새로 읽으므로, 방금 끝난 대화의 결과를 보려면 여기서 먼저 다시 읽는다.
    void refreshHangable().then(() => {
      if (hangable.getSnapshot().length > 0) { openDialog('exhibit'); return }
      const greenhouse = greenhouseOf(standing.getSnapshot())
      if (greenhouse === null) {
        openPlugins()
        say(t('notice.turnOnGreenhouse'))
        return
      }
      moveTo(greenhouse.id)
      greenhouse.enter()
    })
  }

  // ---- 식물 온실 켜기·끄기 (플러그인 화면의 ‘식물 온실’ 줄) ----
  const greenhouseOn = createSnapshotStore(greenhouseOf(standing.getSnapshot()) !== null)
  ctx.effect(() => standing.subscribe(() => {
    const on = greenhouseOf(standing.getSnapshot()) !== null
    if (greenhouseOn.getSnapshot() !== on) greenhouseOn.set(on)
  }), 'moran-world: greenhouse switch state')
  const greenhouseBusy = createSnapshotStore(false)
  let switching = false
  let hostBusy = false
  const syncBusy = (): void => {
    const busy = switching || hostBusy
    if (greenhouseBusy.getSnapshot() !== busy) greenhouseBusy.set(busy)
  }
  ctx.inject(['pluginChanges'], (scope) => {
    const changes = scope.pluginChanges.bundle(GREENHOUSE_PACKAGE)
    const read = (): void => { hostBusy = changes.getSnapshot(); syncBusy() }
    scope.effect(() => {
      const off = changes.subscribe(read)
      read()
      return () => { off(); hostBusy = false; syncBusy() }
    }, 'moran-world: greenhouse change in progress')
  })
  /** 켜거나 끈 온실 건물이 광장에 실제로 서거나 사라지기를 기다린다. */
  const waitGreenhouse = (present: boolean): Promise<boolean> => new Promise((resolve) => {
    const done = (): boolean => (greenhouseOf(standing.getSnapshot()) !== null) === present
    if (done()) { resolve(true); return }
    let settled = false
    const finish = (): void => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      off()
      resolve(done())
    }
    const off = standing.subscribe(() => { if (done()) finish() })
    const timer = setTimeout(finish, GREENHOUSE_WAIT)
  })
  /** 온실 앞으로 옮기고 반짝인다. */
  const showGreenhouse = (): void => {
    const greenhouse = greenhouseOf(standing.getSnapshot())
    if (greenhouse === null) return
    moveTo(greenhouse.id)
    const lot = LOTS[greenhouse.lot]
    burstAt(lot.x, Math.round(lot.bottom - lot.width * 0.337))
  }
  ctx.inject(['remote', 'remote.pluginManager'], (scope) => {
    /** 앱의 플러그인 켜기·끄기를 부른다. 실제로 건물이 서거나 사라진 것을 보고서야 바뀐 것으로 알린다. */
    const setGreenhouse = async (on: boolean): Promise<void> => {
      if (switching) return
      switching = true
      syncBusy()
      try {
        let application = 'failed'
        try {
          const result = await scope.remote.pluginManager.setBundleEnabled(GREENHOUSE_PACKAGE, on)
          if (result.ok) application = result.value.application
          else console.error('moran-world: switching the greenhouse failed', result.error)
        } catch (error) {
          console.error('moran-world: switching the greenhouse failed', error)
        }
        showPlaza()
        if (application === 'restart-required') { say(t('notice.greenhouseRestart')); return }
        if (application !== 'applied' || !(await waitGreenhouse(on))) {
          say(t(on ? 'notice.greenhouseOnFailed' : 'notice.greenhouseOffFailed'))
          return
        }
        if (!on) { say(t('notice.greenhouseOff')); return }
        showGreenhouse()
        say(t('notice.greenhouseBuilt'))
      } finally {
        switching = false
        syncBusy()
      }
    }
    const item: GreenhouseItemInjected = {
      hooks: { on: greenhouseOn, busy: greenhouseBusy, village: villageOn },
      image: greenhouseUrl,
      setOn: (on) => { void setGreenhouse(on) },
      goToGreenhouse: showGreenhouse,
    }
    scope.slots.inject('plugins.item', () => scope.slots.register({
      name: 'plugins.item',
      id: GREENHOUSE_ITEM,
      order: GREENHOUSE_ITEM_ORDER,
      label: () => t('greenhouse.name'),
      locale: NS,
      inject: () => item,
    }, GreenhouseItem))
  })
  // 묶음 제목(줄 그림은 줄 컴포넌트가 `view: 'icon'`으로 그린다).
  ctx.slots.inject('plugins.group', () => ctx.slots.register({
    name: 'plugins.group', id: PLUGIN_GROUP, order: PLUGIN_GROUP_ORDER, label: () => t('plugins.group'), locale: NS,
  }, () => null))

  // ---- 대상별 동작 (프리뷰 `interact`) ----
  const greetMomo = (): void => {
    recordQuest('hello')
    const step = momoStep({
      hasStudio: town.getSnapshot().hasStudio,
      greenhouse: greenhouseOf(standing.getSnapshot()) !== null,
      exhibits: store.getSnapshot().exhibits.length,
    })
    if (step === 'studio') speak('cat', t('say.cat.studio'), t('cta.buildStudio'), () => { void addFolder() })
    else if (step === 'greenhouse') speak('cat', t('say.cat.greenhouse'), t('cta.openPlugins'), openPlugins)
    else if (step === 'exhibit') speak('cat', t('say.cat.exhibit'), t('cta.makeWorksheet'), startWorksheet)
    else speak('cat', t('say.cat.done'), t('cta.toGallery'), () => { teleport('exhibit') })
  }
  function interact(id: PlaceId): void {
    link.engine?.stop()
    // 튜토리얼의 이번 목적지에 닿았으면 도착 안내가 먼저다(그 건물의 평소 동작은 하지 않는다).
    if (tutorial.intercept(id)) return
    switch (id) {
      case 'closed-greenhouse': openPlugins(); say(t('notice.turnOnGreenhouse')); return
      case 'cat': greetMomo(); return
      case 'school': speak('mage', t('say.school'), t('cta.firstSteps'), () => { teleport('cat') }); return
      case 'library': case 'guide': openDialog('library'); return
      case 'bench': speak('cat', t('say.cat.bench'), t('cta.writeTogether'), () => { void openBench() }); return
      case 'exhibit': openDialog('exhibit'); return
      case 'bard': speak('bard', t('say.bard'), t('cta.toGallery'), () => { teleport('exhibit') }); return
      case 'market': case 'trader': speak('trader', t('say.trader'), t('cta.openShop'), openPlugins); return
      case 'mage': speak('mage', t('say.mage'), t('cta.toWork'), () => { chooseView('split'); focusComposer() }); return
      case 'friend': speak('friend', t('say.friend')); return
      default: break
    }
    const site = exploreSiteById(id)
    if (site !== null) {
      if (site.boat !== undefined) {
        if (id === 'pierisland') openDialog('pier')
        else sailTo('island')
        return
      }
      if (site.portal !== undefined) {
        link.whenReady((engine) => { engine.walkTo(id) })
        return
      }
      if (site.fx !== undefined) burstAt(site.badge.x, site.badge.y, FX_COLORS[site.fx])
      const story = SITE_STORY_KEYS[id]
      if (story !== undefined) speakStory(t(story[0]), t(AREA_NAME_KEY[site.area]), t(story[1]))
      return
    }
    const workspaceId = workspaceIdOfShop(id)
    if (workspaceId !== null) { openFolder(workspaceId); return }
    standing.getSnapshot().find(building => building.id === id)?.enter()
  }

  // ---- 사이드바 첫걸음·빠른 이동 ----
  const openQuest = (id: QuestId): void => {
    closeDialog()
    if (id === 'hello') { teleport('cat'); return }
    if (id === 'studio') {
      const latest = town.getSnapshot().latestShopId
      if (latest === null) void addFolder()
      else moveTo(latest)
      return
    }
    if (id === 'greenhouse') {
      const greenhouse = greenhouseOf(standing.getSnapshot())
      if (greenhouse !== null) { moveTo(greenhouse.id); return }
      openPlugins()
      say(t('notice.turnOnGreenhouse'))
      return
    }
    if (store.getSnapshot().exhibits.length > 0) openDialog('exhibit')
    else startWorksheet()
  }
  const openQuick = (place: QuickPlace): void => { openDialog(place) }

  // ---- 키 (Esc, Tab, Space) ----
  const escape = (): void => {
    if (speech.getSnapshot() !== null) { closeSpeech(); return }
    if (tutorial.escapeKey()) return
    const active = activePanel()
    if (active === WORLD_PANEL_ID || active === PLUGINS_PANEL_ID) {
      chooseView('split')
      link.whenReady((engine) => { engine.focus() })
      return
    }
    link.engine?.stop()
  }
  const openVillage = (): void => {
    chooseView('world')
    link.whenReady((engine) => { engine.focus() })
  }
  const tab = (): void => {
    if (inWorld()) { chooseView('work'); focusComposer(); return }
    openVillage()
  }
  // 입력창에 초점이 가면 걷기를 멈추고 말풍선을 닫는다.
  ctx.effect(() => {
    const onFocusIn = (event: FocusEvent): void => {
      if (!(event.target instanceof Element) || event.target.closest('[data-composer-input]') === null) return
      link.engine?.stop()
      closeSpeech()
    }
    document.addEventListener('focusin', onFocusIn)
    return () => { document.removeEventListener('focusin', onFocusIn) }
  }, 'moran-world: composer focus stops walking')

  const formatTime = (ms: number): string => {
    const date = new Date(ms)
    const today = new Date().toDateString() === date.toDateString()
    const options: Intl.DateTimeFormatOptions = today ? { hour: 'numeric', minute: '2-digit' } : { month: 'short', day: 'numeric' }
    try {
      return new Intl.DateTimeFormat(ctx.locale.getLocale().active, options).format(date)
    } catch {
      return date.toLocaleString(undefined, options)
    }
  }

  // 주 화면의 대화에 글이 오갔는지: 함께 보기에서 대화 기록이 입력창 위에 보이도록 광장 최대 높이를 정한다.
  const chatOpenNow = (): boolean => {
    const id = mainSessionId()
    const row = id === undefined ? undefined : ctx.sessions.list.getSnapshot().byId[id]
    return row !== undefined && !row.blank
  }
  const chatOpen = createSnapshotStore(chatOpenNow())
  ctx.effect(() => ctx.sessions.list.subscribe(() => {
    const open = chatOpenNow()
    if (chatOpen.getSnapshot() !== open) chatOpen.set(open)
  }), 'moran-world: an open chat keeps room above the composer')

  // ---- 튜토리얼(바이브코딩 첫걸음): 마을 탐험과 나란히 실습이 같이 쓰는 진행 상태와 동작 ----
  const tutorial = mountTutorial(ctx, {
    remote,
    username: account?.username ?? null,
    t,
    link,
    world: store,
    town,
    standing,
    say,
    closeSpeech,
    chooseView,
    inWorld,
    mainSessionId,
    workspaceOf,
    cwdOf,
    submitPrompt: (sessionId, text) => {
      const binding = ctx.sessions.binding(sessionId)
      const input = binding?.ctx.get('conversation')?.input.for(binding.ctx)
      if (input === undefined) return false
      input.setDraft(text)
      input.submit()
      return true
    },
    readTurns,
    existingFiles,
    candidatePaths,
    showFile,
    openWithSystem,
    openGallery: () => { openDialog('exhibit') },
    burstAt,
    saveNow,
    exhibitId,
  })
  const above: WorldAboveInjected = {
    hooks: {
      world: store, buildings: standing, town, speech, notice, accountName, chatOpen, tutorial: tutorial.store, live: tutorial.live,
    },
    tutorial: tutorial.injected,
    walk: tutorial.onWalk,
    link,
    chooseView,
    setSplitSize: (size, chat) => {
      store.update((draft) => { if (chat) draft.chatSplitSize = size; else draft.splitSize = size })
    },
    setZoom: (zoom) => { store.update((draft) => { draft.zoom = zoom }) },
    saveHero: (hero) => {
      const current = store.getSnapshot().hero
      if (current.x !== hero.x || current.y !== hero.y || current.dir !== hero.dir || current.area !== hero.area) {
        store.update((draft) => { draft.hero = hero })
        onArea(hero.area)
      }
      tutorial.onRest(hero)
    },
    use: interact,
    closeSpeech,
    confirm: () => confirmSpeech() || tutorial.confirmKey(),
    nothingNear: () => { say(t('notice.spaceHint')) },
    escape,
    tab,
    openLibrary: () => { openDialog('library') },
    openPlaces: () => { openDialog('places') },
    openHelp: () => { openDialog('help') },
    openMap: () => { openDialog('places') },
    onArea,
  }
  const exploreGuide: ExploreGuideInjected = {
    hooks: { world: store },
    goToArea: walkToArea,
    openMap: () => { openDialog('places') },
  }
  const guide: WorldGuideInjected = {
    hooks: { world: store, tutorial: tutorial.store },
    openQuest,
    openDemo: () => { tutorial.injected.openDialog('demo') },
    openQuick,
    toggleGuide: () => { store.update((draft) => { draft.guideExpanded = !draft.guideExpanded }) },
  }
  const sidebar = {
    ...exploreGuide,
    ...guide,
    start: tutorial.injected.start,
    openChapter: tutorial.injected.openChapter,
    openDialog: tutorial.injected.openDialog,
    chooseView,
  }
  const dialogs: WorldDialogInjected = {
    hooks: { dialog, world: store, buildings: standing, town, library, hangable },
    close: closeDialog,
    goTo: (id) => { closeDialog(); teleport(id) },
    walkToArea,
    walkToSite,
    sailTo,
    openSession: (sessionId) => {
      closeDialog()
      toSplitFromWorld()
      ctx.uiWorkspace.openSession(sessionId as Parameters<typeof ctx.uiWorkspace.openSession>[0])
    },
    newSession: () => {
      closeDialog()
      toSplitFromWorld()
      ctx.uiWorkspace.startSession()
      focusComposer()
    },
    openQuest,
    startWorksheet,
    openExhibit: (id) => { void openExhibit(id) },
    takeDown,
    hang: hangWork,
    formatTime,
    folderName: (workspaceId) => {
      const item = ctx.workspaces.list.getSnapshot().items.find(row => row.workspaceId === workspaceId)
      return item === undefined ? '' : folderName(item)
    },
  }
  const tail: ExhibitTailInjected = {
    hooks: { world: store },
    turnFiles: async (sessionId, turn) => {
      const result = (await readTurns(sessionId as SessionId, false)).find(item => item.turn === turn)
      if (result === undefined) return []
      return existingFiles(sessionId, candidatePaths(result, sessionId))
    },
    workspaceOf,
    hang: hangWork,
    openGallery: () => { openDialog('exhibit') },
  }
  const rail: WorldRailInjected = { leaveWorld }

  // ---- 마을 켜기·끄기 (플러그인 화면의 ‘모란 마을’ 줄) ----
  // 끄면 마을의 화면 조각(마을 패널, 레일 칸, 상단 전환 줄·광장, 사이드바 첫걸음·빠른 이동, 대화상자, 답 아래 걸기)을 모두 뗀다.
  // 플러그인 화면의 두 줄과 저장된 진행·전시·마지막 화면은 남는다.
  const mountVillage = (): (() => void) => {
    const offs = [
      ctx.slots.inject('conversation.hero.modeBanner', () => ctx.slots.register({
        name: 'conversation.hero.modeBanner', locale: NS, inject: () => ({ openVillage }),
      }, ModeBanner)),
      ctx.slots.inject('main', () => ctx.slots.register({ name: 'main', key: WORLD_PANEL_ID }, WorldPanel)),
      ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
        name: 'sidebar.panellist',
        id: WORLD_PANEL_ID,
        order: RAIL_ORDER,
        locale: NS,
        label: () => t('panel'),
        inject: () => rail,
      }, WorldRailIcon)),
      ctx.slots.inject('main.above', () => ctx.slots.register({
        name: 'main.above', id: 'moran-world', locale: NS, inject: () => above,
      }, WorldAbove)),
      ctx.slots.inject('sidebar.frame', () => ctx.slots.register({
        name: 'sidebar.frame', id: 'moran-world', locale: NS, inject: () => sidebar,
      }, WorldSidebar)),
      ctx.slots.inject('sidebar.extra', () => ctx.slots.register({
        name: 'sidebar.extra', id: 'moran-world-guide', locale: NS, inject: () => sidebar,
      }, OnboardingGuides)),
      ctx.slots.inject('shell.overlay', () => ctx.slots.register({
        name: 'shell.overlay', id: 'moran-world-dialog', locale: NS, inject: () => dialogs,
      }, WorldDialog)),
      ctx.slots.inject('conversation.chat.turnTail', () => ctx.slots.register({
        name: 'conversation.chat.turnTail', id: 'moran-world-exhibit', locale: NS, inject: () => tail,
      }, ExhibitTail)),
    ]
    return () => { for (const off of offs) off() }
  }
  const mountLessons = (): (() => void) => {
    const offs = [
      ctx.slots.inject('shell.overlay', () => ctx.slots.register({
        name: 'shell.overlay', id: 'moran-world-tutorial-dialog', locale: NS, inject: () => tutorial.dialogs,
      }, TutorialDialog)),
      ctx.slots.inject('conversation.session.frame', () => ctx.slots.register({
        name: 'conversation.session.frame', id: 'moran-world-tutorial', locale: NS,
        inject: sessionId => ({
          ...tutorial.injected,
          hooks: { ...tutorial.injected.hooks, block: ctx.get('conversation')?.blocks.storeFor(sessionId) ?? createSnapshotStore(undefined) },
        }),
      }, Coach)),
    ]
    return () => { for (const off of offs) off() }
  }
  let unmountLessons: (() => void) | null = null
  let unmountVillage: (() => void) | null = null
  const syncVillage = (): void => {
    const on = !villageOff()
    if (villageOn.getSnapshot() !== on) villageOn.set(on)
    const lessons = on && !store.getSnapshot().tutorialOff
    if (!lessons && unmountLessons !== null) { unmountLessons(); unmountLessons = null }
    if (on && unmountVillage === null) unmountVillage = mountVillage()
    else if (!on && unmountVillage !== null) { unmountVillage(); unmountVillage = null }
    if (lessons && unmountLessons === null) unmountLessons = mountLessons()
  }
  ctx.effect(() => {
    const off = store.subscribe(syncVillage)
    syncVillage()
    return () => { off(); unmountLessons?.(); unmountLessons = null; unmountVillage?.(); unmountVillage = null }
  }, 'moran-world: village on and off')
  ctx.slots.inject('settings.general.item', () => ctx.slots.register({
    name: 'settings.general.item', id: 'moran-world', order: 17, locale: NS,
    inject: () => ({
      hooks: { world: store },
      setVillage,
      setTutorial: (on: boolean) => {
        if (villageOff()) return
        store.update((draft) => { draft.tutorialOff = !on })
        saveNow()
      },
    }),
  }, WorldSettings))
  const townItem: TownItemInjected = {
    hooks: { on: villageOn },
    setOn: (on) => { setVillage(on) },
    openVillage,
  }
  ctx.slots.inject('plugins.item', () => ctx.slots.register({
    name: 'plugins.item', id: TOWN_ITEM, order: TOWN_ITEM_ORDER, label: () => t('panel'), locale: NS, inject: () => townItem,
  }, TownItem))

  // 입문 완료 뒤에는 재실행·재활성화 모두 작업으로 시작한다. 그 외에는 마지막 화면이 마을이었으면 `world` 패널이 등록되는 대로 한 번 되살린다(앱을 열 때, 꺼 둔 마을을 다시 켤 때).
  // 그 전에는 패널 변화를 마을 이탈로 읽지 않는다. 마을을 끈 동안에도 읽지 않아 마지막 화면이 그대로 남는다.
  let restoring = false
  const restore = (): void => {
    if (!restoring || villageOff() || !ctx.slots.entries('main').some(entry => entry.options.key === WORLD_PANEL_ID)) return
    restoring = false
    const active = activePanel()
    if (active === null || active === PLUGINS_PANEL_ID) ctx.layout.selectPanel(WORLD_PANEL_ID)
  }
  const restoreLastView = (): void => {
    if (tutorial.store.getSnapshot().status === 'finished') {
      restoring = false
      const { view, lastWorkView } = store.getSnapshot()
      if (view !== 'work' || lastWorkView !== 'work') {
        store.update((draft) => { draft.view = 'work'; draft.lastWorkView = 'work' })
      }
      if (inWorld()) leaveWorld()
      return
    }
    restoring = store.getSnapshot().view === 'world'
    restore()
  }
  ctx.effect(() => ctx.slots.subscribe('main', restore), 'moran-world: restore the village view')
  restoreLastView()
  function setVillage(on: boolean): void {
    if (on === !villageOff()) return
    if (on) {
      store.update((draft) => { draft.off = false })
      restoreLastView()
    } else {
      closeSpeech()
      closeDialog()
      // 먼저 끈 것으로 남겨, 마을 화면에서 빠져나와도 마지막 화면(마을)을 지우지 않는다.
      store.update((draft) => { draft.off = true })
      if (inWorld()) ctx.layout.selectPanel(null)
    }
    saveNow()
  }
  const follow = (): void => {
    if (restoring || villageOff()) return
    const world = inWorld()
    const view = store.getSnapshot().view
    if (world && view !== 'world') store.update((draft) => { draft.view = 'world' })
    else if (!world && view === 'world') store.update((draft) => { draft.view = draft.lastWorkView })
  }
  ctx.effect(() => ctx.layout.panelInfo.subscribe(follow), 'moran-world: follow the selected panel')
  follow()

  // 입문 중의 실습과 입문 후의 탭은 펼친 채 유지한다. 그 외에는 마을에 들어가면 레일만 남기고 접는다. 마을이 접은 경우에만 나올 때 다시 편다. 마을에서 사용자가 펴면 그대로 둔다.
  // 넓은 창에서 접고 좁은 창(앱이 사이드바를 레일로 접는 폭)에서 나오면 펴지 않는다. 그때 `toggleSidebar`는 좁은 창 전용 펼침만
  // 바꾸므로, 마을이 바꿔 둔 넓은 창 폭 값은 창이 다시 넓어질 때 되돌린다(들어가기 전처럼 펼쳐져 있게).
  const collapsed = ctx.layout.sidebarCollapsed
  if (collapsed !== undefined) {
    const wideQuery = window.matchMedia(`(min-width: ${SIDEBAR_AUTO_COLLAPSE}px)`)
    let wasInWorld = false
    let foldedByWorld = false
    let foldedWide = false
    /** 넓은 창 폭 값을 마을이 접어 둔 채 좁은 창에서 나왔다: 넓어지면 되돌린다. */
    let wideRestorePending = false
    const restoreWide = (): void => {
      if (!wideRestorePending || inWorld() || !wideQuery.matches) return
      wideRestorePending = false
      if (collapsed.getSnapshot()) ctx.layout.toggleSidebar()
    }
    const syncSidebar = (): void => {
      const status = tutorial.store.getSnapshot().status
      const world = inWorld() && !store.getSnapshot().tutorialOff && status !== 'active' && status !== 'finished'
      const folded = collapsed.getSnapshot()
      if (world !== wasInWorld) {
        wasInWorld = world
        if (world && !folded) {
          foldedByWorld = true
          foldedWide = wideQuery.matches
          ctx.layout.toggleSidebar()
        } else if (!world) {
          const unfold = foldedByWorld && folded
          if (unfold && foldedWide && !wideQuery.matches) wideRestorePending = true
          else if (unfold) ctx.layout.toggleSidebar()
          foldedByWorld = false
          restoreWide()
        }
        return
      }
      if (world && foldedByWorld && !folded) foldedByWorld = false
    }
    // 앱이 창 폭을 재어 넓은 창으로 바꾼 뒤에 되돌리도록 한 박자 늦춘다(그 전에는 좁은 창 펼침만 바뀐다).
    let widenTimer: ReturnType<typeof setTimeout> | undefined
    const onWiden = (): void => { clearTimeout(widenTimer); widenTimer = setTimeout(restoreWide, WIDEN_SETTLE) }
    ctx.effect(() => {
      wideQuery.addEventListener('change', onWiden)
      return () => { wideQuery.removeEventListener('change', onWiden); clearTimeout(widenTimer) }
    }, 'moran-world: restore the wide sidebar after leaving the village in a narrow window')
    ctx.effect(() => ctx.layout.panelInfo.subscribe(syncSidebar), 'moran-world: fold the sidebar in the village')
    ctx.effect(() => tutorial.store.subscribe(syncSidebar), 'moran-world: respect the chosen sidebar during lessons')
    ctx.effect(() => store.subscribe(syncSidebar), 'moran-world: respect sidebar navigation when lessons are hidden')
    ctx.effect(() => collapsed.subscribe(syncSidebar), 'moran-world: notice a sidebar opened in the village')
    syncSidebar()
  }
}
