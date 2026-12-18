/**
 * 분수 광장 지도: 크기, 건물·주민 자리, 출입 영역, 막힌 곳, 길 찾기. 물빛축제 E 선착장 프리뷰의 720×360 좌표를 두 배로 쓴다.
 * 화면과 상태를 모르는 순수 모듈이라 단위 시험으로 확인한다.
 */

/** 화면과 길 찾기에 쓰는 지도의 논리 너비. */
export const MAP_WIDTH = 1440
/** 지도의 논리 높이. */
export const MAP_HEIGHT = 720

/** 처음 서는 자리이자 ‘분수 앞으로’가 데려가는 자리. */
export const FOUNTAIN_SPOT = { x: 726, y: 428 } as const

/** 광장에 처음부터 있는 건물. */
export type BuildingId = 'school' | 'library' | 'bench' | 'exhibit' | 'market'

/** 광장의 주민. 모모는 길 안내 고양이다. */
export type ResidentId = 'cat' | 'guide' | 'trader' | 'friend' | 'mage' | 'bard'

/** 다가가서 Space를 누를 수 있는 대상: 건물, 주민, 다른 플러그인이 등록한 건물(`lot:` 접두사 없는 그 건물 id). */
export type PlaceId = BuildingId | ResidentId | (string & {})

/** 건물 간판에 그리는 픽셀 아이콘. */
export type BadgeIcon = 'book' | 'quill' | 'star' | 'chest' | 'folder' | 'leaf'

/** 처음부터 있는 건물 하나. */
export interface Building {
  readonly id: BuildingId
  /** 가까이 있는지 잴 때 쓰는 점(입구 앞). */
  readonly spot: { readonly x: number; readonly y: number }
  /** 간판 가운데. */
  readonly badge: { readonly x: number; readonly y: number }
  /** 클릭하면 걸어가는 출입 영역: 가운데 x·y와 너비·높이. */
  readonly door: readonly [number, number, number, number]
  readonly icon: BadgeIcon
}

/** 주민 한 명. */
export interface Resident {
  readonly id: ResidentId
  /** 클릭하면 걸어가는 점. */
  readonly spot: { readonly x: number; readonly y: number }
  /** 발밑 자리(그림의 아래 가운데). 가까이 있는지도 이 점으로 잰다. */
  readonly stand: { readonly x: number; readonly y: number }
  /** `friends.webp` 3×2 칸 가운데 몇 번째인지(왼쪽 위부터). */
  readonly face: number
  /** 그림 한 변(px). */
  readonly size: number
}

/** 처음부터 있는 건물(프리뷰 `places`·`doors`). */
export const BUILDINGS: readonly Building[] = [
  { id: 'school', spot: { x: 1278, y: 324 }, badge: { x: 1278, y: 220 }, door: [1278, 228, 174, 156], icon: 'book' },
  { id: 'library', spot: { x: 522, y: 410 }, badge: { x: 522, y: 323 }, door: [522, 329, 184, 122], icon: 'book' },
  { id: 'bench', spot: { x: 904, y: 242 }, badge: { x: 904, y: 159 }, door: [904, 165, 194, 114], icon: 'quill' },
  { id: 'exhibit', spot: { x: 540, y: 240 }, badge: { x: 540, y: 154 }, door: [540, 160, 206, 120], icon: 'star' },
  { id: 'market', spot: { x: 172, y: 326 }, badge: { x: 172, y: 246 }, door: [172, 252, 260, 112], icon: 'chest' },
]

/** 분수와 선착장은 간판 없이 직접 눌러 사용하는 장소다. */
export const LAKE_SPOTS = [
  { id: 'fountain', spot: { x: 720, y: 346 }, door: [720, 286, 104, 80] },
  { id: 'dock', spot: { x: 720, y: 546 }, door: [720, 534, 76, 90] },
] as const

/** E 선착장의 주인공과 주민은 지도와 함께 확대한다. */
export const CHARACTER_SCALE = 0.55

