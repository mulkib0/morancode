/**
 * 앱 상태에서 광장을 계산한다: 작업 폴더 목록과 대화 목록으로 공방 세 채와 ‘제작 중…’ 간판을, 마을 상태와 등록 건물로
 * 모모의 다음 안내와 ‘장소 이동’ 목록을 낸다. 따로 저장하지 않고 늘 다시 계산한다. 화면과 서비스를 모르는 순수 모듈이다.
 */
import { DEFAULT_WORKSPACE_DIRECTORY } from '@deepseek-ai/dsh-api-workspace-controller/default-workspace'
import { BUILDINGS, SHOP_SLOTS, type BuildingId, type ShopSlot } from './engine/map.ts'
import type { WorldBuilding } from './service.ts'

/** 공방 계산에 쓰는 작업 폴더 한 줄(앱의 `WorkspaceView`에서 필요한 칸만). */
export interface TownWorkspace {
  readonly workspaceId: string
  readonly path: string
  readonly title: string
  readonly sessionIds: readonly string[]
  /** ISO-8601. */
  readonly createdAt: string
}

/** 공방 계산에 쓰는 대화 한 줄(앱의 `SessionSummary`에서 필요한 칸만). */
export interface TownSession {
  readonly running: boolean
  readonly updatedAt: number
}

/** 광장에 선 공방 하나. */
export interface TownShop {
  /** 광장 대상 id(`shop:<workspaceId>`). */
  readonly id: string
  readonly workspaceId: string
  /** 간판 문구: 작업 폴더 이름. */
  readonly label: string
  readonly lot: ShopSlot
  /** 이 폴더의 대화가 지금 일하는 중인지. */
  readonly running: boolean
}

/** 계산한 광장. */
export interface Town {
  /** 작업 폴더·대화 목록이 다 들어왔는지. 들어오기 전에는 공방도 완료 판정도 없다. */
  readonly ready: boolean
  /** 기본 작업 폴더(‘작업 공방’ 건물). 없으면 null. */
  readonly defaultWorkspaceId: string | null
  /** 기본 작업 폴더의 대화가 일하는 중인지(‘작업 공방’ 간판이 빛난다). */
  readonly benchRunning: boolean
  /** 최근에 쓴 폴더 셋. 자리 순서(`shop-1`부터). */
  readonly shops: readonly TownShop[]
  /** 공방 가운데 가장 최근에 쓴 것의 id. */
  readonly latestShopId: string | null
  /** 기본 작업 폴더가 아닌 작업 폴더가 하나라도 연결돼 있는지(첫걸음 2단계). */
  readonly hasStudio: boolean
}

/** 아무것도 모를 때의 광장. */
export const EMPTY_TOWN: Town = {
  ready: false, defaultWorkspaceId: null, benchRunning: false, shops: [], latestShopId: null, hasStudio: false,
}

/** 공방 대상 id의 앞머리. */
const SHOP_PREFIX = 'shop:'

/**
 * 공방 대상 id.
 * @param workspaceId - 작업 폴더 id.
 * @returns `shop:<workspaceId>`.
 */
export function shopIdOf(workspaceId: string): string {
  return SHOP_PREFIX + workspaceId
}

/**
 * 공방 대상 id에서 작업 폴더 id를 꺼낸다.
 * @param id - 광장 대상 id.
 * @returns 작업 폴더 id. 공방이 아니면 null.
 */
export function workspaceIdOfShop(id: string): string | null {
  return id.startsWith(SHOP_PREFIX) ? id.slice(SHOP_PREFIX.length) : null
}

/**
 * 기본 작업 폴더인지: 경로의 마지막 마디가 `default-workspace`(앱이 처음 만드는 자리)이거나, 제목이 아직 그 자동 이름이다.
 * @param workspace - 작업 폴더.
 * @returns 기본 작업 폴더면 true.
 */
export function isDefaultWorkspace(workspace: Pick<TownWorkspace, 'path' | 'title'>): boolean {
  const leaf = workspace.path.replace(/[\\/]+$/, '').split(/[\\/]/).at(-1)
  return leaf === DEFAULT_WORKSPACE_DIRECTORY || workspace.title === DEFAULT_WORKSPACE_DIRECTORY
}

/**
 * 작업 폴더 이름: 앱이 처음 붙인 자동 이름이면 그 언어의 ‘기본 작업 폴더’, 아니면 제목 그대로(앱 `workspaceDisplayTitle`).
 * @param title - 저장된 제목.
 * @param defaultName - 그 언어의 기본 작업 폴더 이름.
 * @returns 보일 이름.
 */
export function folderLabel(title: string, defaultName: string): string {
  return title === DEFAULT_WORKSPACE_DIRECTORY ? defaultName : title
}

/**
 * 최근에 쓴 시각: 폴더 안 대화의 마지막 갱신 시각, 대화가 없으면 폴더를 만든 시각(앱 `recentWorkspace()`와 같은 기준).
 * @param workspace - 작업 폴더.
 * @param sessions - 대화 목록(id별).
 * @returns ms.
 */
export function workspaceRecency(workspace: TownWorkspace, sessions: Readonly<Record<string, TownSession>>): number {
  let latest = Number.NEGATIVE_INFINITY
  for (const id of workspace.sessionIds) {
    const session = sessions[id]
    if (session !== undefined) latest = Math.max(latest, session.updatedAt)
  }
  return latest === Number.NEGATIVE_INFINITY ? Date.parse(workspace.createdAt) : latest
}

