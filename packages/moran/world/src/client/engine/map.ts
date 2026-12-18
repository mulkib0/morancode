/**
 * 노을 호수 마을(5구역) 지도: 크기, 구역·레이어 배치, 건물·주민·공방·탐험 명소·포털·선착장 좌표,
 * 순수 기하 보행 격자 래스터라이저, 4px 격자 BFS 길 찾기 및 수동 이동 보정.
 * 화면과 상태를 모르는 순수 모듈이라 Node/jsdom 단위 시험으로 지형 연결성과 도달 가능성을 검증한다.
 */

/** 단일 구역 그림의 논리 너비(px). */
export const MAP_WIDTH = 1774
/** 단일 구역 그림의 논리 높이(px). */
export const MAP_HEIGHT = 887
/** 해안 세 구역(노을 들판·분수 광장·등대 포구)의 중심 간 가로 간격(px). */
export const SPAN = 1736
/** 해안 레이어(`shore`) 전체 너비(px). */
export const SHORE_WIDTH = 2 * SPAN + MAP_WIDTH
/** 옛 1440×720 좌표를 1774×887 그림 비율로 옮기는 배율. */
export const SCALE_BASE = MAP_WIDTH / 1440
/** 보행 가능 격자의 칸 간격(px). */
export const GRID_STRIDE = 4

/** 마을을 이루는 다섯 구역 id. */
export type AreaId = 'west' | 'center' | 'east' | 'north' | 'island'

/** 독립된 보행 판을 이루는 레이어: 해안 3구역(`shore`), 북쪽 숲(`north`), 남쪽 섬(`island`). */
export type SceneLayer = 'shore' | 'north' | 'island'

/** 해안 산책로로 연속해서 이어진 세 구역(서 → 중 → 동 순서). */
export const COAST_AREAS: readonly AreaId[] = ['west', 'center', 'east']

/** 사이드바·마을 지도에 나열하는 구역 순서. */
export const AREA_ORDER: readonly AreaId[] = ['center', 'west', 'east', 'north', 'island']

/** 건물·구역 간판에 그리는 픽셀 아이콘 이름. */
export type BadgeIcon = 'book' | 'quill' | 'star' | 'chest' | 'folder' | 'leaf' | 'gem'

/** 구역 메타데이터(id, 아이콘, 속한 레이어). */
export interface AreaInfo {
  readonly id: AreaId
  readonly icon: BadgeIcon
  readonly layer: SceneLayer
}

/** 다섯 구역 메타데이터 사전. */
export const AREAS: Readonly<Record<AreaId, AreaInfo>> = {
  west: { id: 'west', icon: 'leaf', layer: 'shore' },
  center: { id: 'center', icon: 'book', layer: 'shore' },
  east: { id: 'east', icon: 'chest', layer: 'shore' },
  north: { id: 'north', icon: 'star', layer: 'north' },
  island: { id: 'island', icon: 'gem', layer: 'island' },
}

/**
 * 구역이 속한 장면 레이어를 반환한다.
 * @param area - 구역 id.
 * @returns 장면 레이어(`shore`, `north`, `island`).
 */
export function layerOf(area: AreaId): SceneLayer {
  return AREAS[area].layer
}

/**
 * 장면 레이어 안에서 구역의 왼쪽 시작 x 좌표(px)를 반환한다.
 * @param area - 구역 id.
 * @returns 가로 오프셋(px).
 */
export function areaOffset(area: AreaId): number {
  const index = COAST_AREAS.indexOf(area)
  return index >= 0 ? index * SPAN : 0
}

/**
 * 장면 레이어의 논리 전체 너비(px)를 반환한다.
 * @param layer - 장면 레이어.
 * @returns 레이어 너비(px).
 */
export function layerWidth(layer: SceneLayer): number {
  return layer === 'shore' ? SHORE_WIDTH : MAP_WIDTH
}

/**
 * 장면 레이어에 포함된 구역 목록을 반환한다.
 * @param layer - 장면 레이어.
 * @returns 구역 id 배열.
 */
export function layerAreas(layer: SceneLayer): readonly AreaId[] {
  return layer === 'shore' ? COAST_AREAS : [layer]
}

/**
 * 장면 레이어와 x 좌표로 현재 서 있는 구역을 판별한다.
 * @param layer - 장면 레이어.
 * @param x - 레이어 기준 x 좌표(px).
 * @returns 구역 id.
 */
export function zoneAt(layer: SceneLayer, x: number): AreaId {
  if (layer !== 'shore') return layer
  if (x < SPAN + 18) return 'west'
  if (x < 2 * SPAN + 18) return 'center'
  return 'east'
}

/** 처음 서는 자리이자 ‘분수 앞으로’가 데려가는 자리(분수 광장 모모 앞 산책로). */
export const FOUNTAIN_SPOT = { x: SPAN + 892, y: 552 } as const

/** 광장에 처음부터 있는 건물. */
export type BuildingId = 'school' | 'library' | 'bench' | 'exhibit' | 'market'

/** 광장의 주민. 모모는 길 안내 고양이다. */
export type ResidentId = 'cat' | 'guide' | 'trader' | 'friend' | 'mage' | 'bard'

/** 다가가서 Space를 누를 수 있는 대상: 건물, 주민, 공방, 등록 건물, 탐험 명소, 포털, 선착장. */
export type PlaceId = BuildingId | ResidentId | (string & {})

/** 처음부터 있는 건물 하나. */
export interface Building {
  readonly id: BuildingId
  /** 가까이 있는지 잴 때 쓰는 점(입구 앞, `shore` 레이어 좌표). */
  readonly spot: { readonly x: number; readonly y: number }
  /** 간판 가운데(`shore` 레이어 좌표). */
  readonly badge: { readonly x: number; readonly y: number }
  /** 클릭하면 걸어가는 출입 영역: 가운데 x·y와 너비·높이. */
  readonly door: readonly [number, number, number, number]
  readonly icon: BadgeIcon
}

