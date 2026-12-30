/**
 * 마을 탐험의 길 안내 조각. 지도 판 위에는 금빛 길·목적지 빛·도착 고리·내 표시를, 광장 틀 위에는 왼쪽 위 현재 위치 표시와
 * 화면 밖 목적지를 가리키는 가장자리 안내를 그린다. 금빛 길은 이동 엔진의 길 찾기 결과를 그대로 따르고, 캐릭터가 다른 칸으로
 * 옮길 때마다 지금 자리에서 다시 잇는다.
 */
import { useLayoutEffect, useRef, useState } from 'react'
import type { CSSProperties, ReactNode } from 'react'
import type { PlazaFrame } from '../engine/engine.ts'
import { MAP_HEIGHT, SHORE_WIDTH, type PlaceId } from '../engine/map.ts'
import { LineIcon, PixelIcon } from '../icons.tsx'
import type { PlazaQuest, QuestTarget } from './quest.ts'
import { edgeHint, routeShape, type EdgeHint, type RoutePoint, type RouteShape } from './route.ts'
import css from './TownGuide.module.css'

/** 광장이 길 안내 조각에 빌려주는 엔진 고리. */
export interface QuestEngine {
  /** 카메라가 옮겨질 때마다 부른다. 돌려준 함수로 끊는다. */
  readonly subscribe: (listener: (frame: PlazaFrame) => void) => () => void
  /** 지금 배치를 한 번 더 알리게 한다(조각이 뒤늦게 붙었을 때). */
  readonly refresh: () => void
  /** 지금 자리에서 대상까지 걸어갈 길. 엔진이 아직 붙지 않았으면 null. */
  readonly pathTo: (id: PlaceId) => readonly RoutePoint[] | null
}

const NO_ROUTE: RouteShape = { d: '', arrows: [] }

/** 금빛 길을 다시 잇는 칸 크기(지도 px). */
const ROUTE_CELL = 40

/** 문 앞이라 길을 걷어내는 거리(지도 px). */
const ROUTE_END = 43

/**
 * 지도 판 위의 길 안내: 목적지 둘레를 밝히는 빛, 금빛 길과 진행 방향 화살표, 문 앞 도착 고리.
 * @param props - 목적지, 도착했는지, 엔진 고리.
 * @returns 지도 좌표로 놓이는 조각들.
 */
export function QuestRoute({ target, arrived, engine }: {
  readonly target: QuestTarget
  readonly arrived: boolean
  readonly engine: QuestEngine
}): ReactNode {
  const [shape, setShape] = useState<RouteShape>(NO_ROUTE)
  const cell = useRef('')
  const { id, spot } = target
  useLayoutEffect(() => {
    cell.current = ''
    const off = engine.subscribe(({ hero }) => {
      const key = `${Math.round(hero.x / ROUTE_CELL)},${Math.round(hero.y / ROUTE_CELL)}`
      if (key === cell.current) return
      const near = Math.hypot(hero.x - spot.x, hero.y - spot.y) < ROUTE_END
      const path = near ? [] : engine.pathTo(id)
      // 엔진이 붙는 중에 온 첫 알림에서는 길을 물을 수 없다. 다음 알림에서 다시 잇는다.
      if (path === null) return
      cell.current = key
      const next = near ? NO_ROUTE : routeShape(hero, path)
      setShape(before => (before.d === next.d ? before : next))
    })
    engine.refresh()
    return off
  }, [engine, id, spot.x, spot.y])
  const [x, y, width, height] = target.door
  const shown = arrived ? NO_ROUTE : shape
  return (
    <>
      <div className={css.shade} style={{ '--x': `${x}px`, '--y': `${y}px` } as CSSProperties} />
      {!arrived && (
        <button type="button" className={css.doorLight} data-walk={id} tabIndex={-1} aria-hidden="true"
          style={{ left: x, top: y, width: width + 28, height: height + 26 }} />
      )}
      <svg className={css.path} viewBox={`0 0 ${SHORE_WIDTH} ${MAP_HEIGHT}`} width={SHORE_WIDTH} height={MAP_HEIGHT}
        aria-hidden="true" data-quest-route={shown.d === '' ? undefined : ''}>
        {shown.d !== '' && (
          <>
            <path className={css.roadShade} d={shown.d} />
            <path className={css.roadGold} d={shown.d} />
            <path className={css.roadLight} d={shown.d} />
          </>
        )}
        {shown.arrows.map(arrow => (
          <path key={`${arrow.x}:${arrow.y}`} className={css.chevron} d="M-5 -6L2 0 -5 6"
            transform={`translate(${arrow.x} ${arrow.y}) rotate(${arrow.angle})`} />
        ))}
      </svg>
      {!arrived && (
        <button type="button" className={css.landing} data-walk={id} tabIndex={-1} aria-hidden="true"
          style={{ left: spot.x, top: spot.y }} />
      )}
    </>
  )
}

