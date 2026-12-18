/**
 * `main.above` 자리: 상단 전환 줄(작업 / 함께 보기 / 마을), 광장, 경계선. 대화·플러그인·마을 화면에서만 그린다.
 * 함께 보기는 남은 높이의 60%(또는 끌어 정한 높이)를 광장에 주고, 마을은 가운데 열을 광장이 다 쓴다.
 */
import { useLayoutEffect, useRef, useState } from 'react'
import type { PointerEvent, ReactNode } from 'react'
import type { WorldAboveProps } from './contract.ts'
import { LineIcon, type LineIconName, PixelIcon } from './icons.tsx'
import { PLUGINS_PANEL_ID, WORLD_PANEL_ID } from './panels.ts'
import { Plaza } from './Plaza.tsx'
import { STEPS } from './tutorial/course.ts'
import type { WorldView } from './state.ts'
import { questOf, type PlazaQuestActions } from './tutorial/quest.ts'
import css from './WorldAbove.module.css'

/** 전환 줄 높이(px). */
const TOP_HEIGHT = 54
/** 함께 보기 광장의 최소 높이(px). */
const SPLIT_MIN = 220
/** 함께 보기에서 아래 작업 화면에 남길 높이(px): 입력창과 보내기 단추가 가려지지 않게. 끌어서 키울 수 있는 끝이다. */
const WORK_RESERVE = 365
/**
 * 글이 오간 대화가 열려 있고 끌지 않았을 때 아래에 남길 높이(px): 대화 머리줄(약 90)과 입력창(약 170) 사이에 대화 기록이
 * 200px쯤 보이게 한다. 그만큼 남지 않는 낮은 창에서는 광장이 CHAT_MIN까지 줄어든다. 끌면 WORK_RESERVE까지 키울 수 있다.
 */
const CHAT_RESERVE = 520
/** 글이 오간 대화가 열려 있을 때 함께 보기 광장의 최소 높이(px). */
const CHAT_MIN = 150
/** 함께 보기 광장의 기본 비율. */
const SPLIT_RATIO = 0.6

const VIEWS: readonly { readonly id: WorldView; readonly icon: LineIconName }[] = [
  { id: 'work', icon: 'chat' },
  { id: 'split', icon: 'split' },
  { id: 'world', icon: 'village' },
]

/**
 * 함께 보기의 광장 높이(프리뷰 `adjustLayout`).
 * @param column - 가운데 열 높이.
 * @param wanted - 끌어 정한 높이. null이면 기본 높이.
 * @param chat - 글이 오간 대화가 아래에 열려 있다. 기본 높이는 대화 기록이 먼저 보이도록 더 낮게 묶고,
 *   끌어 정한 높이는 입력창과 보내기 단추가 남는 데까지 받는다.
 * @returns 광장 높이(px).
 */
export function splitFieldHeight(column: number, wanted: number | null, chat = false): number {
  const slot = wanted ?? Math.round((column - (TOP_HEIGHT - 2)) * SPLIT_RATIO)
  const reserve = chat && wanted === null ? CHAT_RESERVE : WORK_RESERVE
  return Math.max(chat ? CHAT_MIN : SPLIT_MIN, Math.min(slot, column - reserve))
}

/** `display: contents`가 아닌 가장 가까운 조상(가운데 열). */
function layoutParent(element: HTMLElement): HTMLElement | null {
  let parent = element.parentElement
  while (parent !== null && getComputedStyle(parent).display === 'contents') parent = parent.parentElement
  return parent
}

/**
 * 전환 줄과 광장.
 * @param props - 패널 선택, 마을 상태, 등록 건물, 동작과 문구.
 * @returns 위 자리 DOM. 다른 패널에서는 아무것도 그리지 않는다.
 */
