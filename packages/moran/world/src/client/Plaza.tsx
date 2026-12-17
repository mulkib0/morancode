/**
 * 분수 광장 화면. React는 지도·간판·주민·공방·캐릭터·말풍선·도구의 DOM을 깔고 {@link PlazaEngine}을 붙인다. 걷기와
 * 카메라는 엔진이 DOM을 직접 고치고, React 상태는 가까운 대상이 바뀔 때만 바뀐다.
 */
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { CSSProperties, MouseEvent, ReactNode } from 'react'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots'
import { PlazaEngine, type PlazaFrame, type PlazaMode } from './engine/engine.ts'
import { BUILDINGS, CHARACTER_SCALE, LAKE_SPOTS, LOTS, MAP_HEIGHT, MAP_WIDTH, RESIDENTS, type PlaceId, type Resident, type SiteId } from './engine/map.ts'
import { WORLD_FONT_FAMILY } from './font-family.ts'
import { LineIcon, PixelIcon } from './icons.tsx'
import type { PlazaLink } from './link.ts'
import type { WorldBuilding, WorldNotice, WorldSpeech } from './service.ts'
import type { HeroPlace } from './state.ts'
import { ZOOM_MAX, ZOOM_MIN } from './state.ts'
import type { TownShop } from './town.ts'
import type { PlazaQuest, PlazaQuestActions } from './tutorial/quest.ts'
import { QuestHud, QuestMe, QuestPin, QuestRoute, type QuestEngine } from './tutorial/TownGuide.tsx'
import bardUrl from './assets/bard-lute.webp'
import easelUrl from './assets/easel.webp'
import facesUrl from './assets/friends.webp'
import momoUrl from './assets/momo-wave.webp'
import otterUrl from './assets/guide-otter.webp'
import binderyUrl from './assets/shop-bindery.webp'
import observatoryUrl from './assets/shop-observatory.webp'
import shopUrl from './assets/shop.webp'
import squareUrl from './assets/square.webp'
import teacherUrl from './assets/teacher.webp'
import css from './Plaza.module.css'
import questCss from './tutorial/TownGuide.module.css'

type Translate = PropsLocale<'moran-world'>['t']

/** 확대 단추 한 번의 배율 변화. */
const ZOOM_STEP = 0.16

/** 폴더 이름과 관계없이 같은 자리에 같은 외관을 쓴다. */
const SHOP_IMAGES = { 'shop-1': shopUrl, 'shop-2': binderyUrl, 'shop-3': observatoryUrl }

