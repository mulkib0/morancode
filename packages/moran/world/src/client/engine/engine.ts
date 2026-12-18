/**
 * 모란월드 마을 엔진: 해안 3구역(`shore`)·별빛 숲(`north`)·벚꽃 온천섬(`island`) 3개 레이어와
 * 걷기·길 찾기·구역 포털·배 이동·카메라 추적·간판 숨김·점선 경로를 프레임워크 없이 구동한다.
 * React가 깐 DOM에 붙어 매 프레임 직접 고치고, 구역·레이어·가까운 대상·멈춤·목표 변경만 콜백으로 알린다.
 *
 * 키는 광장(`field`)에 초점이 있거나 전체 마을 보기(`world`)에서 배경이 초점일 때 동작하며,
 * 한글 조합(`isComposing`, keyCode 229), 보조 키, 입력창·대화상자·메뉴 안의 키는 건드리지 않는다.
 */
import type { HeroFacing, HeroPlace } from '../state.ts'
import {
  areaOfPlace, blocked, BUILDINGS, EXPLORE_SITES, findPath, FOUNTAIN_SPOT, layerOf, layerWidth,
  LOTS, MAIN_STOP, manualStep, MAP_HEIGHT, MAP_WIDTH, PIERS, reachOf, RESIDENTS, smoothPath, spotOfPlace,
  warpSpotOf, zoneAt, type AreaId, type ExploreSite, type PlaceId, type PortalDir, type SceneLayer, type SiteId,
} from './map.ts'
import { PIXEL_SHAPES } from '../pixel-art.ts'

/** 엔진이 고치는 DOM 참조 묶음. */
export interface PlazaElements {
  /** 초점을 받고 키를 듣는 광장 틀. */
  readonly field: HTMLElement
  /** 현재 레이어 지도를 옮기고 늘리는 판. 간판과 주민도 이 안에 있다. */
  readonly surface: HTMLElement
  /** 캐릭터(그림자·스프라이트를 품는 틀). */
  readonly walker: HTMLElement
  /** 캐릭터 스프라이트. */
  readonly sprite: HTMLElement
  /** 클릭한 곳의 도착 표시. */
  readonly destination: HTMLElement
  /** 클릭 이동 시 발밑에서 도착점까지 그리는 SVG 경로. */
  readonly trail?: SVGPathElement | null
  /** 해안 산책로 왼쪽 구역 안내 표지. */
  readonly leftSign?: HTMLElement | null
  /** 해안 산책로 오른쪽 구역 안내 표지. */
  readonly rightSign?: HTMLElement | null
}

/** 카메라 기준 배율이 다른 두 화면. */
export type PlazaMode = 'split' | 'world'

/** 엔진 설정과 상태 변화 알림 콜백. */
export interface PlazaOptions {
  readonly hero: HeroPlace
  readonly zoom: number
  readonly mode: PlazaMode
  /** 수업 중에는 지도 한 장으로 광장 높이를 채운다. */
  readonly lesson?: boolean
  /** 건물(등록 건물·공방)이 선 자리. */
  readonly lots: readonly SiteId[]
  /** 자리에 선 건물 id와 자리. 가까움과 클릭 목표를 잴 때 쓴다. */
  readonly lotBuildings: readonly { readonly id: string; readonly lot: SiteId }[]
  /** 가까운 대상이 바뀌었을 때(없으면 빈 문자열). */
  readonly onNearest: (id: PlaceId | '') => void
  /** 가까이서 Space를 눌렀거나, 눌러 둔 대상에 걸어가 닿았을 때. */
  readonly onUse: (id: PlaceId) => void
  /** 걷기를 멈췄거나 순간 이동으로 자리가 확정됐을 때. */
  readonly onRest: (hero: HeroPlace) => void
  /** 방향키나 클릭으로 걷기 시작했을 때(말풍선을 닫는다). 대상에게 걸어가면 그 id, 바닥이나 방향키면 빈 문자열. */
  readonly onWalk: (toward: PlaceId | '') => void
  /** 광장에서 Space·Enter를 눌렀을 때 먼저 묻는다. true면 엔진은 아무것도 하지 않는다(열린 말풍선의 단추). */
  readonly onConfirm: () => boolean
  /** 곁에 대상이 없는데 Space·Enter를 눌렀을 때. */
  readonly onNothingNear: () => void
  /** 광장 안에서 Esc를 눌렀을 때. */
  readonly onEscape: () => void
  /** 광장 바닥에 초점이 있을 때 Tab을 눌렀을 때. */
  readonly onTab: () => void
  /** 카메라를 옮길 때마다 호출. 길 안내가 금빛 길과 가장자리 표시를 맞춘다. */
  readonly onFrame?: (frame: PlazaFrame) => void
  /** 현재 서 있는 구역(`center`·`west`·`east`·`north`·`island`)이 바뀌었을 때. */
  readonly onArea?: (area: AreaId) => void
  /** 장면 레이어(`shore`·`north`·`island`)가 바뀌었을 때. */
  readonly onScene?: (layer: SceneLayer) => void
  /** 클릭·경로 안내 걷기 목표가 바뀌었을 때(멈추거나 취소되면 null). */
  readonly onWalking?: (target: PlaceId | null) => void
  /** 마을 지도 단축키(M)를 눌렀을 때. */
  readonly onMap?: () => void
  /** 광장 크기에 따라 허용되는 최소·최대 확대 배율이 바뀌었을 때. */
  readonly onZoomLimits?: (min: number, max: number) => void
}

