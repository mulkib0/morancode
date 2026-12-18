/**
 * 실전 연동(`track === 'live'`) 모드에서 오른쪽 실습 패널을 그린다.
 * 1·2·6장에서는 선생님의 실제 `school-bio-atlas/index.html` 미리보기와 검증을,
 * 3·4·5장에서는 실제 Git/GitHub, Vercel 배포·공개 확인, Supabase DB/Storage/RLS 연동을 수행한다.
 */
import { useEffect, useState, type ReactNode } from 'react'
import { LineIcon, PixelIcon } from '../icons.tsx'
import { Card, observations, Pills } from './Book.tsx'
import type { TutorialActions } from './contract.ts'
import { chapterOf, stepAt, stepIndexOf } from './course.ts'
import { InterviewLivePractice } from './InterviewLivePractice.tsx'
import { Practice } from './Practice.tsx'
import type { QuestTranslate } from './quest.ts'
import { RealAppFrame } from './RealAppFrame.tsx'
import { activePassed, type TutorialState } from './state.ts'
import type { TutorialLive } from './talk.ts'
import css from './Atlas.module.css'

/** LivePractice 컴포넌트 props. */
export type LivePracticeProps = {
  readonly t: QuestTranslate
  readonly state: TutorialState
  readonly live: TutorialLive
} & Pick<
  TutorialActions,
  | 'practice'
  | 'verifyLiveStep'
  | 'exhibit'
  | 'openGallery'
  | 'jump'
  | 'openApp'
  | 'openInBrowser'
  | 'refreshPreview'
  | 'refreshEnv'
  | 'gitInspect'
  | 'gitPrepare'
  | 'gitCommit'
  | 'gitCompare'
  | 'vercelDeploy'
  | 'vercelVerify'
  | 'supabaseProvision'
  | 'supabaseAudit'
  | 'sendCoachPrompt'
  | 'recordPreviewEvent'
  | 'updateLive'
  | 'completeIntroSkill'
  | 'toggleInterviewPlugin'
  | 'refreshInterview'
  | 'startLiveInterview'
  | 'openLiveInterviewReview'
  | 'approveLivePrd'
  | 'finishLiveDesignOnly'
  | 'handoffLivePrdToCh6'
  | 'sendApprovedPrdImplementation'
  | 'updateSimInterview'
>

/**
 * 실전 연동 오른쪽 실습 화면.
 * @param props - 상태, 실시간 환경 정보, 실전 Remote 동작 콜백.
 * @returns 현재 걸음의 실전 실습 UI.
 */