/**
 * 캐릭터 발밑의 ‘나’ 이름표(청록색 원은 CSS가 그림자 자리에 그린다).
 * @param props - 이름표 글.
 * @returns 캐릭터 틀 안에 놓이는 이름표.
 */
export function QuestMe({ label }: { readonly label: string }): ReactNode {
  return <span className={css.me} aria-hidden="true">{label}</span>
}

/**
 * 목적지 간판 위에 떠 있는 금색 위치 핀.
 * @returns 장식 SVG.
 */
export function QuestPin(): ReactNode {
  return (
    <i className={css.pin} aria-hidden="true">
      <svg width="52" height="64" viewBox="0 0 52 64" fill="none">
        <path d="M26 60C19 50 4 39 4 25a22 22 0 1 1 44 0C48 39 33 50 26 60Z" fill="#ffac24" stroke="#40211c" strokeWidth="5" />
        <path d="M26 56C20 47 7 36 7 25a19 19 0 1 1 38 0C45 36 32 47 26 56Z" fill="#ffcf48" stroke="#fff4ac" strokeWidth="3" />
        <circle cx="26" cy="25" r="13" fill="#8f400e" />
        <path d="M23 15h6v11h-6zm0 14h6v6h-6z" fill="#fffad4" />
      </svg>
    </i>
  )
}

/**
 * 광장 틀 위의 길 안내: 왼쪽 위 현재 위치 표시(누르면 전체 여정)와, 목적지 간판이 화면 밖일 때 가장자리에 뜨는 안내.
 * @param props - 길 안내 한 벌, 엔진 고리, 동작과 문구.
 * @returns 틀 좌표로 놓이는 조각들.
 */
export function QuestHud({ quest, engine, infoLabel, edgeLabel, onInfo, onGo }: {
  readonly quest: PlazaQuest
  readonly engine: QuestEngine
  /** 현재 위치 표시의 설명(‘전체 걸음 보기’). */
  readonly infoLabel: string
  /** 가장자리 안내의 설명(‘작업 공방 쪽으로 가기’). */
  readonly edgeLabel: string
  readonly onInfo: () => void
  readonly onGo: () => void
}): ReactNode {
  const [edge, setEdge] = useState<EdgeHint | null>(null)
  const badge = quest.target?.badge
  const [badgeX, badgeY] = [badge?.x, badge?.y]
  useLayoutEffect(() => {
    if (badgeX === undefined || badgeY === undefined) { setEdge(null); return }
    const off = engine.subscribe((frame) => {
      if (frame.layer !== 'shore') {
        const next: EdgeHint = { left: false, top: Math.max(72, Math.round(frame.height * 0.5)), angle: 0 }
        setEdge(before => (
          before !== null && before.left === next.left && before.top === next.top && before.angle === next.angle ? before : next
        ))
        return
      }
      const next = edgeHint(
        { x: frame.camX + badgeX * frame.scale, y: frame.camY + badgeY * (frame.scaleY ?? frame.scale) },
        { width: frame.width, height: frame.height },
      )
      setEdge(before => (before?.left === next?.left && before?.top === next?.top && before?.angle === next?.angle ? before : next))
    })
    engine.refresh()
    return off
  }, [engine, badgeX, badgeY])
  const { info } = quest
  return (
    <>
      {info !== null && (
        <button type="button" className={css.info} data-quest-ui="" title={infoLabel} onClick={onInfo}>
          <PixelIcon name={info.icon} size={24} />
          <span className={css.infoText}>
            <span>{info.chapter}</span>
            <strong>{info.step}</strong>
            <span className={css.infoGoal}>{info.goal}</span>
          </span>
          <LineIcon name="right" size={15} />
        </button>
      )}
      {edge !== null && !quest.arrived && quest.talk.action !== 'result' && (
        <button type="button" className={css.edge} data-quest-ui="" data-left={edge.left || undefined}
          style={{ top: edge.top }} aria-label={edgeLabel} title={edgeLabel} onClick={onGo}>
          <span>{quest.place}</span>
          <span className={css.edgeArrow} style={{ rotate: `${edge.angle}deg` }}><LineIcon name="right" size={18} /></span>
        </button>
      )}
    </>
  )
}
