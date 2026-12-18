/**
 * 금빛 길의 모양: 이동 엔진의 길 찾기 결과(8px 격자 점)를 부드러운 선과 진행 방향 화살표로 바꾼다. 길 찾기가 낸 점만 지나므로
 * 건물·화단·울타리·호수를 가로지르지 않는다. 화면과 상태를 모르는 순수 모듈이다.
 */

/** 지도 위 한 점. */
export type RoutePoint = readonly [number, number]

/** 화살표 하나: 놓일 자리와 향하는 각도(도). */
export interface RouteArrow {
  readonly x: number
  readonly y: number
  readonly angle: number
}

/** 그릴 금빛 길. */
export interface RouteShape {
  /** SVG path `d`. 길이 없으면 빈 글. */
  readonly d: string
  readonly arrows: readonly RouteArrow[]
}

/** 화살표 간격(지도 px). */
const ARROW_GAP = 48
/** 첫 화살표까지의 거리(캐릭터 발밑을 가리지 않게). */
const ARROW_LEAD = 38
/** 목적지 앞에서 화살표를 놓지 않는 거리. */
const ARROW_TAIL = 14

const round = (n: number): number => Math.round(n * 10) / 10

/**
 * 한 줄로 늘어선 가운데 점을 뺀다(격자 걸음마다 찍힌 점을 꺾이는 곳만 남긴다).
 * @param points - 길의 점들.
 * @returns 꺾이는 점만 남긴 길.
 */
export function corners(points: readonly RoutePoint[]): RoutePoint[] {
  const kept: RoutePoint[] = []
  for (const [index, point] of points.entries()) {
    const before = kept.at(-1)
    const after = points[index + 1]
    if (before !== undefined && after !== undefined) {
      const cross = (point[0] - before[0]) * (after[1] - point[1]) - (point[1] - before[1]) * (after[0] - point[0])
      if (cross === 0) continue
    }
    if (before === undefined || before[0] !== point[0] || before[1] !== point[1]) kept.push(point)
  }
  return kept
}

/** 꺾이는 곳을 굴리는 반지름(지도 px). 길 찾기 격자 한 칸이라, 굴린 선이 걸을 수 있는 칸을 벗어나지 않는다. */
const CORNER_RADIUS = 8

/**
 * 금빛 길을 만든다. 길 찾기가 낸 점을 그대로 잇되 꺾이는 곳만 격자 한 칸 안에서 둥글게 굴리고, 선을 따라 일정한 간격으로
 * 화살표를 놓는다. 선이 길 찾기의 점에서 벗어나는 것은 모서리의 몇 px뿐이라 건물·화단·울타리·호수를 가로지르지 않는다.
 * @param from - 지금 자리.
 * @param path - 길 찾기가 낸 점들(출발점 제외).
 * @returns 선과 화살표. 갈 길이 없으면 빈 모양.
 */
export function routeShape(from: { readonly x: number; readonly y: number }, path: readonly RoutePoint[]): RouteShape {
  if (path.length === 0) return { d: '', arrows: [] }
  const points = corners([[from.x, from.y], ...path])
  const first = points[0]
  const last = points.at(-1)
  if (first === undefined || last === undefined || points.length < 2) return { d: '', arrows: [] }
  // 그릴 선과, 화살표를 놓으며 길이를 잴 꺾은선을 같이 만든다(굴린 모서리는 짧은 선분 넷으로 나눈다).
  const line: RoutePoint[] = [first]
  let d = `M${round(first[0])} ${round(first[1])}`
  for (let i = 1; i < points.length - 1; i++) {
    const [px, py] = points[i - 1] as RoutePoint
    const [cx, cy] = points[i] as RoutePoint
    const [nx, ny] = points[i + 1] as RoutePoint
    const before = Math.hypot(cx - px, cy - py)
    const after = Math.hypot(nx - cx, ny - cy)
    const [r1, r2] = [Math.min(CORNER_RADIUS, before / 2), Math.min(CORNER_RADIUS, after / 2)]
    const start: RoutePoint = [cx - (cx - px) * r1 / before, cy - (cy - py) * r1 / before]
    const end: RoutePoint = [cx + (nx - cx) * r2 / after, cy + (ny - cy) * r2 / after]
    d += ` L${round(start[0])} ${round(start[1])} Q${round(cx)} ${round(cy)} ${round(end[0])} ${round(end[1])}`
    line.push(start)
    for (let s = 1; s <= 4; s++) {
      const t = s / 4
      const u = 1 - t
      line.push([u * u * start[0] + 2 * u * t * cx + t * t * end[0], u * u * start[1] + 2 * u * t * cy + t * t * end[1]])
    }
  }
  d += ` L${round(last[0])} ${round(last[1])}`
  line.push(last)
  const lengths = line.slice(1).map((point, index) => {
    const before = line[index] as RoutePoint
    return Math.hypot(point[0] - before[0], point[1] - before[1])
  })
  const total = lengths.reduce((sum, length) => sum + length, 0)
  const arrows: RouteArrow[] = []
  let walked = 0
  let segment = 0
  for (let at = ARROW_LEAD; at < total - ARROW_TAIL; at += ARROW_GAP) {
    while (segment < lengths.length - 1 && walked + (lengths[segment] ?? 0) < at) {
      walked += lengths[segment] ?? 0
      segment += 1
    }
    const a = line[segment] as RoutePoint
    const b = line[segment + 1] as RoutePoint
    const span = lengths[segment] ?? 0
    const t = span === 0 ? 0 : (at - walked) / span
    arrows.push({
      x: round(a[0] + (b[0] - a[0]) * t),
      y: round(a[1] + (b[1] - a[1]) * t),
      angle: Math.round(Math.atan2(b[1] - a[1], b[0] - a[0]) * 180 / Math.PI),
    })
  }
  return { d, arrows }
}

/** 목적지가 화면 밖일 때 가장자리에 띄우는 안내의 자리. */
export interface EdgeHint {
  /** 왼쪽 가장자리에 붙는지(아니면 오른쪽). */
  readonly left: boolean
  /** 광장 틀 위에서의 y(px). */
  readonly top: number
  /** 화살표 각도(도). */
  readonly angle: number
}

/**
 * 목적지 간판이 광장 틀 안에 보이는지 보고, 안 보이면 가장자리 안내의 자리를 낸다.
 * @param sign - 간판 가운데의 광장 틀 좌표.
 * @param field - 광장 틀 크기.
 * @returns 가장자리 안내. 간판이 보이면 null.
 */
export function edgeHint(
  sign: { readonly x: number; readonly y: number },
  field: { readonly width: number; readonly height: number },
): EdgeHint | null {
  const visible = sign.x >= 36 && sign.x <= field.width - 36 && sign.y >= 15 && sign.y <= field.height - 22
  if (visible) return null
  return {
    left: sign.x < field.width / 2,
    top: Math.min(Math.max(124, field.height - 215), Math.max(124, sign.y)),
    angle: Math.round(Math.atan2(sign.y - field.height / 2, sign.x - field.width / 2) * 180 / Math.PI),
  }
}