export function LivePractice(props: LivePracticeProps): ReactNode {
  const {
    t, state, live, practice, verifyLiveStep, exhibit, openGallery, jump, openApp, openInBrowser,
    refreshPreview, refreshEnv, gitInspect, gitPrepare, gitCommit, gitCompare, vercelDeploy, vercelVerify,
    supabaseProvision, supabaseAudit, sendCoachPrompt, recordPreviewEvent, updateLive,
    completeIntroSkill, toggleInterviewPlugin, refreshInterview, startLiveInterview, openLiveInterviewReview,
    approveLivePrd, finishLiveDesignOnly, handoffLivePrdToCh6, sendApprovedPrdImplementation, updateSimInterview,
  } = props
  const step = stepAt(state.step)
  const { key } = step
  const ok = activePassed(state)[key] === true
  const data = state.atlas
  const model = observations(t, data)
  const { places } = model
  const env = live.env
  const busy = live.actionBusy !== null

  const [commitMsg, setCommitMsg] = useState('')
  const [repoName, setRepoName] = useState(state.live.repoName || 'school-bio-atlas')
  const [createRemote, setCreateRemote] = useState(true)
  const [confirmScope, setConfirmScope] = useState(false)
  const [confirmNoPii, setConfirmNoPii] = useState(false)
  const [vercelProject, setVercelProject] = useState(state.live.vercelProject || 'school-bio-atlas')
  const [vercelTeam, setVercelTeam] = useState('')
  const [supabaseRef, setSupabaseRef] = useState(state.live.supabaseRef || '')
  const [compareTab, setCompareTab] = useState<'v1' | 'v2'>('v2')
  const [showDiff, setShowDiff] = useState(false)
  const [checks, setChecks] = useState<number[]>([])
  const [wrong, setWrong] = useState(false)
  const [permChoice, setPermChoice] = useState(-1)
  const [customTitle, setCustomTitle] = useState(data.title || t('tutorial.atlas.title'))
  const [customQuestion, setCustomQuestion] = useState(data.question || t('tutorial.atlas.defaultQuestion'))
  const [copiedText, setCopiedText] = useState('')

  useEffect(() => {
    setWrong(false)
    setChecks([])
    if (key === 'commit') setCommitMsg(data.commit || t('tutorial.atlas.v1'))
    else if (key === 'second') setCommitMsg(t('tutorial.atlas.v2'))
  }, [key])

  useEffect(() => {
    if (env === null) return
    if (vercelTeam === '' && env.vercel.teams.length > 0) {
      setVercelTeam(env.vercel.teams[0]?.id ?? '')
    }
    if (supabaseRef === '' && state.live.supabaseRef !== null) {
      setSupabaseRef(state.live.supabaseRef)
    }
  }, [env, state.live.supabaseRef, vercelTeam, supabaseRef])

  useEffect(() => {
    if (key === 'prep') gitInspect()
    if (key === 'compare' && live.gitCompare === null && state.live.v1Commit !== null) {
      gitCompare(state.live.v1Commit, state.live.v2Commit ?? undefined)
    }
  }, [key])

  const copyText = (value: string): void => {
    setCopiedText(value)
    if ('clipboard' in navigator) {
      void navigator.clipboard.writeText(value).catch(() => {
        // Clipboard access can fail in non-focused test environments; keep inline feedback safe.
      })
    }
  }

  const paper = (name: string, content: ReactNode, sub?: string, icon = chapterOf(step).icon): ReactNode => (
    <div className={css.paper}>
      <div className={css.appTitle}>
        <PixelIcon name={icon} size={23} />
        <h3>{name}</h3>
        {sub !== undefined && sub !== '' && <small>{sub}</small>}
      </div>
      {live.actionError !== null && (
        <div className={css.alertBox} role="alert">
          <p>{live.actionError}</p>
        </div>
      )}
      {content}
      {wrong && <p className={css.task} role="alert">{t(`tutorial.step.${key}.hint`)}</p>}
    </div>
  )

  const realFrame = (externalUrl?: string | null): ReactNode => (
    <RealAppFrame
      t={t}
      packedHtml={live.previewHtml}
      previewVersion={live.previewVersion}
      externalUrl={externalUrl ?? null}
      appPath={state.appPath}
      checks={live.previewChecks}
      missingReasons={live.missingReasons}
      secretIssues={live.secretIssues}
      events={live.previewEvents}
      interactive={live.interactive}
      onRefresh={refreshPreview}
      onOpenFile={openApp}
      onOpenBrowser={openInBrowser}
      onPreviewEvent={recordPreviewEvent}
    />
  )

  const resultBadge = <p className={css.result}><LineIcon name="check" />{t(`tutorial.step.${key}.feedback`)}</p>

  // 1·2·6장 및 3장 메모 작성: 실제 AI가 만든 school-bio-atlas/index.html 표시
  if (key === 'ask' && live.previewHtml === null) {
    return (
      <Practice
        t={t}
        state={state}
        practice={practice}
        updateSimInterview={updateSimInterview}
        exhibit={exhibit}
        openGallery={openGallery}
        jump={jump}
      />
    )
  }

  if (key === 'introSkill' || key === 'enableInterview' || key === 'interview' || key === 'draftPrd' || key === 'approvePrd' || key === 'usePrd') {
    return (
      <InterviewLivePractice
        t={t}
        state={state}
        live={live}
        stepKey={key}
        completeIntroSkill={completeIntroSkill}
        toggleInterviewPlugin={toggleInterviewPlugin}
        refreshInterview={refreshInterview}
        startLiveInterview={startLiveInterview}
        openLiveInterviewReview={openLiveInterviewReview}
        approveLivePrd={approveLivePrd}
        finishLiveDesignOnly={finishLiveDesignOnly}
        handoffLivePrdToCh6={handoffLivePrdToCh6}
        sendCoachPrompt={sendCoachPrompt}
      />
    )
  }

  if (key === 'ask' || key === 'edit' || key === 'feature' || key === 'bug' || key === 'memo') {
    return paper(t('tutorial.atlas.mine'), realFrame(), state.live.projectDir ?? undefined, 'leaf')
  }

  if (key === 'own') {
    const li = state.liveInterview
    const ch7Ready = live.previewChecks.some(c => c.id === 'campusMap' && c.ok)
      && live.previewChecks.some(c => c.id === 'seasonFilter' && c.ok)
      && live.previewChecks.some(c => c.id === 'distinctCounts' && c.ok)
      && live.previewChecks.some(c => c.id === 'inquiryQuestion' && c.ok)
    const canSendV2 = li.pluginEnabled && li.ch7ExtendedApprovedVersion >= 2 && !li.externalModified
    return paper(t('tutorial.atlas.shared'), <>
      <div className={css.envBanner}>
        <div>
          <strong>{t('tutorial.interview.ch7ExtendPrdTitle')}</strong>
          <small>{t('tutorial.interview.ch7ExtendPrdBody')}</small>
        </div>
        <div className={css.liveActions}>
          <button
            type="button"
            className={css.outline}
            disabled={busy || !li.pluginEnabled}
            onClick={() => {
              startLiveInterview({
                chapterScope: 'own',
                extendApproved: true,
                initialGoal: t('tutorial.interview.ch7LiveStartPrompt'),
              })
            }}
          >
            {t('tutorial.interview.startCh7InterviewBtn')}
          </button>
          <button
            type="button"
            className={css.outline}
            disabled={busy || !li.prdExists}
            onClick={() => { openLiveInterviewReview('diff') }}
          >
            {t('tutorial.interview.openEditorDiffBtn')}
          </button>
          <button
            type="button"
            className={css.solid}
            disabled={busy || !canSendV2}
            onClick={() => {
              sendApprovedPrdImplementation({
                note: t('tutorial.interview.ch7ImplNote'),
              })
            }}
          >
            {t('tutorial.interview.sendV2ImplBtn')}
          </button>
        </div>
      </div>
      {li.externalModified && <p className={css.task} role="alert">{t('tutorial.interview.externalModifiedAlert')}</p>}
      {realFrame()}
      {ch7Ready && <div className={css.result}><LineIcon name="check" />{t('tutorial.step.own.feedback')}</div>}
    </>, state.live.projectDir ?? undefined, 'leaf')
  }

  if (key === 'open' || key === 'test' || key === 'verify' || key === 'explore') {
    return paper(t('tutorial.atlas.mine'), <>
      {realFrame()}
      {key === 'explore' && (
        <div className={css.liveVerifyBox}>
          <Pills labels={places} selected={data.zone} choose={(zone) => { practice({ zone }) }} />
          <Pills labels={model.seasons} selected={data.season} choose={(season) => { practice({ season }) }} />
        </div>
      )}
      {ok ? resultBadge : (
        <button
          type="button"
          className={`${css.solid} ${css.full}`}
          disabled={live.previewHtml === null}
          onClick={() => {
            if (key === 'explore' && (data.zone !== 0 || data.season !== 0)) { setWrong(true); return }
            verifyLiveStep(key === 'test' ? { added: true, tested: true } : {})
          }}
        >
          <LineIcon name="check" />{t('tutorial.live.confirmObserved')}
        </button>
      )}
    </>, t(`tutorial.step.${key}.short`), 'leaf')
  }

  if (key === 'exhibit') {
    return paper(t('tutorial.chapter.first.title'), <>
      {realFrame()}
      <div className={css.fieldname}>{t('tutorial.atlas.place')}</div>
      <Pills labels={places} selected={data.place} choose={(place) => { if (place !== data.place) practice({ place }) }} />
      {state.appPath === null
        ? <button type="button" className={css.outline} onClick={() => { jump(0) }}>{t('tutorial.open.missing')}</button>
        : (
          <button
            type="button"
            disabled={data.place < 0}
            className={`${css.solid} ${css.full}`}
            onClick={ok ? openGallery : exhibit}
          >
            <PixelIcon name="star" size={17} />{t(ok ? 'tutorial.end.gallery' : 'tutorial.exhibit.cta')}
          </button>
        )}
    </>, t('tutorial.atlas.mine'), 'leaf')
  }

  if (key === 'interpret') {
    const bed = model.rows.filter(r => r.place === 0 && r.season === 0)
    return paper([places[0], model.seasons[0]].join(' · '), <>
      {realFrame()}
      <div className={css.cards}>
        {bed.map(row => <Card key={row.src} row={row} t={t} model={model} />)}
      </div>
      <p className={css.fieldname}>{t('tutorial.atlas.distinct')}</p>
      <div className={css.choices}>
        {[t('tutorial.atlas.oneName'), t('tutorial.atlas.twoNames')].map((label, i) => (
          <button
            type="button"
            key={label}
            disabled={ok}
            className={ok && i === 0 ? css.picked : undefined}
            onClick={() => { if (i === 0) verifyLiveStep(); else setWrong(true) }}
          >
            <span className={css.opt}>{i + 1}</span>
            {label}
            {ok && i === 0 && <LineIcon name="check" />}
          </button>
        ))}
      </div>
    </>, t('tutorial.atlas.compare'), 'leaf')
  }

  if (key === 'question') {
    return paper(t('tutorial.atlas.custom'), <>
      {realFrame()}
      <label>
        <span className={css.fieldname}>{t('tutorial.atlas.bookTitle')}</span>
        <input maxLength={36} value={customTitle} onChange={(e) => { setCustomTitle(e.target.value) }} />
      </label>
      <label>
        <span className={css.fieldname}>{t('tutorial.atlas.question')}</span>
        <textarea maxLength={120} rows={3} value={customQuestion} onChange={(e) => { setCustomQuestion(e.target.value) }} />
      </label>
      <div className={css.liveActions}>
        <button
          type="button"
          className={css.outline}
          disabled={!customTitle.trim() || customQuestion.trim().length < 5}
          onClick={() => {
            sendCoachPrompt(
              t('tutorial.live.questionPrompt', { title: customTitle.trim(), question: customQuestion.trim() }),
            )
          }}
        >
          {t('tutorial.live.askAiUpdate')}
        </button>
        <button
          type="button"
          className={css.solid}
          disabled={!customTitle.trim() || customQuestion.trim().length < 5}
          onClick={() => { verifyLiveStep({ title: customTitle.trim(), question: customQuestion.trim() }) }}
        >
          {t('tutorial.atlas.apply')}
        </button>
      </div>
      {state.live.vercelUrl !== null && (
        <button
          type="button"
          className={`${css.outline} ${css.full}`}
          disabled={busy}
          onClick={() => {
            vercelDeploy({ confirmPublic: true, projectName: vercelProject, ...(vercelTeam ? { team: vercelTeam } : {}) })
          }}
        >
          {busy ? t('tutorial.live.working') : t('tutorial.live.redeployNow')}
        </button>
      )}
    </>, undefined, 'leaf')
  }

  if (key === 'save') {
    return paper(t('tutorial.atlas.title'), <>
      <div className={css.finalBar}>
        <Card row={model.own} t={t} model={model} inspect={() => { practice({ inspected: true }) }} />
        {state.appPath === null
          ? <button type="button" className={css.outline} onClick={() => { jump(stepIndexOf('own')) }}>{t('tutorial.open.missing')}</button>
          : (
            <button
              type="button"
              disabled={!data.inspected}
              className={css.solid}
              onClick={ok ? openGallery : exhibit}
            >
              <PixelIcon name="star" size={16} />{t(ok ? 'tutorial.end.gallery' : 'tutorial.exhibit.cta')}
            </button>
          )}
      </div>
      {!data.inspected && (
        <button type="button" className={`${css.outline} ${css.full}`} onClick={() => { practice({ inspected: true }) }}>
          {t('tutorial.live.confirmFirstCard')}
        </button>
      )}
      {realFrame(state.live.vercelUrl)}
    </>, t('tutorial.atlas.mine'), 'book')
  }

  // ---- 3장: Git & GitHub ----
  if (key === 'prep' || key === 'commit' || key === 'second' || key === 'compare') {
    const git = env?.git
    const envSummary = (
      <div className={css.envBanner}>
        <div>
          <b>{t('tutorial.live.githubStatus')}</b>
          <small>
            {git === undefined ? t('tutorial.live.checking')
              : !git.gitInstalled ? t('tutorial.live.gitMissing')
                : git.ghLoggedIn ? t('tutorial.live.ghSignedIn', { user: git.ghUser ?? '' })
                  : t('tutorial.live.ghNotSignedIn')}
          </small>
        </div>
        <button type="button" className={css.txt} onClick={() => { refreshEnv(); if (key === 'prep') gitInspect() }} disabled={live.envBusy}>
          <LineIcon name="reset" size={14} />{t('tutorial.live.refresh')}
        </button>
      </div>
    )

    if (key === 'prep') {
      const entries = live.gitFiles?.entries ?? []
      const safeFiles = entries.filter(e => e.kind === 'app').map(e => e.path)
      return paper(t('tutorial.atlas.files'), <>
        {envSummary}
        <div className={css.tiny}>{state.live.projectDir ?? '-'}</div>
        <div className={css.fileList}>
          {entries.map(entry => (
            <div key={entry.path} className={css.fileline}>
              <span>{entry.path}</span>
              <small className={entry.kind === 'app' ? css.checkOk : css.checkMiss}>
                {entry.kind === 'app' ? t('tutorial.live.fileInclude') : t('tutorial.live.fileExclude')}
              </small>
            </div>
          ))}
        </div>
        {ok ? resultBadge : (
          <button
            type="button"
            className={`${css.solid} ${css.full}`}
            disabled={busy || safeFiles.length === 0}
            onClick={() => { gitPrepare(safeFiles) }}
          >
            {busy ? t('tutorial.live.working') : t('tutorial.live.prepareRepo')}
          </button>
        )}
      </>, t('tutorial.live.serviceGithub'))
    }

    if (key === 'commit' || key === 'second') {
      const tag = key === 'commit' ? 'atlas-v1' : 'atlas-v2'
      return paper(t(key === 'commit' ? 'tutorial.atlas.commit' : 'tutorial.step.second.title'), <>
        {envSummary}
        {key === 'commit' && (
          <label>
            <span className={css.fieldname}>{t('tutorial.live.repoName')}</span>
            <input maxLength={80} value={repoName} onChange={(e) => { setRepoName(e.target.value) }} />
          </label>
        )}
        <label>
          <span className={css.fieldname}>{t('tutorial.atlas.description')}</span>
          <input maxLength={80} value={commitMsg} onChange={(e) => { setCommitMsg(e.target.value) }} />
        </label>
        <label className={css.checkRow}>
          <input type="checkbox" checked={createRemote} onChange={(e) => { setCreateRemote(e.target.checked) }} />
          <span>{t('tutorial.live.pushPrivateGithub')}</span>
        </label>
        <button
          type="button"
          className={`${css.solid} ${css.full}`}
          disabled={busy || !commitMsg.trim()}
          onClick={() => {
            gitCommit(commitMsg.trim(), {
              tag,
              push: createRemote && Boolean(git?.ghLoggedIn),
              createRemote: createRemote && git?.remoteUrl === null,
              repoName,
              visibility: 'private',
            })
          }}
        >
          {busy ? t('tutorial.live.working') : t(key === 'commit' ? 'tutorial.atlas.keepOne' : 'tutorial.atlas.keepTwo')}
        </button>
        {state.live.v1Commit !== null && (
          <div className={css.tiny}>
            {state.live.v2Commit !== null
              ? t('tutorial.live.commitPair', { v1: state.live.v1Commit, v2: state.live.v2Commit })
              : t('tutorial.live.commitSingle', { v1: state.live.v1Commit })}
          </div>
        )}
        {state.live.repoUrl !== null && (
          <a className={css.extLink} href={state.live.repoUrl} target="_blank" rel="noopener noreferrer">
            <LineIcon name="external" size={14} />{state.live.repoUrl}
          </a>
        )}
      </>, t('tutorial.atlas.private'))
    }

    // compare
    const cmp = live.gitCompare
    return paper(t('tutorial.atlas.compare'), <>
      {envSummary}
      <div className={css.liveActions}>
        <Pills
          labels={[
            t('tutorial.live.v1Label', { label: t('tutorial.atlas.first') }),
            t('tutorial.live.v2Label', { label: t('tutorial.atlas.v2') }),
          ]}
          selected={compareTab === 'v1' ? 0 : 1}
          choose={(i) => { setCompareTab(i === 0 ? 'v1' : 'v2') }}
        />
        <button
          type="button"
          className={css.outline}
          disabled={busy}
          onClick={() => { gitCompare(state.live.v1Commit ?? undefined, state.live.v2Commit ?? undefined) }}
        >
          {t('tutorial.live.loadDiff')}
        </button>
      </div>
      {cmp !== null && cmp.ok && (
        <RealAppFrame
          t={t}
          packedHtml={compareTab === 'v1' ? cmp.baseHtml : cmp.headHtml}
          previewVersion={compareTab === 'v1' ? 1 : 2}
          appPath={state.appPath}
          checks={[]}
          missingReasons={[]}
          secretIssues={[]}
          events={[]}
          interactive={live.interactive}
          onRefresh={() => { gitCompare(state.live.v1Commit ?? undefined, state.live.v2Commit ?? undefined) }}
          onOpenFile={openApp}
          onOpenBrowser={openInBrowser}
          onPreviewEvent={recordPreviewEvent}
        />
      )}
      {cmp !== null && cmp.diff !== '' && (
        <>
          <button type="button" className={css.txt} onClick={() => { setShowDiff(v => !v) }}>
            {t(showDiff ? 'tutorial.live.hideDiff' : 'tutorial.live.showDiff')}
          </button>
          {showDiff && <pre className={css.diffBox}>{cmp.diff}</pre>}
        </>
      )}
    </>, t('tutorial.live.serviceGithub'))
  }

  // ---- 4장: Vercel 배포 및 두 기기 확인 ----
  if (key === 'deploy' || key === 'garden' || key === 'pond' || key === 'devices') {
    const vercel = env?.vercel
    const url = state.live.vercelUrl
    const envSummary = (
      <div className={css.envBanner}>
        <div>
          <b>{t('tutorial.live.vercelStatus')}</b>
          <small>
            {vercel === undefined ? t('tutorial.live.checking')
              : !vercel.installed ? t('tutorial.live.vercelMissing')
                : vercel.loggedIn ? t('tutorial.live.vercelSignedIn', { user: vercel.username ?? '' })
                  : t('tutorial.live.vercelNotSignedIn')}
          </small>
        </div>
        <button type="button" className={css.txt} onClick={refreshEnv} disabled={live.envBusy}>
          <LineIcon name="reset" size={14} />{t('tutorial.live.refresh')}
        </button>
      </div>
    )

    if (key === 'deploy') {
      return paper(t('tutorial.atlas.address'), <>
        {envSummary}
        <label>
          <span className={css.fieldname}>{t('tutorial.live.vercelProject')}</span>
          <input maxLength={80} value={vercelProject} onChange={(e) => { setVercelProject(e.target.value) }} />
        </label>
        {vercel && vercel.teams.length > 0 && (
          <label>
            <span className={css.fieldname}>{t('tutorial.live.vercelTeam')}</span>
            <select value={vercelTeam} onChange={(e) => { setVercelTeam(e.target.value) }}>
              {vercel.teams.map(team => <option key={team.id} value={team.id}>{team.name} ({team.id})</option>)}
            </select>
          </label>
        )}
        <label className={css.checkRow}>
          <input type="checkbox" checked={confirmScope} onChange={(e) => { setConfirmScope(e.target.checked) }} />
          <span>{t('tutorial.atlas.latest')}</span>
        </label>
        <label className={css.checkRow}>
          <input type="checkbox" checked={confirmNoPii} onChange={(e) => { setConfirmNoPii(e.target.checked) }} />
          <span>{t('tutorial.atlas.public')}</span>
        </label>
        <button
          type="button"
          className={`${css.solid} ${css.full}`}
          disabled={busy || !confirmScope || !confirmNoPii || !vercel?.loggedIn}
          onClick={() => {
            updateLive({ vercelPublic: false })
            vercelDeploy({ confirmPublic: true, projectName: vercelProject.trim(), ...(vercelTeam ? { team: vercelTeam } : {}) })
          }}
        >
          {busy ? t('tutorial.live.working') : t('tutorial.live.deployNow')}
        </button>
        {url !== null && (
          <div className={css.urlCard}>
            <a href={url} target="_blank" rel="noopener noreferrer">{url}</a>
            <div className={css.liveActions}>
              <button type="button" className={css.txt} onClick={() => { copyText(url) }}>
                {copiedText === url ? t('tutorial.live.copied') : t('tutorial.live.copyUrl')}
              </button>
              <button type="button" className={css.txt} onClick={() => { vercelVerify(url) }}>
                {t('tutorial.live.recheckUrl')}
              </button>
            </div>
            <small>{state.live.vercelPublic ? t('tutorial.live.publicOk') : t('tutorial.live.vercelBlocked')}</small>
          </div>
        )}
      </>, t('tutorial.live.serviceVercel'))
    }

    if (key === 'garden' || key === 'pond') {
      return paper(t(`tutorial.step.${key}.title`), <>
        {envSummary}
        {url !== null && (
          <div className={css.urlCard}>
            <a href={url} target="_blank" rel="noopener noreferrer">{url}</a>
            <button type="button" className={css.txt} onClick={() => { copyText(url) }}>
              {copiedText === url ? t('tutorial.live.copied') : t('tutorial.live.copyUrl')}
            </button>
          </div>
        )}
        <p className={css.minor}>{t(key === 'garden' ? 'tutorial.live.device1Guide' : 'tutorial.live.device2Guide')}</p>
        {realFrame(url)}
        {ok ? resultBadge : (
          <button
            type="button"
            className={`${css.solid} ${css.full}`}
            disabled={url === null}
            onClick={() => { verifyLiveStep(key === 'garden' ? { garden: 'done' } : { pond: 'done' }) }}
          >
            <LineIcon name="check" />{t('tutorial.live.confirmDeviceEntry')}
          </button>
        )}
      </>, t('tutorial.live.serviceVercel'))
    }

    // devices
    const options = [t('tutorial.atlas.urls'), t('tutorial.atlas.connect'), t('tutorial.atlas.colors')]
    return paper(t('tutorial.atlas.devices'), <>
      {url !== null && <div className={css.tiny}>{url}</div>}
      <p className={css.minor}>{t('tutorial.step.devices.tip')}</p>
      <div className={css.choices}>
        {options.map((label, i) => (
          <button
            type="button"
            key={label}
            disabled={ok}
            className={ok && i === 1 ? css.picked : undefined}
            onClick={() => { if (i === 1) verifyLiveStep(); else setWrong(true) }}
          >
            <span className={css.opt}>{i + 1}</span>
            {label}
            {ok && i === 1 && <LineIcon name="check" />}
          </button>
        ))}
      </div>
    </>, t('tutorial.atlas.compare'))
  }

  // ---- 5장: Supabase 설계·권한·제출·승인 ----
  const supa = env?.supabase
  const supaBanner = (
    <div className={css.envBanner}>
      <div>
        <b>{t('tutorial.live.supabaseStatus')}</b>
        <small>
          {supa === undefined ? t('tutorial.live.checking')
            : !supa.installed ? t('tutorial.live.supabaseMissing')
              : supa.loggedIn ? t('tutorial.live.supabaseSignedIn', { count: supa.projects.length })
                : t('tutorial.live.supabaseNotSignedIn')}
        </small>
      </div>
      <button type="button" className={css.txt} onClick={refreshEnv} disabled={live.envBusy}>
        <LineIcon name="reset" size={14} />{t('tutorial.live.refresh')}
      </button>
    </div>
  )

  if (key === 'table') {
    const opts = [
      [t('tutorial.atlas.fields'), t('tutorial.atlas.fromCard')],
      [t('tutorial.atlas.privateFields'), t('tutorial.atlas.names')],
      [t('tutorial.atlas.path'), t('tutorial.atlas.storage')],
      [t('tutorial.atlas.status'), t('tutorial.atlas.review')],
    ]
    const correct = [0, 2, 3]
    return paper(t('tutorial.atlas.table'), <>
      {supaBanner}
      <div className={css.choices}>
        {opts.map(([name, detail], i) => {
          const selected = (ok ? correct : checks).includes(i)
          return (
            <button
              type="button"
              key={name}
              disabled={ok}
              aria-pressed={selected}
              className={selected ? css.picked : undefined}
              onClick={() => { setChecks(selected ? checks.filter(v => v !== i) : [...checks, i]); setWrong(false) }}
            >
              <span className={css.checkbox}>{selected && <LineIcon name="check" size={15} />}</span>
              <span>{name}<small>{detail}</small></span>
            </button>
          )
        })}
      </div>
      {ok ? resultBadge : (
        <button
          type="button"
          className={`${css.solid} ${css.full}`}
          onClick={() => {
            if (checks.length === correct.length && correct.every(i => checks.includes(i))) verifyLiveStep()
            else setWrong(true)
          }}
        >
          {t('tutorial.atlas.checkTable')}
        </button>
      )}
    </>, t('tutorial.live.serviceSupabase'))
  }

  if (key === 'permission') {
    const li = state.liveInterview
    const appWired = live.previewChecks.some(c => c.id === 'supabaseSdk' && c.ok)
      && live.previewChecks.some(c => c.id === 'authAndReview' && c.ok)
      && (!li.memoGuidanceCopy || live.previewChecks.some(c => c.id === 'memoGuidanceVisible' && c.ok))
      && live.secretIssues.length === 0
    const prdReady = li.approvedVersion >= 1 && !li.externalModified
    return paper(t('tutorial.atlas.access'), <>
      {supaBanner}
      <div className={css.urlCard}>
        <b>{prdReady ? t('tutorial.interview.approvedSummaryBadge', { v: li.approvedVersion }) : t('tutorial.interview.prdUnapprovedWarn')}</b>
        {li.memoGuidanceCopy && <code>{li.memoGuidanceCopy}</code>}
        {li.externalModified && <p className={css.task} role="alert">{t('tutorial.interview.externalModifiedAlert')}</p>}
      </div>
      <div className={css.gridTable}>
        <div><b>{t('tutorial.atlas.action')}</b><b>{t('tutorial.atlas.student')}</b><b>{t('tutorial.atlas.teacher')}</b></div>
        <div><span>{t('tutorial.atlas.submit')}</span><span>{t('tutorial.atlas.ownTeam')}</span><span><LineIcon name="check" size={14} /></span></div>
        <div><span>{t('tutorial.atlas.review')}</span><span>{t('tutorial.atlas.ownTeam')}</span><span>{t('tutorial.atlas.all')}</span></div>
        <div><span>{t('tutorial.atlas.publicCards')}</span><span>{t('tutorial.atlas.class')}</span><span>{t('tutorial.atlas.class')}</span></div>
      </div>
      <p className={css.fieldname}>{t('tutorial.atlas.who')}</p>
      <Pills
        labels={[t('tutorial.atlas.anyone'), t('tutorial.atlas.ownTeam'), t('tutorial.atlas.onlyTeacher')]}
        selected={ok ? 2 : permChoice}
        choose={(i) => { if (!ok) { setPermChoice(i); setWrong(false) } }}
      />
      <label>
        <span className={css.fieldname}>{t('tutorial.live.selectSupabaseProject')}</span>
        <select value={supabaseRef} onChange={(e) => { setSupabaseRef(e.target.value) }}>
          <option value="">{t('tutorial.live.chooseProject')}</option>
          {(supa?.projects ?? []).map(p => (
            <option key={p.ref} value={p.ref}>{p.name} ({p.ref} · {p.region})</option>
          ))}
        </select>
      </label>
      <div className={css.stackActions}>
        <button
          type="button"
          className={css.outline}
          disabled={busy || permChoice !== 2 || !supabaseRef}
          onClick={() => {
            if (permChoice !== 2) { setWrong(true); return }
            supabaseProvision({ projectRef: supabaseRef, classTitle: t('tutorial.atlas.title') })
          }}
        >
          {t('tutorial.live.provisionSupabase')}
        </button>
        <button
          type="button"
          className={css.outline}
          disabled={busy || state.live.classId === null || !prdReady}
          onClick={() => {
            sendApprovedPrdImplementation({
              note: t('tutorial.live.wireSupabasePrompt'),
            })
          }}
        >
          {t('tutorial.interview.implementFromPrdBtn')}
        </button>
        <button
          type="button"
          className={css.outline}
          disabled={busy || state.live.classId === null}
          onClick={() => { sendCoachPrompt(t('tutorial.live.wireSupabasePrompt')) }}
        >
          {t('tutorial.live.askAiWireSupabase')}
        </button>
        <button
          type="button"
          className={css.solid}
          disabled={busy || !appWired || state.live.classId === null}
          onClick={() => {
            vercelDeploy({ confirmPublic: true, projectName: vercelProject, ...(vercelTeam ? { team: vercelTeam } : {}) })
          }}
        >
          {t('tutorial.atlas.redeploy')}
        </button>
      </div>
      {state.live.classId !== null && (
        <div className={css.tiny}>{t('tutorial.live.provisionedClass', { classId: state.live.classId })}</div>
      )}
      {!ok && (
        <button
          type="button"
          className={`${css.solid} ${css.full}`}
          disabled={!appWired || !state.live.supabaseDeployed || state.live.classId === null}
          onClick={() => { verifyLiveStep() }}
        >
          <LineIcon name="check" />{t('tutorial.live.confirmSupabaseReady')}
        </button>
      )}
      {ok && resultBadge}
    </>, t('tutorial.live.serviceSupabase'))
  }

  // submit, approve, student, publish
  const audit = live.supabaseAudit
  const creds = live.demoCredentials
  const liveUrl = state.live.vercelUrl
  return paper(t(`tutorial.step.${key}.title`), <>
    {liveUrl !== null && (
      <div className={css.urlCard}>
        <a href={liveUrl} target="_blank" rel="noopener noreferrer">{liveUrl}</a>
        <button type="button" className={css.txt} onClick={() => { copyText(liveUrl) }}>
          {copiedText === liveUrl ? t('tutorial.live.copied') : t('tutorial.live.copyUrl')}
        </button>
      </div>
    )}
    {creds !== null && (
      <div className={css.credCard}>
        <b>{t('tutorial.live.demoAccountsTitle')}</b>
        <div><span>{t('tutorial.atlas.teacher')}</span><code>{creds.teacherEmail}</code>
          <button type="button" className={css.txt} onClick={() => { copyText(creds.teacherPassword) }}>{t('tutorial.live.copyPw')}</button></div>
        <div><span>{model.group(1)}</span><code>{creds.team1Email}</code>
          <button type="button" className={css.txt} onClick={() => { copyText(creds.team1Password) }}>{t('tutorial.live.copyPw')}</button></div>
        <div><span>{model.group(2)}</span><code>{creds.team2Email}</code>
          <button type="button" className={css.txt} onClick={() => { copyText(creds.team2Password) }}>{t('tutorial.live.copyPw')}</button></div>
      </div>
    )}
    {audit !== null && audit.ok && (
      <div className={css.tiny}>
        {t('tutorial.live.auditSummary', {
          total: audit.total,
          pending: audit.pending,
          approved: audit.approved,
          photos: audit.storagePhotos,
        })}
      </div>
    )}
    <button
      type="button"
      className={`${css.outline} ${css.full}`}
      disabled={busy || state.live.supabaseRef === null || state.live.classId === null}
      onClick={supabaseAudit}
    >
      {busy ? t('tutorial.live.working') : t('tutorial.live.runSupabaseAudit')}
    </button>
    {key === 'student' && (
      <>
        <p className={css.fieldname}>{t('tutorial.atlas.howMany')}</p>
        <div className={css.choices}>
          {['0', '1', '2'].map((label, i) => (
            <button
              type="button"
              key={label}
              disabled={ok}
              className={ok && i === 1 ? css.picked : undefined}
              onClick={() => {
                if (i === 1 && (audit === null || audit.approved === 1)) verifyLiveStep()
                else setWrong(true)
              }}
            >
              <span className={css.opt}>{i + 1}</span>
              {label}
              {ok && i === 1 && <LineIcon name="check" />}
            </button>
          ))}
        </div>
      </>
    )}
    {ok && resultBadge}
  </>, t('tutorial.live.serviceSupabase'))
}