/** 카메라를 옮긴 직후의 광장 상태: 캐릭터 자리와 지도 판의 화면 배치. */
export interface PlazaFrame {
  /** 캐릭터 자리(현재 레이어 좌표). */
  readonly hero: { readonly x: number; readonly y: number }
  /** 지도 판의 왼쪽 위가 광장 틀에서 놓인 자리(px). */
  readonly camX: number
  readonly camY: number
  /** 지도 1px이 화면에서 차지하는 가로 크기. */
  readonly scale: number
  readonly scaleY?: number
  /** 광장 틀 크기(px). */
  readonly width: number
  readonly height: number
  /** 걷는 중인지. */
  readonly walking: boolean
  /** 현재 장면 레이어. */
  readonly layer: SceneLayer
  /** 현재 서 있는 구역. */
  readonly area: AreaId
}

type Direction = 'up' | 'down' | 'left' | 'right'

interface HopTarget {
  readonly toLayer: SceneLayer
  readonly toX: number
  readonly toY: number
  readonly dir: HeroFacing
}

interface WalkLeg {
  readonly spot: { readonly x: number; readonly y: number }
  readonly action: PlaceId | ''
  readonly hop?: HopTarget
}

/** 방향키와 WASD(자판 배치와 무관하게 `code`로 읽는다). */
const DIRECTION_KEYS: Readonly<Record<string, Direction>> = {
  ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right',
  KeyW: 'up', KeyS: 'down', KeyA: 'left', KeyD: 'right',
}

/** 키를 양보하는 곳: 글 입력, 메뉴, 대화상자. */
const YIELD_SELECTOR = 'input,textarea,select,[contenteditable]:not([contenteditable="false"]),[role="menu"],[role="menuitem"],[role="dialog"],[role="listbox"],[role="combobox"]'

const MAX_ZOOM = 1.85
const MIN_ZOOM_FALLBACK = 0.45

const PORTAL_DIR_FACING: Readonly<Record<PortalDir, HeroFacing>> = {
  down: 0, left: 1, right: 2, up: 3,
}

const NORTH_ENTRIES = ['trail', 'apple', 'pine'] as const
const NORTH_EXITS = ['homeTrail', 'appleBack', 'pineBack'] as const
const COAST_PIERS = ['pierwest', 'piercenter', 'piereast'] as const

const clamp = (n: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, n))

/** 걷기 걸음 그림 순서(스프라이트 가운데 칸이 선 자세). */
const STEP_CYCLE = [1, 0, 1, 2] as const

function safeDefaultSpot(layer: SceneLayer): { readonly x: number; readonly y: number; readonly dir: HeroFacing } {
  if (layer === 'north') return { x: 868, y: 792, dir: 3 }
  if (layer === 'island') return { x: PIERS.island.spot.x, y: PIERS.island.spot.y + 42, dir: 0 }
  return { x: FOUNTAIN_SPOT.x, y: FOUNTAIN_SPOT.y, dir: 0 }
}

/** 다섯 구역 노을 호수 마을 엔진 하나. {@link PlazaEngine.destroy}로 듣던 것을 모두 거둔다. */
export class PlazaEngine {
  private readonly el: PlazaElements
  private options: PlazaOptions
  private hero: { x: number; y: number; dir: HeroFacing; step: number }
  private layer: SceneLayer
  private area: AreaId
  private readonly held = new Set<Direction | 'run'>()
  private path: [number, number][] = []
  private arrive: PlaceId | '' = ''
  private activeHop: HopTarget | null = null
  private queue: WalkLeg[] = []
  private walkingGoal: PlaceId | null = null
  private portalHoldUntil = 0
  private lastMinZoom = -1
  private animTime = 0
  private stamp = 0
  private raf = 0
  private camX = 0
  private camY = 0
  private scale = 1
  private scaleY = 1
  private zoom: number
  private nearest: PlaceId | '' = ''
  /** 이번 프레임에 걷고 있는지(길 안내에 알린다). */
  private walking = false
  private readonly detach: (() => void)[] = []
  /** 떠 있는 반짝임. 엔진을 거둘 때 같이 걷는다. */
  private readonly sparks = new Set<HTMLElement>()

