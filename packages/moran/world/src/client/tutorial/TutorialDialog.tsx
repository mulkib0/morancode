/**
 * 튜토리얼 대화상자: 전체 여정(여섯 장 스물여덟 걸음과 완료 표시, 멈춤·건너뛰기·초기화), 모모의 힌트, 완료 기준, 초기화 확인,
 * 장 돌아보기(방금 해낸 것 · 새로 익힌 것 · 다음에 필요한 것). 마을 대화상자와 같은 `Modal`과 생김새를 쓴다.
 */
import type { ReactNode } from 'react'
import { Modal } from '@deepseek-ai/dsh-client-ui-primitives'
import momoUrl from '../assets/momo-wave.webp'
import { LineIcon, PixelIcon } from '../icons.tsx'
import dialogCss from '../WorldDialog.module.css'
import type { TutorialDialogKind, TutorialDialogProps } from './contract.ts'
import { chapterCleared, chapterOf, CHAPTERS, doneCountOf, stepAt, STEPS } from './course.ts'
import type { TutorialKey } from './locales/index.ts'
import { doneTotal } from './state.ts'
import css from './Studio.module.css'
import { placeKey } from './talk.ts'

/**
 * 튜토리얼 대화상자 하나. 닫혀 있으면 아무것도 그리지 않는다.
 * @param props - 열린 종류, 튜토리얼 저장소와 동작, 문구.
 * @returns 대화상자.
 */
