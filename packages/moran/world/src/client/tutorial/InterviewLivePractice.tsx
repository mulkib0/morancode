/**
 * 실전 연동(`live`) 5장 인터뷰 6걸음 UI.
 * 실제 `@morancode/interview` 플러그인 활성화·대화·디스크 `school-bio-atlas-plan/PRD.md` 생성·승인·
 * 구현 준비를 연결하며, `school-bio-atlas/index.html`이 승인 전에 바뀌지 않음을 함께 확인한다.
 * @module @morancode/world/tutorial/InterviewLivePractice
 */

import { useState, type ReactNode } from 'react'
import { LineIcon, PixelIcon } from '../icons.tsx'
import type { TutorialActions } from './contract.ts'
import type { StepKey } from './course.ts'
import type { QuestTranslate } from './quest.ts'
import { activePassed, type TutorialState } from './state.ts'
import type { TutorialLive } from './talk.ts'
import css from './Atlas.module.css'

/** {@link InterviewLivePractice} 컴포넌트 props. */
export type InterviewLivePracticeProps = {
  readonly t: QuestTranslate
  readonly state: TutorialState
  readonly live: TutorialLive
  readonly stepKey: StepKey
  readonly completeIntroSkill: TutorialActions['completeIntroSkill']
  readonly toggleInterviewPlugin: TutorialActions['toggleInterviewPlugin']
  readonly refreshInterview: TutorialActions['refreshInterview']
  readonly startLiveInterview: TutorialActions['startLiveInterview']
  readonly openLiveInterviewReview: TutorialActions['openLiveInterviewReview']
  readonly approveLivePrd: TutorialActions['approveLivePrd']
  readonly finishLiveDesignOnly: TutorialActions['finishLiveDesignOnly']
  readonly handoffLivePrdToCh6: TutorialActions['handoffLivePrdToCh6']
  readonly sendCoachPrompt: TutorialActions['sendCoachPrompt']
}

/**
 * 5장 실전 연동(`introSkill`..`usePrd`) 오른쪽 실습 카드.
 * @param props - 상태, 실시간 인터뷰 스냅샷, 실전 연동 콜백.
 * @returns 현재 걸음의 실전 인터뷰 UI.
 */