  /**
   * @param elements - React가 깐 광장 DOM.
   * @param options - 처음 자리·배율·화면과 알림.
   */
  constructor(elements: PlazaElements, options: PlazaOptions) {
    this.el = elements
    this.options = options
    const initArea: AreaId = options.hero.area
    this.layer = layerOf(initArea)
    this.area = zoneAt(this.layer, options.hero.x)
    this.hero = { x: options.hero.x, y: options.hero.y, dir: options.hero.dir, step: 1 }
    this.zoom = options.zoom
    const { field } = elements
    const listen = <K extends keyof HTMLElementEventMap>(target: HTMLElement, type: K, fn: (e: HTMLElementEventMap[K]) => void): void => {
      target.addEventListener(type, fn)
      this.detach.push(() => { target.removeEventListener(type, fn) })
    }
    const onWindow = <K extends keyof WindowEventMap>(type: K, fn: (e: WindowEventMap[K]) => void): void => {
      window.addEventListener(type, fn)
      this.detach.push(() => { window.removeEventListener(type, fn) })
    }
    listen(field, 'keydown', (e) => { this.keydown(e) })
    onWindow('keydown', (e) => {
      if (e.target !== document.body || this.options.mode !== 'world') return
      this.keydown(e)
    })
    onWindow('keyup', (e) => { this.keyup(e) })
    onWindow('blur', () => { this.halt(); this.camera(true) })
    listen(field, 'focusout', (e) => {
      if (e.relatedTarget instanceof Node && field.contains(e.relatedTarget)) return
      if (this.held.size > 0) this.halt()
    })
    const observer = new ResizeObserver(() => { this.camera(true) })
    observer.observe(field)
    this.detach.push(() => { observer.disconnect() })
    if (this.isBlocked(this.hero.x, this.hero.y)) {
      const safe = safeDefaultSpot(this.layer)
      this.warp(safe.x, safe.y, safe.dir)
    } else {
      this.camera(true)
    }
  }

  /**
   * 바뀐 설정을 반영한다(화면·빈터·등록 건물·알림). 자리와 배율은 엔진이 쥔 값을 그대로 둔다.
   * @param options - 새 설정.
   */
  update(options: PlazaOptions): void {
    const moved = options.lesson !== this.options.lesson
      || options.mode !== this.options.mode || options.lots.join() !== this.options.lots.join()
    this.options = options
    if (moved) {
      if (this.isBlocked(this.hero.x, this.hero.y)) {
        const safe = safeDefaultSpot(this.layer)
        this.warp(safe.x, safe.y, safe.dir)
      } else {
        this.camera(true)
      }
    } else {
      this.refreshLabels()
    }
    this.refreshNearest()
  }

  /**
   * 확대 배율을 바꾼다.
   * @param zoom - 새 배율.
   */
  setZoom(zoom: number): void {
    this.zoom = zoom
    this.camera(true)
  }

  /** 분수 광장 모모 앞으로 순간 이동한다. */
  home(): void {
    this.transfer('shore', FOUNTAIN_SPOT.x, FOUNTAIN_SPOT.y, 0)
  }

  /** 가까운 대상을 쓴다(Space와 같다). */
  useNearest(): void {
    if (this.nearest !== '') this.use(this.nearest)
  }

  /**
   * 지금 클릭·안내 이동 중이면 목표 id를, 아니면 null을 반환한다.
   * @returns 목표 대상 id. 걷고 있지 않으면 null.
   */
  isWalking(): PlaceId | null {
    return this.walkingGoal
  }

  /**
   * 대상에게 걸어간다. 이미 가까우면 바로 쓰고, 다른 레이어면 숲길·선착장을 거쳐 이어 걷는다.
   * @param id - 건물·주민·공방·탐험 명소·포털·선착장 id.
   */
  walkTo(id: PlaceId): void {
    this.navigate(id, true)
  }

  /**
   * 구역 대표 지점으로 걸어간다(해안은 산책로로 이어 걷고, 숲·섬은 포털/배를 거쳐 이어 걷는다).
   * @param area - 이동할 구역 id.
   */
  walkToArea(area: AreaId): void {
    this.navigate(MAIN_STOP[area], false)
  }

  /**
   * 배를 타고 목적지 구역 선착장으로 건너간다.
   * @param area - 도착 구역(`west`·`center`·`east`·`island`).
   */
  sailTo(area: AreaId): void {
    if (area === 'island') {
      this.transfer('island', PIERS.island.spot.x, PIERS.island.spot.y + 42, 0)
      return
    }
    const pier = area === 'west' || area === 'east' ? PIERS[area] : PIERS.center
    this.transfer('shore', pier.spot.x, pier.spot.y, 3)
  }

  /**
   * 화면 좌표로 누른 바닥에 걸어간다. 포털·선착장 55px 안을 누르면 해당 입구로 붙어 이동한다.
   * @param clientX - 누른 곳 x(뷰포트).
   * @param clientY - 누른 곳 y(뷰포트).
   */
  walkToPoint(clientX: number, clientY: number): void {
    const bounds = this.el.surface.getBoundingClientRect()
    const mx = (clientX - bounds.left) / this.scale
    const my = (clientY - bounds.top) / this.scaleY
    for (const site of EXPLORE_SITES) {
      if ((site.portal === undefined && site.boat === undefined) || layerOf(site.area) !== this.layer) continue
      if (Math.hypot(mx - site.spot.x, my - site.spot.y) < 55 || Math.hypot(mx - site.badge.x, my - site.badge.y) < 55) {
        this.walkTo(site.id)
        return
      }
    }
    this.queue = []
    this.activeHop = null
    this.setWalkingGoal(null)
    this.route(mx, my, '')
  }