/** 분수 물줄기를 따라 반짝임을 배치한다. */
const SHIMMERS = Array.from({ length: 20 }, (_, i) => ({
  left: 720 + Math.sin(i * 2.38) * (i % 2 ? 23 : 13),
  top: 288 + Math.cos(i * 2.38) * 10 - (i % 2 ? 0 : 12),
  delay: -(i * 0.37),
  size: 4 + (i % 4),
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
  /** 튜토리얼의 길 안내(금빛 길, 목적지 간판과 핀, 현재 위치, 모모의 안내창). 없으면 평소 광장이다. */
  readonly quest?: PlazaQuest | null
  /** 길 안내의 문구와 동작. `quest`와 함께 준다. */
  readonly questActions?: PlazaQuestActions
  /** 걷기 시작했을 때: 대상에게 걸어가면 그 id, 바닥이나 방향키면 빈 문자열. */
  readonly onWalk?: (toward: PlaceId | '') => void
}

/**
 * 프롬프트 문구: 주민이면 ‘○○ · 대화’, 모모는 ‘모모와 대화’, 건물은 ‘○○ 열기’.
 * @returns 표시할 문구.
 */
function promptText(t: Translate, id: PlaceId, buildings: readonly WorldBuilding[], shops: readonly TownShop[]): string {
  if (id === 'dock') return t('lake.launch')
  if (id === 'fountain') return t('lake.festival')
  if (id === 'closed-greenhouse') return t('greenhouse.onLabel')
  if (id === 'cat') return t('prompt.cat')
  if (RESIDENTS.some(resident => resident.id === id)) return t('prompt.talk', { name: t(`resident.${id}` as 'resident.cat') })
  const name = buildings.find(item => item.id === id)?.label()
    ?? shops.find(item => item.id === id)?.label
    ?? t(`place.${id}` as 'place.school')
  return t('prompt.open', { name })
}

function speechLocation(t: Translate, nearest: PlaceId | '', buildings: readonly WorldBuilding[]): string | undefined {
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
function SiteBadge({ id, lot, label, icon, working, t, quest }: {
  id: string
  lot: SiteId
  label: string
  icon: WorldBuilding['icon']
  working: boolean
  t: Translate
  /** 튜토리얼의 목적지인지: 가는 중이면 금색 간판과 핀, 도착했으면 초록빛 간판. */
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
        {lot !== 'east-lawn' && <PixelIcon name={icon} size={16} />}<span>{working ? t('badge.working') : label}</span>
        {quest === 'go' && <QuestPin />}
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
    onUse, onRest, onZoom, onCloseSpeech, onConfirm, onNothingNear, onEscape, onTab, fieldRef, questActions, onWalk,
  } = props
  const quest = questActions === undefined ? null : props.quest ?? null
  const [festival, setFestival] = useState(false)
  const [lantern, setLantern] = useState(0)
  const handleUse = (id: PlaceId): void => {
    if (id === 'fountain') setFestival(value => !value)
    else if (id === 'dock') setLantern(value => value + 1)
    else onUse(id)
  }
  const field = useRef<HTMLDivElement | null>(null)
  const surface = useRef<HTMLDivElement>(null)
  const walker = useRef<HTMLDivElement>(null)
  const sprite = useRef<HTMLDivElement>(null)
  const destination = useRef<HTMLDivElement>(null)
  const engine = useRef<PlazaEngine | null>(null)
  const [nearest, setNearest] = useState<PlaceId | ''>('')
  const callbacks = useRef({ onUse: handleUse, onRest, onCloseSpeech, onConfirm, onNothingNear, onEscape, onTab, onWalk })
  callbacks.current = { onUse: handleUse, onRest, onCloseSpeech, onConfirm, onNothingNear, onEscape, onTab, onWalk }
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
    ...shops.map(({ id, lot }) => ({ id, lot })),
    ...(buildings.length === 0
      ? [{ id: 'closed-greenhouse', lot: 'east-lawn' as const }]
      : buildings.map(({ id, lot }) => ({ id, lot }))),
  ], [shops, buildings])
  const options = useMemo(() => ({
    mode,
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
  }), [mode, lotBuildings])

  // 엔진은 광장이 떠 있는 동안 하나다. 자리와 배율은 처음 값만 넘기고, 그 뒤로는 엔진이 쥔다.
  useLayoutEffect(() => {
    const [f, s, w, sp, d] = [field.current, surface.current, walker.current, sprite.current, destination.current]
    if (f === null || s === null || w === null || sp === null || d === null) return
    const created = new PlazaEngine({ field: f, surface: s, walker: w, sprite: sp, destination: d }, { ...options, hero, zoom })
    engine.current = created
    // 엔진이 만들어지며 낸 첫 배치 알림 때는 길 안내 조각이 엔진에 길을 물을 수 없었다. 붙은 뒤 한 번 더 알린다.
    created.camera(true)
    const detach = link.attach(created)
    return () => { detach(); created.destroy(); engine.current = null }
  }, [])
  useEffect(() => { engine.current?.update({ ...options, hero, zoom }) }, [options, hero, zoom])
  useEffect(() => { engine.current?.setZoom(zoom) }, [zoom])
  useLayoutEffect(() => { engine.current?.camera(true) }, [height])

  const onClick = (event: MouseEvent<HTMLDivElement>): void => {
    const target = event.target as Element
    if (target.closest(`.${css.tools}, .${css.moves}, .${css.prompt}, .${css.balloon}, [data-quest-ui]`) !== null) return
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
    '--lake-scene': `url("${squareUrl}")`,
    '--moran-world-font': `'${WORLD_FONT_FAMILY}', sans-serif`,
  } as CSSProperties
  const speaker = speech === null ? undefined : RESIDENTS.find(resident => resident.id === speech.speaker)
  const momo = RESIDENTS.find(resident => resident.id === 'cat')
  /** 목적지 간판의 표시: 가는 중(`go`), 도착(`arrived`), 목적지가 아니면 undefined. */
  const questMark = (id: string): 'go' | 'arrived' | undefined =>
    quest?.target?.id !== id ? undefined : quest.arrived ? 'arrived' : 'go'
  // 주민의 말풍선이 열려 있으면 그것을 먼저 보이고, 닫히면 모모의 길 안내가 돌아온다.
  const questTalk = quest !== null && speech === null ? quest.talk : null
  const speechPlace = speech === null ? undefined : speechLocation(t, nearest, buildings)
  return (
    <div
      ref={(element) => { field.current = element; fieldRef?.(element) }}
      className={quest?.target ? `${css.field} ${questCss.quest}` : css.field}
      style={fieldStyle}
      role="region"
      tabIndex={0}
      aria-label={t('field.label')}
      data-world-field=""
      onClick={onClick}
    >
      <div ref={surface} className={css.surface} style={{ width: MAP_WIDTH, height: MAP_HEIGHT }}>
        {festival && <div className={css.festival} aria-hidden="true">
          {Array.from({ length: 15 }, (_, i) => (
            <i key={i} className={css.lantern} style={{ left: 40 + (i * 257) % 1360, animationDelay: `-${i * 1.7}s` }} />
          ))}
        </div>}
        {lantern > 0 && <i key={lantern} className={css.release} aria-hidden="true" />}
        {SHIMMERS.map(({ left, top, delay, size }) => (
          <i key={`${left}:${top}`} className={css.shimmer} style={{ left, top, animationDelay: `${delay}s` }}>
            <PixelIcon name="spark" size={size} />
          </i>
        ))}
        {quest?.target && <QuestRoute target={quest.target} arrived={quest.arrived} engine={questEngine} />}
        <div className={css.layer}>
          {shops.map(shop => (
            <img key={shop.id} className={css.estate} draggable={false} alt="" src={SHOP_IMAGES[shop.lot]} data-world-shop={shop.workspaceId}
              style={{ left: LOTS[shop.lot].x, top: LOTS[shop.lot].bottom, width: LOTS[shop.lot].width }} />
          ))}
          {buildings.filter(building => building.quest !== 'greenhouse').map(building => (
            <img key={building.id} className={css.estate} draggable={false} alt="" src={building.image}
              style={{ left: LOTS[building.lot].x, top: LOTS[building.lot].bottom, width: LOTS[building.lot].width }} />
          ))}
          {RESIDENTS.map((resident) => {
            const name = t(`resident.${resident.id}`)
            return (
              <button key={resident.id} type="button" className={css.person} data-person="" data-walk={resident.id}
                style={{ left: resident.stand.x, top: resident.stand.y }} aria-label={t('resident.talk', { name })}>
                {resident.id === 'cat' && <span className={css.talkMark}>{met ? t('cat.metMark') : t('cat.mark')}</span>}
                <span className={css.face} data-resident={resident.id}
                  data-speaking={resident.id === speech?.speaker || undefined} style={faceStyle(resident)} />
              </button>
            )
          })}
          <div ref={walker} className={`${css.person} ${css.walker}`} data-person="" data-world-hero="" role="img" aria-label={heroName}>
            <div ref={sprite} className={css.sprite} style={{ backgroundImage: `url("${teacherUrl}")`, width: 104 * CHARACTER_SCALE, height: 104 * CHARACTER_SCALE }} />
            {quest?.target && questActions && <QuestMe label={questActions.meLabel} />}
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
                  data-quest-target={questMark(building.id)} style={{ left: building.badge.x, top: building.badge.y }}>
                  <span>{working ? t('badge.working') : name}</span>
                  {questMark(building.id) === 'go' && <QuestPin />}
                </button>
              </span>
            )
          })}
          {LAKE_SPOTS.map(({ id, door: [x, y, width, height] }) => (
            <button key={id} type="button" className={css.interact} data-walk={id}
              aria-pressed={id === 'fountain' ? festival : undefined}
              aria-label={id === 'dock' ? t('lake.launch') : t('lake.festival')}
              style={{ left: x, top: y, width, height }} />
          ))}
          {buildings.length === 0 && (
            <SiteBadge id="closed-greenhouse" lot="east-lawn" label={t('greenhouse.name')} icon="leaf" working={false} t={t}
              quest={questMark('closed-greenhouse')} />
          )}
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
              working={false} t={t} quest={questMark(building.id)} />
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
        {nearest !== '' && speech === null && (questTalk === null || questTalk.folded) && (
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
          <div className={css.speechBubble}>
            <div className={css.speechBody}>
              <div className={css.speechHeading}>
                <strong>{t(`resident.${speech.speaker}`)}</strong>
                {speechPlace && <span><LineIcon name="check" size={17} />{speechPlace}</span>}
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
