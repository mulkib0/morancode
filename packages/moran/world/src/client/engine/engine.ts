/**
 * 광장 엔진: 프리뷰 `world.js`의 걷기·길 찾기·카메라·간판 숨김을 프레임워크 없이 옮겼다. React가 깐 DOM에 붙어
 * 매 프레임 그 DOM을 직접 고치고, React에는 가까운 대상이 바뀔 때와 멈췄을 때만 알린다.
 *
 * 키는 광장(`field`)에 초점이 있을 때만 먹는다. 한글 조합 중(`isComposing`, keyCode 229), 보조 키를 같이 누른 키,
 * 입력 요소·contenteditable·메뉴·대화상자 안에서 난 키는 건드리지 않는다. 창이 초점을 잃거나 광장에서 초점이 나가면 멈춘다.
 */
import type { HeroFacing, HeroPlace } from '../state.ts'
import {
  blocked, bothLawnsBuilt, BUILDINGS, findPath, FOUNTAIN_SPOT, LOTS, MAP_HEIGHT, MAP_WIDTH, reachOf, RESIDENTS,
  spotOfPlace, stepToward, warpSpotOf, type PlaceId, type SiteId,
} from './map.ts'
import { PIXEL_SHAPES } from '../pixel-art.ts'

/** 엔진이 고치는 DOM. */
export interface PlazaElements {
  /** 초점을 받고 키를 듣는 광장 틀. */
  readonly field: HTMLElement
  /** 지도 한 장(1672×941)을 옮기고 늘리는 판. 간판과 주민도 이 안에 있다. */
  readonly surface: HTMLElement
  /** 캐릭터(이름표·그림자·스프라이트를 품는 틀). */
  readonly walker: HTMLElement
  /** 캐릭터 스프라이트. */
  readonly sprite: HTMLElement
  /** 클릭한 곳의 도착 표시. */
  readonly destination: HTMLElement
}

/** 카메라 기준 배율이 다른 두 화면. */
export type PlazaMode = 'split' | 'world'

/** 엔진 설정과 알림. */
export interface PlazaOptions {
  readonly hero: HeroPlace
  readonly zoom: number
  readonly mode: PlazaMode
  /** 건물(등록 건물·공방)이 선 자리. */
  readonly lots: readonly SiteId[]
  /** 자리에 선 건물 id와 자리. 가까움과 클릭 목표를 잴 때 쓴다. */
  readonly lotBuildings: readonly { readonly id: string; readonly lot: SiteId }[]
  /** 가까운 대상이 바뀌었을 때(없으면 빈 문자열). */
  readonly onNearest: (id: PlaceId | '') => void
  /** 가까이서 Space를 눌렀거나, 눌러 둔 대상에 걸어가 닿았을 때. */
  readonly onUse: (id: PlaceId) => void
  /** 걷기를 멈췄을 때의 자리. 걸음마다 부르지 않는다. */
  readonly onRest: (hero: HeroPlace) => void
  /** 방향키나 클릭으로 걷기 시작했을 때(말풍선을 닫는다). */
  readonly onWalk: () => void
  /** 광장에서 Space·Enter를 눌렀을 때 먼저 묻는다. true면 엔진은 아무것도 하지 않는다(열린 말풍선의 단추). */
  readonly onConfirm: () => boolean
  /** 곁에 대상이 없는데 Space·Enter를 눌렀을 때. */
  readonly onNothingNear: () => void
  /** 광장 안에서 Esc를 눌렀을 때. */
  readonly onEscape: () => void
  /** 광장 바닥에 초점이 있을 때 Tab을 눌렀을 때. */
  readonly onTab: () => void
}

type Direction = 'up' | 'down' | 'left' | 'right'

/** 방향키와 WASD(자판 배치와 무관하게 `code`로 읽는다). */
const DIRECTION_KEYS: Readonly<Record<string, Direction>> = {
  ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right',
  KeyW: 'up', KeyS: 'down', KeyA: 'left', KeyD: 'right',
}

/** 키를 양보하는 곳: 글 입력, 메뉴, 대화상자. */
const YIELD_SELECTOR = 'input,textarea,select,[contenteditable]:not([contenteditable="false"]),[role="menu"],[role="menuitem"],[role="dialog"],[role="listbox"],[role="combobox"]'

