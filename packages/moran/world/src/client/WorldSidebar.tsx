import type { ReactNode } from 'react'
import type { ObservableSnapshot } from '@deepseek-ai/dsh-client-store'
import { Switch } from '@deepseek-ai/dsh-client-ui-primitives'
import type { HocShare, InjectFace, PropsLocale, PropsRuntime, SlotMap } from '@deepseek-ai/dsh-client-ui-slots'
import type {} from '@deepseek-ai/dsh-client-ui-settings/client'
import type { ExploreGuideInjected, WorldGuideInjected } from './contract.ts'
import { ExploreGuide } from './ExploreGuide.tsx'
import { Guide } from './Guide.tsx'
import { LineIcon } from './icons.tsx'
import type { WorldState, WorldView } from './state.ts'
import type { TutorialActions } from './tutorial/contract.ts'
import { TutorialGuide } from './tutorial/TutorialGuide.tsx'
import css from './WorldSidebar.module.css'

type SidebarInjected = WorldGuideInjected & ExploreGuideInjected
  & Pick<TutorialActions, 'start' | 'openChapter' | 'openDialog'>
  & { chooseView: (view: WorldView) => void }
type GuideProps = InjectFace<SidebarInjected> & PropsLocale<'moran-world'>
type FrameProps = GuideProps & PropsRuntime<'sidebar.frame'> & HocShare<SlotMap['sidebar.frame']>

/** 입문 중에는 기존 순서대로 탐험, 실습, 빠른 이동을 작업 폴더 아래에 둔다. */
export function OnboardingGuides(props: GuideProps & PropsRuntime<'sidebar.extra'>): ReactNode {
  const finished = props.useTutorial(state => state.status === 'finished')
  const hidden = props.useWorld(state => state.tutorialOff)
  if (finished || hidden) return null
  return <><ExploreGuide {...props} /><TutorialGuide {...props} /><Guide {...props} /></>
}

/** 입문이 끝나면 작업 폴더 전체와 마을 안내를 전환한다. */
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
      ) : children}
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
