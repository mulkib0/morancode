/**
 * 분수 광장 화면. React는 지도·간판·주민·공방·캐릭터·말풍선·도구의 DOM을 깔고 {@link PlazaEngine}을 붙인다. 걷기와
 * 카메라는 엔진이 DOM을 직접 고치고, React 상태는 가까운 대상이 바뀔 때만 바뀐다.
 */
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { CSSProperties, MouseEvent, ReactNode } from 'react'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots'
import { PlazaEngine, type PlazaMode } from './engine/engine.ts'
import { BUILDINGS, LOTS, RESIDENTS, type PlaceId, type Resident, type SiteId } from './engine/map.ts'
import { WORLD_FONT_FAMILY } from './font-family.ts'
import { LineIcon, PixelIcon } from './icons.tsx'
import type { PlazaLink } from './link.ts'
import type { WorldBuilding, WorldNotice, WorldSpeech } from './service.ts'
import type { HeroPlace } from './state.ts'
import { ZOOM_MAX, ZOOM_MIN } from './state.ts'
import type { TownShop } from './town.ts'
import bardUrl from './assets/bard-lute.webp'
import easelUrl from './assets/easel.webp'
import facesUrl from './assets/friends.webp'
import momoUrl from './assets/momo-wave.webp'
import peonyUrl from './assets/peony.webp'
import binderyUrl from './assets/shop-bindery.webp'
import observatoryUrl from './assets/shop-observatory.webp'
import shopUrl from './assets/shop.webp'
import squareUrl from './assets/square.webp'
import teacherUrl from './assets/teacher.webp'
import deskUrl from './assets/writing-desk.webp'
import css from './Plaza.module.css'

type Translate = PropsLocale<'moran-world'>['t']

/** 확대 단추 한 번의 배율 변화. */
const ZOOM_STEP = 0.16

/** 폴더 이름과 관계없이 같은 자리에 같은 외관을 쓴다. */
const SHOP_IMAGES = { 'shop-1': shopUrl, 'shop-2': binderyUrl, 'shop-3': observatoryUrl }

/** 분수 위 반짝임 20개(프리뷰 그대로의 자리와 크기). */
const SHIMMERS = Array.from({ length: 20 }, (_, i) => ({
  left: 836 + Math.sin(i * 2.38) * (i % 2 ? 83 : 45),
  top: 396 + Math.cos(i * 2.38) * 27 - (i % 2 ? 0 : 58),
  delay: -(i * 0.37),
  size: 7 + (i % 4) * 2,
}))

/** 광장이 받는 값과 동작. */
export interface PlazaProps {
  readonly t: Translate
  readonly mode: PlazaMode
  /** 광장 높이(px). */
  readonly height: number
  readonly hero: HeroPlace
  readonly zoom: number
  /** 이름표 문구. */
  readonly heroName: string
  /** 모모와 이미 인사했는지(머리 위 표시가 ‘…’로 바뀐다). */
  readonly met: boolean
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
  /** 광장 틀 요소를 바깥(초점 옮기기)에 빌려준다. */
  readonly fieldRef?: (element: HTMLDivElement | null) => void
}

/**
 * 프롬프트 문구: 주민이면 ‘○○ · 대화’, 모모는 ‘모모와 대화’, 건물은 ‘○○ 열기’.
 * @returns 표시할 문구.
 */
function promptText(t: Translate, id: PlaceId, buildings: readonly WorldBuilding[], shops: readonly TownShop[]): string {
  if (id === 'cat') return t('prompt.cat')
  if (RESIDENTS.some(resident => resident.id === id)) return t('prompt.talk', { name: t(`resident.${id}` as 'resident.cat') })
  const name = buildings.find(item => item.id === id)?.label()
    ?? shops.find(item => item.id === id)?.label
    ?? t(`place.${id}` as 'place.school')
  return t('prompt.open', { name })
}

/** 모모와 음유시인은 가로 세 칸의 동작 그림, 나머지는 주민 여섯 명이 담긴 그림을 쓴다. */
function faceStyle({ id, face, size }: Resident, width = size): CSSProperties {
  const sheet = id === 'cat' ? momoUrl : id === 'bard' ? bardUrl : facesUrl
  return {
    width, height: width, backgroundImage: `url("${sheet}")`,
    ...(sheet === facesUrl ? { backgroundPosition: `${(face % 3) * 50}% ${face > 2 ? 100 : 0}%` } : {}),
  }
}

/** 자리에 선 건물의 출입 영역과 간판. */
function SiteBadge({ id, lot, label, icon, working, t }: {
  id: string
  lot: SiteId
  label: string
  icon: WorldBuilding['icon']
  working: boolean
  t: Translate
}): ReactNode {
  const site = LOTS[lot]
  const [x, y, w, h] = site.door
  return (
    <span>
      <button type="button" className={css.interact} data-walk={id} tabIndex={-1}
        style={{ left: x, top: y, width: w, height: h }} aria-label={t('place.enter', { name: label })} />
      <button type="button" className={css.badge} data-walk={id} data-label="" data-working={working || undefined}
        style={{ left: site.badge.x, top: site.badge.y }} title={label}>
        <PixelIcon name={icon} size={18} /><span>{working ? t('badge.working') : label}</span>
      </button>
    </span>
  )
}

