/**
 * 분수 광장 지도: 크기, 건물·주민 자리, 출입 영역, 막힌 곳, 길 찾기. 값은 프리뷰(`desktop-world-lab/world.js`) 그대로다.
 * 화면과 상태를 모르는 순수 모듈이라 단위 시험으로 확인한다.
 */

/** 지도 그림(`square.webp`) 크기. */
export const MAP_WIDTH = 1672
/** 지도 그림 높이. */
export const MAP_HEIGHT = 941

/** 처음 서는 자리이자 ‘분수 앞으로’가 데려가는 자리. */
export const FOUNTAIN_SPOT = { x: 836, y: 590 } as const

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
  { id: 'school', spot: { x: 836, y: 237 }, badge: { x: 820, y: 186 }, door: [836, 137, 159, 125], icon: 'book' },
  { id: 'library', spot: { x: 370, y: 496 }, badge: { x: 310, y: 343 }, door: [324, 418, 195, 135], icon: 'book' },
  { id: 'bench', spot: { x: 1310, y: 503 }, badge: { x: 1370, y: 348 }, door: [1360, 410, 192, 145], icon: 'quill' },
  { id: 'exhibit', spot: { x: 481, y: 239 }, badge: { x: 408, y: 147 }, door: [411, 142, 159, 112], icon: 'star' },
  { id: 'market', spot: { x: 1218, y: 239 }, badge: { x: 1269, y: 141 }, door: [1260, 130, 157, 105], icon: 'chest' },
]

/** 주민(프리뷰 `places`·`personInfo`). */
export const RESIDENTS: readonly Resident[] = [
  { id: 'cat', spot: { x: 729, y: 571 }, stand: { x: 736, y: 556 }, face: 0, size: 64 },
  { id: 'guide', spot: { x: 533, y: 436 }, stand: { x: 524, y: 417 }, face: 1, size: 80 },
  { id: 'trader', spot: { x: 1132, y: 416 }, stand: { x: 1145, y: 400 }, face: 2, size: 84 },
  { id: 'friend', spot: { x: 1060, y: 535 }, stand: { x: 1105, y: 526 }, face: 3, size: 82 },
  { id: 'mage', spot: { x: 976, y: 303 }, stand: { x: 1012, y: 284 }, face: 5, size: 74 },
  { id: 'bard', spot: { x: 591, y: 768 }, stand: { x: 592, y: 746 }, face: 4, size: 75 },
]

/** 다른 플러그인 건물이 설 수 있는 빈터. 프리뷰의 식물 온실 자리 하나뿐이다. */
export type LotId = 'east-lawn'

/** 내 공방이 서는 자리: 최근에 쓴 작업 폴더 셋. 첫 자리는 프리뷰의 과학 수업 공방 자리다. */
export type ShopSlot = 'shop-1' | 'shop-2' | 'shop-3'

/** 광장에서 건물이 들어서는 모든 자리: 등록 건물의 빈터와 공방 자리. */
export type SiteId = LotId | ShopSlot

/** 공방 자리 순서. */
export const SHOP_SLOTS: readonly ShopSlot[] = ['shop-1', 'shop-2', 'shop-3']

/** 자리 하나: 건물 그림 자리, 간판, 출입 영역, 가까움을 재는 점, 지나갈 수 없는 범위, 아래 잔디밭의 어느 쪽인지. */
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
  /** 분수 아래 길의 왼쪽(서쪽) 잔디밭인지 오른쪽(동쪽) 잔디밭인지. 카메라가 쓴다. */
  readonly side: 'west' | 'east'
}

/** 프리뷰 공방(`shop`, 그림 x 400 · 너비 284 · 아래 792)의 간판·출입 영역·막힌 땅을 그림 너비에 비례해 옮긴다. */
const SHOP_BOTTOM = 792
const shopSite = (x: number, width: number, side: Lot['side']): Lot => {
  const k = width / 284
  return {
    x, bottom: SHOP_BOTTOM, width, side,
    spot: { x: x + 4, y: 847 },
    badge: { x, y: Math.round(SHOP_BOTTOM - 173 * k) },
    door: [x, Math.round(SHOP_BOTTOM - 114 * k), Math.round(223 * k), Math.round(230 * k)],
    solid: { x, half: Math.round(127 * k), top: Math.round(SHOP_BOTTOM - 165 * k), bottom: 790 },
  }
}