export function TutorialDialog(props: TutorialDialogProps): ReactNode {
  const {
    t, useTutorialDialog, useTutorial, closeDialog, openDialog, jump, pause, skip, reset, start, enterStudio, nextChapter, openGallery,
  } = props
  const kind = useTutorialDialog(open => open)
  const state = useTutorial(now => now)
  if (kind === null) return null
  const item = stepAt(state.step)
  const chapter = chapterOf(item)
  const active = state.status === 'active'
  const momo = <span className={css.momo} style={{ backgroundImage: `url("${momoUrl}")` }} aria-hidden="true" />

  const titles: Readonly<Record<TutorialDialogKind, string>> = {
    journey: t('tutorial.journey.title', { done: doneTotal(state), total: STEPS.length }),
    hint: t('tutorial.hint.title'),
    check: t('tutorial.check.title'),
    reset: t('tutorial.reset.title'),
    end: state.status === 'finished'
      ? t('tutorial.finished.title')
      : t('tutorial.end.title', { product: t(`tutorial.chapter.${chapter.id}.product`) }),
  }
  const title = titles[kind]

  let body: ReactNode
  if (kind === 'journey') {
    body = (
      <>
        <p className={dialogCss.text}>{t(state.status === 'finished' ? 'tutorial.finished.text' : 'tutorial.journey.lead')}</p>
        <div className={css.journey}>
          {CHAPTERS.map((entry, c) => (
            <section key={entry.id} className={css.journeyChapter} data-here={(active && c === item.chapter) || undefined}>
              <h3>
                <PixelIcon name={entry.icon} size={20} />
                <span>{t('tutorial.journey.chapter', { n: c + 1, title: t(`tutorial.chapter.${entry.id}.title`) })}</span>
                <small>{t('tutorial.journey.count', { done: doneCountOf(c, state.done), count: entry.steps.length })}</small>
              </h3>
              {STEPS.filter(step => step.chapter === c).map(step => (
                <button key={step.key} type="button" className={css.journeyStep} data-now={(active && step.index === item.index) || undefined}
                  data-done={state.done[step.key] !== undefined || undefined}
                  onClick={() => { if (!active) start(); jump(step.index) }}>
                  <b>{step.order + 1}</b>
                  <span>{t(`tutorial.step.${step.key}.title`)}</span>
                  {state.done[step.key] !== undefined && <LineIcon name="check" size={15} />}
                </button>
              ))}
            </section>
          ))}
        </div>
        <div className={css.dialogActions}>
          {active && <button type="button" className={css.soft} onClick={pause}>{t('tutorial.journey.pause')}</button>}
          {active && <button type="button" className={css.soft} onClick={skip}>{t('tutorial.journey.skip')}</button>}
          <button type="button" className={css.soft} onClick={() => { openDialog('reset') }}>
            <LineIcon name="reset" size={15} />{t('tutorial.journey.reset')}
          </button>
          <span className={css.space} />
          {!active && <button type="button" className={css.primary} data-ready="" onClick={start}>{t('tutorial.guide.continue')}</button>}
        </div>
      </>
    )
  } else if (kind === 'hint' || kind === 'check') {
    const sample = item.sample === true ? t(`tutorial.step.${item.key}.sample` as TutorialKey) : ''
    body = (
      <>
        <div className={css.dialogIntro}>
          {momo}
          <div>
            <small>{t('tutorial.coach.place', { place: t(placeKey(chapter.site)), short: t(`tutorial.step.${item.key}.short`) })}</small>
            <h3>{t(`tutorial.step.${item.key}.title`)}</h3>
          </div>
        </div>
        {kind === 'hint' && <p className={dialogCss.text}>{t(`tutorial.step.${item.key}.hint`)}</p>}
        <div className={css.noteBox}>
          <b>{t('tutorial.check.lead')}</b>
          <p>{t(`tutorial.step.${item.key}.check`)}</p>
        </div>
        {kind === 'hint' && sample !== '' && (
          <div className={css.noteBox} data-sample="">
            <b>{t('tutorial.hint.sample')}</b>
            <p>{sample}</p>
          </div>
        )}
        <div className={css.dialogActions}>
          <span className={css.space} />
          <button type="button" className={css.primary} data-ready="" onClick={() => { closeDialog(); enterStudio() }}>
            {t(state.mode === 'studio' ? 'tutorial.dialog.back' : 'tutorial.dialog.open')}
          </button>
        </div>
      </>
    )
  } else if (kind === 'reset') {
    body = (
      <>
        <p className={dialogCss.text}>{t('tutorial.reset.text')}</p>
        <div className={css.dialogActions}>
          <span className={css.space} />
          <button type="button" className={css.soft} onClick={closeDialog}>{t('tutorial.reset.cancel')}</button>
          <button type="button" className={css.primary} data-ready="" onClick={reset}>
            <LineIcon name="reset" size={15} />{t('tutorial.reset.confirm')}
          </button>
        </div>
      </>
    )
  } else {
    const last = item.chapter === CHAPTERS.length - 1
    const cleared = chapterCleared(item.chapter, state.done)
    const next = CHAPTERS[item.chapter + 1]
    body = (
      <>
        <div className={css.kicker}>
          <PixelIcon name="star" size={20} />{t('tutorial.end.kicker', { n: item.chapter + 1 })}
        </div>
        <dl className={css.recap} data-cleared={cleared || undefined}>
          <dt>{t('tutorial.end.did')}</dt>
          <dd>{t(`tutorial.chapter.${chapter.id}.summary`)}</dd>
          <dt>{t('tutorial.end.skill')}</dt>
          <dd>{t(`tutorial.chapter.${chapter.id}.skill`)}</dd>
          <dt>{t('tutorial.end.next')}</dt>
          <dd className={css.bridge}>{momo}<b>{t(`tutorial.chapter.${chapter.id}.bridge`)}</b></dd>
        </dl>
        <div className={css.dialogActions}>
          <button type="button" className={css.soft} onClick={openGallery}>{t('tutorial.end.gallery')}</button>
          <span className={css.space} />
          {state.status !== 'finished' && (
            <button type="button" className={css.primary} data-ready="" data-tutorial-advance="" onClick={nextChapter}>
              {last || next === undefined
                ? t('tutorial.end.finish')
                : t('tutorial.end.advance', { place: t(placeKey(next.site)), n: item.chapter + 2 })}
              <LineIcon name="arrow" size={16} />
            </button>
          )}
        </div>
      </>
    )
  }
  return (
    <Modal key={kind} open headless onClose={closeDialog} title={title}
      className={`${dialogCss.popup ?? ''} ${kind === 'journey' ? css.wide ?? '' : ''}`}>
      <h2 className={dialogCss.heading} data-tutorial-dialog={kind}>{title}</h2>
      <div className={dialogCss.middle}>{body}</div>
      <button type="button" className={dialogCss.close} aria-label={t('dialog.close')} title={t('dialog.close')} onClick={closeDialog}>
        <LineIcon name="cross" size={19} />
      </button>
    </Modal>
  )
}