  /**
   * 지금 자리에서 같은 레이어 대상 앞까지 걸어갈 길(걷기와 같은 길 찾기). 건물·화단·울타리·호수를 지나지 않는다.
   * @param id - 건물·주민·등록 건물·탐험 명소 id.
   * @returns 거쳐 갈 점들(출발점 제외). 다른 레이어거나 모르는 대상이면 빈 배열.
   */
  pathTo(id: PlaceId): [number, number][] {
    const area = this.areaOf(id)
    if (area === null || layerOf(area) !== this.layer) return []
    const target = this.spotOf(id)
    return target === null ? [] : findPath(this.hero, target, this.isBlocked, this.layer)
  }

  /**
   * 대상 앞으로 순간 이동한다(다른 레이어면 장면도 함께 전환한다).
   * @param id - 건물·주민·공방·탐험 명소 id.
   * @returns 옮겼으면 true. 모르는 대상이면 false.
   */
  warpTo(id: PlaceId): boolean {
    const spot = warpSpotOf(id, this.options.lotBuildings)
    const area = this.areaOf(id)
    if (spot === null || area === null) return false
    this.transfer(layerOf(area), spot.x, spot.y, 0)
    return true
  }

  /** 걷기를 멈춘다(대화상자를 열거나 입력창에 초점이 갈 때). 걷던 중이면 멈춘 자리를 알린다. */
  stop(): void {
    const moving = this.raf !== 0
    this.halt()
    if (moving) this.options.onRest(this.place())
  }

  /** 광장 틀에 초점을 준다(말풍선 단추를 Space로 누를 수 있게). */
  focus(): void {
    this.el.field.focus({ preventScroll: true })
  }

  /**
   * 반짝임 24개를 지도 위 한 점 둘레에 띄운다(프리뷰 `burst`). 움직임 줄이기에서는 띄우지 않는다.
   * @param x - 지도 x.
   * @param y - 지도 y.
   * @param className - 반짝임 한 개의 클래스(모양과 애니메이션은 CSS가 정한다).
   * @param color - 반짝임 색상(지정하지 않으면 CSS currentColor를 따른다).
   */
  burst(x: number, y: number, className: string, color?: string): void {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return
    const svgNs = 'http://www.w3.org/2000/svg'
    for (let i = 0; i < 24; i++) {
      const a = i * 2.4
      const r = 75 + (i % 5) * 25
      const size = 12 + (i % 4) * 6
      const item = document.createElement('i')
      item.className = className
      item.setAttribute('aria-hidden', 'true')
      const colorCss = color === undefined ? '' : `;color:${color}`
      item.style.cssText = `left:${x + Math.cos(a) * r}px;top:${y + Math.sin(a) * r * 0.67}px;animation-delay:${(i % 6) * 0.09}s${colorCss}`
      const svg = document.createElementNS(svgNs, 'svg')
      svg.setAttribute('width', String(size))
      svg.setAttribute('height', String(size))
      svg.setAttribute('viewBox', '0 0 16 16')
      svg.setAttribute('shape-rendering', 'crispEdges')
      const path = document.createElementNS(svgNs, 'path')
      path.setAttribute('fill', 'currentColor')
      path.setAttribute('d', PIXEL_SHAPES.spark)
      svg.append(path)
      item.append(svg)
      this.el.surface.append(item)
      this.sparks.add(item)
      setTimeout(() => { item.remove(); this.sparks.delete(item) }, 2100)
    }
  }

  /** 듣던 것을 거두고 멈춘 자리를 알린다. */
  destroy(): void {
    const moving = this.raf !== 0
    this.halt()
    for (const off of this.detach.splice(0)) off()
    for (const item of this.sparks) item.remove()
    this.sparks.clear()
    if (moving) this.options.onRest(this.place())
  }

  private place(): HeroPlace {
    return {
      x: Math.round(this.hero.x),
      y: Math.round(this.hero.y),
      dir: this.hero.dir,
      area: this.area,
    }
  }

  private isBlocked = (x: number, y: number): boolean => blocked(x, y, this.options.lots, this.layer)

  private spotOf(id: PlaceId): { readonly x: number; readonly y: number } | null {
    return spotOfPlace(id, this.options.lotBuildings)
  }

  private areaOf(id: PlaceId): AreaId | null {
    return areaOfPlace(id, this.options.lotBuildings)
  }

  private siteOf(id: string): ExploreSite | null {
    return EXPLORE_SITES.find(entry => entry.id === id) ?? null
  }

  private setWalkingGoal(goal: PlaceId | null): void {
    if (this.walkingGoal === goal) return
    this.walkingGoal = goal
    this.options.onWalking?.(goal)
  }

  private navigate(id: PlaceId, interact: boolean): void {
    const target = this.spotOf(id)
    const targetArea = this.areaOf(id)
    if (target === null || targetArea === null) return
    const targetLayer = layerOf(targetArea)
    if (targetLayer === this.layer) {
      if (interact && this.nearby() === id) { this.use(id); return }
      this.queue = []
      this.activeHop = null
      this.setWalkingGoal(id)
      this.route(target.x, target.y, interact ? id : '')
      return
    }
    const legs = this.buildCrossLayerLegs(targetLayer, targetArea, target, interact ? id : '')
    if (legs.length === 0) return
    const first = legs[0]
    if (first === undefined) return
    this.queue = legs.slice(1)
    this.setWalkingGoal(id)
    this.route(first.spot.x, first.spot.y, first.action, first.hop)
  }