/**
 * 자리마다의 값. 온실 빈터는 프리뷰 `green` 그대로, 첫 공방은 프리뷰 `shop` 그대로다. 둘째·셋째 공방은 아래 잔디밭의
 * 남은 끝(서쪽 왼끝, 동쪽 오른끝)에 조금 작게 세워 길·분수·온실 자리를 가리지 않는다.
 */
export const LOTS: Readonly<Record<SiteId, Lot>> = {
  'east-lawn': {
    x: 1244, bottom: 792, width: 315, side: 'east',
    spot: { x: 1245, y: 846 }, badge: { x: 1244, y: 615 }, door: [1245, 670, 248, 221],
    solid: { x: 1244, half: 138, top: 627, bottom: 790 },
  },
  'shop-1': shopSite(400, 284, 'west'),
  'shop-2': shopSite(160, 190, 'west'),
  'shop-3': shopSite(1500, 196, 'east'),
}

/**
 * 아래 잔디밭 양쪽에 모두 건물이 섰는지. 섰으면 넓은 화면의 카메라가 아래쪽에서 가운데로 모인다(프리뷰 `camera()`).
 * @param sites - 지금 건물이 선 자리.
 * @returns 양쪽 다 섰으면 true.
 */
export function bothLawnsBuilt(sites: readonly SiteId[]): boolean {
  return sites.some(site => LOTS[site].side === 'west') && sites.some(site => LOTS[site].side === 'east')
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
  const building = BUILDINGS.find(item => item.id === id)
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
  return id === 'cat' ? 135 : 100
}

/**
 * 지도에서 걸을 수 없는 곳인지. 프리뷰 `blocked()`의 규칙 그대로이고, 등록된 건물이 가리는 땅을 더한다.
 * @param x - 지도 x.
 * @param y - 지도 y.
 * @param lots - 지금 건물이 선 자리.
 * @returns 막혔으면 true.
 */
export function blocked(x: number, y: number, lots: readonly SiteId[] = []): boolean {
  if (x < 82 || y < 105 || x > 1588 || y > 880) return true
  if (y < 225 && (x < 470 || x > 1195 || (x > 589 && x < 1086))) return true
  if (y < 476 && (x < 448 || x > 1220)) return true
  if (y < 520 && (x < 320 || x > 1376)) return true
  if (((x - 837) / 158) ** 2 + ((y - 406) / 91) ** 2 < 1) return true
  if (y < 505 && y > 445 && (Math.abs(x - 752) < 50 || Math.abs(x - 921) < 51)) return true
  if (y > 324 && y < 381 && (Math.abs(x - 612) < 39 || Math.abs(x - 1062) < 39)) return true
  if (y > 557 && y < 635 && (Math.abs(x - 666) < 61 || Math.abs(x - 1017) < 61)) return true
  for (const id of lots) {
    const { solid } = LOTS[id]
    if (y > solid.top && y < solid.bottom && Math.abs(x - solid.x) < solid.half) return true
  }
  for (const { stand } of RESIDENTS) if (Math.hypot(stand.x - x, (stand.y - y) * 1.3) < 26) return true
  return false
}

/** 길 찾기 격자 간격(px). */
const STRIDE = 12
const COLS = 142
const ROWS = 80
const STEPS: readonly (readonly [number, number])[] = [[1, 0], [0, 1], [-1, 0], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]]

/**
 * 12px 격자 BFS로 목표에 가장 가까이 닿는 길을 찾는다(프리뷰 `route()`). 목표가 막혀 있으면 닿을 수 있는 가장 가까운 칸까지 간다.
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
    if (d < 75) break
    for (const [ax, ay] of STEPS) {
      const k = at + ax + ay * COLS
      if (k < 0 || k >= prev.length) continue
      if (prev[k] === -1 && !isBlocked(xx + ax * STRIDE, yy + ay * STRIDE)) {
        prev[k] = at
        queue.push(k)
      }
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