/**
 * 광장을 계산한다. 기본 작업 폴더를 뺀 폴더 가운데 최근에 쓴 셋이 공방이 된다. 자리는 그 셋을 만든 순서대로 주어,
 * 폴더를 번갈아 써도 공방이 자리를 바꾸지 않는다(첫 공방이 프리뷰의 과학 수업 자리).
 * @param workspaces - 앱의 작업 폴더 목록.
 * @param sessions - 앱의 대화 목록.
 * @returns 광장.
 */
export function computeTown(
  workspaces: { readonly items: readonly TownWorkspace[]; readonly phase: 'pending' | 'ready' },
  sessions: { readonly byId: Readonly<Record<string, TownSession>>; readonly phase: string },
): Town {
  if (workspaces.phase !== 'ready' || sessions.phase !== 'ready') return EMPTY_TOWN
  const running = (workspace: TownWorkspace): boolean =>
    workspace.sessionIds.some(id => sessions.byId[id]?.running === true)
  const base = workspaces.items.find(isDefaultWorkspace) ?? null
  const others = workspaces.items
    .filter(workspace => workspace !== base && !isDefaultWorkspace(workspace))
    .map((workspace, order) => ({ workspace, order, recency: workspaceRecency(workspace, sessions.byId) }))
  const recent = [...others].sort((a, b) => b.recency - a.recency || a.order - b.order).slice(0, SHOP_SLOTS.length)
  const placed = [...recent].sort((a, b) =>
    Date.parse(a.workspace.createdAt) - Date.parse(b.workspace.createdAt) || a.order - b.order)
  const shops = placed.map(({ workspace }, index): TownShop => ({
    id: shopIdOf(workspace.workspaceId),
    workspaceId: workspace.workspaceId,
    label: workspace.title,
    lot: SHOP_SLOTS[index] ?? 'shop-1',
    running: running(workspace),
  }))
  const latest = recent[0]
  return {
    ready: true,
    defaultWorkspaceId: base?.workspaceId ?? null,
    benchRunning: base !== null && running(base),
    shops,
    latestShopId: latest === undefined ? null : shopIdOf(latest.workspace.workspaceId),
    hasStudio: others.length > 0,
  }
}

/**
 * 두 광장이 화면에 같은지(목록이 다시 와도 같은 값이면 다시 그리지 않으려고).
 * @param a - 앞의 광장.
 * @param b - 새 광장.
 * @returns 같으면 true.
 */
export function sameTown(a: Town, b: Town): boolean {
  return a.ready === b.ready && a.defaultWorkspaceId === b.defaultWorkspaceId && a.benchRunning === b.benchRunning
    && a.latestShopId === b.latestShopId && a.hasStudio === b.hasStudio && a.shops.length === b.shops.length
    && a.shops.every((shop, index) => {
      const other = b.shops[index]
      return other !== undefined && shop.id === other.id && shop.label === other.label && shop.lot === other.lot
        && shop.running === other.running
    })
}

/** 모모가 안내할 다음 일. */
export type MomoStep = 'studio' | 'greenhouse' | 'exhibit' | 'done'

/**
 * 모모의 다음 안내: 공방이 없으면 폴더, 온실이 없으면 플러그인, 전시가 없으면 활동지, 다 했으면 전시관. 지금 앱 상태를 본다.
 * @param progress - 공방이 있는지, 온실이 서 있는지, 전시가 몇 점인지.
 * @returns 다음 안내.
 */
export function momoStep(progress: { readonly hasStudio: boolean; readonly greenhouse: boolean; readonly exhibits: number }): MomoStep {
  if (!progress.hasStudio) return 'studio'
  if (!progress.greenhouse) return 'greenhouse'
  if (progress.exhibits === 0) return 'exhibit'
  return 'done'
}

/**
 * 첫걸음 3단계를 끝내는 건물(식물 온실)을 찾는다.
 * @param buildings - 광장에 선 등록 건물.
 * @returns 온실. 서 있지 않으면 null.
 */
export function greenhouseOf(buildings: readonly WorldBuilding[]): WorldBuilding | null {
  return buildings.find(building => building.quest === 'greenhouse') ?? null
}

/** ‘장소 이동’ 목록 한 줄. */
export type PlaceEntry =
  | { readonly kind: 'building'; readonly id: BuildingId }
  | { readonly kind: 'shop'; readonly id: string; readonly label: string }
  | { readonly kind: 'registered'; readonly id: string; readonly building: WorldBuilding }

/** ‘장소 이동’에 오르는 처음부터 있는 건물 순서(프리뷰 `places`). */
const PLACE_ORDER: readonly BuildingId[] = ['school', 'library', 'bench', 'exhibit', 'market']

/**
 * ‘장소 이동’ 목록: 처음부터 있는 건물, 내 공방들, 등록된 건물 순서.
 * @param town - 계산한 광장.
 * @param buildings - 광장에 선 등록 건물.
 * @returns 목록.
 */
export function placeList(town: Town, buildings: readonly WorldBuilding[]): readonly PlaceEntry[] {
  const known = new Set(BUILDINGS.map(building => building.id))
  return [
    ...PLACE_ORDER.filter(id => known.has(id)).map((id): PlaceEntry => ({ kind: 'building', id })),
    ...town.shops.map((shop): PlaceEntry => ({ kind: 'shop', id: shop.id, label: shop.label })),
    ...buildings.map((building): PlaceEntry => ({ kind: 'registered', id: building.id, building })),
  ]
}
