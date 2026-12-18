/**
 * 노을 호수 마을(5구역) 광장 화면. React는 현재 장면 레이어(`shore`·`north`·`island`)의 배경·간판·명소·주민·공방·
 * 캐릭터·말풍선·HUD DOM을 깔고 {@link PlazaEngine}을 붙인다. 걷기와 카메라는 엔진이 DOM을 직접 고치고, React 상태는
 * 구역·장면·가까운 대상·이동 목표가 바뀔 때만 바뀐다.
 */
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { CSSProperties, MouseEvent, ReactNode } from 'react'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots'
import { PlazaEngine, type PlazaFrame, type PlazaMode } from './engine/engine.ts'
import {
  BUILDINGS, CHARACTER_SCALE, EXPLORE_SITES, layerAreas, layerOf, layerWidth, LOTS, MAP_HEIGHT, MAP_WIDTH,
  RESIDENTS, SPAN, type AreaId, type ExploreSite, type PlaceId, type PortalDir, type Resident, type SceneLayer,
  type SiteId,
} from './engine/map.ts'
import { WORLD_FONT_FAMILY } from './font-family.ts'
import { LineIcon, PixelIcon } from './icons.tsx'
import type { PlazaLink } from './link.ts'
import type { WorldKey } from './locales.ts'
import type { WorldBuilding, WorldNotice, WorldSpeech } from './service.ts'
import type { HeroPlace } from './state.ts'
import { ZOOM_MAX, ZOOM_MIN } from './state.ts'
import type { TownShop } from './town.ts'
import type { PlazaQuest, PlazaQuestActions } from './tutorial/quest.ts'
import { CHAPTERS } from './tutorial/course.ts'
import { QuestHud, QuestMe, QuestPin, QuestRoute, type QuestEngine } from './tutorial/TownGuide.tsx'
import bardUrl from './assets/bard-lute.webp'
import eastUrl from './assets/east.webp'
import easelUrl from './assets/easel.webp'
import facesUrl from './assets/friends.webp'
import islandUrl from './assets/island.webp'
import momoUrl from './assets/momo-wave.webp'
import northUrl from './assets/north.webp'
import otterUrl from './assets/guide-otter.webp'
import binderyUrl from './assets/shop-bindery.webp'
import observatoryUrl from './assets/shop-observatory.webp'
import shopUrl from './assets/shop.webp'
import squareUrl from './assets/square.webp'
import teacherUrl from './assets/teacher.webp'
import westUrl from './assets/west.webp'
import css from './Plaza.module.css'
import questCss from './tutorial/TownGuide.module.css'

type Translate = PropsLocale<'moran-world'>['t']

/** 확대 단추 한 번의 배율 변화. */
const ZOOM_STEP = 0.16

/** 다섯 구역 배경 그림 URL 사전. */
export const AREA_SCENE_URLS: Readonly<Record<AreaId, string>> = {
  center: squareUrl,
  west: westUrl,
  east: eastUrl,
  north: northUrl,
  island: islandUrl,
}

const AREA_NAME_KEY: Readonly<Record<AreaId, WorldKey>> = {
  center: 'area.center.name',
  west: 'area.west.name',
  east: 'area.east.name',
  north: 'area.north.name',
  island: 'area.island.name',
}

const AREA_SUB_KEY: Readonly<Record<AreaId, WorldKey>> = {
  center: 'area.center.sub',
  west: 'area.west.sub',
  east: 'area.east.sub',
  north: 'area.north.sub',
  island: 'area.island.sub',
}

const SITE_NAME_KEY: Readonly<Record<string, WorldKey>> = {
  fountain: 'site.fountain.name',
  mill: 'site.mill.name',
  bakery: 'site.bakery.name',
  barn: 'site.barn.name',
  well: 'site.well.name',
  inn: 'site.inn.name',
  boatshop: 'site.boatshop.name',
  beacon: 'site.beacon.name',
  tree: 'site.tree.name',
  stars: 'site.stars.name',
  ruin: 'site.ruin.name',
  camp: 'site.camp.name',
  herbs: 'site.herbs.name',
  archive: 'site.archive.name',
  dew: 'site.dew.name',
  weave: 'site.weave.name',
  hall: 'site.hall.name',
  cart: 'site.cart.name',
  springbath: 'site.springbath.name',
  cherry: 'site.cherry.name',
  tea: 'site.tea.name',
  beach: 'site.beach.name',
  blue: 'site.blue.name',
  green: 'site.green.name',
}

const PORTAL_NAME_KEY: Readonly<Record<string, WorldKey>> = {
  trail: 'portal.trail',
  homeTrail: 'portal.homeTrail',
  apple: 'portal.apple',
  pine: 'portal.pine',
  appleBack: 'portal.appleBack',
  pineBack: 'portal.pineBack',
}