/** 주민 한 명. */
export interface Resident {
  readonly id: ResidentId
  /** 클릭하면 걸어가는 점(`shore` 레이어 좌표). */
  readonly spot: { readonly x: number; readonly y: number }
  /** 발밑 자리(그림의 아래 가운데, `shore` 레이어 좌표). */
  readonly stand: { readonly x: number; readonly y: number }
  /** `friends.webp` 3×2 칸 가운데 몇 번째인지(왼쪽 위부터). */
  readonly face: number
  /** 원본 스프라이트 한 변(px). */
  readonly size: number
}

/** 명소 상호작용 효과 종류. */
export type SiteFx = 'water' | 'grain' | 'light' | 'stars' | 'fire' | 'petal'

/** 구역 간 길(포털)이나 선착장의 방향 표시. */
export type PortalDir = 'up' | 'down' | 'left' | 'right'

/** 탐험 명소, 포털 또는 선착장 하나. */
export interface ExploreSite {
  readonly id: string
  readonly area: AreaId
  /** 걸어가 서는 점(해당 레이어 좌표). */
  readonly spot: { readonly x: number; readonly y: number }
  /** 간판·효과 기준점(해당 레이어 좌표). */
  readonly badge: { readonly x: number; readonly y: number }
  /** 건물·지물 클릭 영역 [width, height]. */
  readonly hit?: readonly [number, number]
  /** 지형 위 간판을 숨기는지(분수 광장, 돌우물). */
  readonly hidden?: true
  /** 상호작용 시 띄우는 반짝임 효과. */
  readonly fx?: SiteFx
  /** 다른 구역으로 건너가는 길(포털) 정보. */
  readonly portal?: { readonly exit: AreaId; readonly entry: readonly [number, number]; readonly dir: PortalDir }
  /** 배를 타고 이동하는 선착장 정보. */
  readonly boat?: { readonly dir: 'up' | 'down' }
}

/** 주인공과 주민 스프라이트에 적용하는 축소 배율. */
export const CHARACTER_SCALE = 0.69

const s = (n: number): number => Math.round(n * SCALE_BASE)

/** 분수 광장에 처음부터 있는 건물 다섯 채(순서·좌표는 `shore` 레이어 기준). */
export const BUILDINGS: readonly Building[] = [
  {
    id: 'bench',
    spot: { x: SPAN + 1113, y: 300 },
    badge: { x: SPAN + s(904), y: s(159) },
    door: [SPAN + s(904), s(165), s(194), s(114)],
    icon: 'quill',
  },
  {
    id: 'library',
    spot: { x: SPAN + 645, y: 504 },
    badge: { x: SPAN + s(522), y: s(323) },
    door: [SPAN + s(522), s(329), s(184), s(122)],
    icon: 'book',
  },
  {
    id: 'exhibit',
    spot: { x: SPAN + 665, y: 300 },
    badge: { x: SPAN + s(540), y: s(154) },
    door: [SPAN + s(540), s(160), s(206), s(120)],
    icon: 'star',
  },
  {
    id: 'market',
    spot: { x: SPAN + 212, y: 409 },
    badge: { x: SPAN + s(172), y: s(246) },
    door: [SPAN + s(172), s(252), s(260), s(112)],
    icon: 'chest',
  },
  {
    id: 'school',
    spot: { x: SPAN + 1577, y: 395 },
    badge: { x: SPAN + s(1278), y: s(220) },
    door: [SPAN + s(1278), s(228), s(174), s(156)],
    icon: 'book',
  },
]

/** 분수 광장의 여섯 주민(`shore` 레이어 좌표). */
export const RESIDENTS: readonly Resident[] = [
  { id: 'cat', spot: { x: SPAN + 758, y: 552 }, stand: { x: SPAN + s(658), y: s(418) }, face: 0, size: 88 },
  { id: 'guide', spot: { x: SPAN + 779, y: 361 }, stand: { x: SPAN + s(606), y: s(288) }, face: 1, size: 76 },
  { id: 'trader', spot: { x: SPAN + 209, y: 459 }, stand: { x: SPAN + s(198), y: s(370) }, face: 2, size: 88 },
  { id: 'friend', spot: { x: SPAN + 1444, y: 552 }, stand: { x: SPAN + s(1170), y: s(426) }, face: 3, size: 88 },
  { id: 'mage', spot: { x: SPAN + 1540, y: 467 }, stand: { x: SPAN + s(1210), y: s(352) }, face: 5, size: 88 },
  { id: 'bard', spot: { x: SPAN + 1035, y: 354 }, stand: { x: SPAN + s(854), y: s(286) }, face: 4, size: 94 },
]

/** 다른 플러그인 건물이 설 수 있는 빈터. 식물 온실 자리다. */
export type LotId = 'east-lawn'

/** 내 공방이 서는 자리: 최근에 쓴 작업 폴더 셋. */
export type ShopSlot = 'shop-1' | 'shop-2' | 'shop-3'

/** 광장에서 건물이 들어서는 모든 자리: 등록 건물의 빈터와 공방 자리. */
export type SiteId = LotId | ShopSlot

/** 공방 자리 순서. */
export const SHOP_SLOTS: readonly ShopSlot[] = ['shop-1', 'shop-2', 'shop-3']

/** 자리 하나: 건물 그림 자리, 간판, 출입 영역, 가까움을 재는 점, 지나갈 수 없는 범위. */
export interface Lot {
  /** 그림의 아래 가운데 x(`shore` 레이어 좌표). */
  readonly x: number
  /** 그림의 아래 끝 y. */
  readonly bottom: number
  /** 그림 너비(px). */
  readonly width: number
  readonly spot: { readonly x: number; readonly y: number }
  readonly badge: { readonly x: number; readonly y: number }
  readonly door: readonly [number, number, number, number]
  /** 그림이 가리는 땅: 가운데 x에서 좌우 반폭, 위아래 y. */
  readonly solid: { readonly x: number; readonly half: number; readonly top: number; readonly bottom: number }
}

const shopSite = (localX: number, bottom: number, width = 144): Lot => ({
  x: SPAN + localX,
  bottom,
  width,
  spot: { x: SPAN + localX, y: bottom + 32 },
  badge: { x: SPAN + localX, y: bottom - 77 },
  door: [SPAN + localX, bottom - 65, width - 4, 124],
  solid: { x: SPAN + localX, half: Math.round(width * 0.43), top: bottom - 98, bottom: bottom - 6 },
})