/**
 * 분수 광장.
 * @param props - 화면·자리·배율·건물·말풍선과 알림.
 * @returns 광장 DOM.
 */
export function Plaza(props: PlazaProps): ReactNode {
  const {
    t, mode, height, hero, zoom, heroName, met, buildings, shops, benchRunning, exhibitCount, speech, notice, link,
    onUse, onRest, onZoom, onCloseSpeech, onConfirm, onNothingNear, onEscape, onTab, fieldRef,
  } = props
  const field = useRef<HTMLDivElement | null>(null)
  const surface = useRef<HTMLDivElement>(null)
  const walker = useRef<HTMLDivElement>(null)
  const sprite = useRef<HTMLDivElement>(null)
  const destination = useRef<HTMLDivElement>(null)
  const engine = useRef<PlazaEngine | null>(null)
  const [nearest, setNearest] = useState<PlaceId | ''>('')
  const callbacks = useRef({ onUse, onRest, onCloseSpeech, onConfirm, onNothingNear, onEscape, onTab })
  callbacks.current = { onUse, onRest, onCloseSpeech, onConfirm, onNothingNear, onEscape, onTab }
  const lotBuildings = useMemo(() => [
    ...shops.map(({ id, lot }) => ({ id, lot })),
    ...buildings.map(({ id, lot }) => ({ id, lot })),
  ], [shops, buildings])
  const options = useMemo(() => ({
    mode,
    lots: lotBuildings.map(item => item.lot),
    lotBuildings,
    onNearest: setNearest,
    onUse: (id: PlaceId) => { callbacks.current.onUse(id) },
    onRest: (place: HeroPlace) => { callbacks.current.onRest(place) },
    onWalk: () => { callbacks.current.onCloseSpeech() },
    onConfirm: () => callbacks.current.onConfirm(),
    onNothingNear: () => { callbacks.current.onNothingNear() },
    onEscape: () => { callbacks.current.onEscape() },
    onTab: () => { callbacks.current.onTab() },
  }), [mode, lotBuildings])

  // 엔진은 광장이 떠 있는 동안 하나다. 자리와 배율은 처음 값만 넘기고, 그 뒤로는 엔진이 쥔다.
  useLayoutEffect(() => {
    const [f, s, w, sp, d] = [field.current, surface.current, walker.current, sprite.current, destination.current]
    if (f === null || s === null || w === null || sp === null || d === null) return
    const created = new PlazaEngine({ field: f, surface: s, walker: w, sprite: sp, destination: d }, { ...options, hero, zoom })
    engine.current = created
    const detach = link.attach(created)
    return () => { detach(); created.destroy(); engine.current = null }
  }, [])
  useEffect(() => { engine.current?.update({ ...options, hero, zoom }) }, [options, hero, zoom])
  useEffect(() => { engine.current?.setZoom(zoom) }, [zoom])
  useLayoutEffect(() => { engine.current?.camera(true) }, [height])

  const onClick = (event: MouseEvent<HTMLDivElement>): void => {
    const target = event.target as Element
    if (target.closest(`.${css.tools}, .${css.moves}, .${css.prompt}, .${css.balloon}`) !== null) return
    field.current?.focus({ preventScroll: true })
    const walkTo = target.closest<HTMLElement>('[data-walk]')?.dataset.walk
    if (walkTo !== undefined) engine.current?.walkTo(walkTo)
    else engine.current?.walkToPoint(event.clientX, event.clientY)
  }
  const zoomBy = (delta: number): void => {
    onZoom(Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, Math.round((zoom + delta) * 100) / 100)))
  }

  const fieldStyle = {
    height,
    '--moran-world-font': `'${WORLD_FONT_FAMILY}', sans-serif`,
  } as CSSProperties
  const speaker = speech === null ? undefined : RESIDENTS.find(resident => resident.id === speech.speaker)
  return (
    <div
      ref={(element) => { field.current = element; fieldRef?.(element) }}
      className={css.field}
      style={fieldStyle}
      role="region"
      tabIndex={0}
      aria-label={t('field.label')}
      data-world-field=""
      onClick={onClick}
    >
      <div ref={surface} className={css.surface} style={{ backgroundImage: `url("${squareUrl}")` }}>
        {SHIMMERS.map(({ left, top, delay, size }) => (
          <i key={`${left}:${top}`} className={css.shimmer} style={{ left, top, animationDelay: `${delay}s` }}>
            <PixelIcon name="spark" size={size} />
          </i>
        ))}
        <div className={css.layer}>
          <img className={css.estate} draggable={false} alt="" src={deskUrl} style={{ left: 280, top: 492, width: 69 }} />
          {shops.map(shop => (
            <img key={shop.id} className={css.estate} draggable={false} alt="" src={SHOP_IMAGES[shop.lot]} data-world-shop={shop.workspaceId}
              style={{ left: LOTS[shop.lot].x, top: LOTS[shop.lot].bottom, width: LOTS[shop.lot].width }} />
          ))}
          {buildings.map(building => (
            <img key={building.id} className={css.estate} draggable={false} alt="" src={building.image}
              style={{ left: LOTS[building.lot].x, top: LOTS[building.lot].bottom, width: LOTS[building.lot].width }} />
          ))}
          {buildings.some(building => building.quest === 'greenhouse') && (
            <img className={css.estate} draggable={false} alt="" src={peonyUrl} style={{ left: 1124, top: 782, width: 63 }} />
          )}
          {RESIDENTS.map((resident) => {
            const name = t(`resident.${resident.id}`)
            return (
              <button key={resident.id} type="button" className={css.person} data-person="" data-walk={resident.id}
                style={{ left: resident.stand.x, top: resident.stand.y }} aria-label={t('resident.talk', { name })}>
                {resident.id === 'cat' && <span className={css.talkMark}>{met ? t('cat.metMark') : t('cat.mark')}</span>}
                {resident.id === 'friend' && <span className={css.guestName} data-label="">{name}</span>}
                <span className={css.face} data-resident={resident.id}
                  data-speaking={resident.id === speech?.speaker || undefined} style={faceStyle(resident)} />
              </button>
            )
          })}
          <div ref={walker} className={`${css.person} ${css.walker}`} data-person="" data-world-hero="">
            <div className={css.name} data-label="" data-at-door={lotBuildings.some(item => item.id === nearest) || undefined}>{heroName}</div>
            <div ref={sprite} className={css.sprite} style={{ backgroundImage: `url("${teacherUrl}")` }} />
          </div>
        </div>
        <div className={css.layer}>
          {BUILDINGS.map((building) => {
            const plain = t(`place.${building.id}`)
            const name = building.id === 'exhibit' && exhibitCount > 0
              ? t('place.exhibitCount', { name: plain, count: String(exhibitCount) })
              : plain
            const [x, y, w, h] = building.door
            const working = building.id === 'bench' && benchRunning
            return (
              <span key={building.id}>
                <button type="button" className={css.interact} data-walk={building.id} tabIndex={-1}
                  style={{ left: x, top: y, width: w, height: h }} aria-label={t('place.enter', { name: plain })} />
                <button type="button" className={css.badge} data-walk={building.id} data-label="" data-working={working || undefined}
                  style={{ left: building.badge.x, top: building.badge.y }}>
                  <PixelIcon name={building.icon} size={18} /><span>{working ? t('badge.working') : name}</span>
                </button>
              </span>
            )
          })}
          {exhibitCount > 0 && (
            <button type="button" className={css.poster} data-walk="exhibit" data-world-poster="" aria-label={t('place.poster')}
              title={t('place.poster')}>
              <img src={easelUrl} alt="" draggable={false} />
            </button>
          )}
          {shops.map(shop => (
            <SiteBadge key={shop.id} id={shop.id} lot={shop.lot} label={shop.label} icon="folder" working={shop.running} t={t} />
          ))}
          {buildings.map(building => (
            <SiteBadge key={building.id} id={building.id} lot={building.lot} label={building.label()} icon={building.icon}
              working={false} t={t} />
          ))}
        </div>
        <div ref={destination} className={css.destination} />
      </div>
      <div className={css.tools}>
        <button type="button" className={css.tool} aria-label={t('zoom.out')} title={t('zoom.out')}
          onClick={() => { zoomBy(-ZOOM_STEP) }}><LineIcon name="minus" size={16} /></button>
        <button type="button" className={css.tool} aria-label={t('zoom.home')} title={t('zoom.home')}
          onClick={() => { onCloseSpeech(); engine.current?.home() }}><LineIcon name="locate" size={18} /></button>
        <button type="button" className={css.tool} aria-label={t('zoom.in')} title={t('zoom.in')}
          onClick={() => { zoomBy(ZOOM_STEP) }}><LineIcon name="plus" size={16} /></button>
      </div>
      <div className={css.moves}>
        <b>{t('moves.arrows')}</b> {t('moves.move')} <i /><b>{t('moves.shift')}</b> {t('moves.run')} <i /><b>{t('moves.space')}</b> {t('moves.talk')}
      </div>
      <div className={css.prompt}>
        {nearest !== '' && speech === null && (
          <button type="button" className={css.use} onClick={() => { engine.current?.useNearest() }}>
            <span>{promptText(t, nearest, buildings, shops)}</span><kbd>{t('moves.space')}</kbd>
          </button>
        )}
      </div>
      {speech !== null && (
        <div key={speech.seq} className={css.balloon} data-world-balloon="" aria-live="polite">
          {speaker !== undefined && (
            <span className={css.portrait}>
              {speech.scene && <img src={speech.scene} alt="" draggable={false} />}
              <span className={css.face} data-resident={speaker.id} style={faceStyle(speaker, 78)} />
            </span>
          )}
          <div className={css.speechBody}>
            <strong>{t(`resident.${speech.speaker}`)}</strong>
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
      )}
      <div className={css.float} role="status" hidden={notice === null}>{notice?.text}</div>
    </div>
  )
}