  private pickBestPortal(
    ids: readonly string[],
    from: { readonly x: number; readonly y: number },
    to: { readonly x: number; readonly y: number },
  ): ExploreSite | null {
    let best: ExploreSite | null = null
    let bestCost = Infinity
    for (const id of ids) {
      const site = this.siteOf(id)
      if (site?.portal === undefined) continue
      const cost = Math.hypot(from.x - site.spot.x, from.y - site.spot.y)
        + Math.hypot(site.portal.entry[0] - to.x, site.portal.entry[1] - to.y)
      if (cost < bestCost) { bestCost = cost; best = site }
    }
    return best
  }

  private pickClosestPier(from: { readonly x: number; readonly y: number }): ExploreSite {
    let best = PIERS.center
    let bestDist = Infinity
    for (const id of COAST_PIERS) {
      const site = this.siteOf(id)
      if (site === null) continue
      const d = Math.hypot(from.x - site.spot.x, from.y - site.spot.y)
      if (d < bestDist) { bestDist = d; best = site }
    }
    return best
  }

  private buildCrossLayerLegs(
    targetLayer: SceneLayer,
    targetArea: AreaId,
    target: { readonly x: number; readonly y: number },
    action: PlaceId | '',
  ): WalkLeg[] {
    const legs: WalkLeg[] = []
    if (this.layer === 'shore' && targetLayer === 'north') {
      const portal = this.pickBestPortal(NORTH_ENTRIES, this.hero, target)
      if (portal?.portal !== undefined) {
        legs.push({
          spot: portal.spot,
          action: '',
          hop: { toLayer: 'north', toX: portal.portal.entry[0], toY: portal.portal.entry[1], dir: 3 },
        })
      }
    } else if (this.layer === 'north' && targetLayer === 'shore') {
      const portal = this.pickBestPortal(NORTH_EXITS, this.hero, target)
      if (portal?.portal !== undefined) {
        legs.push({
          spot: portal.spot,
          action: '',
          hop: { toLayer: 'shore', toX: portal.portal.entry[0], toY: portal.portal.entry[1], dir: PORTAL_DIR_FACING[portal.portal.dir] },
        })
      }
    } else if (this.layer === 'shore' && targetLayer === 'island') {
      const pier = this.pickClosestPier(this.hero)
      legs.push({
        spot: pier.spot,
        action: '',
        hop: { toLayer: 'island', toX: PIERS.island.spot.x, toY: PIERS.island.spot.y + 42, dir: 0 },
      })
    } else if (this.layer === 'island' && targetLayer === 'shore') {
      const landPier = targetArea === 'west' || targetArea === 'east' ? PIERS[targetArea] : PIERS.center
      legs.push({
        spot: PIERS.island.spot,
        action: '',
        hop: { toLayer: 'shore', toX: landPier.spot.x, toY: landPier.spot.y, dir: 3 },
      })
    } else if (this.layer === 'north' && targetLayer === 'island') {
      const exit = this.siteOf('homeTrail')
      if (exit?.portal !== undefined) {
        legs.push({
          spot: exit.spot,
          action: '',
          hop: { toLayer: 'shore', toX: exit.portal.entry[0], toY: exit.portal.entry[1], dir: 0 },
        })
        legs.push({
          spot: PIERS.center.spot,
          action: '',
          hop: { toLayer: 'island', toX: PIERS.island.spot.x, toY: PIERS.island.spot.y + 42, dir: 0 },
        })
      }
    } else if (this.layer === 'island' && targetLayer === 'north') {
      const trail = this.siteOf('trail')
      legs.push({
        spot: PIERS.island.spot,
        action: '',
        hop: { toLayer: 'shore', toX: PIERS.center.spot.x, toY: PIERS.center.spot.y, dir: 3 },
      })
      if (trail?.portal !== undefined) {
        legs.push({
          spot: trail.spot,
          action: '',
          hop: { toLayer: 'north', toX: trail.portal.entry[0], toY: trail.portal.entry[1], dir: 3 },
        })
      }
    }
    legs.push({ spot: target, action })
    return legs
  }

  private nearby(): PlaceId | '' {
    let id: PlaceId | '' = ''
    let min = Infinity
    const consider = (key: PlaceId, x: number, y: number): void => {
      const d = Math.hypot(this.hero.x - x, this.hero.y - y)
      if (d < min && d < reachOf(key)) { min = d; id = key }
    }
    if (this.layer === 'shore') {
      for (const { id: key, spot } of BUILDINGS) consider(key, spot.x, spot.y)
      for (const { id: key, lot } of this.options.lotBuildings) consider(key, LOTS[lot].spot.x, LOTS[lot].spot.y)
      for (const { id: key, stand } of RESIDENTS) consider(key, stand.x, stand.y)
    }
    for (const site of EXPLORE_SITES) {
      if (layerOf(site.area) === this.layer) consider(site.id, site.spot.x, site.spot.y)
    }
    return id
  }

