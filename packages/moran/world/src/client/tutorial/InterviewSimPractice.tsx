/**
 * 오프라인 모의 연습(`sim`) 5장 인터뷰 6걸음 UI.
 * 실제 파일(`school-bio-atlas-plan/PRD.md`)이나 플러그인 상태를 건드리지 않고 모의 상태만 갱신한다.
 * @module @morancode/world/tutorial/InterviewSimPractice
 */

import { useState, type ReactNode } from 'react'
import { LineIcon, PixelIcon } from '../icons.tsx'
import { Pills } from './Book.tsx'
import type { TutorialActions } from './contract.ts'
import type { StepKey } from './course.ts'
import type { QuestTranslate } from './quest.ts'
import { activePassed, type TutorialState } from './state.ts'
import css from './Atlas.module.css'

/** {@link InterviewSimPractice} 컴포넌트 props. */
export type InterviewSimPracticeProps = {
  readonly t: QuestTranslate
  readonly state: TutorialState
  readonly stepKey: StepKey
  readonly practice: TutorialActions['practice']
  readonly updateSimInterview: TutorialActions['updateSimInterview']
}

const REQ_CODES = { vis: '[R1·R2]', memo: '[R3 / C4]', secret: '[R4 / C6]' } as const

function buildSimMarkdown(state: TutorialState, t: QuestTranslate): string {
  const sim = state.simInterview
  const visibility = sim.visibilityAnswer || t('tutorial.interview.visOptTeacherOnly')
  const memo = sim.memoText || t('tutorial.interview.memoPromptColor')
  return [
    t('tutorial.interview.simMdHeader'),
    '',
    t('tutorial.interview.simMdDecisionsHeading'),
    `- **D1. ${t('tutorial.interview.simMdD1Topic')}** [${t('tutorial.interview.originUser')}] (R1, R2, C2, C3): ${visibility}`,
    `- **D2. ${t('tutorial.interview.simMdD2Topic')}** [${t('tutorial.interview.originUser')}] (R3, C4): \`${memo}\``,
    `- **D3. ${t('tutorial.interview.simMdD3Topic')}** [${t('tutorial.interview.originLesson')}] (R4, C6): ${t('tutorial.interview.lessonSecretRule')}`,
    ...(sim.deferredTopic ? [`- **D4.** [${t('tutorial.interview.statusDeferred')}]: ${sim.deferredTopic}`] : []),
    '',
    t('tutorial.interview.simMdReqsHeading'),
    `- **R1.** [${t('tutorial.interview.originUser')} · D1 · C2]: ${t('tutorial.interview.simMdR1')}`,
    `- **R2.** [${t('tutorial.interview.originUser')} · D1 · C3]: ${t('tutorial.interview.simMdR2')}`,
    `- **R3.** [${t('tutorial.interview.originUser')} · D2 · C4]: ${t('tutorial.interview.simMdR3')} \`${memo}\``,
    `- **R4.** [${t('tutorial.interview.originLesson')} · D3 · C6]: ${t('tutorial.interview.simMdR4')}`,
    '',
    t('tutorial.interview.simMdKeepHeading'),
    `- ${t('tutorial.interview.simMdKeepBody')}`,
    '',
    t('tutorial.interview.simMdExcludeHeading'),
    `- ${t('tutorial.interview.simMdExcludeBody')}`,
    '',
    t('tutorial.interview.simMdCriteriaHeading'),
    `- [ ] **C1** (R1): ${t('tutorial.interview.simMdC1')}`,
    `- [ ] **C2** (R1, R2): ${t('tutorial.interview.simMdC2')}`,
    `- [ ] **C3** (R2): ${t('tutorial.interview.simMdC3')}`,
    `- [ ] **C4** (R3): ${t('tutorial.interview.simMdC4')} \`${memo}\``,
  ].join('\n')
}

/**
 * 5장 오프라인 모의 연습(`introSkill`..`usePrd`) 전용 UI.
 * @param props - 번역 함수, 튜토리얼 상태, 상태 갱신 콜백.
 * @returns 모의 실습 종이 카드 UI.
 */