/** 오른쪽 초가집은 온실 플러그인 자리, 북쪽 잔디밭과 산책로 위는 작업 폴더 공방 자리다. */
export const LOTS: Readonly<Record<SiteId, Lot>> = {
  'east-lawn': {
    x: SPAN + s(960),
    bottom: s(390),
    width: s(184),
    spot: { x: SPAN + 1180, y: 507 },
    badge: { x: SPAN + s(960), y: s(325) },
    door: [SPAN + s(960), s(331), s(184), s(118)],
    solid: { x: SPAN + s(960), half: s(90), top: s(291), bottom: s(392) },
  },
  'shop-1': shopSite(445, 325, 144),
  'shop-2': shopSite(1380, 348, 144),
  'shop-3': shopSite(1000, 520, 132),
}

function site(
  id: string,
  area: AreaId,
  x: number,
  y: number,
  bx: number,
  by: number,
  opts: Omit<ExploreSite, 'id' | 'area' | 'spot' | 'badge'> = {},
): ExploreSite {
  const dx = areaOffset(area)
  return {
    id,
    area,
    spot: { x: dx + x, y },
    badge: { x: dx + bx, y: by },
    ...opts,
  }
}

/** 다섯 구역의 탐험 명소, 구역 간 길(포털), 선착장 전체 목록. */
export const EXPLORE_SITES: readonly ExploreSite[] = [
  // 분수 광장 명소·숲길·선착장
  site('fountain', 'center', 892, 428, 890, 356, { hidden: true, hit: [125, 76], fx: 'water' }),
  site('trail', 'center', 892, 216, 892, 156, { portal: { exit: 'north', entry: [868, 792], dir: 'up' } }),
  site('piercenter', 'center', 886, 672, 886, 743, { boat: { dir: 'down' }, hit: [135, 78] }),

  // 노을 들판 (west)
  site('mill', 'west', 340, 384, 335, 278, { hit: [195, 185], fx: 'grain' }),
  site('bakery', 'west', 912, 344, 867, 238, { hit: [298, 171] }),
  site('barn', 'west', 1388, 340, 1403, 224, { hit: [245, 176] }),
  site('well', 'west', 876, 506, 873, 410, { hidden: true, hit: [105, 92], fx: 'water' }),
  site('apple', 'west', 1072, 248, 1084, 201, { portal: { exit: 'north', entry: [337, 332], dir: 'up' } }),
  site('pierwest', 'west', 349, 672, 349, 743, { boat: { dir: 'down' }, hit: [135, 78] }),

  // 등대 포구 (east)
  site('inn', 'east', 491, 411, 382, 288, { hit: [302, 188] }),
  site('boatshop', 'east', 884, 434, 886, 303, { hit: [330, 196] }),
  site('beacon', 'east', 1522, 328, 1533, 201, { hit: [174, 256], fx: 'light' }),
  site('pine', 'east', 1190, 255, 1222, 204, { portal: { exit: 'north', entry: [1587, 387], dir: 'up' } }),
  site('piereast', 'east', 886, 672, 886, 743, { boat: { dir: 'down' }, hit: [135, 78] }),

  // 별빛 숲 (north)
  site('homeTrail', 'north', 868, 842, 868, 751, { portal: { exit: 'center', entry: [892, 228], dir: 'down' } }),
  site('appleBack', 'north', 300, 347, 213, 321, { portal: { exit: 'west', entry: [1053, 270], dir: 'left' } }),
  site('pineBack', 'north', 1594, 382, 1610, 339, { portal: { exit: 'east', entry: [1204, 258], dir: 'right' } }),
  site('tree', 'north', 324, 321, 241, 165, { hit: [210, 228] }),
  site('stars', 'north', 873, 218, 865, 135, { hit: [345, 169], fx: 'stars' }),
  site('ruin', 'north', 866, 648, 865, 466, { hit: [246, 156], fx: 'stars' }),
  site('camp', 'north', 1556, 490, 1660, 428, { hit: [142, 113], fx: 'fire' }),
  site('herbs', 'north', 424, 518, 444, 441, { hit: [154, 101] }),
  site('archive', 'north', 594, 317, 569, 232, { hit: [150, 108] }),
  site('dew', 'north', 601, 751, 593, 654, { hit: [190, 140] }),
  site('weave', 'north', 1154, 749, 1153, 656, { hit: [191, 128], fx: 'stars' }),
  site('hall', 'north', 1201, 275, 1215, 218, { hit: [191, 107] }),
  site('cart', 'north', 209, 665, 208, 581, { hit: [251, 118] }),

  // 벚꽃 온천섬 (island)
  site('pierisland', 'island', 889, 98, 889, 43, { boat: { dir: 'up' }, hit: [135, 78] }),
  site('springbath', 'island', 440, 414, 426, 280, { hit: [360, 205], fx: 'petal' }),
  site('cherry', 'island', 884, 589, 886, 322, { hit: [305, 329], fx: 'petal' }),
  site('tea', 'island', 1556, 355, 1584, 262, { hit: [212, 151], fx: 'petal' }),
  site('beach', 'island', 884, 718, 884, 785, { fx: 'water' }),
  site('blue', 'island', 522, 657, 516, 564, { hit: [190, 126] }),
  site('green', 'island', 1237, 657, 1236, 566, { hit: [199, 134] }),
]

/** 탐험 명소·포털·선착장 id 조회 맵. */
export const EXPLORE_BY_ID = new Map<string, ExploreSite>(EXPLORE_SITES.map(entry => [entry.id, entry]))

/**
 * id로 탐험 명소·포털·선착장을 찾는다.
 * @param id - 대상 id.
 * @returns 탐험 지점 정보. 없으면 null.
 */
export function exploreSiteById(id: string): ExploreSite | null {
  return EXPLORE_BY_ID.get(id) ?? null
}

/** 구역 대표 도착 지점 id. */
export const MAIN_STOP: Readonly<Record<AreaId, string>> = {
  center: 'fountain',
  west: 'mill',
  east: 'beacon',
  north: 'stars',
  island: 'cherry',
}

