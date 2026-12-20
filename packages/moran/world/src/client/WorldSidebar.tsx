import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import type { ObservableSnapshot } from '@deepseek-ai/dsh-client-store'
import { Switch } from '@deepseek-ai/dsh-client-ui-primitives'
import type { HocShare, InjectFace, PropsLocale, PropsRuntime, SlotMap } from '@deepseek-ai/dsh-client-ui-slots'
import type {} from '@deepseek-ai/dsh-client-ui-settings/client'
import type { ExploreGuideInjected, WorldGuideInjected } from './contract.ts'
import { ExploreGuide } from './ExploreGuide.tsx'
import { Guide } from './Guide.tsx'
import { LineIcon, PixelIcon } from './icons.tsx'
import type { WorldState, WorldView } from './state.ts'
import type { TutorialActions } from './tutorial/contract.ts'
import { CHAPTERS, chapterCleared } from './tutorial/course.ts'
import { TutorialGuide } from './tutorial/TutorialGuide.tsx'
import css from './WorldSidebar.module.css'

type SidebarInjected = WorldGuideInjected & ExploreGuideInjected
  & Pick<TutorialActions, 'start' | 'openChapter' | 'openDialog'>
  & { chooseView: (view: WorldView) => void }
type GuideProps = InjectFace<SidebarInjected> & PropsLocale<'moran-world'>
type FrameProps = GuideProps & PropsRuntime<'sidebar.frame'> & HocShare<SlotMap['sidebar.frame']>
type Section = 'world' | 'tutorial'

/** 입문 중에는 기존 순서대로 탐험, 실습, 빠른 이동을 작업 폴더 아래에 둔다. */
export function OnboardingGuides(props: GuideProps & PropsRuntime<'sidebar.extra'>): ReactNode {
  const finished = props.useTutorial(state => state.status === 'finished')
  const hidden = props.useWorld(state => state.tutorialOff)
  if (finished || hidden) return null
  return <><ExploreGuide {...props} /><TutorialGuide {...props} /><Guide {...props} /></>
}

/** 복습할 장의 요약은 진행 상태나 실습 대화를 바꾸지 않고 읽을 수 있다. */
function Review({ t, useTutorial, openDialog }: GuideProps) {
  const [reading, setReading] = useState<number | null>(null)
  const done = useTutorial(state => state.done)
  const cleared = CHAPTERS.map((_, i) => chapterCleared(i, done))
  const count = cleared.filter(Boolean).length
  return (
    <section data-tutorial-guide="finished" className={css.review}>
      <button type="button" className={css.journey} onClick={() => { openDialog('journey') }} aria-label={t('tutorial.guide.review')}>
        {t('tutorial.guide.title')}<span>{t('tutorial.guide.count', { n: count, total: CHAPTERS.length })}</span>
        <LineIcon name="right" size={13} />
      </button>
      <div className={css.meter}>{CHAPTERS.map((chapter, i) => <i key={chapter.id} data-done={cleared[i]} />)}</div>
      {CHAPTERS.map((chapter, i) => (
        <div key={chapter.id}>
          <button type="button" className={css.chapter} aria-expanded={reading === i}
            onClick={() => { setReading(reading === i ? null : i) }}>
            <PixelIcon name={chapter.icon} size={16} />
            <span>{t(`tutorial.chapter.${chapter.id}.sidebar`)}</span>
            {cleared[i] && <LineIcon name="check" size={14} />}
          </button>
          {reading === i && <p>{t(cleared[i] ? `tutorial.chapter.${chapter.id}.summary` : `tutorial.chapter.${chapter.id}.skill`)}</p>}
        </div>
      ))}
    </section>
  )
}