const BUILDING_PLACE_KEY: Readonly<Record<string, WorldKey>> = {
  school: 'place.school',
  library: 'place.library',
  bench: 'place.bench',
  exhibit: 'place.exhibit',
  market: 'place.market',
}

const RESIDENT_KEY: Readonly<Record<string, WorldKey>> = {
  cat: 'resident.cat',
  guide: 'resident.guide',
  trader: 'resident.trader',
  friend: 'resident.friend',
  mage: 'resident.mage',
  bard: 'resident.bard',
}

const PORTAL_ARROW: Readonly<Record<PortalDir, string>> = {
  up: '↑',
  down: '↓',
  left: '←',
  right: '→',
}

/** 폴더 이름과 관계없이 같은 자리에 같은 외관을 쓴다. */
const SHOP_IMAGES = { 'shop-1': shopUrl, 'shop-2': binderyUrl, 'shop-3': observatoryUrl }

/** 분수 광장 중심(`shore` 좌표) 물방울 반짝임 배치. */
const SHIMMERS = Array.from({ length: 20 }, (_, i) => ({
  left: SPAN + 887 + Math.sin(i * 2.38) * (i % 2 ? 28 : 16),
  top: 355 + Math.cos(i * 2.38) * 12 - (i % 2 ? 0 : 14),
  delay: -(i * 0.37),
  size: 4 + (i % 4),
}))

/** 벚꽃 온천섬(28장) 흩날리는 벚꽃잎. */
const ISLAND_PETALS = Array.from({ length: 28 }, (_, i) => ({
  left: 60 + ((i * 193) % (MAP_WIDTH - 120)),
  top: 40 + ((i * 137) % 360),
  delay: -(i * 0.55),
  duration: 6 + (i % 4) * 1.4,
}))

/** 별빛 숲 강변·유적 반딧불이. */
const NORTH_FIREFLIES = Array.from({ length: 14 }, (_, i) => ({
  left: 240 + ((i * 179) % 1300),
  top: 220 + ((i * 113) % 520),
  delay: -(i * 0.61),
}))

/** 해안(`west`·`east`) 노을빛 반짝임. */
const SHORE_FIREFLIES = Array.from({ length: 10 }, (_, i) => ({
  left: i < 5 ? 250 + i * 270 : SPAN * 2 + 260 + (i - 5) * 260,
  top: 240 + ((i * 97) % 280),
  delay: -(i * 0.8),
}))

/** 광장이 받는 값과 동작. */
export interface PlazaProps {
  readonly t: Translate
  readonly mode: PlazaMode
  /** 광장 높이(px). */
  readonly height: number
  readonly hero: HeroPlace
  readonly zoom: number
  /** 주인공의 접근성 이름. */
  readonly heroName: string
  /** 모모와 이미 인사했는지(머리 위 표시가 ‘…’로 바뀐다). */
  readonly met: boolean
  /** 방문한 구역 목록(포털 체크 표시에 쓴다). */
  readonly done?: readonly AreaId[] | undefined
  readonly buildings: readonly WorldBuilding[]
  /** 내 공방(최근에 쓴 작업 폴더 셋). */
  readonly shops: readonly TownShop[]
  /** 기본 작업 폴더의 대화가 일하는 중인지(‘작업 공방’ 간판이 빛난다). */
  readonly benchRunning: boolean
  /** 전시한 작품 수. 하나라도 있으면 전시관 간판에 수가 붙고 포스터 게시판이 선다. */
  readonly exhibitCount: number
  readonly speech: WorldSpeech | null
  readonly notice: WorldNotice | null
  readonly link: PlazaLink
  readonly onUse: (id: PlaceId) => void
  readonly onRest: (hero: HeroPlace) => void
  readonly onZoom: (zoom: number) => void
  readonly onCloseSpeech: () => void
  readonly onConfirm: () => boolean
  readonly onNothingNear: () => void
  readonly onEscape: () => void
  readonly onTab: () => void
  /** 현재 서 있는 구역이 바뀌었을 때. */
  readonly onArea?: ((area: AreaId) => void) | undefined
  /** 왼쪽 위 위치 표지나 지도 열기 요청. */
  readonly onOpenMap?: (() => void) | undefined
  /** 광장 틀 요소를 바깥(초점 옮기기)에 빌려준다. */
  readonly fieldRef?: (element: HTMLDivElement | null) => void
  /** 튜토리얼의 길 안내(금빛 길, 목적지 간판과 핀, 현재 위치, 모모의 안내창). 없으면 평소 광장이다. */
  readonly quest?: PlazaQuest | null
  /** 길 안내의 문구와 동작. `quest`와 함께 준다. */
  readonly questActions?: PlazaQuestActions
  /** 걷기 시작했을 때: 대상에게 걸어가면 그 id, 바닥이나 방향키면 빈 문자열. */
  readonly onWalk?: (toward: PlaceId | '') => void
}