  private refreshNearest(): void {
    const next = this.nearby()
    if (next === this.nearest) return
    this.nearest = next
    this.options.onNearest(next)
  }

  private syncArea(): void {
    const next = zoneAt(this.layer, this.hero.x)
    if (next === this.area) return
    this.area = next
    this.options.onArea?.(next)
  }

  private use(id: PlaceId): void {
    this.halt()
    const site = this.siteOf(id)
    if (site?.portal !== undefined) {
      const pDir = site.portal.dir
      this.transfer(layerOf(site.portal.exit), site.portal.entry[0], site.portal.entry[1], PORTAL_DIR_FACING[pDir])
      return
    }
    this.options.onUse(id)
  }

  private keydown(e: KeyboardEvent): void {
    // oxlint-disable-next-line typescript/no-deprecated -- Some IMEs report composition only through keyCode 229.
    if (e.isComposing || e.keyCode === 229 || e.metaKey || e.ctrlKey || e.altKey) return
    if (e.target instanceof Element && e.target.closest(YIELD_SELECTOR) !== null) return
    const direction = DIRECTION_KEYS[e.code]
    if (direction !== undefined || e.key === 'Shift') {
      if (direction !== undefined) {
        e.preventDefault()
        this.path = []
        this.arrive = ''
        this.activeHop = null
        this.queue = []
        this.setWalkingGoal(null)
        this.clearTrail()
        if (!this.held.has(direction)) this.options.onWalk('')
      }
      this.held.add(direction ?? 'run')
      if (direction !== undefined) this.move()
      return
    }
    if (e.code === 'KeyM' && !e.repeat) {
      e.preventDefault()
      this.options.onMap?.()
      return
    }
    if (e.key === 'Escape') {
      e.preventDefault()
      if (this.path.length > 0 || this.walkingGoal !== null) this.stop()
      else this.options.onEscape()
      return
    }
    if (e.key === 'Tab') {
      // 광장 바닥에서만 마을과 작업을 오간다. 광장 안 단추·말풍선에서는 기본 Tab 그대로 다음 항목으로 간다.
      if (e.shiftKey || e.target !== this.el.field) return
      e.preventDefault()
      this.options.onTab()
      return
    }
    if (e.code === 'Space' || e.key === 'Enter') {
      // 광장 안 단추(확대 도구, 말풍선 단추 등)는 Space·Enter로 눌리게 둔다.
      if (e.target instanceof Element && e.target !== this.el.field && e.target.closest('button') !== null) return
      e.preventDefault()
      if (e.repeat || this.options.onConfirm()) return
      if (this.nearest !== '') this.use(this.nearest)
      else this.options.onNothingNear()
    }
  }

  private keyup(e: KeyboardEvent): void {
    const direction = DIRECTION_KEYS[e.code]
    if (direction !== undefined) this.held.delete(direction)
    else if (e.key === 'Shift') this.held.delete('run')
  }

  private route(x: number, y: number, action: PlaceId | '', hop?: HopTarget): void {
    this.haltMovement()
    this.options.onWalk(action)
    const cells = findPath(this.hero, { x, y }, this.isBlocked, this.layer)
    this.path = smoothPath(this.hero, cells, this.isBlocked)
    if (action !== '' && !this.isBlocked(x, y)) {
      const last = this.path.at(-1)
      if (last === undefined || Math.hypot(x - last[0], y - last[1]) > 0.5) {
        this.path.push([x, y])
      }
    }
    this.arrive = action
    this.activeHop = hop ?? null
    const end = this.path.at(-1)
    if (end !== undefined) {
      Object.assign(this.el.destination.style, { display: 'block', left: `${end[0]}px`, top: `${end[1]}px` })
      this.drawTrail()
    }
    if (this.path.length === 0) {
      if (hop !== undefined) {
        this.continueAfterHop(hop)
        return
      }
      this.setWalkingGoal(null)
      if (action !== '') this.use(action)
      return
    }
    this.move()
  }

  private transfer(toLayer: SceneLayer, x: number, y: number, dir: HeroFacing, keepQueue = false): void {
    if (!keepQueue) {
      this.queue = []
      this.activeHop = null
      this.setWalkingGoal(null)
    }
    const prevLayer = this.layer
    const prevArea = this.area
    this.layer = toLayer
    let nx = x
    let ny = y
    if (this.isBlocked(nx, ny)) {
      const safe = safeDefaultSpot(toLayer)
      nx = safe.x
      ny = safe.y
    }
    this.haltMovement()
    this.hero = { x: nx, y: ny, dir, step: 1 }
    this.area = zoneAt(this.layer, this.hero.x)
    this.portalHoldUntil = performance.now() + 450
    if (prevLayer !== this.layer) this.options.onScene?.(this.layer)
    if (prevArea !== this.area) this.options.onArea?.(this.area)
    this.camera(true)
    this.options.onRest(this.place())
  }

  private warp(x: number, y: number, dir: HeroFacing = 0): void {
    this.transfer(this.layer, x, y, dir)
  }

  private clearTrail(): void {
    this.el.destination.style.display = 'none'
    this.el.trail?.setAttribute('d', '')
  }