/** 분수 앞 세 주민과 장터·정자·산책로를 지키는 주민. */
export const RESIDENTS: readonly Resident[] = [
  { id: 'cat', spot: FOUNTAIN_SPOT, stand: { x: 658, y: 418 }, face: 0, size: 88 },
  { id: 'guide', spot: { x: 624, y: 324 }, stand: { x: 606, y: 288 }, face: 1, size: 76 },
  { id: 'trader', spot: { x: 170, y: 378 }, stand: { x: 198, y: 370 }, face: 2, size: 88 },
  { id: 'friend', spot: { x: 1130, y: 436 }, stand: { x: 1170, y: 426 }, face: 3, size: 88 },
  { id: 'mage', spot: { x: 1244, y: 362 }, stand: { x: 1210, y: 352 }, face: 5, size: 88 },
  { id: 'bard', spot: { x: 856, y: 322 }, stand: { x: 854, y: 286 }, face: 4, size: 94 },
]

/** 다른 플러그인 건물이 설 수 있는 빈터. 프리뷰의 식물 온실 자리 하나뿐이다. */
export type LotId = 'east-lawn'

/** 내 공방이 서는 자리: 최근에 쓴 작업 폴더 셋. 첫 자리는 프리뷰의 과학 수업 공방 자리다. */
export type ShopSlot = 'shop-1' | 'shop-2' | 'shop-3'

/** 광장에서 건물이 들어서는 모든 자리: 등록 건물의 빈터와 공방 자리. */
export type SiteId = LotId | ShopSlot

/** 공방 자리 순서. */
export const SHOP_SLOTS: readonly ShopSlot[] = ['shop-1', 'shop-2', 'shop-3']

/** 자리 하나: 건물 그림 자리, 간판, 출입 영역, 가까움을 재는 점, 지나갈 수 없는 범위. */
export interface Lot {
  /** 그림의 아래 가운데 x. */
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

/** 북쪽 과수원 사이에 들어서는 작업 폴더 공방. */
const shopSite = (x: number, bottom: number): Lot => ({
  x, bottom, width: 132,
  spot: { x, y: bottom + 24 },
  badge: { x, y: bottom - 69 },
  door: [x, bottom - 57, 126, 114],
  solid: { x, half: 57, top: bottom - 90, bottom: bottom - 4 },
})

/** 오른쪽 초가집은 온실 플러그인 자리이며 외관이 이미 지도에 그려져 있다. */
export const LOTS: Readonly<Record<SiteId, Lot>> = {
  'east-lawn': {
    x: 960, bottom: 390, width: 184,
    spot: { x: 960, y: 410 }, badge: { x: 960, y: 325 }, door: [960, 331, 184, 118],
    solid: { x: 960, half: 90, top: 291, bottom: 392 },
  },
  'shop-1': shopSite(344, 204),
  'shop-2': shopSite(1120, 210),
  'shop-3': shopSite(720, 195),
}

/**
 * 대상 앞의 서는 점: 건물 입구 앞, 주민 곁, 자리 건물의 입구 앞. 모모는 분수 앞 가운데로 부른다(프리뷰 `teleport`).
 * @param id - 건물·주민·자리 건물 id.
 * @param sited - 자리에 선 건물들.
 * @returns 지도 좌표. 모르는 대상이면 null.
 */
export function spotOfPlace(
  id: PlaceId,
  sited: readonly { readonly id: string; readonly lot: SiteId }[],
): { readonly x: number; readonly y: number } | null {
  const building = BUILDINGS.find(item => item.id === id) ?? LAKE_SPOTS.find(item => item.id === id)
  if (building !== undefined) return building.spot
  const resident = RESIDENTS.find(item => item.id === id)
  if (resident !== undefined) return resident.spot
  const site = sited.find(item => item.id === id)
  return site === undefined ? null : LOTS[site.lot].spot
}

/**
 * 순간 이동해 설 점(프리뷰 `teleport`): 모모는 분수 앞 가운데, 나머지는 {@link spotOfPlace}.
 * @param id - 대상 id.
 * @param sited - 자리에 선 건물들.
 * @returns 지도 좌표. 모르는 대상이면 null.
 */
export function warpSpotOf(
  id: PlaceId,
  sited: readonly { readonly id: string; readonly lot: SiteId }[],
): { readonly x: number; readonly y: number } | null {
  const spot = spotOfPlace(id, sited)
  return spot !== null && id === 'cat' ? { x: FOUNTAIN_SPOT.x, y: spot.y } : spot
}

/**
 * 가까이 있다고 보는 거리. 모모는 분수 앞에서도 닿게 넓다.
 * @param id - 대상 id.
 * @returns 거리(지도 px).
 */
export function reachOf(id: PlaceId): number {
  return id === 'cat' ? 80 : 54
}

/** 길 양쪽의 울타리, 화단과 과수원. */
const GARDENS = [
  [0, 300, 150, 452], [234, 340, 400, 424], [1078, 350, 1186, 412], [1314, 356, 1440, 440],
  [36, 148, 392, 218], [310, 176, 382, 214], [1058, 148, 1220, 220], [1202, 156, 1390, 306],
  [636, 238, 680, 272], [762, 238, 814, 272], [636, 308, 680, 344], [762, 308, 814, 344],
] as const

/**
 * 지도에서 걸을 수 없는 곳인지. 등록된 건물이 가리는 땅을 더한다.
 * @param x - 지도 x.
 * @param y - 지도 y.
 * @param lots - 지금 건물이 선 자리.
 * @returns 막혔으면 true.
 */
export function blocked(x: number, y: number, lots: readonly SiteId[] = []): boolean {
  // 호수 위로 이어지는 좁은 선착장만 난간을 지나갈 수 있다.
  if (x < 40 || y < 148 || x > 1390 || y > 578) return true
  if (y > 494 && (x < 684 || x > 754)) return true
  if (((x - 720) / 52) ** 2 + ((y - 294) / 32) ** 2 < 1) return true
  for (const building of BUILDINGS) {
    const [cx, cy, width, height] = building.door
    if (Math.abs(x - cx) < width / 2 && y <= cy + height / 2 && y > cy - height / 2) return true
  }
  for (const [left, top, right, bottom] of GARDENS) {
    if (x > left && x < right && y > top && y < bottom) return true
  }
  for (const id of lots) {
    const { solid } = LOTS[id]
    if (y > solid.top && y < solid.bottom && Math.abs(x - solid.x) < solid.half) return true
  }
  for (const { stand } of RESIDENTS) if (Math.hypot(stand.x - x, (stand.y - y) * 1.3) < 19) return true
  return false
}

/** 길 찾기 격자 간격(px). */
const STRIDE = 8
const COLS = MAP_WIDTH / STRIDE
const ROWS = MAP_HEIGHT / STRIDE
const STEPS: readonly (readonly [number, number])[] = [[1, 0], [0, 1], [-1, 0], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]]

