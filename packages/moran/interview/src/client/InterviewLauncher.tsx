/**
 * Hero option chip (`conversation.hero.options`) and header action button
 * (`conversation.session.header.actions`) allowing users in any workspace folder
 * to start or open the Interview workflow.
 * @module @morancode/interview/client/InterviewLauncher
 */

import { useEffect } from 'react'
import type { PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import type {} from '@deepseek-ai/dsh-client-ui-conversation/client'
import { useClientSnapshot, type InterviewClientService } from './service.ts'
import css from './InterviewPanel.module.css'

/** Dependency surface injected into launcher controls. */
export interface InterviewLauncherInjected {
  /** Shared client interview service. */
  readonly service: InterviewClientService
}

type HeroProps = PropsRuntime<'conversation.hero.options'> & PropsLocale<'moran-interview'> & InterviewLauncherInjected
type HeaderProps = PropsRuntime<'conversation.session.header.actions'> & PropsLocale<'moran-interview'> & InterviewLauncherInjected

/**
 * Hero suggestion chip shown on a blank conversation to start a structured interview.
 * @param props - slot runtime, locale translator, and injected interview service.
 */
export function InterviewHeroChip(props: HeroProps): React.JSX.Element {
  const { sessionId, useSessions, t, service } = props
  const cwd = useSessions(sessions => sessions.byId[sessionId]?.cwd)

  return (
    <button
      type="button"
      className={css.heroChip}
      title={t('launcher.heroHint')}
      data-testid="moran-interview-hero-start"
      onClick={() => {
        void service.start({
          sessionId,
          ...(cwd ? { workspaceRoot: cwd } : {}),
          mode: 'general',
          startTurn: true,
        })
      }}
    >
      <span>{t('launcher.start')}</span>
    </button>
  )
}

/**
 * Header button rendered beside conversation actions to start an interview
 * or inspect/approve the session's `PRD.md`.
 * @param props - slot runtime, locale translator, and injected interview service.
 */
export function InterviewHeaderButton(props: HeaderProps): React.JSX.Element {
  const { sessionId, useSessions, t, service } = props
  const cwd = useSessions(sessions => sessions.byId[sessionId]?.cwd)
  const snapshot = useClientSnapshot(service.store)
  const current = snapshot.bySession[sessionId]

  useEffect(() => {
    void service.syncSession(sessionId, cwd)
  }, [service, sessionId, cwd])

  const state = current?.state
  if (!state || (state.phase === 'idle' && !state.prdExists)) {
    return (
      <button
        type="button"
        className={css.headerBtn}
        title={t('launcher.heroHint')}
        data-testid="moran-interview-header-start"
        onClick={() => {
          void service.start({
            sessionId,
            ...(cwd ? { workspaceRoot: cwd } : {}),
            mode: 'general',
            startTurn: true,
          })
        }}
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