  private drawTrail(): void {
    const trail = this.el.trail
    if (trail === null || trail === undefined) return
    if (this.path.length === 0) {
      trail.setAttribute('d', '')
      return
    }
    const parts = [`M${Math.round(this.hero.x)} ${Math.round(this.hero.y)}`]
    for (const [px, py] of this.path) parts.push(`L${Math.round(px)} ${Math.round(py)}`)
    trail.setAttribute('d', parts.join(' '))
  }

  private haltMovement(): void {
    this.path = []
    this.held.clear()
    this.arrive = ''
    this.activeHop = null
    this.hero.step = 1
    this.walking = false
    this.clearTrail()
    this.el.walker.removeAttribute('data-walking')
    if (this.raf !== 0) cancelAnimationFrame(this.raf)
    this.raf = 0
    this.stamp = 0
  }

  /** 걷기를 멈추고 대기 중인 다구간 경로와 누른 키를 모두 비운다. */
  private halt(): void {
    this.queue = []
    this.setWalkingGoal(null)
    this.haltMovement()
  }

  private move(): void {
    if (this.raf !== 0) return
    this.stamp = performance.now() - 16
    this.raf = requestAnimationFrame(this.tick)
  }

  private continueAfterHop(hop: HopTarget): void {
    this.transfer(hop.toLayer, hop.toX, hop.toY, hop.dir, true)
    const nextLeg = this.queue.shift()
    if (nextLeg === undefined) {
      this.setWalkingGoal(null)
      return
    }
    this.route(nextLeg.spot.x, nextLeg.spot.y, nextLeg.action, nextLeg.hop)
  }

  private tick = (now: number): void => {
    this.raf = 0
    const dt = Math.min(50, now - this.stamp)
    this.stamp = now
    const speed = dt * (this.path.length > 0 ? 0.5 : this.held.has('run') ? 0.48 : 0.28)
    let dx = Number(this.held.has('right')) - Number(this.held.has('left'))
    let dy = Number(this.held.has('down')) - Number(this.held.has('up'))
    const manual = this.path.length === 0 && (dx !== 0 || dy !== 0)
    let { x, y } = this.hero
    if (this.path.length > 0) {
      let left = speed
      for (let next = this.path[0]; next !== undefined && left > 0; next = this.path[0]) {
        const [xx, yy] = next
        const dist = Math.hypot(xx - x, yy - y)
        if (dist <= left) { x = xx; y = yy; left -= dist; this.path.shift() } else {
          x += (xx - x) * left / dist
          y += (yy - y) * left / dist
          left = 0
        }
      }
      dx = x - this.hero.x
      dy = y - this.hero.y
    } else if (manual) {
      ({ x, y } = manualStep({ x, y }, dx, dy, speed, this.isBlocked))
    }
    this.hero.x = x
    this.hero.y = y
    if (dx !== 0 || dy !== 0) {
      this.hero.dir = Math.abs(dx) > Math.abs(dy) ? (dx < 0 ? 1 : 2) : dy < 0 ? 3 : 0
      this.animTime += dt
      this.hero.step = STEP_CYCLE[Math.floor(this.animTime / 110) % STEP_CYCLE.length] ?? 1
    }
    if (manual && now >= this.portalHoldUntil) {
      for (const site of EXPLORE_SITES) {
        if (site.portal === undefined || layerOf(site.area) !== this.layer) continue
        if (Math.hypot(x - site.spot.x, y - site.spot.y) >= 38) continue
        const pDir = site.portal.dir
        const pushed = (pDir === 'up' && dy < 0) || (pDir === 'down' && dy > 0)
          || (pDir === 'left' && dx < 0) || (pDir === 'right' && dx > 0)
        if (!pushed) continue
        this.transfer(layerOf(site.portal.exit), site.portal.entry[0], site.portal.entry[1], PORTAL_DIR_FACING[pDir])
        return
      }
    }
    this.syncArea()
    this.drawTrail()
    const walking = dx !== 0 || dy !== 0 || this.path.length > 0
    this.walking = walking
    if (walking) this.el.walker.setAttribute('data-walking', '')
    else {
      this.el.walker.removeAttribute('data-walking')
      this.hero.step = 1
    }
    this.camera(!walking)
    if (walking) { this.raf = requestAnimationFrame(this.tick); return }
    this.clearTrail()
    const hop = this.activeHop
    if (hop !== null) {
      this.activeHop = null
      this.continueAfterHop(hop)
      return
    }
    const arrived = this.arrive
    this.arrive = ''
    this.setWalkingGoal(null)
    this.options.onRest(this.place())
    if (arrived !== '') this.use(arrived)
  }

  private refreshLabels(): void {
    const { field, surface } = this.el
    const w = field.clientWidth
    const h = field.clientHeight
    if (w === 0 || h === 0) return
    const { hero, camX, camY, scale, scaleY } = this
    for (const label of surface.querySelectorAll<HTMLElement>('[data-label]')) {
      const left = parseFloat(label.style.left)
      const top = parseFloat(label.style.top)
      const sx = camX + left * scale
      const sy = camY + top * scaleY
      const nearPlayer = Math.abs(hero.x - left) < 78 && Math.abs(hero.y - top - 32) < 24
      const underLeftTag = sx < 240 && sy < 68
      const underLessonInfo = Boolean(this.options.lesson) && sx < 350 && sy < 148
      // 오른쪽 위 확대 도구(약 190×68px)와 양옆 가장자리 안팎의 간판을 숨긴다.
      const underRightTools = sx > w - 200 && sy < 70
      const hidden = sx < 86 || sx > w - 86 || sy < 20 || sy > h - 22 || nearPlayer || underLeftTag || underLessonInfo || underRightTools
      if (label.hidden !== hidden) label.hidden = hidden
    }
  }