function siteLabel(t: Translate, site: ExploreSite): string {
  if (site.portal !== undefined) {
    const key = PORTAL_NAME_KEY[site.id]
    return key === undefined ? t(AREA_NAME_KEY[site.portal.exit]) : t(key)
  }
  if (site.boat !== undefined) {
    return site.id === 'pierisland' ? t('portal.pierReturn') : t('portal.pier')
  }
  const key = SITE_NAME_KEY[site.id]
  return key === undefined ? site.id : t(key)
}

function placeName(t: Translate, id: PlaceId, buildings: readonly WorldBuilding[], shops: readonly TownShop[]): string {
  const building = buildings.find(item => item.id === id)
  if (building !== undefined) return building.label()
  const shop = shops.find(item => item.id === id)
  if (shop !== undefined) return shop.label
  const residentKey = RESIDENT_KEY[id]
  if (residentKey !== undefined) return t(residentKey)
  const placeKey = BUILDING_PLACE_KEY[id]
  if (placeKey !== undefined) return t(placeKey)
  const explore = EXPLORE_SITES.find(site => site.id === id)
  if (explore !== undefined) return siteLabel(t, explore)
  if (id === 'closed-greenhouse') return t('greenhouse.name')
  return id
}

/**
 * 프롬프트 문구: 주민·모모, 건물, 포털, 선착장, 탐험 명소별로 적절한 동사를 붙인다.
 * @returns 표시할 문구.
 */
function promptText(t: Translate, id: PlaceId, buildings: readonly WorldBuilding[], shops: readonly TownShop[]): string {
  if (id === 'fountain') return t('lake.festival')
  if (id === 'closed-greenhouse') return t('greenhouse.onLabel')
  if (id === 'cat') return t('prompt.cat')
  const residentKey = RESIDENT_KEY[id]
  if (residentKey !== undefined) return t('prompt.talk', { name: t(residentKey) })
  const explore = EXPLORE_SITES.find(site => site.id === id)
  if (explore !== undefined) {
    if (explore.portal !== undefined) return t('prompt.go', { name: siteLabel(t, explore) })
    if (explore.boat !== undefined) {
      return explore.id === 'pierisland' ? t('boat.board') : t('prompt.go', { name: t('portal.pier') })
    }
    return t('prompt.visit', { name: siteLabel(t, explore) })
  }
  const name = placeName(t, id, buildings, shops)
  return t('prompt.open', { name })
}

function speechLocation(
  t: Translate,
  nearest: PlaceId | '',
  buildings: readonly WorldBuilding[],
  speech: WorldSpeech,
): string | undefined {
  if (speech.subtitle !== undefined) return speech.subtitle
  if (nearest === 'bench') return t('speech.atBench')
  if (nearest === 'market') return t('place.market')
  if (nearest === 'school') return t('place.school')
  return buildings.find(building => building.id === nearest)?.label()
}

/** 모모와 음유시인은 가로 세 칸의 동작 그림, 사서는 한 장, 다른 주민은 여섯 칸짜리 그림을 쓴다. */
function faceStyle({ id, face, size }: Resident, width: number | string = size * CHARACTER_SCALE): CSSProperties {
  if (id === 'guide') return { width, height: width, backgroundImage: `url("${otterUrl}")`, backgroundSize: 'contain' }
  const sheet = id === 'cat' ? momoUrl : id === 'bard' ? bardUrl : facesUrl
  return {
    width, height: width, backgroundImage: `url("${sheet}")`,
    ...(sheet === facesUrl ? { backgroundPosition: `${(face % 3) * 50}% ${face > 2 ? 100 : 0}%` } : {}),
  }
}

/** 자리에 선 건물의 출입 영역과 간판. */
function SiteBadge({ id, lot, label, icon, working, t, quest, chapter }: {
  id: string
  lot: SiteId
  label: string
  icon: WorldBuilding['icon']
  working: boolean
  t: Translate
  /** 튜토리얼의 목적지인지: 가는 중이면 금색 간판과 핀, 도착했으면 초록빛 간판. */
  chapter?: number
  quest?: 'go' | 'arrived' | undefined
}): ReactNode {
  const site = LOTS[lot]
  const [x, y, w, h] = site.door
  return (
    <span>
      <button type="button" className={css.interact} data-walk={id} tabIndex={-1}
        style={{ left: x, top: y, width: w, height: h }} aria-label={t('place.enter', { name: label })} />
      <button type="button" className={css.badge} data-walk={id} data-label="" data-working={working || undefined}
        data-quest-target={quest} style={{ left: site.badge.x, top: site.badge.y }} title={label}>
        {chapter && chapter > 0 ? <b>{chapter}</b> : null}
        {lot !== 'east-lawn' && <PixelIcon name={icon} size={16} />}<span>{working ? t('badge.working') : label}</span>
        {quest === 'go' && <QuestPin />}
      </button>
    </span>
  )
}

/**
 * 노을 호수 마을 광장.
 * @param props - 화면·자리·배율·건물·말풍선과 알림.
 * @returns 광장 DOM.
 */
