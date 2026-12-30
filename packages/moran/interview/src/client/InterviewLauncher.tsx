/**
 * Interview entry points for an existing conversation and the input toolbar.
 * @module @morancode/interview/client/InterviewLauncher
 */

import { useState } from 'react'
import { IconChevronDownOutlineRegular, IconQuestionOutlineRegular, IconPlanOutlineRegular } from '@deepseek-ai/dsh-client-ui-primitives'
import type { PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import type { InputState } from '@deepseek-ai/dsh-client-ui-conversation/client'
import { useClientSnapshot, type InterviewClientService } from './service.ts'
import css from './InterviewPanel.module.css'

/** Dependency surface injected into launcher controls. */
export interface InterviewLauncherInjected {
  /** Shared client interview service. */
  readonly service: InterviewClientService
}

type StatusProps = PropsRuntime<'conversation.input.left'> & PropsLocale<'moran-interview'> & InterviewLauncherInjected
type DraftProps = PropsRuntime<'conversation.input.right'> & PropsLocale<'moran-interview'> & InterviewLauncherInjected
type HeaderProps = PropsRuntime<'conversation.session.header.actions'> & PropsLocale<'moran-interview'> & InterviewLauncherInjected

/**
 * Start from the live draft through the normal input pipeline, or ask an opening question.
 * @param props - Composer actions and interview service for this session.
 * @param input - Draft revision captured at render.
 * @param cwd - Workspace of the current conversation.
 */
export function startInterview(
  { sessionId, inputActions, service }: Pick<HeaderProps, 'sessionId' | 'inputActions' | 'service'>,
  input: InputState,
  cwd?: string,
): void {
  if (input.draft.trim() || input.attachmentIds.length > 0) {
    // Prefix the live document rather than flattening its quotes, references or attachments.
    if (!/^\s*\/interview(?:\s|$)/u.test(input.draft)
      && !inputActions.insertText('/interview ', { start: 0, end: 0, draftRev: input.draftRev })) return
    inputActions.submit()
    return
  }
  void service.start({
    sessionId, ...(cwd ? { workspaceRoot: cwd } : {}), mode: 'general', startTurn: true,
  }).catch(() => { /* The composer surfaces RPC errors. */ })
}

/**
 * Open the decision list from the compact status button, without starting another turn.
 * @param props - Current session and interview service.
 */
export function InterviewStatus({ sessionId, t, service }: StatusProps) {
  const { bySession } = useClientSnapshot(service.store)
  const state = bySession[sessionId]?.state
  if (!state || state.phase === 'idle' || state.phase === 'done') return null
  const label = state.phase === 'interviewing' || state.phase === 'drafting'
    ? t('launcher.active')
    : t(`phase.${state.phase}`)
  return (
    <button
      type="button"
      className={css.status}
      title={t('panel.openReview')}
      data-testid="moran-interview-status"
      onClick={() => { service.openModal(sessionId, state.externalModified || state.phase === 'stale' ? 'diff' : 'preview') }}
    >
      <IconQuestionOutlineRegular size={14} aria-hidden="true" />
      {label}
      <IconChevronDownOutlineRegular size={13} aria-hidden="true" />
    </button>
  )
}

/**
 * Let the user request a draft without disturbing the answer in the composer.
 * @param props - Current session and interview service.
 */
export function InterviewDraft({ sessionId, t, useSession, useAccess, service }: DraftProps) {
  const snapshot = useClientSnapshot(service.store)
  const state = snapshot.bySession[sessionId]?.state
  const running = useSession(session => session.running || session.removed)
  const allowed = useAccess('session/prompt')
  const [pending, setPending] = useState(false)
  if (!allowed || !state || state.externalModified || (state.phase !== 'interviewing' && state.phase !== 'drafting')) return null
  return (
    <button
      type="button"
      className={css.draft}
      disabled={running || snapshot.busy || pending}
      title={t('panel.requestDraft')}
      onClick={() => {
        setPending(true)
        void service.requestDraftTurn(sessionId).catch((error: unknown) => {
          service.store.set({ ...service.store.getSnapshot(), error: String(error) })
        }).finally(() => { setPending(false) })
      }}
    >
      <IconPlanOutlineRegular size={15} aria-hidden="true" />
      {t('island.draft')}
    </button>
  )
}

/**
 * Header button rendered beside conversation actions to start an interview
 * or inspect/approve the session's `PRD.md`.
 * @param props - slot runtime, locale translator, and injected interview service.
 */
export function InterviewHeaderButton(props: HeaderProps): React.JSX.Element | null {
  const { sessionId, useSessions, useAccess, useSession, useInput, t, service } = props
  const input = useInput(s => s)
  const cwd = useSessions(sessions => sessions.byId[sessionId]?.cwd)
  const snapshot = useClientSnapshot(service.store)
  const current = snapshot.bySession[sessionId]

  const allowed = useAccess('session/prompt')
  const running = useSession(session => session.running || session.removed)

  const state = current?.state
  if (!state || (state.phase === 'idle' && !state.prdExists)) {
    if (!allowed) return null
    return (
      <button
        type="button"
        className={css.headerBtn}
        disabled={snapshot.busy || running || input.phase !== 'plain'}
        title={t('launcher.heroHint')}
        data-testid="moran-interview-header-start"
        onClick={() => { startInterview(props, input, cwd) }}
      >
        <span>{t('launcher.start')}</span>
      </button>
    )
  }

  let label = t('launcher.active')
  let extraClass = ''
  if (state.externalModified || state.phase === 'stale') {
    label = t('launcher.stale')
    extraClass = css.headerBtnWarn ?? ''
  } else if (state.phase === 'review' || state.phase === 'drafting') {
    label = t('launcher.review')
    extraClass = css.headerBtnWarn ?? ''
  } else if (state.latestApproval && (state.phase === 'approved' || state.phase === 'done')) {
    label = t('launcher.approved', { version: String(state.latestApproval.version) })
    extraClass = css.headerBtnOk ?? ''
  }

  return (
    <button
      type="button"
      className={`${css.headerBtn ?? ''} ${extraClass}`.trim()}
      data-testid="moran-interview-header-open"
      onClick={() => {
        service.openModal(sessionId, state.externalModified || state.phase === 'stale' ? 'diff' : 'preview')
      }}
    >
      <span>{label}</span>
    </button>
  )
}