export function InterviewLivePractice(props: InterviewLivePracticeProps): ReactNode {
  const {
    t, state, live, stepKey,
    completeIntroSkill, toggleInterviewPlugin, refreshInterview, startLiveInterview,
    openLiveInterviewReview, approveLivePrd, finishLiveDesignOnly, handoffLivePrdToCh6, sendCoachPrompt,
  } = props
  const ok = activePassed(state)[stepKey] === true
  const li = state.liveInterview
  const snap = live.interviewSnapshot
  const busy = live.actionBusy !== null
  const [wrong, setWrong] = useState(false)

  const paper = (title: string, body: ReactNode, sub?: string): ReactNode => (
    <div className={css.paper}>
      <div className={css.appTitle}>
        <PixelIcon name="quill" size={23} />
        <h3>{title}</h3>
        {sub ? <small>{sub}</small> : null}
      </div>
      {live.actionError && <p className={css.task} role="alert">{live.actionError}</p>}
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
            disabled={ok}
            className={ok && idx === 1 ? css.picked : undefined}
            onClick={() => {
              if (idx === 1) {
                setWrong(false)
                completeIntroSkill()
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
        <div className={css.liveActions}>
          <button
            type="button"
            className={css.outline}
            disabled={busy}
            onClick={refreshInterview}
          >
            <LineIcon name="reset" size={14} />{t('tutorial.live.refresh')}
          </button>
          <button
            type="button"
            className={li.pluginEnabled ? css.outline : css.solid}
            disabled={busy || li.pluginEnabled}
            onClick={() => { if (!li.pluginEnabled) toggleInterviewPlugin(true) }}
          >
            {li.pluginEnabled && <LineIcon name="check" size={14} />}
            {t(li.pluginEnabled ? 'tutorial.interview.pluginOn' : 'tutorial.interview.enablePluginAction')}
          </button>
        </div>
      </div>
      <div className={css.tiny}>{t('tutorial.interview.enableScopeNote')}</div>
      {ok && feedback}
    </>, t('tutorial.step.enableInterview.short'))
  }

  if (stepKey === 'interview') {
    const decisions = snap?.state.decisions ?? []
    return paper(t('tutorial.step.interview.title'), <>
      <div className={css.envBanner}>
        <div>
          <strong>{t('tutorial.interview.liveStatusLine', { count: li.decisionCount, phase: li.phase })}</strong>
          <small>{t('tutorial.interview.simLockNotice')}</small>
        </div>
        <div className={css.liveActions}>
          <button
            type="button"
            className={css.outline}
            disabled={busy}
            onClick={refreshInterview}
          >
            <LineIcon name="reset" size={14} />{t('tutorial.live.refresh')}
          </button>
          <button
            type="button"
            className={css.solid}
            disabled={busy || !li.pluginEnabled}
            onClick={() => {
              startLiveInterview({
                chapterScope: 'interview',
                initialGoal: t('tutorial.interview.liveStartPromptCh5'),
              })
            }}
          >
            {t('tutorial.interview.startSessionInterview')}
          </button>
        </div>
      </div>

      {decisions.length > 0 && (
        <div className={css.credCard}>
          <b>{t('tutorial.interview.recordedDecisionsHeading')}</b>
          {decisions.map(dec => (
            <div key={dec.id}>
              <span>{dec.id}. {dec.topic} ({dec.origin})</span>
              <span>{dec.exactGuidanceCopy || dec.answer}</span>
            </div>
          ))}
        </div>
      )}

      {li.memoGuidanceCopy && (
        <div className={css.urlCard}>
          <b>{t('tutorial.interview.capturedGuidanceLabel')}</b>
          <code>{li.memoGuidanceCopy}</code>
        </div>
      )}
      {ok && feedback}
    </>, t('tutorial.step.interview.short'))
  }

  if (stepKey === 'draftPrd') {
    return paper(t('tutorial.step.draftPrd.title'), <>
      <div className={css.envBanner}>
        <div>
          <strong>{t('tutorial.interview.prdFileStatusTitle', { path: li.prdPath })}</strong>
          <small>{t(li.prdExists ? 'tutorial.interview.prdExistsDesc' : 'tutorial.interview.prdMissingDesc', {
            req: li.requirementsCount,
            crit: li.criteriaCount,
          })}</small>
        </div>
        <div className={css.liveActions}>
          <button type="button" className={css.outline} disabled={busy} onClick={refreshInterview}>
            <LineIcon name="reset" size={14} />{t('tutorial.live.refresh')}
          </button>
          <button
            type="button"
            className={css.solid}
            disabled={busy || !li.pluginEnabled}
            onClick={() => { sendCoachPrompt(t('tutorial.interview.requestDraftPrompt')) }}
          >
            {t('tutorial.interview.requestDraftBtn')}
          </button>
        </div>
      </div>
      {snap?.prdMarkdown && <pre className={css.diffBox}>{snap.prdMarkdown}</pre>}
      {ok && feedback}
    </>, t('tutorial.step.draftPrd.short'))
  }

  if (stepKey === 'approvePrd') {
    const reqs = snap?.state.requirements ?? []
    const diff = snap?.diff
    return paper(t('tutorial.step.approvePrd.title'), <>
      {li.externalModified && (
        <p className={css.task} role="alert">{t('tutorial.interview.externalModifiedAlert')}</p>
      )}
      {reqs.length > 0 && (
        <div className={css.credCard}>
          <b>{t('tutorial.interview.mappingTitle')}</b>
          {reqs.map(req => (
            <div key={req.id}>
              <span>{req.id}. {req.title} ({req.criterionIds.join(', ')})</span>
              <span>{req.exactGuidanceCopy || req.summary}</span>
            </div>
          ))}
        </div>
      )}
      {diff?.unifiedDiff && <pre className={css.diffBox}>{diff.unifiedDiff}</pre>}
      {!diff?.unifiedDiff && snap?.prdMarkdown && <pre className={css.diffBox}>{snap.prdMarkdown}</pre>}
      <div className={css.liveActions}>
        <button
          type="button"
          className={css.outline}
          disabled={busy || !li.prdExists}
          onClick={() => { openLiveInterviewReview('edit') }}
        >
          {t('tutorial.interview.openEditorDiffBtn')}
        </button>
        <button
          type="button"
          className={css.solid}
          disabled={busy || !li.prdExists || (li.approvedVersion > 0 && !li.externalModified && !diff?.changedSinceApproval)}
          onClick={approveLivePrd}
        >
          <LineIcon name="check" />{t('tutorial.interview.approveLiveBtn', { v: li.approvedVersion + 1 })}
        </button>
      </div>
      {ok && feedback}
    </>, t('tutorial.step.approvePrd.short'))
  }

  // stepKey === 'usePrd'
  const approvedReqs = snap?.state.latestApproval?.requirements ?? snap?.state.requirements ?? []
  return paper(t('tutorial.step.usePrd.title'), <>
    <div className={css.urlCard}>
      <b>{t('tutorial.interview.approvedSummaryBadge', { v: li.approvedVersion })}</b>
      <span>{li.prdPath} · {li.approvedSha256?.slice(0, 12) ?? ''}</span>
      {li.memoGuidanceCopy && <code>{li.memoGuidanceCopy}</code>}
    </div>
    {approvedReqs.length > 0 && (
      <div className={css.credCard}>
        <b>{t('tutorial.interview.approvedReqsTitle')}</b>
        {approvedReqs.map(req => (
          <div key={req.id}>
            <span>{req.id}. {req.title}</span>
            <span>{req.criterionIds.join(', ')}</span>
          </div>
        ))}
      </div>
    )}
    <div className={css.liveActions}>
      <button
        type="button"
        className={css.outline}
        disabled={busy || li.approvedVersion < 1 || li.externalModified}
        onClick={() => { finishLiveDesignOnly() }}
      >
        {t('tutorial.interview.finishOnlyBtn')}
      </button>
      <button
        type="button"
        className={css.outline}
        disabled={busy || li.approvedVersion < 1}
        onClick={() => { openLiveInterviewReview('implement') }}
      >
        {t('tutorial.interview.openScopeReviewBtn')}
      </button>
      <button
        type="button"
        className={css.solid}
        disabled={busy || li.approvedVersion < 1 || li.externalModified}
        onClick={handoffLivePrdToCh6}
      >
        {t('tutorial.interview.handoffCh6Btn')}
      </button>
    </div>
    {ok && feedback}
  </>, t('tutorial.step.usePrd.short'))
}
