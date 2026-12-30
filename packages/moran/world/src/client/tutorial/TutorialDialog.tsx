import { Fragment, type ReactNode } from 'react'
import { Modal } from '@deepseek-ai/dsh-client-ui-primitives'
import gallery from '../assets/room-gallery.webp'
import workshop from '../assets/room-workbench.webp'
import { LineIcon, PixelIcon } from '../icons.tsx'
import { Book, photos } from './Book.tsx'
import { PHOTOS } from './atlas.ts'
import type { TutorialDialogKind, TutorialDialogProps } from './contract.ts'
import { chapterCleared, chapterOf, CHAPTERS, firstUndoneOf, stepAt, stepIndexOf, STEPS } from './course.ts'
import type { TutorialKey } from './locales/index.ts'
import { activeDone, doneTotal } from './state.ts'
import { placeKey } from './talk.ts'
import css from './Atlas.module.css'

/** The course, hints, gallery tour and short chapter reviews all use the application's accessible modal. */
export function TutorialDialog(props: TutorialDialogProps): ReactNode {
  const { t, useTutorialDialog, useTutorial, closeDialog, openDialog, jump, pause, skip, reset, start, nextChapter, openGallery } = props
  const kind = useTutorialDialog(open => open)
  const state = useTutorial(now => now)
  if (kind === null) return null
  const item = stepAt(state.step)
  const chapter = chapterOf(item)
  const active = state.status === 'active'
  const doneMap = activeDone(state)
  const cleared = chapterCleared(item.chapter, doneMap)
  const next = CHAPTERS[item.chapter + 1]
  const total = STEPS.length
  const finishing = state.track === 'live' && doneTotal(state) === total
    && (!next || (chapter.id === 'interview' && state.v2CompleterNeedsCh5))
  const titles: Record<TutorialDialogKind, string> = {
    journey: t('tutorial.journey'), design: t('tutorial.atlas.spiral'), demo: t('tutorial.atlas.tour'), help: t('top.help'),
    hint: t('tutorial.hint.title'), check: t('tutorial.check.title'), reset: t('tutorial.reset.title'),
    end: cleared ? t('tutorial.end.title', { product: t(`tutorial.chapter.${chapter.id}.product`) }) : t('tutorial.info.review'),
  }
  const go = (index: number): void => { if (!active) start(); jump(index) }
  const actions = `${css.row} ${css.end}`
  const journey = <button type="button" className={css.light} onClick={() => { openDialog('journey') }}>
    <LineIcon name="list" />{t('tutorial.journey.label', { total })}</button>
  let body: ReactNode
  if (kind === 'demo') {
    const demoMemo = state.track === 'live' ? state.liveInterview.memoGuidanceCopy : state.simInterview.memoText
    body = <><Book data={state.atlas} t={t} full showDistinctCounts={state.step >= stepIndexOf('own')} {...(demoMemo ? { memoGuidance: demoMemo } : {})} /><p className={css.minor}>{t('tutorial.atlas.local')}</p></>
  } else if (kind === 'help') {
    body = <>
      <h3>{t('tutorial.atlas.title')}</h3><p>{t('tutorial.atlas.help')}</p>
      <p>{t('tutorial.atlas.notice')}</p><p>{t('tutorial.atlas.local')}</p>
      <h3>{t('tutorial.atlas.credits')}</h3><p className={css.minor}>{t('tutorial.atlas.license')}</p>
      {PHOTOS.map((id) => {
        const { file, author, license, src } = photos[id]
        const terms = license === 'CC0 1.0' ? 'publicdomain/zero/1.0' : license === 'CC BY 3.0' ? 'licenses/by/3.0' : 'licenses/by-sa/4.0'
        return <div className={css.credit} key={id}><img className={css.photo} src={src} alt="" />
          <a href={`https://commons.wikimedia.org/wiki/File:${encodeURIComponent(file.replaceAll(' ', '_'))}`} target="_blank" rel="noopener noreferrer">
            {t(`tutorial.atlas.${id}`)} · {author}</a>
          <a target="_blank" rel="noopener noreferrer" href={`https://creativecommons.org/${terms}/`}>{license}</a></div>
      })}
      <div className={actions}>{journey}<button type="button" className={css.light} onClick={() => { openDialog('reset') }}>{t('tutorial.journey.reset')}</button></div>
    </>
  } else if (kind === 'design') {
    const reuse = [
      [stepIndexOf('exhibit'), stepIndexOf('table'), stepIndexOf('explore')],
      [stepIndexOf('feature'), stepIndexOf('memo'), stepIndexOf('explore')],
      [stepIndexOf('open'), stepIndexOf('compare'), stepIndexOf('student')],
      [stepIndexOf('exhibit'), stepIndexOf('deploy'), stepIndexOf('approve')],
    ]
    body = <>
      <h3>{t('tutorial.atlas.spiralTitle')}</h3><p className={css.minor}>{t('tutorial.atlas.spiralIntro')}</p>
      <div className={css.phases}>{(['quill', 'chest', 'gem'] as const).map((icon, i) => {
        const field = (j: number): string => t(`tutorial.atlas.phase${i}.${j}` as TutorialKey)
        return <section key={icon}>
          <div className={css.line}><PixelIcon name={icon} size={24} /><strong>{field(2)}</strong></div>
          <h3>{field(1)}</h3><p>{field(3)}</p>
          <h4>{t('tutorial.atlas.build')}</h4><p>{field(4)}</p>
          <h4>{t('tutorial.atlas.test')}</h4><p>{field(5)}</p>
          <button type="button" className={css.outline} onClick={() => { go([stepIndexOf('ask'), stepIndexOf('prep'), stepIndexOf('introSkill')][i] ?? 0) }}>{t('tutorial.dialog.open')}<LineIcon name="right" /></button>
        </section>
      })}</div>
      <h3>{t('tutorial.atlas.reuse')}</h3>
      <div className={css.reuse}>{reuse.map((row, i) => <div key={i}>{row.map((index, j) => (
        <Fragment key={index}>{j > 0 && <LineIcon name="arrow" size={15} />}
          <button type="button" className={css.txt} onClick={() => { go(index) }}>
            <small>{stepAt(index).chapter + 1}</small>{t(`tutorial.atlas.reuse${i}.${j}` as TutorialKey)}</button>
        </Fragment>))}</div>)}</div>
      <p className={css.minor}>{t('tutorial.atlas.notice')}</p>
      <div className={actions}>{journey}<button type="button" className={css.primary} onClick={() => { go(0) }}>{t('tutorial.welcome.start')}</button></div>
    </>
  } else if (kind === 'journey') {
    body = <>
      <button type="button" className={css.jumpDesign} onClick={() => { openDialog('design') }}>{t('tutorial.atlas.spiral')}<LineIcon name="right" /></button>
      <div className={css.jintro}><div><PixelIcon name="leaf" size={24} />{t('tutorial.atlas.title')}</div>
        <span>{t('tutorial.atlas.step', { order: doneTotal(state), count: total })}</span></div>
      <p className={css.minor}>{t(state.status === 'finished' ? 'tutorial.finished.text' : 'tutorial.journey.lead')}</p>
      {CHAPTERS.map((entry, i) => <section className={css.jrow} key={entry.id}>
        <div className={css.line}><PixelIcon name={entry.icon} size={22} />
          <b>{t('tutorial.journey.chapter', { n: i + 1, title: t(`tutorial.chapter.${entry.id}.title`) })}</b>
          <small>{t(placeKey(entry.site))}</small></div>
        <p>{t(`tutorial.chapter.${entry.id}.skill`)}</p>
        <div className={css.jsteps}>{STEPS.filter(s => s.chapter === i).map(s => (
          <button type="button" key={s.key} className={s.index === item.index ? css.current : undefined} disabled={state.pending !== null}
            title={t(`tutorial.step.${s.key}.title`)} onClick={() => { go(s.index) }}>
            {doneMap[s.key] !== undefined ? <LineIcon name="check" size={13} /> : s.order + 1} {t(`tutorial.step.${s.key}.short`)}
          </button>))}</div>
      </section>)}
      <div className={actions}>
        {active && <button type="button" className={css.light} onClick={pause}>{t('tutorial.journey.pause')}</button>}
        {active && <button type="button" className={css.light} onClick={skip}>{t('tutorial.journey.skip')}</button>}
        <button type="button" className={css.light} onClick={() => { openDialog('reset') }}>{t('tutorial.journey.reset')}</button>
        {!active && <button type="button" className={css.primary} onClick={start}>{t('tutorial.guide.continue')}</button>}
      </div>
    </>
  } else if (kind === 'hint' || kind === 'check') {
    body = <>
      <p>{t(kind === 'hint' ? `tutorial.step.${item.key}.hint` : `tutorial.step.${item.key}.check`)}</p>
      {item.kind === 'write' && <p className={css.promptExample}>{t(`tutorial.step.${item.key}.sample` as TutorialKey)}</p>}
      <div className={actions}><button type="button" className={css.solid} onClick={closeDialog}>{t('tutorial.dialog.back')}</button></div>
    </>
  } else if (kind === 'reset') {
    body = <><p>{t('tutorial.reset.text')}</p><div className={actions}>
      <button type="button" className={css.light} onClick={closeDialog}>{t('tutorial.reset.cancel')}</button>
      <button type="button" className={css.primary} onClick={reset}>{t('tutorial.reset.confirm')}</button>
    </div></>
  } else {
    body = <>
      <div className={css.finishArt} style={{ backgroundImage: `url("${next ? workshop : gallery}")` }} />
      <h3><PixelIcon name={chapter.icon} /> {t('tutorial.journey.chapter', { n: item.chapter + 1, title: t(`tutorial.chapter.${chapter.id}.title`) })}</h3>
      <p>{t(cleared ? `tutorial.chapter.${chapter.id}.summary` : 'tutorial.journey.lead')}</p>
      <h3>{t(next ? 'tutorial.end.next' : 'tutorial.atlas.question')}</h3><p>{t(`tutorial.chapter.${chapter.id}.bridge`)}</p>
      {doneTotal(state) === total && <p className={css.success}>{t('tutorial.finished.title')}</p>}
      <div className={actions}>
        {!cleared && <button type="button" className={css.light} onClick={() => { go(firstUndoneOf(item.chapter, doneMap)) }}>
          {t('tutorial.dialog.open')}</button>}
        <button type="button" className={css.light} onClick={openGallery}>{t('tutorial.end.gallery')}</button>
        {!next && <button type="button" className={css.light} onClick={() => { openDialog('demo') }}>{t('tutorial.atlas.demo')}</button>}
        <button type="button" className={css.primary} data-tutorial-advance="" onClick={nextChapter}>
          {finishing ? t('tutorial.sidebar.work') : next ? t('tutorial.end.advance', { place: t(placeKey(next.site)), n: item.chapter + 2 }) : t('tutorial.end.finish')}<LineIcon name="arrow" /></button>
      </div>
    </>
  }
  return <Modal key={kind} open headless onClose={closeDialog} title={titles[kind]}
    className={`${css.surface} ${css.popup} ${css[kind] ?? ''}`}>
    <header className={css.dtop}><h2 data-tutorial-dialog={kind}>{titles[kind]}</h2>
      <button type="button" className={css.icon} aria-label={t('dialog.close')} onClick={closeDialog}><LineIcon name="cross" size={19} /></button>
    </header>
    <div className={css.dbody}>{body}</div>
  </Modal>
}
