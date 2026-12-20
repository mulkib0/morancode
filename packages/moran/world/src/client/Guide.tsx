/**
 * 사이드바 `sidebar.extra` 섹션: ‘마을 첫걸음 n / 4’ 진행 막대와 네 단계, ‘빠른 이동’의 대화 서재·전시관(작품 수).
 * 처음 끝나지 않은 단계를 강조하고, 끝낸 단계에는 체크를 단다. 네 단계를 다 끝내면 목록이 접히고(제목 줄·진행 수·막대는
 * 남는다), 제목 줄을 눌러 다시 펼친다. 누르면 무엇을 할지는 주입받은 동작이 정한다.
 */
import { useId } from 'react'
import type { ReactNode } from 'react'
import type { WorldGuideProps } from './contract.ts'
import { LineIcon, PixelIcon, type PixelIconName } from './icons.tsx'
import { QUEST_IDS, type QuestId } from './state.ts'
import { photos } from './tutorial/Book.tsx'
import css from './Guide.module.css'

const QUEST_ICONS: Readonly<Record<QuestId, PixelIconName>> = {
  hello: 'cat', studio: 'folder', greenhouse: 'leaf', exhibit: 'scroll',
}

/**
 * 첫걸음과 빠른 이동.
 * @param props - 마을 상태, 동작, 문구.
 * @returns 섹션.
 */
export function Guide({ t, useWorld, useTutorial, openQuest, openQuick, openDemo, toggleGuide }: WorldGuideProps): ReactNode {
  // 튜토리얼을 하는 동안에는 바로 위의 여섯 장 목록이 길잡이라, 첫걸음 네 단계는 감추고 빠른 이동만 남긴다.
  const active = useTutorial(state => state.status === 'active')
  const touring = useWorld(state => !state.tutorialOff) && active
  const quests = useWorld(state => state.quests)
  const expanded = useWorld(state => state.guideExpanded)
  const exhibits = useWorld(state => state.exhibits.length)
  const listId = useId()
  const done = QUEST_IDS.map(id => quests[id] !== undefined)
  const count = done.filter(Boolean).length
  const doing = done.indexOf(false)
  const complete = count === QUEST_IDS.length
  const folded = complete && !expanded
  const counter = <span className={css.count}>{t('guide.count', { done: count, total: QUEST_IDS.length })}</span>
  if (touring) {
    return (
      <section className={css.guide} aria-label={t('guide.quick')} data-world-guide="" data-touring="">
        <h2 className={css.title}>{t('guide.quick')}</h2>
        <ul className={css.list}>
          <li>
            <button type="button" className={css.step} onClick={() => { openQuick('library') }}>
              <PixelIcon name="book" size={19} /><span>{t('quick.library')}</span>
            </button>
          </li>
          <li>
            <button type="button" className={css.step} onClick={() => { openQuick('exhibit') }}
              aria-label={`${t('quick.exhibit')} · ${t('quick.exhibitCount', { count: exhibits })}`}>
              <PixelIcon name="star" size={19} /><span>{t('quick.exhibit')}</span>
              <span className={css.stat} aria-hidden="true">{exhibits}</span>
            </button>
          </li>
        </ul>
        <button type="button" className={css.tour} onClick={openDemo}>
          <span>{[photos.flower, photos.bug, photos.frog].map(p => <img key={p.file} src={p.src} alt="" />)}</span>
          <span><PixelIcon name="book" size={17} />{t('tutorial.atlas.tour')}<LineIcon name="external" size={14} /></span>
        </button>
      </section>
    )
  }
  return (
    <section className={css.guide} aria-label={t('guide.label')} data-world-guide="" data-folded={folded || undefined}>
      <h2 className={css.title}>
        {complete
          ? (
            <button type="button" className={css.titleButton} aria-expanded={!folded} aria-controls={listId} onClick={toggleGuide}>
              <span>{t('guide.title')}</span>
              <span className={css.titleEnd}>
                {counter}
                <LineIcon name={folded ? 'right' : 'down'} size={13} />
              </span>
            </button>
          )
          : <>{t('guide.title')}{counter}</>}
      </h2>
      <div className={css.meter}><i style={{ width: `${count * 100 / QUEST_IDS.length}%` }} /></div>
      {!folded && (
        <ul className={css.list} id={listId}>
          {QUEST_IDS.map((id, index) => (
            <li key={id}>
              <button type="button" className={css.step} data-done={done[index] || undefined}
                data-doing={index === doing || undefined} data-quest={id} onClick={() => { openQuest(id) }}>
                <PixelIcon name={QUEST_ICONS[id]} size={19} />
                <span>{t(`quest.${id}`)}</span>
                <span className={css.trail}>
                  {done[index]
                    ? <LineIcon name="check" size={15} />
                    : <LineIcon name="right" size={13} />}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
      <h2 className={`${css.title} ${css.quickTitle}`}>{t('guide.quick')}</h2>
      <ul className={css.list}>
        <li>
          <button type="button" className={css.step} onClick={() => { openQuick('library') }}>
            <PixelIcon name="book" size={19} /><span>{t('quick.library')}</span>
          </button>
        </li>
        <li>
          <button type="button" className={css.step} onClick={() => { openQuick('exhibit') }}
            aria-label={`${t('quick.exhibit')} · ${t('quick.exhibitCount', { count: exhibits })}`}>
            <PixelIcon name="star" size={19} /><span>{t('quick.exhibit')}</span>
            <span className={css.stat} aria-hidden="true">{exhibits}</span>
          </button>
        </li>
      </ul>
    </section>
  )
}