const clamp = (n: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, n))

/** 걷기 걸음 그림 순서(스프라이트 가운데 칸이 선 자세). */
const STEP_CYCLE = [1, 0, 1, 2] as const

/** 광장 엔진 하나. {@link PlazaEngine.destroy}로 듣던 것을 모두 거둔다. */
export class PlazaEngine {
  private readonly el: PlazaElements
  private options: PlazaOptions
  private hero: { x: number; y: number; dir: HeroFacing; step: number }
  private readonly held = new Set<Direction | 'run'>()
  private path: [number, number][] = []
  private arrive: PlaceId | '' = ''
  private animTime = 0
  private stamp = 0
  private raf = 0
  private camX = 0
  private camY = 0
  private scale = 1
  private zoom: number
  private nearest: PlaceId | '' = ''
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
    onWindow('keyup', (e) => { this.keyup(e) })
    onWindow('blur', () => { this.halt(); this.camera(true) })
    listen(field, 'focusout', (e) => {
      if (e.relatedTarget instanceof Node && field.contains(e.relatedTarget)) return
      if (this.held.size > 0) this.halt()
    })
    const observer = new ResizeObserver(() => { this.camera(true) })
    observer.observe(field)
    this.detach.push(() => { observer.disconnect() })
    this.camera(true)
  }

  /**
   * 바뀐 설정을 반영한다(화면·빈터·등록 건물·알림). 자리와 배율은 엔진이 쥔 값을 그대로 둔다.
   * @param options - 새 설정.
   */
  update(options: PlazaOptions): void {
    const moved = options.mode !== this.options.mode || options.lots.join() !== this.options.lots.join()
    this.options = options
    if (moved) this.camera(true)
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

  /** 분수 앞으로 순간 이동한다. */
  home(): void {
    this.warp(FOUNTAIN_SPOT.x, FOUNTAIN_SPOT.y)
  }

  /** 가까운 대상을 쓴다(Space와 같다). */
  useNearest(): void {
    if (this.nearest !== '') this.use(this.nearest)
  }

  /**
   * 대상에게 걸어간다. 이미 가까우면 바로 쓴다.
   * @param id - 건물·주민·등록 건물 id.
   */
  walkTo(id: PlaceId): void {
    const target = this.spotOf(id)
    if (target === null) return
    if (this.nearby() === id) { this.use(id); return }
    this.route(target.x, target.y, id)
  }

  /**
   * 화면 좌표로 누른 바닥에 걸어간다.
   * @param clientX - 누른 곳 x(뷰포트).
   * @param clientY - 누른 곳 y(뷰포트).
   */
  walkToPoint(clientX: number, clientY: number): void {
    const bounds = this.el.surface.getBoundingClientRect()
    this.route((clientX - bounds.left) / this.scale, (clientY - bounds.top) / this.scale, '')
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
    return { x: Math.round(this.hero.x), y: Math.round(this.hero.y), dir: this.hero.dir }
  }

  private isBlocked = (x: number, y: number): boolean => blocked(x, y, this.options.lots)

  private spotOf(id: PlaceId): { readonly x: number; readonly y: number } | null {
    return spotOfPlace(id, this.options.lotBuildings)
  }

  private nearby(): PlaceId | '' {
    let id: PlaceId | '' = ''
    let min = Infinity
    const consider = (key: PlaceId, x: number, y: number): void => {
      const d = Math.hypot(this.hero.x - x, this.hero.y - y)
      if (d < min && d < reachOf(key)) { min = d; id = key }
    }
    for (const { id: key, spot } of BUILDINGS) consider(key, spot.x, spot.y)
    for (const { id: key, lot } of this.options.lotBuildings) consider(key, LOTS[lot].spot.x, LOTS[lot].spot.y)
    for (const { id: key, stand } of RESIDENTS) consider(key, stand.x, stand.y)
    return id
  }

  private refreshNearest(): void {
    const next = this.nearby()
    if (next === this.nearest) return
    this.nearest = next
    this.options.onNearest(next)
  }

  private use(id: PlaceId): void {
    this.halt()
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
        this.el.destination.style.display = 'none'
        if (!this.held.has(direction)) this.options.onWalk()
      }
      this.held.add(direction ?? 'run')
      if (direction !== undefined) this.move()
      return
    }
    if (e.key === 'Escape') {
      e.preventDefault()
      this.options.onEscape()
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

  private route(x: number, y: number, action: PlaceId | ''): void {
    this.halt()
    this.options.onWalk()
    this.path = findPath(this.hero, { x, y }, this.isBlocked)
    this.arrive = action
    const end = this.path.at(-1)
    if (end !== undefined) {
      Object.assign(this.el.destination.style, { display: 'block', left: `${end[0]}px`, top: `${end[1]}px` })
    }
    this.move()
  }

  /**
   * 대상 앞으로 순간 이동한다(프리뷰 `teleport`의 자리 옮기기).
   * @param id - 건물·주민·자리 건물 id.
   * @returns 옮겼으면 true. 모르는 대상이면 false.
   */
  warpTo(id: PlaceId): boolean {
    const spot = warpSpotOf(id, this.options.lotBuildings)
    if (spot === null) return false
    this.warp(spot.x, spot.y)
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
   */
  burst(x: number, y: number, className: string): void {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return
    const svgNs = 'http://www.w3.org/2000/svg'
    for (let i = 0; i < 24; i++) {
      const a = i * 2.4
      const r = 75 + (i % 5) * 25
      const size = 12 + (i % 4) * 6
      const item = document.createElement('i')
      item.className = className
      item.setAttribute('aria-hidden', 'true')
      item.style.cssText = `left:${x + Math.cos(a) * r}px;top:${y + Math.sin(a) * r * 0.67}px;animation-delay:${(i % 6) * 0.09}s`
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

  private warp(x: number, y: number): void {
    this.halt()
    this.hero.x = x
    this.hero.y = y
    this.hero.dir = 0
    this.camera(true)
    this.options.onRest(this.place())
  }

  /** 걷기를 멈추고 누른 키·남은 길을 비운다. */
  private halt(): void {
    this.path = []
    this.held.clear()
    this.arrive = ''
    this.hero.step = 1
    this.el.destination.style.display = 'none'
    this.el.walker.removeAttribute('data-walking')
    if (this.raf !== 0) cancelAnimationFrame(this.raf)
    this.raf = 0
    this.stamp = 0
  }

  private move(): void {
    if (this.raf !== 0) return
    this.stamp = performance.now() - 16
    this.raf = requestAnimationFrame(this.tick)
  }

  private tick = (now: number): void => {
    this.raf = 0
    const dt = Math.min(50, now - this.stamp)
    this.stamp = now
    const speed = dt * (this.path.length > 0 ? 0.44 : this.held.has('run') ? 0.43 : 0.23)
    let dx = Number(this.held.has('right')) - Number(this.held.has('left'))
    let dy = Number(this.held.has('down')) - Number(this.held.has('up'))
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
    } else if (dx !== 0 || dy !== 0) {
      ({ x, y } = stepToward({ x, y }, dx, dy, speed, this.isBlocked))
    }
    this.hero.x = x
    this.hero.y = y
    if (dx !== 0 || dy !== 0) {
      this.hero.dir = Math.abs(dx) > Math.abs(dy) ? (dx < 0 ? 1 : 2) : dy < 0 ? 3 : 0
      this.animTime += dt
      this.hero.step = STEP_CYCLE[Math.floor(this.animTime / 110) % STEP_CYCLE.length] ?? 1
    }
    const walking = dx !== 0 || dy !== 0 || this.path.length > 0
    if (walking) this.el.walker.setAttribute('data-walking', '')
    else {
      this.el.walker.removeAttribute('data-walking')
      this.hero.step = 1
    }
    this.camera(!walking)
    if (walking) { this.raf = requestAnimationFrame(this.tick); return }
    this.el.destination.style.display = 'none'
    const arrived = this.arrive
    this.arrive = ''
    this.options.onRest(this.place())
    if (arrived !== '') this.use(arrived)
  }

  /**
   * 캐릭터를 따라 지도를 옮기고(프리뷰 `camera()`), 화면 끝이나 캐릭터 머리 위에 걸린 간판·이름표를 숨긴다.
   * @param snap - 곧장 옮길지(아니면 25%씩 따라간다).
   */
  camera(snap = false): void {
    const { field, surface, walker, sprite } = this.el
    const w = field.clientWidth
    const h = field.clientHeight
    if (w === 0 || h === 0) return
    const world = this.options.mode === 'world'
    const fit = Math.max(w / MAP_WIDTH, h / MAP_HEIGHT)
    // 끝자리 공방이 생기면 넓은 창의 기본 배율에서 지도 너비를 다 보여 준다(높이에 맞춘 배율이 더 크면 그쪽을 따른다).
    const wide = w > 960 && this.options.lots.includes('shop-2')
    const base = wide ? w / MAP_WIDTH : world ? Math.max(fit * 1.18, 1.03) : Math.max(fit * 1.18, Math.min(1, w / 1310))
    const scale = Math.max(fit, base * this.zoom)
    this.scale = scale
    const { hero } = this
    let cx = hero.x
    let cy = hero.y - (world || wide ? 80 : 111)
    if (hero.y >= 720) {
      cy = hero.y - 96
      // 아래 잔디밭 양쪽에 건물이 다 섰고 넓은 화면이면 양쪽이 함께 보이게 가운데로 모은다(프리뷰 `camera()`).
      if (w > 960 && scale < 1.03 && bothLawnsBuilt(this.options.lots)) {
        // 양끝 공방에 다가가면 그쪽 지붕과 간판까지 화면 안에 둔다.
        const half = w / (2 * scale)
        const room = half - 145
        cx = clamp(MAP_WIDTH / 2 + (hero.x - MAP_WIDTH / 2) * 0.14, hero.x - room, hero.x + room)
        // 선 건물의 양끝이 한 화면에 들어가면 둘 다 담는다. 캐릭터는 그래도 화면 끝에서 40px 안쪽에 둔다.
        const sites = this.options.lots.map(site => LOTS[site])
        const west = Math.min(...sites.map(site => site.x - site.width / 2))
        const east = Math.max(...sites.map(site => site.x + site.width / 2))
        if (east - west <= 2 * half) cx = clamp(clamp(cx, east - half, west + half), hero.x - half + 40, hero.x + half - 40)
      }
    }
    const x = clamp(w / 2 - cx * scale, w - MAP_WIDTH * scale, 0)
    const y = clamp(h / 2 - cy * scale, h - MAP_HEIGHT * scale, 0)
    this.camX = snap ? x : this.camX + (x - this.camX) * 0.25
    this.camY = snap ? y : this.camY + (y - this.camY) * 0.25
    surface.style.transform = `translate(${Math.round(this.camX)}px,${Math.round(this.camY)}px) scale(${scale})`
    surface.style.setProperty('--fix', String(Math.min(1.42, 1 / scale)))
    surface.style.setProperty('--unit', String(clamp(1 / scale, 0.87, 1.28)))
    walker.style.left = `${hero.x}px`
    walker.style.top = `${hero.y}px`
    sprite.style.backgroundPosition = `${[0, 50, 100][hero.step]}% ${hero.dir * 100 / 3}%`
    for (const label of surface.querySelectorAll<HTMLElement>('[data-label]')) {
      const node = label.closest<HTMLElement>('[data-person]') ?? label
      const left = parseFloat(node.style.left)
      const top = parseFloat(node.style.top)
      const sx = this.camX + left * scale
      const sy = this.camY + top * scale - (node === label ? 0 : 92 * scale)
      const nearPlayer = node === label && Math.abs(hero.x - left) < 104 && Math.abs(hero.y - top - 103) < 52
      // 오른쪽 위 확대 도구(약 120×50px) 밑에 깔린 간판도 숨긴다.
      const underTools = sx > w - 200 && sy < 70
      const hidden = sx < 56 || sx > w - 56 || sy < 20 || sy > h - 22 || nearPlayer || underTools
      if (label.hidden !== hidden) label.hidden = hidden
    }
    this.refreshNearest()
  }
}