/** 네 선착장 정보 사전. */
export const PIERS: Readonly<Record<'west' | 'center' | 'east' | 'island', ExploreSite>> = {
  west: EXPLORE_BY_ID.get('pierwest') as ExploreSite,
  center: EXPLORE_BY_ID.get('piercenter') as ExploreSite,
  east: EXPLORE_BY_ID.get('piereast') as ExploreSite,
  island: EXPLORE_BY_ID.get('pierisland') as ExploreSite,
}

/** 분수와 광장 선착장(호환용 목록). */
export const LAKE_SPOTS = [
  { id: 'fountain' as const, spot: PIERS.center.spot, door: [SPAN + 890, 356, 125, 76] as const },
  { id: 'piercenter' as const, spot: PIERS.center.spot, door: [PIERS.center.badge.x, PIERS.center.badge.y, 135, 78] as const },
] as const

/**
 * 대상이 속한 구역을 찾는다.
 * @param id - 건물·주민·자리 건물·명소 id.
 * @param sited - 자리에 선 건물들.
 * @returns 구역 id. 모르는 대상이면 null.
 */
export function areaOfPlace(
  id: PlaceId,
  sited: readonly { readonly id: string; readonly lot: SiteId }[],
): AreaId | null {
  if (BUILDINGS.some(item => item.id === id) || RESIDENTS.some(item => item.id === id)) return 'center'
  const explore = EXPLORE_BY_ID.get(id)
  if (explore !== undefined) return explore.area
  if (sited.some(item => item.id === id)) return 'center'
  return null
}

/**
 * 대상 앞의 서는 점: 건물 입구 앞, 주민 곁, 자리 건물 입구 앞, 탐험 명소·포털·선착장 앞.
 * @param id - 건물·주민·자리 건물·명소 id.
 * @param sited - 자리에 선 건물들.
 * @returns 레이어 좌표. 모르는 대상이면 null.
 */
export function spotOfPlace(
  id: PlaceId,
  sited: readonly { readonly id: string; readonly lot: SiteId }[],
): { readonly x: number; readonly y: number } | null {
  const building = BUILDINGS.find(item => item.id === id)
  if (building !== undefined) return building.spot
  const resident = RESIDENTS.find(item => item.id === id)
  if (resident !== undefined) return resident.spot
  const explore = EXPLORE_BY_ID.get(id)
  if (explore !== undefined) return explore.spot
  const siteEntry = sited.find(item => item.id === id)
  return siteEntry === undefined ? null : LOTS[siteEntry.lot].spot
}

/**
 * 순간 이동해 설 점: 모모는 분수 앞 가운데, 나머지는 {@link spotOfPlace}.
 * @param id - 대상 id.
 * @param sited - 자리에 선 건물들.
 * @returns 레이어 좌표. 모르는 대상이면 null.
 */
export function warpSpotOf(
  id: PlaceId,
  sited: readonly { readonly id: string; readonly lot: SiteId }[],
): { readonly x: number; readonly y: number } | null {
  const spot = spotOfPlace(id, sited)
  return spot !== null && id === 'cat' ? { x: FOUNTAIN_SPOT.x, y: spot.y } : spot
}

/**
 * 가까이 있다고 보는 거리. 모모는 분수 앞에서도 닿게 넓고, 포털·선착장은 진입 넉넉하게 57px이다.
 * @param id - 대상 id.
 * @returns 거리(지도 px).
 */
export function reachOf(id: PlaceId): number {
  if (id === 'cat') return 98
  const siteEntry = EXPLORE_BY_ID.get(id)
  if (siteEntry?.portal !== undefined || siteEntry?.boat !== undefined) return 57
  if (id === 'fountain') return 44
  return 62
}

// ---------------------------------------------------------------------------
// 순수 기하 보행 격자 래스터라이저 (`ground.js` 1:1 재현, DOM `<canvas>` 불필요)
// ---------------------------------------------------------------------------

const TILE_COLS = Math.ceil(MAP_WIDTH / GRID_STRIDE)
const TILE_ROWS = Math.ceil(MAP_HEIGHT / GRID_STRIDE)

function paintRoad(walk: Uint8Array, width: number, ...pts: number[]): void {
  const r = width / 2
  const rSq = r * r
  for (let i = 0; i + 3 < pts.length; i += 2) {
    const x0 = pts[i] ?? 0
    const y0 = pts[i + 1] ?? 0
    const x1 = pts[i + 2] ?? 0
    const y1 = pts[i + 3] ?? 0
    const minCol = Math.max(0, Math.floor((Math.min(x0, x1) - r) / GRID_STRIDE))
    const maxCol = Math.min(TILE_COLS - 1, Math.ceil((Math.max(x0, x1) + r) / GRID_STRIDE))
    const minRow = Math.max(0, Math.floor((Math.min(y0, y1) - r) / GRID_STRIDE))
    const maxRow = Math.min(TILE_ROWS - 1, Math.ceil((Math.max(y0, y1) + r) / GRID_STRIDE))
    const vx = x1 - x0
    const vy = y1 - y0
    const lenSq = vx * vx + vy * vy
    for (let row = minRow; row <= maxRow; row += 1) {
      const py = row * GRID_STRIDE
      for (let col = minCol; col <= maxCol; col += 1) {
        const px = col * GRID_STRIDE
        let t = lenSq === 0 ? 0 : ((px - x0) * vx + (py - y0) * vy) / lenSq
        if (t < 0) t = 0
        else if (t > 1) t = 1
        const dx = px - (x0 + t * vx)
        const dy = py - (y0 + t * vy)
        if (dx * dx + dy * dy <= rSq) walk[row * TILE_COLS + col] = 1
      }
    }
  }
}