/**
 * 8px 격자 BFS로 목표에 가장 가까이 닿는 길을 찾는다(프리뷰 `route()`). 목표가 막혀 있으면 닿을 수 있는 가장 가까운 칸까지 간다.
 * @param from - 지금 자리.
 * @param to - 가려는 자리.
 * @param isBlocked - 막힌 곳 판정.
 * @returns 거쳐 갈 점들(출발점 제외). 이미 닿아 있으면 빈 배열.
 */
export function findPath(
  from: { readonly x: number; readonly y: number },
  to: { readonly x: number; readonly y: number },
  isBlocked: (x: number, y: number) => boolean,
): [number, number][] {
  const index = (x: number, y: number): number => Math.round(y / STRIDE) * COLS + Math.round(x / STRIDE)
  const start = index(from.x, from.y)
  const queue = [start]
  const prev = new Int32Array(COLS * ROWS).fill(-1)
  prev[start] = start
  let best = start
  let score = Infinity
  // 도는 동안 뒤에 붙인 칸도 차례로 돈다(배열 반복자는 길이를 매번 다시 본다).
  for (const at of queue) {
    const xx = (at % COLS) * STRIDE
    const yy = Math.floor(at / COLS) * STRIDE
    const d = (xx - to.x) ** 2 + (yy - to.y) ** 2
    if (d < score) { score = d; best = at }
    if (d <= STRIDE ** 2 / 2) break
    for (const [ax, ay] of STEPS) {
      const k = at + ax + ay * COLS
      if (k < 0 || k >= prev.length) continue
      if (prev[k] !== -1 || isBlocked(xx + ax * STRIDE, yy + ay * STRIDE)) continue
      // 대각선으로 울타리 모서리나 선착장 난간을 가로지르지 않는다.
      if (ax && ay && (isBlocked(xx + ax * STRIDE, yy) || isBlocked(xx, yy + ay * STRIDE))) continue
      prev[k] = at
      queue.push(k)
    }
  }
  const path: [number, number][] = []
  for (let k = best; k !== start; k = prev[k] ?? start) path.push([(k % COLS) * STRIDE, Math.floor(k / COLS) * STRIDE])
  return path.reverse()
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