export function InterviewSimPractice(props: InterviewSimPracticeProps): ReactNode {
  const { t, state, stepKey, practice, updateSimInterview } = props
  const ok = activePassed(state)[stepKey] === true
  const sim = state.simInterview

  const [wrong, setWrong] = useState(false)
  const [customMemo, setCustomMemo] = useState(sim.memoChoice === 'custom' ? sim.memoText : '')
  const [deferInput, setDeferInput] = useState(sim.deferredTopic)
  const [draftText, setDraftText] = useState(() => buildSimMarkdown(state, t))
  const [reviseVisibility, setReviseVisibility] = useState(false)

  const paper = (title: string, body: ReactNode, sub?: string): ReactNode => (
    <div className={css.paper}>
      <div className={css.appTitle}>
        <PixelIcon name="quill" size={23} />
        <h3>{title}</h3>
        {sub ? <small>{sub}</small> : null}
      </div>
      {body}
      {wrong && <p className={css.task} role="alert">{t(`tutorial.step.${stepKey}.hint`)}</p>}
    </div>
  )

  const feedback = <p className={css.result}><LineIcon name="check" />{t(`tutorial.step.${stepKey}.feedback`)}</p>

  if (stepKey === 'introSkill') {
    return paper(t('tutorial.step.introSkill.title'), <>
      <div className={css.duo}>
        <div className={css.urlCard}>
          <b>{t('tutorial.interview.compareFastHead')}</b>
          <span>{t('tutorial.interview.compareFastBody')}</span>
        </div>
        <div className={css.urlCard}>
          <b>{t('tutorial.interview.compareAskHead')}</b>
          <span>{t('tutorial.interview.compareAskBody')}</span>
        </div>
      </div>
      <p className={css.fieldname}>{t('tutorial.interview.introQuizPrompt')}</p>
      <div className={css.choices}>
        {[
          t('tutorial.interview.introQuizOpt0'),
          t('tutorial.interview.introQuizOpt1'),
          t('tutorial.interview.introQuizOpt2'),
        ].map((label, idx) => (
          <button
            key={label}
            type="button"
            className={ok && idx === 1 ? css.picked : undefined}
            disabled={ok}
            onClick={() => {
              if (idx === 1) {
                setWrong(false)
                updateSimInterview({ step18Checked: true }, 'introSkill')
              } else {
                setWrong(true)
              }
            }}
          >
            <span className={css.opt}>{idx + 1}</span>
            {label}
            {ok && idx === 1 && <LineIcon name="check" />}
          </button>
        ))}
      </div>
      {ok && feedback}
    </>, t('tutorial.step.introSkill.short'))
  }

  if (stepKey === 'enableInterview') {
    return paper(t('tutorial.step.enableInterview.title'), <>
      <div className={css.envBanner}>
        <div>
          <strong>{t('tutorial.interview.pluginRowTitle')}</strong>
          <small>{t('tutorial.interview.pluginRowDesc')}</small>
        </div>
        <button
          type="button"
          className={sim.enabled ? css.outline : css.solid}
          aria-pressed={sim.enabled}
          onClick={() => {
            const nextOn = !sim.enabled
            updateSimInterview({ enabled: nextOn }, nextOn ? 'enableInterview' : undefined)
          }}
        >
          {t(sim.enabled ? 'tutorial.interview.pluginOn' : 'tutorial.interview.pluginOff')}
        </button>
      </div>
      <div className={css.tiny}>{t('tutorial.interview.enableScopeNote')}</div>
      {ok && feedback}
    </>, t('tutorial.step.enableInterview.short'))
  }

  if (stepKey === 'interview') {
    const colorText = t('tutorial.interview.memoPromptColor')
    const actionText = t('tutorial.interview.memoPromptAction')
    const visTeacherOnly = t('tutorial.interview.visOptTeacherOnly')
    const visAllDirect = t('tutorial.interview.visOptAllDirect')
    const ready = sim.visibilityAnswer !== '' && sim.memoText.trim() !== ''

    return paper(t('tutorial.step.interview.title'), <>
      <div className={css.envBanner}>
        <div>
          <strong>{t('tutorial.interview.simLockNotice')}</strong>
          <small>{t('tutorial.interview.oneQuestionRule')}</small>
        </div>
      </div>

      {sim.visibilityAnswer === '' || reviseVisibility ? (
        <div className={css.credCard}>
          <b>{t('tutorial.interview.q1Title')}</b>
          <div className={css.choices}>
            {[visTeacherOnly, visAllDirect].map((opt, idx) => (
              <button
                key={opt}
                type="button"
                onClick={() => {
                  setWrong(false)
                  setReviseVisibility(false)
                  updateSimInterview({
                    visibilityAnswer: opt,
                    currentQuestion: 2,
                    ...(sim.visibilityAnswer !== '' ? { revisedOnce: true } : {}),
                  })
                  if (idx === 1) setWrong(true)
                }}
              >
                <span className={css.opt}>{idx + 1}</span>
                {opt}
              </button>
            ))}
          </div>
        </div>
      ) : (
        <div className={css.urlCard}>
          <div>
            <b>{t('tutorial.interview.recordedVisibility')}</b>: {sim.visibilityAnswer}
          </div>
          <button
            type="button"
            className={css.txt}
            onClick={() => { setReviseVisibility(true) }}
          >
            {t('tutorial.interview.revisePrev')}
          </button>
        </div>
      )}

      {sim.visibilityAnswer !== '' && (
        <div className={css.credCard}>
          <b>{t('tutorial.interview.q2Title')}</b>
          <div className={css.choices}>
            <button
              type="button"
              className={sim.memoChoice === 'color' ? css.picked : undefined}
              onClick={() => {
                setWrong(false)
                updateSimInterview({ memoChoice: 'color', memoText: colorText, currentQuestion: 3 })
              }}
            >
              <span className={css.opt}>1</span>
              {t('tutorial.interview.memoOptColor')}
              {sim.memoChoice === 'color' && <LineIcon name="check" />}
            </button>
            <button
              type="button"
              className={sim.memoChoice === 'action' ? css.picked : undefined}
              onClick={() => {
                setWrong(false)
                updateSimInterview({ memoChoice: 'action', memoText: actionText, currentQuestion: 3 })
              }}
            >
              <span className={css.opt}>2</span>
              {t('tutorial.interview.memoOptAction')}
              {sim.memoChoice === 'action' && <LineIcon name="check" />}
            </button>
          </div>
          <div className={css.liveActions}>
            <input
              type="text"
              maxLength={80}
              placeholder={t('tutorial.interview.customMemoPlaceholder')}
              value={customMemo}
              onChange={(e) => { setCustomMemo(e.target.value) }}
            />
            <button
              type="button"
              className={css.outline}
              disabled={customMemo.trim().length < 2}
              onClick={() => {
                updateSimInterview({ memoChoice: 'custom', memoText: customMemo.trim(), currentQuestion: 3 })
              }}
            >
              {t('tutorial.interview.applyCustomMemo')}
            </button>
          </div>
        </div>
      )}

      <div className={css.liveActions}>
        <input
          type="text"
          maxLength={60}
          placeholder={t('tutorial.interview.deferInputPlaceholder')}
          value={deferInput}
          onChange={(e) => { setDeferInput(e.target.value) }}
        />
        <button
          type="button"
          className={css.outline}
          disabled={deferInput.trim() === ''}
          onClick={() => {
            updateSimInterview({ deferredTopic: deferInput.trim() })
          }}
        >
          {t('tutorial.interview.deferBtn')}
        </button>
      </div>

      {!ok ? (
        <button
          type="button"
          className={`${css.solid} ${css.full}`}
          disabled={!ready}
          onClick={() => {
            updateSimInterview({ currentQuestion: 4 }, 'interview')
          }}
        >
          {t('tutorial.interview.finishInterviewBtn')}
        </button>
      ) : feedback}
    </>, t('tutorial.step.interview.short'))
  }

  if (stepKey === 'draftPrd') {
    const memoDisplay = sim.memoText || t('tutorial.interview.memoPromptColor')
    return paper(t('tutorial.step.draftPrd.title'), <>
      <div className={css.tiny}>{t('tutorial.interview.planPathBadge')}</div>
      <div className={css.credCard}>
        <b>{t('tutorial.interview.mappingTitle')}</b>
        <div><span>{REQ_CODES.vis} {t('tutorial.interview.originUser')}</span> → <span>{sim.visibilityAnswer || t('tutorial.interview.visOptTeacherOnly')}</span></div>
        <div><span>{REQ_CODES.memo} {t('tutorial.interview.originUser')}</span> → <code>{memoDisplay}</code></div>
        <div><span>{REQ_CODES.secret} {t('tutorial.interview.originLesson')}</span> → <span>{t('tutorial.interview.lessonSecretRule')}</span></div>
      </div>
      {sim.draftGenerated ? (
        <>
          <pre className={css.diffBox}>{buildSimMarkdown(state, t)}</pre>
          {ok && feedback}
        </>
      ) : (
        <button
          type="button"
          className={`${css.solid} ${css.full}`}
          onClick={() => {
            const md = buildSimMarkdown(state, t)
            setDraftText(md)
            updateSimInterview({ draftGenerated: true, approvedMarkdown: md }, 'draftPrd')
          }}
        >
          {t('tutorial.interview.generateDraftBtn')}
        </button>
      )}
    </>, t('tutorial.step.draftPrd.short'))
  }

  if (stepKey === 'approvePrd') {
    return paper(t('tutorial.step.approvePrd.title'), <>
      <label>
        <span className={css.fieldname}>{t('tutorial.interview.editPrdLabel')}</span>
        <textarea
          rows={8}
          value={draftText}
          onChange={(e) => {
            setDraftText(e.target.value)
            updateSimInterview({ draftEdited: true })
          }}
        />
      </label>
      <div className={css.liveActions}>
        {!ok ? (
          <button
            type="button"
            className={`${css.solid} ${css.full}`}
            disabled={draftText.trim() === ''}
            onClick={() => {
              updateSimInterview({
                approvedVersion: Math.max(1, sim.approvedVersion || 1),
                approvedMarkdown: draftText,
              }, 'approvePrd')
            }}
          >
            <LineIcon name="check" />{t('tutorial.interview.approveV1Btn')}
          </button>
        ) : feedback}
      </div>
    </>, t('tutorial.step.approvePrd.short'))
  }

  // stepKey === 'usePrd'
  const reqIds = ['R1', 'R2', 'R3', 'R4'] as const
  return paper(t('tutorial.step.usePrd.title'), <>
    <div className={css.urlCard}>
      <b>{t('tutorial.interview.approvedSummaryBadge', { v: Math.max(1, sim.approvedVersion) })}</b>
      <code>{sim.memoText || t('tutorial.interview.memoPromptColor')}</code>
    </div>
    <p className={css.fieldname}>{t('tutorial.interview.selectScopeLabel')}</p>
    <Pills
      labels={reqIds.map(id => id)}
      selected={-1}
      choose={(i) => {
        const picked = reqIds[i]
        if (!picked) return
        const next = sim.selectedReqIds.includes(picked)
          ? sim.selectedReqIds.filter(x => x !== picked)
          : [...sim.selectedReqIds, picked]
        if (next.length > 0) updateSimInterview({ selectedReqIds: next })
      }}
    />
    <div className={css.tiny}>{t('tutorial.interview.selectedListText', { list: sim.selectedReqIds.join(', ') })}</div>
    <div className={css.liveActions}>
      <button
        type="button"
        className={css.outline}
        onClick={() => {
          updateSimInterview({ finishedDesignOnlyOnce: true })
        }}
      >
        {t('tutorial.interview.finishOnlyBtn')}
      </button>
      {!ok && (
        <button
          type="button"
          className={css.solid}
          onClick={() => {
            updateSimInterview({ handoffPrepared: true }, 'usePrd')
            practice({}, true)
          }}
        >
          {t('tutorial.interview.handoffCh6Btn')}
        </button>
      )}
    </div>
    {sim.finishedDesignOnlyOnce && <p className={css.tiny}>{t('tutorial.interview.finishedDesignNote')}</p>}
    {ok && feedback}
  </>, t('tutorial.step.usePrd.short'))
}