function paintPoly(walk: Uint8Array, ...pts: number[]): void {
  const count = Math.floor(pts.length / 2)
  if (count < 3) return
  let minX = Infinity
  let maxX = -Infinity
  let minY = Infinity
  let maxY = -Infinity
  for (let i = 0; i < count; i += 1) {
    const x = pts[i * 2] ?? 0
    const y = pts[i * 2 + 1] ?? 0
    if (x < minX) minX = x
    if (x > maxX) maxX = x
    if (y < minY) minY = y
    if (y > maxY) maxY = y
  }
  const minCol = Math.max(0, Math.floor(minX / GRID_STRIDE))
  const maxCol = Math.min(TILE_COLS - 1, Math.ceil(maxX / GRID_STRIDE))
  const minRow = Math.max(0, Math.floor(minY / GRID_STRIDE))
  const maxRow = Math.min(TILE_ROWS - 1, Math.ceil(maxY / GRID_STRIDE))
  for (let row = minRow; row <= maxRow; row += 1) {
    const py = row * GRID_STRIDE
    for (let col = minCol; col <= maxCol; col += 1) {
      const px = col * GRID_STRIDE
      let inside = false
      for (let i = 0, j = count - 1; i < count; j = i++) {
        const xi = pts[i * 2] ?? 0
        const yi = pts[i * 2 + 1] ?? 0
        const xj = pts[j * 2] ?? 0
        const yj = pts[j * 2 + 1] ?? 0
        const intersects = (yi > py) !== (yj > py) && px < ((xj - xi) * (py - yi)) / (yj - yi) + xi
        if (intersects) inside = !inside
      }
      if (inside) walk[row * TILE_COLS + col] = 1
    }
  }
}

function clearRect(walk: Uint8Array, x: number, y: number, w: number, h: number): void {
  const minCol = Math.max(0, Math.ceil(x / GRID_STRIDE))
  const maxCol = Math.min(TILE_COLS - 1, Math.floor((x + w - 0.001) / GRID_STRIDE))
  const minRow = Math.max(0, Math.ceil(y / GRID_STRIDE))
  const maxRow = Math.min(TILE_ROWS - 1, Math.floor((y + h - 0.001) / GRID_STRIDE))
  for (let row = minRow; row <= maxRow; row += 1) {
    for (let col = minCol; col <= maxCol; col += 1) walk[row * TILE_COLS + col] = 0
  }
}

function clearOval(walk: Uint8Array, cx: number, cy: number, rx: number, ry: number): void {
  if (rx <= 0 || ry <= 0) return
  const minCol = Math.max(0, Math.floor((cx - rx) / GRID_STRIDE))
  const maxCol = Math.min(TILE_COLS - 1, Math.ceil((cx + rx) / GRID_STRIDE))
  const minRow = Math.max(0, Math.floor((cy - ry) / GRID_STRIDE))
  const maxRow = Math.min(TILE_ROWS - 1, Math.ceil((cy + ry) / GRID_STRIDE))
  for (let row = minRow; row <= maxRow; row += 1) {
    const dy = (row * GRID_STRIDE - cy) / ry
    for (let col = minCol; col <= maxCol; col += 1) {
      const dx = (col * GRID_STRIDE - cx) / rx
      if (dx * dx + dy * dy <= 1) walk[row * TILE_COLS + col] = 0
    }
  }
}

