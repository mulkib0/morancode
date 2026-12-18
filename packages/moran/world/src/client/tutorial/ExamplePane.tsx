/**
 * 나란히 실습의 오른쪽 예시 판(`sidebar.right.pane.tab`). 첫 프롬프트를 쓰는 동안 ‘만들 앱의 예시’ 그림과, 지금 프롬프트에
 * 담긴 내용의 체크 목록을 보여 준다. 예시는 눌리지 않는 그림일 뿐이고, 실제 앱은 보낸 뒤 AI가 만든 파일을 미리보기로 연다.
 */
import type { ReactNode } from 'react'
import { LineIcon } from '../icons.tsx'
import type { ExamplePaneProps } from './contract.ts'
import { ASK_PART_IDS, readAsk } from './judge.ts'
import css from './Studio.module.css'

/** 수초와 기포가 있는 물속 그림(예시 카운터의 윗부분). */
function Tank(): ReactNode {
  const stem = (x: number, height: number, turn: number): ReactNode => (
    <g transform={`translate(${x} 128) rotate(${turn})`}>
      <path d={`M0 0 Q10 -45 0 -${height}`} stroke="#2c8f6b" strokeWidth="3" fill="none" />
      {Array.from({ length: 7 }, (_, i) => (
        <path key={i} transform={`translate(${Math.sin(i * 0.5) * 4} -${i * height / 8}) scale(${i % 2 ? 1 : -1} 1)`}
          d="M0 0Q9 -20 23 -16Q19 -2 0 0" fill={['#38b887', '#188561', '#6bcd81'][i % 3]} />
      ))}
    </g>
  )
  return (
    <svg className={css.tankArt} aria-hidden="true" viewBox="0 0 330 128" preserveAspectRatio="xMidYMax slice">
      <path fill="#c1f1ed" d="M0 30 Q55 15 147 30T330 25 V140H0" />
      {stem(26, 98, -17)}{stem(32, 82, 19)}{stem(292, 114, -14)}{stem(309, 82, 19)}
      <path d="M0 123q46-10 90 0t130 1q56-12 110-5v16H0" fill="#8bd6be" />
      {[[75, 40, 6], [50, 20, 4], [277, 18, 4], [250, 50, 8], [91, 86, 3], [232, 98, 4]].map(([cx, cy, r]) => (
        <circle key={`${cx}:${cy}`} cx={cx} cy={cy} r={r} fill="#ffffff77" stroke="#70cfc9" strokeWidth="1.3" />
      ))}
    </svg>
  )
}

/**
 * 예시 판.
 * @param props - 대화, 입력창 상태, 튜토리얼 저장소, 문구.
 * @returns 예시 그림과 체크 목록.
 */
export function ExamplePane({ t, useInput, useTutorial }: ExamplePaneProps): ReactNode {
  const draft = useInput(input => input.draft)
  const sent = useTutorial(state => state.pending?.step === 'ask' ? state.pending.text : state.drafts.ask ?? '')
  const phase = useTutorial(state => state.askPhase)
  const done = useTutorial(state => state.done.ask !== undefined)
  // 보낸 뒤에는 입력창이 비므로 보낸 글로 본다.
  const parts = readAsk(draft === '' ? sent : draft)
  return (
    <div className={css.pane} data-tutorial-example="">
      <header className={css.paneHead}>
        <LineIcon name="eye" size={16} /><b>{t('tutorial.pane.tab')}</b><span>{t('tutorial.pane.note')}</span>
      </header>
      <div className={css.paneBody}>
        <div className={css.model} aria-hidden="true">
          <h3>{t('tutorial.model.title')}</h3>
          <div className={css.tank}>
            <Tank />
            <div className={css.amount}><strong>0</strong>{t('tutorial.model.unit')}</div>
          </div>
          <div className={css.pad}>
            <div className={css.timer}>
              <b>01:00</b>
              <span className={css.timerButton}><LineIcon name="play" size={13} />{t('tutorial.model.start')}</span>
              <LineIcon name="reset" size={16} />
            </div>
            <span className={css.bubbleButton}>{t('tutorial.model.button')}</span>
          </div>
        </div>
        <p className={css.caption}>{t('tutorial.pane.caption')}</p>
        <div className={css.tracker}>
          <strong>{t('tutorial.pane.list')}</strong>
          {ASK_PART_IDS.map((id, index) => {
            const met = done || parts[id]
            // 지금 단계에서 쓸 차례인 항목을 눈에 띄게 한다: 첫 단계는 무엇을 만들지, 그 뒤는 두 기능.
            const expected = !met && (phase === 0 ? index === 0 : index > 0)
            return (
              <div key={id} className={css.requirement} data-met={met || undefined} data-expected={expected || undefined}
                data-part={id}>
                <i role="img" aria-label={t(met ? 'tutorial.part.met' : 'tutorial.part.pending')}><LineIcon name="check" size={13} /></i>
                <span>{t(`tutorial.part.${id}`)}</span>
              </div>
            )
          })}
        </div>
      </div>
    </div>
  )
}