  /**
   * 캐릭터를 따라 현재 레이어를 옮기고, 화면 끝이나 캐릭터 머리·HUD 아래에 걸린 간판을 숨긴다.
   * @param snap - 곧장 옮길지(아니면 25%씩 따라간다).
   */
  camera(snap = false): void {
    const { field, surface, walker, sprite } = this.el
    const w = field.clientWidth
    const h = field.clientHeight
    if (w === 0 || h === 0) return
    const mw = layerWidth(this.layer)
    // 100%에서는 한 구역(1774×887)을 화면에 채우고, 줌아웃 시에도 빈 여백 없이 레이어를 채운다.
    const base = Math.max(w / MAP_WIDTH, h / MAP_HEIGHT)
    const minScale = this.layer === 'shore'
      ? Math.max(w / mw, h / (MAP_HEIGHT * 1.45), 0.32)
      : Math.max(w / mw, h / MAP_HEIGHT)
    const minZoom = clamp(minScale / base, MIN_ZOOM_FALLBACK, 1)
    if (Math.abs(minZoom - this.lastMinZoom) > 0.005) {
      this.lastMinZoom = minZoom
      this.options.onZoomLimits?.(minZoom, MAX_ZOOM)
    }
    const effectiveZoom = clamp(this.zoom, minZoom, MAX_ZOOM)
    const xScale = Math.max(minScale, base * effectiveZoom)
    // 수업 중이거나 해안 줌아웃으로 세로가 화면보다 작을 때는 높이를 채우고 `--aspect`로 인물·간판 비율을 지킨다.
    const yScale = this.options.lesson || this.layer === 'shore' ? Math.max(xScale, h / MAP_HEIGHT) : xScale
    this.scale = xScale
    this.scaleY = yScale
    const { hero } = this
    const offset = (length: number, mapSize: number, center: number, factor: number): number => {
      const space = length - mapSize * factor
      return space >= 0 ? space / 2 : clamp(length / 2 - center * factor, space, 0)
    }
    const x = offset(w, mw, hero.x, xScale)
    const y = offset(h, MAP_HEIGHT, hero.y - Math.min(68, h / yScale * 0.14), yScale)
    this.camX = snap ? x : this.camX + (x - this.camX) * 0.25
    this.camY = snap ? y : this.camY + (y - this.camY) * 0.25
    const size = xScale === yScale ? `scale(${xScale})` : `scale(${xScale},${yScale})`
    surface.style.transform = `translate(${Math.round(this.camX)}px,${Math.round(this.camY)}px) ${size}`
    const ratio = xScale / base
    surface.style.setProperty('--ratio', String(ratio))
    surface.style.setProperty('--fit', String(clamp(Math.min(w / MAP_WIDTH, h / MAP_HEIGHT), 0.45, 1.25)))
    surface.style.setProperty('--unit', String(clamp(0.9 / xScale, 0.85, 1.45)))
    surface.style.setProperty('--aspect', String(xScale / yScale))
    surface.style.setProperty('--fix', String(clamp(0.76 / xScale, 1, 1.65)))
    walker.style.left = `${hero.x}px`
    walker.style.top = `${hero.y}px`
    sprite.style.backgroundPosition = `${[0, 50, 100][hero.step]}% ${hero.dir * 100 / 3}%`
    const heroSy = this.camY + hero.y * yScale
    const atFoot = heroSy > h * 0.74
    if (atFoot) field.setAttribute('data-at-foot', '')
    else field.removeAttribute('data-at-foot')
    if (this.layer === 'north') field.setAttribute('data-in-woods', '')
    else field.removeAttribute('data-in-woods')
    const signTop = clamp(this.camY + 551 * yScale + 8, 87, Math.max(87, h - 68))
    const heroSx = this.camX + hero.x * xScale
    const nearRow = Math.abs(hero.y - 550) * yScale < 45
    const liftLeft = nearRow && heroSx < 132
    const liftRight = nearRow && heroSx > w - 132
    for (const [sign, lift] of [[this.el.leftSign, liftLeft], [this.el.rightSign, liftRight]] as const) {
      if (sign === null || sign === undefined) continue
      sign.style.top = `${Math.round(signTop)}px`
      if (lift) sign.setAttribute('data-lift', '')
      else sign.removeAttribute('data-lift')
    }
    this.syncArea()
    this.refreshLabels()
    this.options.onFrame?.({
      hero: { x: hero.x, y: hero.y },
      camX: this.camX,
      camY: this.camY,
      scale: xScale,
      scaleY: yScale,
      width: w,
      height: h,
      walking: this.walking,
      layer: this.layer,
      area: this.area,
    })
    this.refreshNearest()
  }
}
