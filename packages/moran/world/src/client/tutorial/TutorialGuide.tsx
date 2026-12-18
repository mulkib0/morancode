/**
 * 사이드바의 튜토리얼 섹션(`sidebar.extra`, 마을 첫걸음 위). 진행 중에는 ‘바이브코딩 첫걸음 n / 6장’ 막대와 여섯 장을 보여
 * 지금 장·걸음과 끝낸 장을 구분하고, 진행 중이 아니면 시작하거나 이어 하는 한 줄만 둔다.
 */
import type { ReactNode } from 'react'
import { LineIcon, PixelIcon } from '../icons.tsx'
import guideCss from '../Guide.module.css'
import type { TutorialGuideProps } from './contract.ts'
import { chapterCleared, chapterOf, CHAPTERS, stepAt } from './course.ts'
import { activeDone } from './state.ts'
import css from './Studio.module.css'

/**
 * 튜토리얼 섹션.
 * @param props - 튜토리얼 저장소와 동작, 문구.
 * @returns 섹션.
 */
export function TutorialGuide({ t, useTutorial, start, openChapter, openDialog }: TutorialGuideProps): ReactNode {
  const status = useTutorial(state => state.status)
  const index = useTutorial(state => state.step)
  const done = useTutorial(activeDone)
  const ended = useTutorial(state => state.chapterEnd)
  const item = stepAt(index)
  if (status !== 'active') {
    const label = status === 'finished' ? 'tutorial.guide.review' : status === 'new' ? 'tutorial.guide.start' : 'tutorial.guide.continue'
    return (
      <section className={css.sideStart} aria-label={t('tutorial.guide.label')} data-tutorial-guide={status}>
        <button type="button" className={guideCss.step} data-doing="" onClick={status === 'finished' ? () => { openDialog('journey') } : start}>
          <PixelIcon name="quill" size={19} />
          <span>{t(label)}</span>
          <span className={guideCss.trail}><LineIcon name="right" size={13} /></span>
        </button>
      </section>
    )
  }
  return (
    <section className={css.side} aria-label={t('tutorial.guide.label')} data-tutorial-guide="active">
      <h2 className={guideCss.title}>
        <button type="button" className={guideCss.titleButton} onClick={() => { openDialog('journey') }}>
          <span>{t('tutorial.guide.title')}</span>
          <span className={guideCss.titleEnd}>
            <span className={guideCss.count}>{t('tutorial.guide.count', { n: item.chapter + 1, total: CHAPTERS.length })}</span>
            <LineIcon name="right" size={13} />
          </span>
        </button>
      </h2>
      <div className={css.sideMeter}>
        {CHAPTERS.map((chapter, c) => (
          <i key={chapter.id} data-passed={chapterCleared(c, done) || undefined} data-here={c === item.chapter || undefined} />
        ))}
      </div>
      <ul className={guideCss.list}>
        {CHAPTERS.map((chapter, c) => {
          const here = c === item.chapter
          const cleared = chapterCleared(c, done)
          return (
            <li key={chapter.id}>
              <button type="button" className={`${guideCss.step} ${css.sideChapter}`} data-doing={here || undefined}
                data-done={cleared || undefined} aria-current={here ? 'step' : undefined} onClick={() => { openChapter(c) }}>
                <PixelIcon name={chapter.icon} size={19} />
                <span className={css.sideText}>
                  <span>{t(`tutorial.chapter.${chapter.id}.sidebar`)}</span>
                  {here && (
                    <small>
                      {ended
                        ? t('tutorial.info.review')
                        : t('tutorial.guide.step', {
                          order: item.order + 1, count: chapterOf(item).steps.length, short: t(`tutorial.step.${item.key}.short`),
                        })}
                    </small>
                  )}
                </span>
                <span className={guideCss.trail}>
                  {cleared ? <LineIcon name="check" size={15} /> : here ? <LineIcon name="right" size={13} /> : null}
                </span>
              </button>
            </li>
          )
        })}
      </ul>
    </section>
  )
}