function WorkDock(props: FrameProps) {
  const { t, useWorld } = props
  const tutorialOff = useWorld(state => state.tutorialOff)
  const [open, setOpen] = useState<Section | null>(null)
  const opener = useRef<HTMLButtonElement | null>(null)
  const dock = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (open === null) return
    const dismiss = (event: PointerEvent): void => {
      if (event.target instanceof Node && !dock.current?.contains(event.target)) setOpen(null)
    }
    document.addEventListener('pointerdown', dismiss)
    return () => { document.removeEventListener('pointerdown', dismiss) }
  }, [open])
  const id = useId()
  const close = (): void => { setOpen(null); opener.current?.focus() }
  const button = (section: Section) => (
    <button type="button" aria-expanded={open === section} aria-controls={open === section ? id : undefined}
      onClick={(event) => {
        opener.current = event.currentTarget
        setOpen(open === section ? null : section)
      }}>
      <LineIcon name={section === 'world' ? 'village' : 'book'} size={15} />
      <span>{t(`tutorial.sidebar.${section}`)}</span>
      <LineIcon name="down" size={13} />
    </button>
  )
  return (
    <div ref={dock} className={css.dock} onKeyDown={(event) => {
      if (open !== null && event.key === 'Escape') { event.stopPropagation(); close() }
    }}>
      <div className={css.buttons}>
        {button('world')}
        {!tutorialOff && <><i />{button('tutorial')}</>}
      </div>
      {open !== null && (
        <section className={css.sheet} id={id} aria-label={t(`tutorial.sidebar.${open}`)}>
          <header>
            {t(`tutorial.sidebar.${open}`)}
            <button type="button" onClick={close} aria-label={t('dialog.close')}><LineIcon name="down" size={16} /></button>
          </header>
          <div className={css.contents}>
            {open === 'world' ? <><ExploreGuide {...props} /><Guide {...props} /></> : <Review {...props} />}
          </div>
        </section>
      )}
    </div>
  )
}

/** 입문이 끝나면 작업 폴더 전체와 마을 안내를 전환한다. 하단 둘러보기는 작업 화면을 바꾸지 않는다. */
export function WorldSidebar(props: FrameProps): ReactNode {
  const { t, children, chooseView, useWorld, useTutorial, openDialog } = props
  const finished = useTutorial(state => state.status === 'finished')
  const tutorialOff = useWorld(state => state.tutorialOff)
  const village = useWorld(state => state.view === 'world')
  const workView = useWorld(state => state.view === 'world' ? state.lastWorkView : state.view)
  if (!finished && !tutorialOff) return children
  return (
    <div className={css.frame} data-world-sidebar={village ? 'world' : 'work'}>
      <div className={css.tabs} role="group" aria-label={t('top.views')}>
        <button type="button" aria-pressed={!village} onClick={() => { chooseView(workView) }}>
          <LineIcon name="folder" size={15} />{t('view.work')}
        </button>
        <button type="button" aria-pressed={village} onClick={() => { chooseView('world') }}>
          <LineIcon name="village" size={15} />{t('view.world')}
        </button>
      </div>
      {village ? (
        <div className={css.contents}>
          {!tutorialOff && <button type="button" className={css.replay} onClick={() => { openDialog('journey') }}>
            <LineIcon name="book" size={16} /><span>{t('tutorial.guide.review')}</span><LineIcon name="right" size={13} />
          </button>}
          <ExploreGuide {...props} />
          <Guide {...props} />
        </div>
      ) : <>{children}<WorkDock key={String(tutorialOff)} {...props} /></>}
    </div>
  )
}

type SettingsInjected = {
  hooks: { world: ObservableSnapshot<WorldState> }
  setVillage: (on: boolean) => void
  setTutorial: (on: boolean) => void
}

/** 일반 설정은 마을을 꺼도 남는다. 하위 스위치는 마을을 다시 켤 때까지 비활성화한다. */
export function WorldSettings({ t, useWorld, setVillage, setTutorial }:
  PropsRuntime<'settings.general.item'> & PropsLocale<'moran-world'> & InjectFace<SettingsInjected>) {
  const world = useWorld(state => !state.off)
  const tutorial = useWorld(state => !state.tutorialOff)
  return <>
    <div className={css.setting}>
      <div>{t('tutorial.sidebar.world')}<p>{t('tutorial.sidebar.worldHint')}</p></div>
      <Switch checked={world} label={t('tutorial.sidebar.world')} onChange={setVillage} />
    </div>
    <div className={css.setting}>
      <div>{t('tutorial.sidebar.tutorial')}<p>{t(world ? 'tutorial.sidebar.tutorialHint' : 'tutorial.sidebar.disabled')}</p></div>
      <Switch checked={world && tutorial} disabled={!world} label={t('tutorial.sidebar.tutorial')} onChange={setTutorial} />
    </div>
  </>
}