function rasterizeArea(area: AreaId): Uint8Array {
  const walk = new Uint8Array(TILE_COLS * TILE_ROWS)
  const road = (w: number, ...pts: number[]): void => { paintRoad(walk, w, ...pts) }
  const poly = (...pts: number[]): void => { paintPoly(walk, ...pts) }
  const block = (x: number, y: number, w: number, h: number): void => { clearRect(walk, x, y, w, h) }
  const oval = (x: number, y: number, rx: number, ry: number): void => { clearOval(walk, x, y, rx, ry) }

  if (area === 'island') {
    poly(862, 68, 915, 68, 921, 195, 935, 216, 922, 225, 850, 225, 856, 192)
    road(36, 888, 194, 888, 215)
    road(30,
      888, 215, 840, 231, 759, 252, 734, 271, 720, 300, 669, 327, 652,
      364, 636, 385, 578, 416, 559, 442, 583, 469, 632, 492, 668, 500)
    road(29,
      888, 215, 933, 231, 1013, 249, 1049, 263, 1074, 307, 1131, 331,
      1148, 378, 1198, 407, 1221, 427, 1190, 457, 1133, 483, 1096, 511)
    road(32, 420, 419, 480, 425, 536, 437, 569, 438)
    road(42, 441, 380, 441, 419)
    road(54,
      774, 412, 744, 435, 720, 458, 676, 499, 680, 537, 711, 569, 752, 587, 815, 599,
      898, 607, 982, 594, 1020, 586, 1069, 563, 1091, 520, 1083, 481, 1038, 445, 987, 419)
    road(42, 823, 409, 780, 412, 723, 448)
    road(38, 946, 408, 1009, 425)
    poly(
      621, 486, 680, 472, 691, 542, 722, 574, 790, 588, 978, 582, 1036, 569, 1072, 531,
      1082, 475, 1165, 482, 1103, 542, 1074, 587, 976, 625, 944, 656, 954, 695, 1007, 720,
      741, 730, 822, 694, 827, 651, 799, 620, 702, 595, 654, 561)
    road(45, 882, 565, 882, 610)
    road(28, 430, 477, 390, 492, 344, 527, 292, 568, 268, 598, 278, 631, 306, 654, 370, 680, 443, 688, 523, 677, 643, 673)
    road(36, 523, 635, 521, 704)
    road(24, 430, 477, 464, 472)
    road(21, 458, 469, 539, 441)
    road(33,
      1194, 416, 1267, 414, 1285, 408, 1338, 386, 1394, 378, 1440, 382, 1499, 400,
      1542, 411, 1596, 427, 1647, 465, 1664, 499, 1647, 551, 1591, 574, 1522, 593,
      1452, 646, 1415, 672, 1333, 686, 1230, 671, 1114, 672)
    road(32, 1536, 404, 1543, 366, 1576, 333)
    road(33, 1236, 637, 1236, 693)
    poly(
      313, 725, 407, 703, 498, 694, 594, 701, 637, 710, 671, 723, 758, 718, 837, 686,
      950, 681, 1000, 710, 1051, 723, 1135, 718, 1175, 695, 1288, 704, 1394, 716, 1461, 728,
      1370, 729, 1296, 739, 1183, 754, 1058, 750, 953, 733, 856, 731, 749, 748, 638, 757,
      566, 755, 467, 738, 366, 735)
    return walk
  }

  if (area === 'north') {
    road(27, 312, 305, 343, 335, 421, 335, 484, 339, 565, 357, 622, 353, 718, 322, 801, 316, 944, 317, 1006, 307)
    road(25, 574, 284, 606, 346)
    road(53, 873, 210, 873, 313)
    road(34, 879, 317, 879, 373)
    road(24, 723, 321, 705, 282, 670, 257)
    road(23, 968, 313, 1045, 267)
    road(26, 1006, 307, 1097, 319, 1161, 347, 1218, 352, 1280, 374, 1307, 399, 1295, 444, 1298, 490, 1315, 514)
    road(23, 1184, 345, 1217, 299, 1255, 279)
    road(26, 1248, 278, 1183, 268)
    road(33,
      607, 355, 633, 398, 654, 448, 640, 492, 635, 526, 663, 556, 728, 607, 829, 640,
      870, 651, 935, 635, 1004, 602, 1064, 560, 1093, 532, 1040, 488, 1011, 457, 1008, 422,
      974, 395, 910, 374, 851, 374, 784, 390, 710, 416, 656, 452)
    road(31,
      1091, 533, 1140, 528, 1222, 537, 1296, 513, 1346, 530, 1384, 563, 1363, 606, 1384, 646,
      1371, 677, 1413, 719, 1406, 761, 1370, 786, 1285, 795, 1160, 797, 1002, 786, 882, 786,
      774, 791, 616, 787, 432, 800, 329, 789, 253, 759, 237, 730, 254, 695, 308, 666, 388,
      648, 427, 624, 430, 588, 404, 555, 335, 538, 242, 514, 181, 492, 128, 452, 138, 419,
      208, 391, 279, 348, 347, 332)
    road(37, 399, 552, 517, 551, 611, 528, 636, 519)
    road(27, 421, 490, 422, 547)
    road(29, 601, 729, 605, 787)
    road(26, 1153, 729, 1158, 786)
    road(28, 1135, 493, 1131, 533)
    road(61, 868, 658, 872, 778)
    poly(777, 787, 957, 781, 916, 815, 916, 887, 816, 887, 824, 828)
    poly(104, 660, 199, 645, 205, 632, 256, 646, 326, 649, 375, 635, 401, 631, 322, 665, 233, 685, 170, 675, 108, 687)
    road(28, 1301, 451, 1341, 445, 1384, 430, 1421, 429, 1467, 447, 1515, 448, 1569, 402, 1603, 374)
    road(27, 1503, 448, 1524, 504, 1599, 552, 1598, 583, 1563, 625, 1538, 640, 1496, 631, 1438, 636, 1385, 651)
    poly(1514, 456, 1566, 479, 1623, 476, 1598, 516, 1631, 539, 1591, 534, 1510, 495)
    road(14, 1627, 469, 1592, 469, 1554, 479)
    block(1572, 482, 23, 23)
    road(18, 1610, 531, 1657, 536, 1693, 522)
    return walk
  }

  if (area === 'west') {
    road(26, 339, 365, 339, 388)
    road(29,
      219, 547, 213, 519, 163, 485, 145, 445, 160, 418, 220, 388, 283, 385, 441, 396,
      528, 376, 624, 357, 702, 380, 776, 395, 822, 381)
    road(30, 620, 363, 629, 311, 665, 282)
    road(30, 1045, 371, 1072, 330, 1047, 284, 1049, 265, 1080, 244)
    poly(728, 352, 815, 360, 853, 373, 953, 358, 1024, 341, 932, 333, 878, 330, 837, 336)
    road(31, 910, 332, 913, 357)
    road(32, 831, 368, 792, 391, 767, 414, 746, 454, 771, 483, 822, 505, 906, 509, 969, 483, 1000, 453, 979, 408, 936, 383, 916, 369)
    road(31, 948, 390, 1038, 367, 1088, 359, 1157, 382, 1270, 388, 1340, 378, 1382, 359, 1389, 335)
    road(31, 1364, 367, 1407, 390, 1501, 418, 1545, 456, 1492, 530, 1491, 550)
    poly(752, 549, 810, 500, 957, 499, 932, 513, 977, 544, 918, 565)
    poly(326, 552, 377, 552, 375, 640, 385, 700, 311, 700, 324, 645)
    block(0, 0, 26, MAP_HEIGHT)
    block(824, 352, 95, 49)
    poly(28, 545, MAP_WIDTH, 545, MAP_WIDTH, 567, 28, 567)
    return walk
  }

  if (area === 'east') {
    poly(
      195, 546, 258, 519, 419, 498, 480, 489, 514, 498, 532, 527, 824, 527, 857, 489,
      871, 439, 905, 438, 918, 507, 960, 526, 1305, 528, 1272, 479, 1422, 489, 1493, 510,
      1605, 535, 1633, 552, 210, 552)
    road(36, 485, 506, 522, 454, 509, 424, 484, 395)
    road(34, 515, 444, 594, 416, 616, 370, 596, 317, 658, 261, 706, 247)
    road(14, 592, 416, 669, 418, 742, 423, 800, 423, 889, 434, 1012, 420, 1141, 416, 1187, 408)
    road(33, 1190, 415, 1260, 332, 1279, 304, 1261, 280, 1184, 254)
    road(34, 1196, 414, 1217, 448, 1337, 494)
    road(51, 1416, 492, 1431, 438, 1459, 391, 1518, 339, 1530, 321)
    road(27, 475, 386, 488, 409)
    road(30, 883, 424, 884, 460)
    poly(853, 550, 919, 550, 925, 699, 850, 699)
    poly(0, 545, 1747, 545, 1747, 567, 0, 567)
    return walk
  }

  // 분수 광장(center)
  road(33, 894, 212, 885, 309)
  road(24, 806, 353, 841, 335, 858, 312, 920, 312, 946, 339, 982, 356)
  road(21, 812, 365, 842, 378, 856, 402, 927, 402, 941, 378, 979, 356)
  poly(788, 348, 832, 337, 839, 303, 938, 303, 954, 342, 991, 343, 991, 382, 934, 383, 936, 421, 845, 423, 837, 381, 795, 379)
  road(28, 551, 307, 683, 304, 716, 311, 752, 359, 819, 358)
  road(37, 666, 280, 666, 303)
  road(33, 1103, 307, 1244, 304, 1288, 345, 1363, 363, 1402, 405, 1491, 450, 1554, 454, 1591, 428, 1620, 421)
  road(37, 1114, 277, 1114, 304)
  road(30, 1099, 305, 1031, 358, 981, 359)
  road(44, 1578, 361, 1571, 413, 1538, 460, 1539, 542)
  road(42, 646, 486, 648, 543)
  road(35, 1181, 484, 1182, 547)
  road(42, 203, 416, 213, 460, 211, 502, 243, 546)
  road(32, 552, 306, 519, 319, 489, 348, 427, 363, 387, 397, 346, 406)
  poly(47, 394, 83, 389, 151, 385, 190, 359, 249, 363, 265, 393, 352, 389, 360, 411, 313, 416, 242, 447, 189, 444, 157, 407, 106, 412)
  road(43, 893, 412, 896, 483, 881, 539)
  poly(
    243, 545, 338, 540, 468, 547, 621, 519, 678, 519, 705, 541, 811, 531, 871, 490,
    912, 477, 973, 514, 1176, 527, 1268, 519, 1495, 541, 1597, 541, 1680, 555, 154, 554)
  oval(890, 358, 61, 34)
  poly(853, 550, 919, 550, 925, 699, 850, 699)
  poly(0, 545, MAP_WIDTH, 545, MAP_WIDTH, 567, 0, 567)
  oval(756, 344, 3, 3)
  for (const r of RESIDENTS) oval(r.stand.x - SPAN, r.stand.y, 15, 11)
  return walk
}

