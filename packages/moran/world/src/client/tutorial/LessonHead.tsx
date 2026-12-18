/**
 * 나란히 실습의 장 머리줄과 장소 그림. 머리줄(`conversation.session.header.below`)은 대화 제목 아래에 붙어 지금 장과 그 장의
 * 걸음(① 부탁하기 ─ ② 열어 보기 …)을 늘 보여 주고, 장소 그림(`conversation.start.body`)은 첫 말을 보내기 전 대화 맨 위에
 * 이 장이 열리는 마을의 실제 풍경을 보여 준다. 걸음을 누르면 그 걸음으로 옮긴다.
 */
import type { CSSProperties, ReactNode } from 'react'
import squareUrl from '../assets/square.webp'
import { BUILDINGS, LOTS, MAP_HEIGHT, MAP_WIDTH } from '../engine/map.ts'
import { WORLD_FONT_FAMILY } from '../font-family.ts'
import { LineIcon, PixelIcon } from '../icons.tsx'
import type { LessonHeadProps, LessonStartProps } from './contract.ts'
import { chapterOf, stepAt, STEPS, type TutorialChapter } from './course.ts'
import css from './Studio.module.css'
import { placeKey } from './talk.ts'

/**
 * 장 머리줄: 장 이름, ‘1장 · 1/5걸음’, 걸음 표시.
 * @param props - 대화, 튜토리얼 저장소와 동작, 문구.
 * @returns 머리줄. 튜토리얼 실습 대화가 아니면 아무것도 그리지 않는다.
 */
export function LessonHead({ sessionId, t, useTutorial, jump }: LessonHeadProps): ReactNode {
  const mine = useTutorial(state => state.status === 'active' && state.sessionId === sessionId)
  const index = useTutorial(state => state.step)
  const done = useTutorial(state => state.done)
  const ended = useTutorial(state => state.chapterEnd)
  if (!mine) return null
  const item = stepAt(index)
  const chapter = chapterOf(item)
  const title = t(`tutorial.chapter.${chapter.id}.title`)
  return (
    <div className={css.head} data-tutorial-head="">
      <div className={css.headTitle}>
        <PixelIcon name={chapter.icon} size={21} />
        <b>{title}</b>
        <span>{t('tutorial.head.position', { chapter: item.chapter + 1, order: item.order + 1, count: chapter.steps.length })}</span>
      </div>
      <nav className={css.steps} aria-label={t('tutorial.head.steps', { title })}>
        {STEPS.filter(entry => entry.chapter === item.chapter).map((entry) => {
          const finished = done[entry.key] !== undefined
          const now = entry.index === item.index && !ended
          const short = t(`tutorial.step.${entry.key}.short`)
          return (
            <button key={entry.key} type="button" className={css.stepDot} data-now={now || undefined} data-done={finished || undefined}
              aria-current={now ? 'step' : undefined} title={t(`tutorial.step.${entry.key}.title`)}
              aria-label={finished ? t('tutorial.head.done', { short }) : short} onClick={() => { jump(entry.index) }}>
              <b>{finished ? <LineIcon name="check" size={13} /> : entry.order + 1}</b><span>{short}</span>
            </button>
          )
        })}
      </nav>
    </div>
  )
}

/** 장소 그림에서 건물이 놓일 자리(지도 px). */
function spotOf(chapter: TutorialChapter): { readonly x: number; readonly y: number } {
  if (chapter.site === 'greenhouse') return LOTS['east-lawn'].badge
  return BUILDINGS.find(building => building.id === chapter.site)?.badge ?? { x: MAP_WIDTH / 2, y: MAP_HEIGHT / 2 }
}

/**
 * 장소 그림: 이 장이 열리는 마을의 실제 풍경(광장 지도에서 그 건물 둘레)과 간판.
 * @param props - 대화, 튜토리얼 저장소, 문구.
 * @returns 그림. 튜토리얼 실습 대화가 아니거나 이미 말이 오갔으면 아무것도 그리지 않는다.
 */
export function LessonStart({ sessionId, t, useTutorial, useSession }: LessonStartProps): ReactNode {
  const mine = useTutorial(state => state.status === 'active' && state.sessionId === sessionId)
  const index = useTutorial(state => state.step)
  const blank = useSession(session => session.blank)
  if (!mine || !blank) return null
  const chapter = chapterOf(stepAt(index))
  const { x, y } = spotOf(chapter)
  const place = t(placeKey(chapter.site))
  const style = {
    '--scene': `url("${squareUrl}")`,
    '--bx': String(x),
    '--by': String(y),
    '--moran-world-font': `'${WORLD_FONT_FAMILY}', sans-serif`,
  } as CSSProperties
  return (
    <div className={css.art} style={style} role="img" aria-label={t('tutorial.start.art', { place })} data-tutorial-art="">
      <div className={css.artMap}><span className={css.artBadge}>{place}</span></div>
    </div>
  )
}