export function Plaza(props: PlazaProps): ReactNode {
  const {
    t, mode, height, hero, zoom, heroName, met, done, buildings, shops, benchRunning, exhibitCount, speech, notice, link,
    onUse, onRest, onZoom, onCloseSpeech, onConfirm, onNothingNear, onEscape, onTab, onArea, onOpenMap, fieldRef,
    questActions, onWalk,
  } = props
  const quest = questActions === undefined ? null : props.quest ?? null
  const [festival, setFestival] = useState(false)
  const heroArea: AreaId = hero.area
  const [scene, setScene] = useState<SceneLayer>(() => layerOf(heroArea))
  const [area, setArea] = useState<AreaId>(() => heroArea)
  const [walkingTarget, setWalkingTarget] = useState<PlaceId | null>(null)
  const [zoomLimits, setZoomLimits] = useState<{ readonly min: number; readonly max: number }>({ min: ZOOM_MIN, max: ZOOM_MAX })

  const handleUse = (id: PlaceId): void => {
    if (id === 'fountain') {
      if (quest?.target?.id !== 'fountain') {
        setFestival(value => !value)
      }
      onUse('fountain')
      return
    }
    onUse(id)
  }

  const field = useRef<HTMLDivElement | null>(null)
  const surface = useRef<HTMLDivElement>(null)
  const walker = useRef<HTMLDivElement>(null)
  const sprite = useRef<HTMLDivElement>(null)
  const destination = useRef<HTMLDivElement>(null)
  const trail = useRef<SVGPathElement>(null)
  const leftSign = useRef<HTMLButtonElement>(null)
  const rightSign = useRef<HTMLButtonElement>(null)
  const engine = useRef<PlazaEngine | null>(null)
  const [nearest, setNearest] = useState<PlaceId | ''>('')

  const callbacks = useRef({
    onUse: handleUse, onRest, onCloseSpeech, onConfirm, onNothingNear, onEscape, onTab, onWalk, onArea, onOpenMap,
  })
  callbacks.current = {
    onUse: handleUse, onRest, onCloseSpeech, onConfirm, onNothingNear, onEscape, onTab, onWalk, onArea, onOpenMap,
  }

  // 길 안내 조각이 카메라 움직임을 듣는 자리. 엔진이 매 프레임 부르므로 React 상태를 거치지 않는다.
  const frames = useRef(new Set<(frame: PlazaFrame) => void>())
  const questEngine = useMemo<QuestEngine>(() => ({
    subscribe: (listener) => {
      frames.current.add(listener)
      return () => { frames.current.delete(listener) }
    },
    refresh: () => { engine.current?.camera(true) },
    pathTo: id => engine.current?.pathTo(id) ?? null,
  }), [])

  const lotBuildings = useMemo(() => [
    ...(quest?.target ? [] : shops.map(({ id, lot }) => ({ id, lot }))),
    ...(buildings.length === 0
      ? [{ id: 'closed-greenhouse', lot: 'east-lawn' as const }]
      : buildings.map(({ id, lot }) => ({ id, lot }))),
  ], [shops, buildings, quest?.target?.id])
  const lesson = quest?.target != null

  const options = useMemo(() => ({
    mode, lesson,
    lots: lotBuildings.map(item => item.lot),
    lotBuildings,
    onNearest: setNearest,
    onUse: (id: PlaceId) => { callbacks.current.onUse(id) },
    onRest: (place: HeroPlace) => { callbacks.current.onRest(place) },
    onWalk: (toward: PlaceId | '') => { callbacks.current.onCloseSpeech(); callbacks.current.onWalk?.(toward) },
    onFrame: (frame: PlazaFrame) => { for (const listener of frames.current) listener(frame) },
    onConfirm: () => callbacks.current.onConfirm(),
    onNothingNear: () => { callbacks.current.onNothingNear() },
    onEscape: () => { callbacks.current.onEscape() },
    onTab: () => { callbacks.current.onTab() },
    onScene: (next: SceneLayer) => { setScene(next) },
    onArea: (next: AreaId) => { setArea(next); callbacks.current.onArea?.(next) },
    onWalking: (target: PlaceId | null) => { setWalkingTarget(target) },
    onMap: () => { callbacks.current.onOpenMap?.() },
    onZoomLimits: (min: number, max: number) => { setZoomLimits({ min, max }) },
  }), [mode, lesson, lotBuildings])

  // 엔진은 광장이 떠 있는 동안 하나다. 자리와 배율은 처음 값만 넘기고, 그 뒤로는 엔진이 쥔다.
  useLayoutEffect(() => {
    const [f, s, w, sp, d] = [field.current, surface.current, walker.current, sprite.current, destination.current]
    if (f === null || s === null || w === null || sp === null || d === null) return
    const created = new PlazaEngine({
      field: f, surface: s, walker: w, sprite: sp, destination: d,
      trail: trail.current, leftSign: leftSign.current, rightSign: rightSign.current,
    }, { ...options, hero, zoom })
    engine.current = created
    created.camera(true)
    const detach = link.attach(created)
    return () => { detach(); created.destroy(); engine.current = null }
  }, [])
  useEffect(() => { engine.current?.update({ ...options, hero, zoom }) }, [options, hero, zoom, scene])
  useEffect(() => { engine.current?.setZoom(zoom) }, [zoom])
  useLayoutEffect(() => { engine.current?.camera(true) }, [height])

  const onClick = (event: MouseEvent<HTMLDivElement>): void => {
    const target = event.target as Element
    const ignore = `.${css.tools}, .${css.moves}, .${css.prompt}, .${css.balloon}, .${css.locationTag}, .${css.edgeSign}, .${css.walkFooter}, [data-quest-ui]`
    if (target.closest(ignore) !== null) return
    field.current?.focus({ preventScroll: true })
    const walkTo = target.closest<HTMLElement>('[data-walk]')?.dataset.walk
    if (walkTo !== undefined) engine.current?.walkTo(walkTo)
    else engine.current?.walkToPoint(event.clientX, event.clientY)
  }

  const zoomBy = (delta: number): void => {
    onZoom(Math.min(zoomLimits.max, Math.max(zoomLimits.min, Math.round((zoom + delta) * 100) / 100)))
  }

  const chapterNumber = (id: string): number => quest?.target ? CHAPTERS.findIndex(c => c.site === id) + 1 : 0
  const fieldStyle = {
    height,
    '--lake-scene': `url("${AREA_SCENE_URLS[area]}")`,
    '--moran-world-font': `'${WORLD_FONT_FAMILY}', sans-serif`,
  } as CSSProperties

  const speaker = speech?.speaker === undefined ? undefined : RESIDENTS.find(resident => resident.id === speech.speaker)
  const momo = RESIDENTS.find(resident => resident.id === 'cat')
  const questMark = (id: string): 'go' | 'arrived' | undefined =>
    quest?.target?.id !== id ? undefined : quest.arrived ? 'arrived' : 'go'
  const questTalk = quest !== null && speech === null ? quest.talk : null
  const speechPlace = speech === null ? undefined : speechLocation(t, nearest, buildings, speech)

  const mw = layerWidth(scene)
  const areas = layerAreas(scene)
  const sceneSites = useMemo(() => EXPLORE_SITES.filter(site => layerOf(site.area) === scene), [scene])

  const leftArea: AreaId | null = scene !== 'shore' ? null : area === 'center' ? 'west' : area === 'east' ? 'center' : null
  const rightArea: AreaId | null = scene !== 'shore' ? null : area === 'west' ? 'center' : area === 'center' ? 'east' : null
  const walkingText = walkingTarget === null
    ? ''
    : t('walk.going', { name: placeName(t, walkingTarget, buildings, shops) })

  return (
    <div
      ref={(element) => { field.current = element; fieldRef?.(element) }}
      className={quest?.target ? `${css.field} ${questCss.quest}` : css.field}
      style={fieldStyle}
      role="region"
      tabIndex={0}
      aria-label={t('field.label')}
      data-world-field=""
      data-area={area}
      data-layer={scene}
      data-lesson={lesson || undefined}
      onClick={onClick}
    >
      <div ref={surface} className={css.surface} data-layer={scene} style={{ width: mw, height: MAP_HEIGHT }}>
        {areas.map((item, idx) => (
          <img key={item} data-area={item} className={css.sceneImg} src={AREA_SCENE_URLS[item]} alt="" draggable={false}
            style={{ left: idx * SPAN, width: MAP_WIDTH, height: MAP_HEIGHT }} />
        ))}
        {scene === 'shore' && (
          <>
            <i className={css.plank} style={{ left: SPAN - 80, backgroundImage: `url("${squareUrl}")` }} aria-hidden="true" />
            <i className={css.plank} style={{ left: SPAN * 2 - 80, backgroundImage: `url("${squareUrl}")` }} aria-hidden="true" />
          </>
        )}
        <div className={css.lights} aria-hidden="true">
          {scene === 'shore' && (
            <>
              {festival && (
                <div className={css.festival}>
                  {Array.from({ length: 24 }, (_, i) => (
                    <i key={i} className={css.lantern} style={{ left: 120 + (i * 213) % (mw - 240), animationDelay: `-${i * 1.4}s` }} />
                  ))}
                </div>
              )}
              {SHIMMERS.map(({ left, top, delay, size }) => (
                <i key={`${left}:${top}`} className={css.shimmer} style={{ left, top, animationDelay: `${delay}s` }}>
                  <PixelIcon name="spark" size={size} />
                </i>
              ))}
              <i className={css.beacon} style={{ left: SPAN * 2 + 1533, top: 155 }} />
              {SHORE_FIREFLIES.map(({ left, top, delay }) => (
                <i key={`${left}:${top}`} className={css.firefly} style={{ left, top, animationDelay: `${delay}s` }} />
              ))}
            </>
          )}
          {scene === 'north' && (
            <>
              {NORTH_FIREFLIES.map(({ left, top, delay }) => (
                <i key={`${left}:${top}`} className={css.firefly} style={{ left, top, animationDelay: `${delay}s` }} />
              ))}
              <i className={css.shoot} />
            </>
          )}
          {scene === 'island' && ISLAND_PETALS.map(({ left, top, delay, duration }, i) => (
            <i key={i} className={css.petal} style={{ left, top, animationDelay: `${delay}s`, animationDuration: `${duration}s` }} />
          ))}
        </div>
        {scene === 'shore' && quest?.target && <QuestRoute target={quest.target} arrived={quest.arrived} engine={questEngine} />}
        <svg className={css.trailSvg} viewBox={`0 0 ${mw} ${MAP_HEIGHT}`} width={mw} height={MAP_HEIGHT} aria-hidden="true">
          <path ref={trail} className={css.trailPath} d="" />
        </svg>
        <div className={css.layer}>
          {scene === 'shore' && !lesson && shops.map(shop => (
            <img key={shop.id} className={css.estate} draggable={false} alt="" src={SHOP_IMAGES[shop.lot]} data-world-shop={shop.workspaceId}
              style={{ left: LOTS[shop.lot].x, top: LOTS[shop.lot].bottom, width: LOTS[shop.lot].width }} />
          ))}
          {scene === 'shore' && buildings.filter(building => building.quest !== 'greenhouse').map(building => (
            <img key={building.id} className={css.estate} draggable={false} alt="" src={building.image}
              style={{ left: LOTS[building.lot].x, top: LOTS[building.lot].bottom, width: LOTS[building.lot].width }} />
          ))}
          {scene === 'shore' && RESIDENTS.map((resident) => {
            const name = t(RESIDENT_KEY[resident.id] ?? 'resident.cat')
            return (
              <button key={resident.id} type="button" className={css.person} data-person="" data-walk={resident.id}
                style={{ left: resident.stand.x, top: resident.stand.y }} aria-label={t('resident.talk', { name })}>
                {resident.id === 'cat' && !lesson && <span className={css.talkMark}>{met ? t('cat.metMark') : t('cat.mark')}</span>}
                <span className={css.face} data-resident={resident.id}
                  data-speaking={resident.id === speech?.speaker || undefined} style={faceStyle(resident)} />
              </button>
            )
          })}
          <div ref={walker} className={`${css.person} ${css.walker}`} data-person="" data-world-hero="" role="img" aria-label={heroName}>
            <div ref={sprite} className={css.sprite}
              style={{ backgroundImage: `url("${teacherUrl}")`, width: 104 * CHARACTER_SCALE, height: 104 * CHARACTER_SCALE }} />
            {scene === 'shore' && quest?.target && questActions && <QuestMe label={questActions.meLabel} />}
          </div>
        </div>
        <div className={css.layer}>
          {scene === 'shore' && BUILDINGS.map((building) => {
            const plain = t(BUILDING_PLACE_KEY[building.id] ?? 'place.school')
            const name = !lesson && building.id === 'exhibit' && exhibitCount > 0
              ? t('place.exhibitCount', { name: plain, count: String(exhibitCount) })
              : plain
            const [x, y, w, h] = building.door
            const working = building.id === 'bench' && benchRunning
            return (
              <span key={building.id}>
                <button type="button" className={css.interact} data-walk={building.id} tabIndex={-1}
                  style={{ left: x, top: y, width: w, height: h }} aria-label={t('place.enter', { name: plain })} />
                <button type="button" className={css.badge} data-walk={building.id} data-label="" data-working={working || undefined}
                  data-quest-target={questMark(building.id)} style={{ left: building.badge.x, top: building.badge.y }}>
                  {chapterNumber(building.id) > 0 && <b>{chapterNumber(building.id)}</b>}
                  <span>{working ? t('badge.working') : name}</span>
                  {questMark(building.id) === 'go' && <QuestPin />}
                </button>
              </span>
            )
          })}
          {sceneSites.map((site) => {
            const label = siteLabel(t, site)
            const [w, h] = site.hit ?? [120, 68]
            const portal = site.portal
            const boat = site.boat !== undefined
            const portalVisited = portal !== undefined && done !== undefined && done.includes(portal.exit)
            const boatVisited = boat && done !== undefined && done.includes(site.id === 'pierisland' ? 'center' : 'island')
            const fountainQuest = site.id === 'fountain' ? questMark('fountain') : undefined
            const showFountainQuest = fountainQuest !== undefined
            return (
              <span key={site.id}>
                <button
                  type="button"
                  className={css.hitArea}
                  data-walk={site.id}
                  tabIndex={-1}
                  style={{ left: site.badge.x, top: site.badge.y, width: w, height: h }}
                  aria-pressed={site.id === 'fountain' && !showFountainQuest ? festival : undefined}
                  aria-label={site.id === 'fountain' && !showFountainQuest ? t('lake.festival') : t('place.enter', { name: label })}
                />
                {(!site.hidden || showFountainQuest) && (
                  <button
                    type="button"
                    className={portal !== undefined || boat ? `${css.badge} ${css.portalBadge}` : css.badge}
                    data-walk={site.id}
                    data-label=""
                    data-portal={portal !== undefined || undefined}
                    data-boat={boat || undefined}
                    data-quest-target={fountainQuest}
                    style={{ left: site.badge.x, top: site.badge.y }}
                    title={label}
                  >
                    {showFountainQuest && chapterNumber('fountain') > 0 && <b>{chapterNumber('fountain')}</b>}
                    {portal !== undefined && <b>{PORTAL_ARROW[portal.dir]}</b>}
                    {boat && <LineIcon name="pin" size={14} />}
                    <span>{label}</span>
                    {fountainQuest === 'go' && <QuestPin />}
                    {(portalVisited || boatVisited) && !lesson && <LineIcon name="check" size={14} />}
                  </button>
                )}
              </span>
            )
          })}
          {scene === 'shore' && buildings.length === 0 && (
            <SiteBadge id="closed-greenhouse" lot="east-lawn" label={t('greenhouse.name')} icon="leaf" working={false} t={t}
              chapter={chapterNumber('greenhouse')} quest={questMark('closed-greenhouse')} />
          )}
          {scene === 'shore' && !lesson && exhibitCount > 0 && (
            <button type="button" className={css.poster} data-walk="exhibit" data-world-poster="" aria-label={t('place.poster')}
              title={t('place.poster')}>
              <img src={easelUrl} alt="" draggable={false} />
            </button>
          )}
          {scene === 'shore' && !lesson && shops.map(shop => (
            <SiteBadge key={shop.id} id={shop.id} lot={shop.lot} label={shop.label} icon="folder" working={shop.running} t={t} />
          ))}
          {scene === 'shore' && buildings.map(building => (
            <SiteBadge key={building.id} id={building.id} lot={building.lot} label={building.label()} icon={building.icon}
              working={false} t={t} chapter={chapterNumber('greenhouse')} quest={questMark(building.id)} />
          ))}
        </div>
        <div ref={destination} className={css.destination} />
      </div>
      <button type="button" className={css.locationTag} aria-label={t('map.locationLabel')} title={t('map.openLabel')}
        onClick={() => { onOpenMap?.() }}>
        <LineIcon name="pin" size={14} />
        <span className={css.locationName}>{t(AREA_NAME_KEY[area])}</span>
        <span className={css.locationSub}>{t(AREA_SUB_KEY[area])}</span>
      </button>
      <div className={css.tools}>
        <button type="button" className={css.tool} aria-label={t('zoom.out')} title={t('zoom.out')}
          disabled={zoom <= zoomLimits.min + 0.005}
          onClick={() => { zoomBy(-ZOOM_STEP) }}><LineIcon name="minus" size={16} /></button>
        <button type="button" className={css.tool} aria-label={t('zoom.home')} title={t('zoom.home')}
          onClick={() => { onCloseSpeech(); engine.current?.home() }}><LineIcon name="home" size={17} /></button>
        <button type="button" className={css.tool} aria-label={t('zoom.in')} title={t('zoom.in')}
          disabled={zoom >= zoomLimits.max - 0.005}
          onClick={() => { zoomBy(ZOOM_STEP) }}><LineIcon name="plus" size={16} /></button>
      </div>
      <button
        ref={leftSign}
        type="button"
        className={`${css.edgeSign} ${css.goLeft}`}
        hidden={leftArea === null || speech !== null || (questTalk !== null && !questTalk.folded)}
        aria-label={leftArea === null ? undefined : t('map.goArea', { name: t(AREA_NAME_KEY[leftArea]) })}
        onClick={() => { if (leftArea !== null) engine.current?.walkToArea(leftArea) }}
      >
        <span aria-hidden="true">←</span>
        <span>{leftArea === null ? '' : t(AREA_NAME_KEY[leftArea])}</span>
      </button>
      <button
        ref={rightSign}
        type="button"
        className={`${css.edgeSign} ${css.goRight}`}
        hidden={rightArea === null || speech !== null || (questTalk !== null && !questTalk.folded)}
        aria-label={rightArea === null ? undefined : t('map.goArea', { name: t(AREA_NAME_KEY[rightArea]) })}
        onClick={() => { if (rightArea !== null) engine.current?.walkToArea(rightArea) }}
      >
        <span>{rightArea === null ? '' : t(AREA_NAME_KEY[rightArea])}</span>
        <span aria-hidden="true">→</span>
      </button>
      <div className={css.moves}>
        <b>{t('moves.arrows')}</b> {t('moves.move')} <i /><b>{t('moves.shift')}</b> {t('moves.run')} <i />
        <b>{t('moves.click')}</b> {t('moves.inspect')} <i /><b>{t('moves.space')}</b> {t('moves.talk')}
      </div>
      <div className={css.walkFooter}>
        {walkingTarget !== null && speech === null && (
          <button type="button" className={css.walkingPill} aria-label={t('walk.stopLabel')}
            onClick={() => { engine.current?.stop() }}>
            <span>{walkingText}</span>
            <PixelIcon name="cross" size={11} />
          </button>
        )}
      </div>
      <div className={css.prompt}>
        {walkingTarget === null && nearest !== '' && speech === null && (questTalk === null || questTalk.folded) && (
          <button type="button" className={css.use} onClick={() => { engine.current?.useNearest() }}>
            <kbd>{t('moves.space')}</kbd><span>{promptText(t, nearest, buildings, shops)}</span>
          </button>
        )}
      </div>
      {speech !== null && (
        <div key={speech.seq} className={css.balloon} data-world-balloon="" aria-live="polite">
          {speaker !== undefined && (
            <span className={css.portrait}>
              {speech.scene && <img src={speech.scene} alt="" draggable={false} />}
              <span className={css.face} data-resident={speaker.id} style={faceStyle(speaker, 'var(--portrait-size)')} />
            </span>
          )}
          <div className={css.speechBubble} data-story={speaker === undefined || undefined}>
            <div className={css.speechBody}>
              <div className={css.speechHeading}>
                <strong>{speech.speaker !== undefined ? t(RESIDENT_KEY[speech.speaker] ?? 'resident.cat') : speech.title ?? ''}</strong>
                {speechPlace && (
                  <span>
                    <LineIcon name={speaker === undefined ? 'pin' : 'check'} size={16} />{speechPlace}
                  </span>
                )}
              </div>
              <p>{speech.text}</p>
            </div>
            {speech.action !== undefined && (
              <button type="button" className={css.pixelButton} onClick={() => { onConfirm() }}>
                {speech.action.label}<PixelIcon name="next" size={13} />
              </button>
            )}
            <button type="button" className={css.speechClose} aria-label={t('speech.close')} title={t('speech.close')}
              onClick={() => { onCloseSpeech(); field.current?.focus({ preventScroll: true }) }}>
              <PixelIcon name="cross" size={13} />
            </button>
          </div>
        </div>
      )}
      {quest !== null && questActions !== undefined && (
        <QuestHud quest={quest} engine={questEngine} infoLabel={questActions.infoLabel} edgeLabel={questActions.edgeLabel}
          onInfo={questActions.onInfo} onGo={questActions.onGo} />
      )}
      {questTalk !== null && questActions !== undefined && questTalk.folded && (
        <button type="button" className={questCss.unfold} data-quest-ui="" onClick={() => { questActions.onFold(false) }}>
          {momo !== undefined && <span className={css.face} data-resident="cat" style={faceStyle(momo, 36)} />}
          <span>{questActions.unfoldLabel}</span><LineIcon name="right" size={15} />
        </button>
      )}
      {questTalk !== null && questActions !== undefined && !questTalk.folded && (
        <div className={css.balloon} data-world-balloon="" data-quest-ui="" data-quest-talk={questTalk.action} aria-live="polite">
          {momo !== undefined && (
            <span className={css.portrait}>
              <span className={css.face} data-resident="cat" style={faceStyle(momo, 'var(--portrait-size)')} />
            </span>
          )}
          <div className={css.speechBubble}>
            <div className={css.speechBody}>
              <div className={css.speechHeading}>
                <strong>{t('resident.cat')}</strong>
                <span className={questCss.where} data-arrived={questTalk.arrived || undefined}>
                  <LineIcon name={questTalk.arrived ? 'check' : 'map'} size={17} />{questTalk.where}
                </span>
              </div>
              <p>{questTalk.text}</p>
            </div>
            <div className={questCss.actions}>
              <button type="button" className={questTalk.action === 'moving' ? `${css.pixelButton} ${questCss.moving}` : css.pixelButton}
                disabled={questTalk.action === 'moving'} onClick={questActions.onAction}>
                {questTalk.label}<PixelIcon name="next" size={13} />
              </button>
              {questTalk.later && (
                <button type="button" className={questCss.later} onClick={questActions.onLater}>{questActions.laterLabel}</button>
              )}
            </div>
            <button type="button" className={css.speechClose} aria-label={questActions.foldLabel} title={questActions.foldLabel}
              onClick={() => { questActions.onFold(true) }}>
              <PixelIcon name="cross" size={13} />
            </button>
          </div>
        </div>
      )}
      <div className={css.float} role="status" hidden={notice === null}>{notice?.text}</div>
    </div>
  )
}