/** 레이어별 보행 가능 격자. */
export interface LayerGrid {
  readonly cols: number
  readonly rows: number
  readonly width: number
  readonly walk: Uint8Array
  readonly nearest: (x: number, y: number) => number
  readonly free: (x: number, y: number) => boolean
}

const GRID_CACHE = new Map<SceneLayer, LayerGrid>()
const clampIndex = (n: number, max: number): number => Math.max(0, Math.min(max, n))

/**
 * 장면 레이어의 보행 가능 격자를 돌려준다(최초 호출 시 한 번 계산하고 캐시).
 * @param layer - 장면 레이어.
 * @returns 레이어 격자.
 */
export function getLayerGrid(layer: SceneLayer): LayerGrid {
  const cached = GRID_CACHE.get(layer)
  if (cached !== undefined) return cached
  const width = layerWidth(layer)
  const cols = Math.ceil(width / GRID_STRIDE)
  const rows = TILE_ROWS
  const walk = new Uint8Array(cols * rows)
  for (const id of layerAreas(layer)) {
    const areaWalk = rasterizeArea(id)
    const colOffset = Math.round(areaOffset(id) / GRID_STRIDE)
    for (let row = 0; row < rows; row += 1) {
      const srcBase = row * TILE_COLS
      const dstBase = row * cols + colOffset
      for (let col = 0; col < TILE_COLS; col += 1) {
        if (areaWalk[srcBase + col] === 1) walk[dstBase + col] = 1
      }
    }
  }
  const nearest = (x: number, y: number): number =>
    clampIndex(Math.round(y / GRID_STRIDE), rows - 1) * cols + clampIndex(Math.round(x / GRID_STRIDE), cols - 1)
  const free = (x: number, y: number): boolean =>
    x >= 0 && y >= 0 && x < width && y < MAP_HEIGHT && walk[nearest(x, y)] === 1
  const grid: LayerGrid = { cols, rows, width, walk, nearest, free }
  GRID_CACHE.set(layer, grid)
  return grid
}

/**
 * 지도에서 걸을 수 없는 곳인지 확인한다. 등록된 건물이나 공방이 가리는 땅을 함께 막는다.
 * @param x - 레이어 기준 x 좌표(px).
 * @param y - 레이어 기준 y 좌표(px).
 * @param lots - 지금 건물이 선 자리(`shore` 레이어에서만 적용).
 * @param layer - 확인할 장면 레이어(기본 `shore`).
 * @returns 막혔으면 true.
 */
export function blocked(
  x: number,
  y: number,
  lots: readonly SiteId[] = [],
  layer: SceneLayer = 'shore',
): boolean {
  const grid = getLayerGrid(layer)
  if (!grid.free(x, y)) return true
  if (layer === 'shore') {
    for (const id of lots) {
      // 온실(`east-lawn`)은 배경 초가집이 이미 지형에 막혀 있으므로 공방 자리만 추가로 막는다.
      if (id === 'east-lawn') continue
      const { solid } = LOTS[id]
      if (y > solid.top && y < solid.bottom && Math.abs(x - solid.x) < solid.half) return true
    }
  }
  return false
}

const STEPS: readonly (readonly [number, number])[] = [
  [1, 0], [0, 1], [-1, 0], [0, -1],
  [1, 1], [1, -1], [-1, 1], [-1, -1],
]

/**
 * 4px 격자 8방향 BFS로 목표에 가장 가까이 닿는 길을 찾는다. 목표가 막혀 있으면 닿을 수 있는 가장 가까운 칸에서 멈춘다.
 * @param from - 지금 자리.
 * @param to - 가려는 자리.
 * @param isBlocked - 막힌 곳 판정.
 * @param layer - 탐색할 장면 레이어(기본 `shore`).
 * @returns 거쳐 갈 점들(출발점 제외). 이미 닿아 있으면 빈 배열.
 */
