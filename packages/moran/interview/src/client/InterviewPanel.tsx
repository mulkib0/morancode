/**
 * Composer banner (`conversation.input.banner`) and portaled PRD review / edit / approval / scope
 * confirmation dialog for `@morancode/interview`.
 * @module @morancode/interview/client/InterviewPanel
 */

import { useEffect, useRef, useState } from 'react'
import { CloudIsland } from './CloudIsland.tsx'
import type {} from '@deepseek-ai/dsh-client-ui-chat/client'
import { createPortal } from 'react-dom'
import type { PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import type {} from '@deepseek-ai/dsh-client-ui-conversation/client'
import { useClientSnapshot, type InterviewClientService } from './service.ts'
import type { DecisionOrigin, DecisionStatus, InterviewPhase } from '../types.ts'
import css from './InterviewPanel.module.css'

/** Dependency surface injected into the interview composer dock panel. */
export interface InterviewPanelInjected {
  /** Shared client interview service. */
  readonly service: InterviewClientService
  /** Set the hint only for this interview’s own active composer. */
  readonly setPlaceholder: (id: PropsRuntime<'conversation.input.banner'>['sessionId'], text: string | undefined) => void
}

type DockProps = PropsRuntime<'conversation.input.banner'> & PropsLocale<'moran-interview'> & InterviewPanelInjected

function phaseKey(phase: InterviewPhase): `phase.${InterviewPhase}` {
  return `phase.${phase}`
}

function originKey(origin: DecisionOrigin): `origin.${DecisionOrigin}` {
  return `origin.${origin}`
}

function statusKey(status: DecisionStatus): `status.${DecisionStatus}` {
  return `status.${status}`
}

/**
 * Interview banner in the conversation composer plus portaled PRD review modal.
 * @param props - slot runtime, locale translator, and injected interview service.
 */
export function InterviewPanel(props: DockProps): React.JSX.Element | null {
  const { sessionId, useSession, useSessions, useConversation, useInput, inputActions, variant, locked, t, service, setPlaceholder } = props
  const input = useInput(s => variant === 'hero' ? s : undefined)
  const cwd = useSessions(sessions => sessions.byId[sessionId]?.cwd)
  const running = useSession(s => s.running)
  const snapshot = useClientSnapshot(service.store)
  const current = snapshot.bySession[sessionId]

  const asking = current?.state.phase === 'interviewing' || current?.state.phase === 'drafting'
  const response = useConversation(s => asking && !running
    ? s.views.get('chat')?.navigation.items().at(-1)?.response ?? ''
    : '')

  const [deferOpen, setDeferOpen] = useState(false)
  const [deferTopic, setDeferTopic] = useState('')
  const [reviseId, setReviseId] = useState<string | null>(null)
  const [reviseText, setReviseText] = useState('')
  const [draftEditor, setDraftEditor] = useState('')
  const [selectedReqIds, setSelectedReqIds] = useState<readonly string[]>([])
  const [extraNote, setExtraNote] = useState('')
  const lastPrdMarkdownRef = useRef('')
  const lastReqSigRef = useRef('')
  const modalOpen = snapshot.modalSessionId === sessionId
  const modalTab = snapshot.modalTab

  useEffect(() => {
    void service.syncSession(sessionId, cwd)
    if (!running) return undefined
    const timer = setInterval(() => {
      void service.syncSession(sessionId, cwd)
    }, 1500)
    return () => {
      clearInterval(timer)
    }
  }, [service, sessionId, cwd, running])

  useEffect(() => {
    if (!current) return
    const nextMd = current.prdMarkdown
    if (nextMd !== lastPrdMarkdownRef.current && (!modalOpen || modalTab !== 'edit')) {
      lastPrdMarkdownRef.current = nextMd
      setDraftEditor(nextMd)
    }
    const nextSelection = current.state.selectedRequirementIds.length > 0
      ? current.state.selectedRequirementIds
      : current.state.requirements.map(r => r.id)
    const nextSig = `${current.state.requirements.map(r => r.id).join(',')}::${nextSelection.join(',')}`
    if (nextSig !== lastReqSigRef.current && (!modalOpen || modalTab !== 'implement')) {
      lastReqSigRef.current = nextSig
      setSelectedReqIds(nextSelection)
    }
  }, [current, modalOpen, modalTab])

  const phase = current?.state.phase
  const placeholder = current?.state.mode !== 'general' ? undefined
    : asking ? t('island.answerPlaceholder') : phase === 'review' ? t('island.reviewPlaceholder') : undefined
  useEffect(() => {
    if (!placeholder) return undefined
    setPlaceholder(sessionId, placeholder)
    return () => { setPlaceholder(sessionId, undefined) }
  }, [sessionId, placeholder, setPlaceholder])

  if (!current || (phase === 'idle' && !current.state.prdExists && current.state.decisions.length === 0)) {
    if (variant !== 'hero' || !input) return snapshot.error ? <div className={css.errBox} role="alert">{snapshot.error}</div> : null
    const start = (): void => {
      if (input.draft.trim() || input.attachmentIds.length > 0) {
        // Prefix the live document rather than flattening its quotes, references or attachments.
        if (!/^\s*\/interview(?:\s|$)/u.test(input.draft)
          && !inputActions.insertText('/interview ', { start: 0, end: 0, draftRev: input.draftRev })) return
        inputActions.submit()
        return
      }
      void service.start({
        sessionId, ...(cwd ? { workspaceRoot: cwd } : {}), mode: 'general', startTurn: true,
      }).catch(() => { /* The alert below shows the RPC failure. */ })
    }
    return (
      <>
        <CloudIsland
          title={t('island.title')}
          detail={t('island.hint')}
          label={t('launcher.start')}
          pose="invite"
          disabled={locked || running || snapshot.busy || input.phase !== 'plain'}
          testId="moran-interview-hero-start"
          onClick={start}
        />
        {snapshot.error && <div className={css.errBox} role="alert">{snapshot.error}</div>}
      </>
    )
  }
  const { state, prdMarkdown, diff } = current

  const nextVersion = (state.latestApproval?.version ?? 0) + 1
  const canApprove = state.prdExists && !snapshot.busy && (
    state.latestApproval === null || state.externalModified || state.phase === 'review' || diff.changedSinceApproval
  )
  const canSendImpl = state.prdExists && state.latestApproval !== null && !state.externalModified && !diff.changedSinceApproval

  const stale = state.externalModified || state.phase === 'stale'
  const canDefer = asking && !stale
  const question = !running && canDefer
    ? response.replace(/[*_`#]/gu, '').match(/[^.!?。！？]*[?？]/u)?.[0]?.trim()
    : undefined
  const title = stale ? t('launcher.stale')
    : canDefer ? question || t(running ? 'launcher.active' : 'island.question')
      : state.phase === 'review' ? t('island.ready')
        : state.latestApproval && (state.phase === 'done' || state.phase === 'approved')
          ? t('launcher.approved', { version: String(state.latestApproval.version) })
          : t(phaseKey(state.phase))

  const openReview = (): void => {
    service.openModal(sessionId, stale ? 'diff' : 'preview')
    void service.syncSession(sessionId, state.workspaceRoot, state.mode, state.chapterScope).then((synced) => {
      const snap = service.store.getSnapshot()
      if (synced && snap.modalSessionId === sessionId && snap.modalTab === 'preview'
        && (synced.state.externalModified || synced.state.phase === 'stale')) service.setModalTab('diff')
    })
  }

  const handleToggleReq = (id: string): void => {
    setSelectedReqIds(prev => (prev.includes(id) ? prev.filter(item => item !== id) : [...prev, id]))
  }

  return (
    <div className={css.dockRoot} data-testid="moran-interview-dock">
      <CloudIsland
        title={title}
        detail={(
          <>
            <span className={css.accessible} data-testid="moran-interview-phase">{t(phaseKey(state.phase))}</span>
            {t('panel.decisionsSummary', { count: String(state.questionCount) })} · {' '}
            {state.phase === 'review' && !stale ? t('island.check') : null}
            <span className={state.phase === 'review' && !stale ? css.accessible : undefined} data-testid="moran-interview-lock">
              {state.toolLocked ? t('panel.toolLocked') : t('panel.toolUnlocked')}
            </span>
          </>
        )}
        label={canDefer ? t('panel.deferCurrent') : t('island.review')}
        pose={canDefer ? 'ask' : 'review'}
        disabled={canDefer && (running || snapshot.busy || locked)}
        testId={canDefer ? 'moran-interview-defer' : 'moran-interview-open-review'}
        onClick={canDefer ? () => { setDeferOpen(prev => !prev) } : openReview}
      />

      {state.preExistingPrdDetected && (
        <div className={css.pill}>{t('panel.preExistingNotice')}</div>
      )}

      {state.shadowedBy && (
        <div className={css.pill}>{t('panel.shadowWarning', { name: state.shadowedBy })}</div>
      )}

      {(state.externalModified || state.phase === 'stale') && (
        <div className={css.alertBox} data-testid="moran-interview-stale-banner">
          <strong>{t('panel.externalModifiedTitle')}</strong>
          <span>{t('panel.externalModifiedBody', { sha: (state.latestApproval?.sha256 ?? '').slice(0, 12) })}</span>
        </div>
      )}

      {snapshot.error && (
        <div className={css.errBox} role="alert">{snapshot.error}</div>
      )}

      {canDefer && deferOpen && (
        <div className={css.inlineForm}>
          <input
            type="text"
            className={css.textInput}
            placeholder={t('panel.deferPlaceholder')}
            aria-label={t('panel.deferPrompt')}
            value={deferTopic}
            onChange={(event) => { setDeferTopic(event.target.value) }}
          />
          <button
            type="button"
            className={`${css.btn} ${css.btnPrimary}`}
            disabled={deferTopic.trim() === '' || snapshot.busy}
            onClick={() => {
              const value = deferTopic.trim()
              if (!value) return
              void service.recordDecision({
                sessionId,
                workspaceRoot: state.workspaceRoot,
                prdRelativePath: state.prdRelativePath,
                mode: state.mode,
                topic: value,
                question: question ?? t('panel.deferTopic'),
                answer: value,
                origin: 'userAnswer',
                status: 'deferred',
              }).then(() => {
                setDeferTopic('')
                setDeferOpen(false)
              })
            }}
          >
            {t('panel.saveDefer')}
          </button>
          <button type="button" className={css.btn} onClick={() => { setDeferOpen(false) }}>
            {t('panel.cancel')}
          </button>
        </div>
      )}

      {modalOpen && typeof document !== 'undefined' && createPortal(
        <div
          className={css.modalBackdrop}
          role="dialog"
          aria-modal="true"
          aria-label={t('panel.title')}
          data-testid="moran-interview-modal"
        >
          <div className={css.modalCard}>
            <div className={css.modalHead}>
              <div>
                <h2 className={css.modalTitle}>{t('panel.title')}</h2>
                <div className={css.modalPath}>
                  {t('panel.prdPathLabel')}: <code>{state.prdRelativePath}</code>
                  {state.prdSha256 ? ` · ${state.prdSha256.slice(0, 12)}` : ''}
                </div>
              </div>
              <div className={css.dockActions}>
                <button
                  type="button"
                  className={css.btn}
                  disabled={snapshot.busy}
                  onClick={() => {
                    void service.getState({
                      sessionId,
                      workspaceRoot: state.workspaceRoot,
                      prdRelativePath: state.prdRelativePath,
                      mode: state.mode,
                    }).then((refreshed) => {
                      if (refreshed.state.externalModified || refreshed.state.phase === 'stale') {
                        service.setModalTab('diff')
                      }
                    })
                  }}
                >
                  {t('panel.refresh')}
                </button>
                <button
                  type="button"
                  className={css.btn}
                  data-testid="moran-interview-close"
                  onClick={() => { service.closeModal() }}
                >
                  {t('panel.close')}
                </button>
              </div>
            </div>

            <div className={css.tabs} role="tablist">
              {(['preview', 'edit', 'diff', 'implement'] as const).map((tab) => {
                const labelKey = tab === 'preview'
                  ? 'panel.tabPreview'
                  : tab === 'edit'
                    ? 'panel.tabEdit'
                    : tab === 'diff'
                      ? 'panel.tabDiff'
                      : 'panel.tabImplement'
                return (
                  <button
                    key={tab}
                    type="button"
                    role="tab"
                    aria-selected={snapshot.modalTab === tab}
                    data-testid={`moran-interview-tab-${tab}`}
                    className={`${css.tabBtn} ${snapshot.modalTab === tab ? css.tabBtnActive : ''}`.trim()}
                    onClick={() => { service.setModalTab(tab) }}
                  >
                    {t(labelKey)}
                  </button>
                )
              })}
            </div>

            <div className={css.modalBody}>
              {(state.externalModified || state.phase === 'stale') && (
                <div className={css.alertBox}>
                  <strong>{t('panel.externalModifiedTitle')}</strong>
                  <span>{t('panel.externalModifiedBody', { sha: (state.latestApproval?.sha256 ?? '').slice(0, 12) })}</span>
                </div>
              )}

              {snapshot.error && <div className={css.errBox} role="alert">{snapshot.error}</div>}

              {snapshot.modalTab === 'preview' && (
                <>
                  {state.confirmedGuidanceCopy.length > 0 && (
                    <div>
                      <h3 className={css.sectionTitle}>{t('panel.guidanceHeading')}</h3>
                      <ul className={css.cardList}>
                        {state.confirmedGuidanceCopy.map(line => (
                          <li key={line} className={css.itemCard}>
                            <code>{line}</code>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}

                  <div>
                    <h3 className={css.sectionTitle}>{t('panel.decisionsHeading')}</h3>
                    {state.decisions.length === 0 ? (
                      <div className={css.itemCard}>{t('panel.noDecisions')}</div>
                    ) : (
                      <ul className={css.cardList}>
                        {state.decisions.map(dec => (
                          <li key={dec.id} className={css.itemCard}>
                            <div className={css.itemHeader}>
                              <strong>{dec.id}. {dec.topic}</strong>
                              <div className={css.itemBadges}>
                                <span className={css.pill}>{t(originKey(dec.origin))}</span>
                                <span className={css.pill}>{t(statusKey(dec.status))}</span>
                                <button
                                  type="button"
                                  className={css.btn}
                                  onClick={() => {
                                    setReviseId(dec.id)
                                    setReviseText(dec.answer)
                                  }}
                                >
                                  {t('panel.reviseDecision')}
                                </button>
                              </div>
                            </div>
                            <div>{dec.answer}</div>
                            {dec.exactGuidanceCopy ? <code>{dec.exactGuidanceCopy}</code> : null}
                            {reviseId === dec.id && (
                              <div className={css.inlineForm}>
                                <input
                                  type="text"
                                  className={css.textInput}
                                  aria-label={t('panel.reviseAnswer')}
                                  value={reviseText}
                                  onChange={(event) => { setReviseText(event.target.value) }}
                                />
                                <button
                                  type="button"
                                  className={`${css.btn} ${css.btnPrimary}`}
                                  onClick={() => {
                                    void service.recordDecision({
                                      sessionId,
                                      workspaceRoot: state.workspaceRoot,
                                      prdRelativePath: state.prdRelativePath,
                                      mode: state.mode,
                                      decisionId: dec.id,
                                      topic: dec.topic,
                                      question: dec.question,
                                      answer: reviseText.trim() || dec.answer,
                                      origin: dec.origin,
                                      status: 'revised',
                                    }).then(() => { setReviseId(null) })
                                  }}
                                >
                                  {t('panel.saveRevise')}
                                </button>
                                <button type="button" className={css.btn} onClick={() => { setReviseId(null) }}>
                                  {t('panel.cancel')}
                                </button>
                              </div>
                            )}
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>

                  <div>
                    <h3 className={css.sectionTitle}>{t('panel.requirementsHeading')}</h3>
                    {state.requirements.length === 0 ? (
                      <div className={css.itemCard}>{t('panel.noRequirements')}</div>
                    ) : (
                      <ul className={css.cardList}>
                        {state.requirements.map(req => (
                          <li key={req.id} className={css.itemCard}>
                            <div className={css.itemHeader}>
                              <strong>{req.id}. {req.title}</strong>
                              <div className={css.itemBadges}>
                                <span className={css.pill}>{t(originKey(req.origin))}</span>
                                {req.criterionIds.map(cid => (
                                  <span key={cid} className={`${css.pill} ${css.pillPrimary}`}>{cid}</span>
                                ))}
                              </div>
                            </div>
                            <div>{req.summary}</div>
                            {req.exactGuidanceCopy ? <code>{req.exactGuidanceCopy}</code> : null}
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>

                  {state.preservedFeatures.length > 0 && (
                    <div>
                      <h3 className={css.sectionTitle}>{t('panel.preservedHeading')}</h3>
                      <ul className={css.cardList}>
                        {state.preservedFeatures.map(item => (
                          <li key={item} className={css.itemCard}>{item}</li>
                        ))}
                      </ul>
                    </div>
                  )}

                  {state.excludedItems.length > 0 && (
                    <div>
                      <h3 className={css.sectionTitle}>{t('panel.excludedHeading')}</h3>
                      <ul className={css.cardList}>
                        {state.excludedItems.map(item => (
                          <li key={item} className={css.itemCard}>{item}</li>
                        ))}
                      </ul>
                    </div>
                  )}

                  {state.criteria.length > 0 && (
                    <div>
                      <h3 className={css.sectionTitle}>{t('panel.criteriaHeading')}</h3>
                      <ul className={css.cardList}>
                        {state.criteria.map(crit => (
                          <li key={crit.id} className={css.itemCard}>
                            <strong>{crit.id}</strong>: {crit.text}
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}

                  {state.openQuestions.length > 0 && (
                    <div>
                      <h3 className={css.sectionTitle}>{t('panel.openQuestionsHeading')}</h3>
                      <ul className={css.cardList}>
                        {state.openQuestions.map(item => (
                          <li key={item} className={css.itemCard}>{item}</li>
                        ))}
                      </ul>
                    </div>
                  )}
                </>
              )}

              {snapshot.modalTab === 'edit' && (
                <>
                  <textarea
                    className={css.editorArea}
                    aria-label={t('panel.tabEdit')}
                    placeholder={t('panel.editorPlaceholder')}
                    data-testid="moran-interview-editor"
                    value={draftEditor}
                    onChange={(event) => { setDraftEditor(event.target.value) }}
                  />
                  <div className={css.dockActions}>
                    <button
                      type="button"
                      className={`${css.btn} ${css.btnPrimary}`}
                      data-testid="moran-interview-save-prd"
                      disabled={snapshot.busy || draftEditor.trim() === ''}
                      onClick={() => {
                        const savedText = draftEditor
                        void service.savePrd({
                          sessionId,
                          workspaceRoot: state.workspaceRoot,
                          prdRelativePath: state.prdRelativePath,
                          mode: state.mode,
                          markdown: savedText,
                        }).then(() => {
                          lastPrdMarkdownRef.current = savedText
                        })
                      }}
                    >
                      {t('panel.savePrd')}
                    </button>
                  </div>
                </>
              )}

              {snapshot.modalTab === 'diff' && (
                <>
                  {diff.hasApprovedBaseline ? (
                    <div className={css.pill}>
                      {t('panel.diffSummary', {
                        version: String(diff.baseVersion ?? 1),
                        added: String(diff.addedLines),
                        removed: String(diff.removedLines),
                      })}
                    </div>
                  ) : null}
                  {diff.unifiedDiff ? (
                    <pre className={css.codeBox} data-testid="moran-interview-diff">{diff.unifiedDiff}</pre>
                  ) : (
                    <div className={css.itemCard}>{prdMarkdown === '' ? t('panel.noRequirements') : t('panel.diffEmpty')}</div>
                  )}
                </>
              )}

              {snapshot.modalTab === 'implement' && (
                <>
                  <div className={css.itemCard}>{t('panel.scopeDescription')}</div>
                  {state.requirements.length > 0 && (
                    <div>
                      <div className={css.itemHeader}>
                        <h3 className={css.sectionTitle}>{t('panel.requirementsHeading')}</h3>
                        <button
                          type="button"
                          className={css.btn}
                          onClick={() => { setSelectedReqIds(state.requirements.map(r => r.id)) }}
                        >
                          {t('panel.selectAll')}
                        </button>
                      </div>
                      <div className={css.cardList}>
                        {state.requirements.map(req => (
                          <label key={req.id} className={css.checkRow}>
                            <input
                              type="checkbox"
                              checked={selectedReqIds.includes(req.id)}
                              onChange={() => { handleToggleReq(req.id) }}
                            />
                            <div>
                              <strong>{req.id}. {req.title}</strong>
                              <div>{req.summary}</div>
                              {req.exactGuidanceCopy ? <code>{req.exactGuidanceCopy}</code> : null}
                            </div>
                          </label>
                        ))}
                      </div>
                    </div>
                  )}

                  <div>
                    <label className={css.sectionTitle} htmlFor={`interview-note-${sessionId}`}>
                      {t('panel.extraNoteLabel')}
                    </label>
                    <input
                      id={`interview-note-${sessionId}`}
                      type="text"
                      className={css.textInput}
                      placeholder={t('panel.extraNotePlaceholder')}
                      value={extraNote}
                      onChange={(event) => { setExtraNote(event.target.value) }}
                    />
                  </div>
                </>
              )}
            </div>

            <div className={css.modalFoot}>
              <div className={css.dockMeta}>
                {state.phase === 'done' && state.latestApproval && (
                  <span className={`${css.pill} ${css.pillOk}`}>{t('panel.finishedBadge')}</span>
                )}
              </div>
              <div className={css.dockActions}>
                {canApprove && state.prdSha256 && (
                  <button
                    type="button"
                    className={`${css.btn} ${css.btnPrimary}`}
                    data-testid="moran-interview-approve"
                    disabled={snapshot.busy}
                    onClick={() => {
                      if (!state.prdSha256) return
                      void service.approve({
                        sessionId,
                        workspaceRoot: state.workspaceRoot,
                        prdRelativePath: state.prdRelativePath,
                        mode: state.mode,
                        ...(state.chapterScope ? { chapterScope: state.chapterScope } : {}),
                        expectedSha256: state.prdSha256,
                      })
                    }}
                  >
                    {state.externalModified
                      ? t('panel.reapproveButton', { version: String(nextVersion) })
                      : t('panel.approveButton', { version: String(nextVersion) })}
                  </button>
                )}

                {state.latestApproval && !state.externalModified && !diff.changedSinceApproval && state.phase === 'approved' && (
                  <>
                    <button
                      type="button"
                      className={css.btn}
                      data-testid="moran-interview-finish-only"
                      disabled={snapshot.busy}
                      onClick={() => {
                        void service.finishDesignOnly({
                          sessionId,
                          workspaceRoot: state.workspaceRoot,
                          prdRelativePath: state.prdRelativePath,
                          mode: state.mode,
                        })
                      }}
                    >
                      {t('panel.finishOnlyButton')}
                    </button>
                    {snapshot.modalTab !== 'implement' && (
                      <button
                        type="button"
                        className={`${css.btn} ${css.btnPrimary}`}
                        data-testid="moran-interview-go-implement"
                        onClick={() => { service.setModalTab('implement') }}
                      >
                        {t('panel.tabImplement')}
                      </button>
                    )}
                  </>
                )}

                {canSendImpl && snapshot.modalTab === 'implement' && (
                  <button
                    type="button"
                    className={`${css.btn} ${css.btnPrimary}`}
                    data-testid="moran-interview-send-impl"
                    disabled={snapshot.busy || selectedReqIds.length === 0}
                    onClick={() => {
                      void service.sendImplementation({
                        sessionId,
                        workspaceRoot: state.workspaceRoot,
                        prdRelativePath: state.prdRelativePath,
                        mode: state.mode,
                        selectedRequirementIds: selectedReqIds,
                        ...(extraNote.trim() ? { note: extraNote.trim() } : {}),
                        clientRequestId: `ui-${sessionId}-${state.prdSha256 ?? 'none'}-${selectedReqIds.join(',')}`,
                      }).then(() => {
                        service.closeModal()
                      })
                    }}
                  >
                    {t('panel.sendImplButton')}
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>,
        document.body,
      )}
    </div>
  )
}