export function WorldAbove(props: WorldAboveProps): ReactNode {
  const {
    t, usePanelInfo, useWorld, useBuildings, useTown, useSpeech, useNotice, useAccountName, useChatOpen, link,
    chooseView, setSplitSize, setZoom, saveHero, use, closeSpeech, confirm, nothingNear, escape, tab, openLibrary, openPlaces, openHelp,
    useTutorial, useLive, tutorial, walk,
  } = props
  const active = usePanelInfo(info => info.activePanelId)
  const stored = useWorld(state => state.view)
  const lastWork = useWorld(state => state.lastWorkView)
  const splitSize = useWorld(state => state.splitSize)
  const chatSplitSize = useWorld(state => state.chatSplitSize)
  const zoom = useWorld(state => state.zoom)
  const hero = useWorld(state => state.hero)
  const met = useWorld(state => state.quests.hello !== undefined)
  const buildings = useBuildings(list => list)
  const shops = useTown(town => town.shops)
  const benchRunning = useTown(town => town.benchRunning)
  const exhibitCount = useWorld(state => state.exhibits.length)
  const speech = useSpeech(open => open)
  const notice = useNotice(open => open)
  const accountName = useAccountName(name => name)
  const chatOpen = useChatOpen(open => open)
  const root = useRef<HTMLDivElement>(null)
  const fieldElement = useRef<HTMLDivElement | null>(null)
  const [column, setColumn] = useState(0)
  const [drag, setDrag] = useState<{ readonly pointer: number; readonly size: number } | null>(null)

  const progress = useTutorial(state => state)
  const live = useLive(now => now)
  // 튜토리얼을 하는 동안에는 전환 줄이 두 칸이다: 마을 탐험(마을 화면)과 나란히 실습(광장 없이 대화와 미리보기).
  const touring = progress.status === 'active'

  const shown = active === null || active === PLUGINS_PANEL_ID || active === WORLD_PANEL_ID
  const view: WorldView = active === WORLD_PANEL_ID ? 'world' : touring ? 'work' : stored === 'world' ? lastWork : stored

  useLayoutEffect(() => {
    const element = root.current
    const parent = element === null ? null : layoutParent(element)
    if (parent === null) return
    const measure = (): void => { setColumn(parent.clientHeight) }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(parent)
    return () => { observer.disconnect() }
  }, [shown])

  if (!shown) return null
  // 대화가 열린 화면과 빈 새 대화 화면은 끈 높이를 따로 기억한다(빈 화면에서 키운 광장이 대화 기록을 덮지 않게).
  const chat = active === null && chatOpen
  const fieldHeight = view === 'world'
    ? Math.max(0, column - TOP_HEIGHT)
    : splitFieldHeight(column, drag?.size ?? (chat ? chatSplitSize : splitSize), chat)

  // 길 안내는 마을 화면에서만 그린다(함께 보기의 낮은 광장에는 올리지 않는다).
  const quest = view === 'world' ? questOf(t, progress, live, buildings) : null
  const questActions: PlazaQuestActions = {
    meLabel: t('tutorial.me'),
    infoLabel: t('tutorial.info.open'),
    edgeLabel: t('tutorial.edge', { place: quest?.place ?? '' }),
    foldLabel: t('tutorial.talk.fold'),
    unfoldLabel: t('tutorial.talk.unfold'),
    laterLabel: t('tutorial.welcome.later'),
    onInfo: () => { tutorial.openDialog('journey') },
    onGo: tutorial.goToSite,
    onAction: () => {
      const action = quest?.talk.action
      if (action === 'start') tutorial.start()
      else if (action === 'go') tutorial.goToSite()
      else if (action === 'enter') tutorial.enterStudio()
      else if (action === 'result') tutorial.openDialog('end')
    },
    onLater: tutorial.skip,
    onFold: tutorial.foldTalk,
  }
  const jump = view === 'work'
    ? { icon: <PixelIcon name="book" size={19} />, text: t('quick.library'), label: t('quick.library'), open: openLibrary }
    : { icon: <LineIcon name="map" />, text: t('top.square'), label: t('top.places'), open: openPlaces }

  const onChoose = (next: WorldView): void => {
    chooseView(next)
    if (next !== 'work') requestAnimationFrame(() => { fieldElement.current?.focus({ preventScroll: true }) })
  }
  const onSeparatorDown = (event: PointerEvent<HTMLDivElement>): void => {
    event.currentTarget.setPointerCapture(event.pointerId)
    setDrag({ pointer: event.pointerId, size: fieldHeight })
  }
  const onSeparatorMove = (event: PointerEvent<HTMLDivElement>): void => {
    if (drag === null || drag.pointer !== event.pointerId) return
    const top = fieldElement.current?.getBoundingClientRect().top ?? 0
    setDrag({ pointer: drag.pointer, size: splitFieldHeight(column, Math.round(event.clientY - top), chat) })
  }
  const onSeparatorUp = (event: PointerEvent<HTMLDivElement>): void => {
    if (drag === null || drag.pointer !== event.pointerId) return
    setSplitSize(drag.size, chat)
    setDrag(null)
  }

  return (
    <div ref={root} className={css.above} data-world-view={view}
      style={view === 'world' ? { height: column } : undefined}>
      <div className={css.top}>
        <div className={css.barLeft}>
          <button type="button" className={`${css.button} ${css.jump}`} aria-label={jump.label} title={jump.label}
            onClick={jump.open}>
            {jump.icon}<span>{jump.text}</span><LineIcon name="down" size={14} />
          </button>
        </div>
        {touring
          ? (
            <div className={css.modes} role="group" aria-label={t('tutorial.modes')} data-tutorial-modes="">
              <button type="button" className={`${css.button} ${css.mode}`} aria-pressed={view === 'world'}
                onClick={() => { tutorial.setMode('town') }}>
                <LineIcon name="village" size={16} /><span>{t('tutorial.mode.town')}</span>
              </button>
              <button type="button" className={`${css.button} ${css.mode}`} aria-pressed={view !== 'world'}
                onClick={() => { tutorial.setMode('studio') }}>
                <LineIcon name="split" size={16} /><span>{t('tutorial.mode.studio')}</span>
              </button>
            </div>
          )
          : (
            <div className={css.modes} role="group" aria-label={t('top.views')}>
              {VIEWS.map(({ id, icon }) => (
                <button key={id} type="button" className={`${css.button} ${css.mode}`} aria-pressed={view === id}
                  onClick={() => { onChoose(id) }}>
                  <LineIcon name={icon} size={16} /><span>{t(`view.${id}`)}</span>
                </button>
              ))}
            </div>
          )}
        <div className={css.barRight}>
          {touring && (
            <button type="button" className={`${css.button} ${css.jump}`} title={t('tutorial.journey.label', { total: STEPS.length })}
              aria-label={t('tutorial.journey.label', { total: STEPS.length })} onClick={() => { tutorial.openDialog('journey') }}>
              <LineIcon name="list" size={17} /><span>{t('tutorial.journey')}</span>
            </button>
          )}
          <button type="button" className={`${css.button} ${css.single}`} aria-label={t('top.help')} title={t('top.help')}
            onClick={openHelp}>
            <LineIcon name="hint" size={18} />
          </button>
        </div>
      </div>
      {view !== 'work' && column > 0 && (
        <Plaza
          t={t}
          mode={view === 'world' ? 'world' : 'split'}
          height={fieldHeight}
          hero={hero}
          zoom={zoom}
          heroName={accountName === null ? t('hero.anonymous') : t('hero.teacher', { name: accountName })}
          met={met}
          buildings={buildings}
          shops={shops}
          benchRunning={benchRunning}
          exhibitCount={exhibitCount}
          speech={speech}
          notice={notice}
          link={link}
          onUse={use}
          onRest={saveHero}
          onZoom={setZoom}
          onCloseSpeech={closeSpeech}
          onConfirm={confirm}
          onNothingNear={nothingNear}
          onEscape={escape}
          onTab={tab}
          fieldRef={(element) => { fieldElement.current = element }}
          quest={quest}
          questActions={questActions}
          onWalk={walk}
        />
      )}
      {view === 'split' && (
        <div className={css.separator} data-world-separator="" role="separator" aria-orientation="horizontal" aria-label={t('separator')}
          data-dragging={drag === null ? undefined : ''}
          onPointerDown={onSeparatorDown} onPointerMove={onSeparatorMove} onPointerUp={onSeparatorUp}
          onPointerCancel={() => { setDrag(null) }}
          onDoubleClick={() => { setSplitSize(null, chat) }} />
      )}
    </div>
  )
}

/** 마을 화면의 빈 `main` 패널: 광장이 위 자리에서 가운데 열을 다 쓰므로 그릴 것이 없다. */
export function WorldPanel(): ReactNode {
  return null
}