export function findPath(
  from: { readonly x: number; readonly y: number },
  to: { readonly x: number; readonly y: number },
  isBlocked: (x: number, y: number) => boolean,
  layer: SceneLayer = 'shore',
): [number, number][] {
  const cols = Math.ceil(layerWidth(layer) / GRID_STRIDE)
  const rows = TILE_ROWS
  const index = (x: number, y: number): number =>
    clampIndex(Math.round(y / GRID_STRIDE), rows - 1) * cols + clampIndex(Math.round(x / GRID_STRIDE), cols - 1)
  const start = index(from.x, from.y)
  const prev = new Int32Array(cols * rows).fill(-1)
  prev[start] = start
  const queue = [start]
  let best = start
  let score = Infinity
  for (let i = 0; i < queue.length; i += 1) {
    const at = queue[i] ?? start
    const col = at % cols
    const row = (at - col) / cols
    const xx = col * GRID_STRIDE
    const yy = row * GRID_STRIDE
    const d = (xx - to.x) ** 2 + (yy - to.y) ** 2
    if (d < score) { score = d; best = at }
    if (d <= (GRID_STRIDE ** 2) / 2) break
    for (const [ax, ay] of STEPS) {
      const nc = col + ax
      const nr = row + ay
      if (nc < 0 || nc >= cols || nr < 0 || nr >= rows) continue
      const k = nc + nr * cols
      if (prev[k] !== -1 || isBlocked(nc * GRID_STRIDE, nr * GRID_STRIDE)) continue
      // 대각선으로 모서리나 난간을 가로지르지 않는다.
      if (ax !== 0 && ay !== 0 && (isBlocked(nc * GRID_STRIDE, yy) || isBlocked(xx, nr * GRID_STRIDE))) continue
      prev[k] = at
      queue.push(k)
    }
  }
  const path: [number, number][] = []
  for (let k = best; k !== start; k = prev[k] ?? start) {
    const col = k % cols
    path.push([col * GRID_STRIDE, ((k - col) / cols) * GRID_STRIDE])
  }
  return path.reverse()
}

/**
 * 격자 경로에서 시선(`1.5px` 간격)이 트인 직선 구간을 묶어 매끄러운 경유점을 만든다. 모퉁이를 깎아 지름길을 만들지는 않는다.
 * @param from - 출발 자리.
 * @param cells - {@link findPath}가 낸 격자 점들.
 * @param isBlocked - 막힌 곳 판정.
 * @returns 단순화한 경유점 배열.
 */
export function smoothPath(
  from: { readonly x: number; readonly y: number },
  cells: readonly (readonly [number, number])[],
  isBlocked: (x: number, y: number) => boolean,
): [number, number][] {
  if (cells.length <= 1) return cells.map(([x, y]) => [x, y])
  const clear = (a: readonly [number, number], b: readonly [number, number]): boolean => {
    const steps = Math.ceil(Math.hypot(a[0] - b[0], a[1] - b[1]) / 1.5)
    for (let i = 1; i < steps; i += 1) {
      if (isBlocked(a[0] + ((b[0] - a[0]) * i) / steps, a[1] + ((b[1] - a[1]) * i) / steps)) return false
    }
    return true
  }
  const route: [number, number][] = []
  for (let i = 0; i < cells.length;) {
    const p: readonly [number, number] = route.at(-1) ?? [from.x, from.y]
    let end = cells.length - 1
    while (end > i && !clear(p, cells[end] as readonly [number, number])) end -= 1
    const picked = cells[end] as readonly [number, number]
    route.push([picked[0], picked[1]])
    i = end + 1
  }
  return route
}

/**
 * 한 번에 걷는 걸음. 직선과 대각선의 속도가 같도록 방향 벡터를 길이로 나누고, 축마다 따로 막힘을 본다(벽을 따라 미끄러진다).
 * @param at - 지금 자리.
 * @param dx - 오른쪽 +1, 왼쪽 −1, 0.
 * @param dy - 아래 +1, 위 −1, 0.
 * @param distance - 이번 걸음의 길이(px).
 * @param isBlocked - 막힌 곳 판정.
 * @returns 옮긴 자리.
 */
export function stepToward(
  at: { readonly x: number; readonly y: number },
  dx: number,
  dy: number,
  distance: number,
  isBlocked: (x: number, y: number) => boolean,
): { x: number; y: number } {
  let { x, y } = at
  if (dx === 0 && dy === 0) return { x, y }
  const step = distance / Math.hypot(dx, dy)
  if (!isBlocked(x + dx * step, y)) x += dx * step
  if (!isBlocked(x, y + dy * step)) y += dy * step
  return { x, y }
}

/**
 * 키보드 수동 이동: 긴 거리도 `1.7px` 단위로 쪼개 좁은 다리·문턱을 넘지 않게 하고,
 * 상하·좌우 단독 입력이 굽은 길 모서리에 닿았을 때 1~2칸 옆으로 자연스럽게 미끄러진다.
 * @param at - 지금 자리.
 * @param dx - 오른쪽 +1, 왼쪽 −1, 0.
 * @param dy - 아래 +1, 위 −1, 0.
 * @param distance - 이번 프레임의 이동 거리(px).
 * @param isBlocked - 막힌 곳 판정.
 * @returns 옮긴 자리.
 */
export function manualStep(
  at: { readonly x: number; readonly y: number },
  dx: number,
  dy: number,
  distance: number,
  isBlocked: (x: number, y: number) => boolean,
): { x: number; y: number } {
  const cur = { x: at.x, y: at.y }
  if (dx === 0 && dy === 0) return cur
  const count = Math.max(1, Math.ceil(distance / 1.7))
  const speed = distance / count
  for (let i = 0; i < count; i += 1) {
    const step = stepToward(cur, dx, dy, speed, isBlocked)
    if (step.x === cur.x && step.y === cur.y && (dx === 0 || dy === 0)) {
      let slid: { x: number; y: number } | undefined
      for (let n = 1; n <= 2 && slid === undefined; n += 1) {
        for (const sign of [-1, 1] as const) {
          const nx = cur.x + (dx !== 0 ? dx : n * sign) * GRID_STRIDE
          const ny = cur.y + (dy !== 0 ? dy : n * sign) * GRID_STRIDE
          const sideX = dx !== 0 ? cur.x : nx
          const sideY = dy !== 0 ? cur.y : ny
          if (!isBlocked(nx, ny) && !isBlocked(sideX, sideY) && !isBlocked((cur.x + sideX) / 2, (cur.y + sideY) / 2)) {
            const candidate = { x: cur.x + (dx !== 0 ? 0 : speed * sign), y: cur.y + (dy !== 0 ? 0 : speed * sign) }
            if (!isBlocked(candidate.x, candidate.y)) {
              slid = candidate
              break
            }
          }
        }
      }
      if (slid !== undefined) {
        cur.x = slid.x
        cur.y = slid.y
        continue
      }
      break
    }
    cur.x = step.x
    cur.y = step.y
  }
  return cur
}
