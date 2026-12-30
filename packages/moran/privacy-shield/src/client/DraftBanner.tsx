/** Advisory draft inspection. The Host independently inspects every send. */
import { useEffect, useState } from 'react'
import type { PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import type { PrivacyDraftPreviewResult } from '../types.ts'
import { clearDraftHighlights, composerInput, highlightDraft } from './highlight.ts'
import { entityKey, mandatory } from './pending-review.ts'
import { type ShieldStore, useShieldSnapshot } from './store.ts'
import css from './ShieldStyles.module.css'

type Props = Pick<PropsRuntime<'conversation.input.banner'>, 'sessionId' | 'useInput'>
  & { readonly locked?: boolean; inputActions: Pick<PropsRuntime<'conversation.input.banner'>['inputActions'], 'setDraft'>; store: ShieldStore }
  & PropsLocale<'moranPrivacyShield'>

type Preview = { draft: string; result: PrivacyDraftPreviewResult | undefined }

/**
 * Reset local observation and dismissal state when switching sessions.
 * @param props - Input bindings and shared service.
 * @returns Session-local banner.
 */
export function DraftBanner(props: Props) {
  return <SessionBanner key={props.sessionId} {...props} />
}

function SessionBanner({ sessionId, useInput, inputActions, locked, store, t }: Props) {
  const draft = useInput(state => state.draft)
  const occurrences = useInput(state => state.occurrences)
  const sending = useInput(state => state.phase === 'sending' || state.phase === 'submitting')
  const snapshot = useShieldSnapshot(store)
  const [composing, setComposing] = useState(false)
  const [preview, setPreview] = useState<Preview>()
  const [dismissed, setDismissed] = useState<string>()
  const [applied, setApplied] = useState<string>()
  const [downloadError, setDownloadError] = useState(false)
  const enabled = snapshot?.settings.enabled === true
  const phase = snapshot?.model.phase
  const busy = phase === 'downloading' || phase === 'verifying' || phase === 'importing' || phase === 'checking'
  const unavailable = snapshot?.engine.available === false || snapshot?.engine.state === 'failed' || snapshot?.engine.state === 'unavailable'
  const large = draft.length > 40_000 || (draft.length > 20_000 && Array.from(draft).length > 20_000)
  const inspect = enabled && !sending && !composing && !large && phase === 'ready' && !unavailable
    && draft.trim() !== '' && dismissed !== draft

  useEffect(() => {
    const onComposition = (event: Event): void => {
      const editor = composerInput(sessionId)
      if (!editor || !(event.target instanceof Node) || !editor.contains(event.target)) return
      const started = event.type === 'compositionstart'
      if (started) clearDraftHighlights()
      setComposing(started)
    }
    document.addEventListener('compositionstart', onComposition, true)
    document.addEventListener('compositionend', onComposition, true)
    return () => {
      document.removeEventListener('compositionstart', onComposition, true)
      document.removeEventListener('compositionend', onComposition, true)
    }
  }, [sessionId])

  useEffect(() => {
    setDismissed(previous => previous === draft ? previous : undefined)
    setApplied(previous => previous === draft ? previous : undefined)
  }, [draft])

  useEffect(() => {
    setPreview(undefined)
    const api = store.getApi()
    if (!inspect || !api) return
    const controller = new AbortController()
    let ignore = false
    const timer = setTimeout(() => {
      void api.previewDraft({ sessionId, text: draft }, controller.signal).then((res) => {
        if (!ignore) setPreview({ draft, result: res.ok ? res.value : undefined })
      }, () => {
        if (!ignore) setPreview({ draft, result: undefined })
      })
    }, 400)
    return () => {
      ignore = true
      clearTimeout(timer)
      controller.abort()
    }
  }, [sessionId, draft, store, inspect, snapshot?.settings.preset])

  const current = inspect && preview?.draft === draft ? preview : undefined
  const result = current?.result
  useEffect(() => {
    if (result?.status === 'ok') highlightDraft(sessionId, draft, result.findings, occurrences)
    else clearDraftHighlights()
    return clearDraftHighlights
  }, [sessionId, draft, result, occurrences])

  if (!enabled || sending || composing || dismissed === draft) return null
  const missing = phase !== 'ready' || result?.status === 'model_not_installed'
  const failed = unavailable || result?.status === 'engine_unavailable' || (current && !result)
  const findings = result?.findings ?? []
  const required = findings.filter(mandatory).length
  const notice = busy ? t('draft.modelDownloading', { percent: snapshot.model.percent })
    : missing ? t('draft.modelMissing')
      : failed ? t('draft.engineUnavailable')
        : large || result?.status === 'too_large' ? t('draft.tooLarge')
          : required || result?.rawSendBlocked ? t('draft.highRiskSummary', { count: required || findings.length })
            : findings.length ? t('draft.foundSummary', { count: findings.length })
              : applied === draft ? t('draft.maskedApplied') : undefined
  if (!notice) return null
  const masked = result?.maskedDraft

  async function download(): Promise<void> {
    setDownloadError(false)
    try {
      const res = await store.getApi()?.startModelDownload()
      setDownloadError(!res?.ok)
    } catch {
      setDownloadError(true)
    }
  }

  return (
    <section className={css.draft} aria-label={t('draft.bannerAriaLabel')}>
      <span className={css.grow} role="status">{notice}</span>
      {missing && !busy ? (
        <button type="button" className={css.btn} onClick={() => { void download() }}>{t('pill.downloadModel')}</button>
      ) : null}
      {missing && downloadError ? <span role="alert">{t('config.modelFailedFallback')}</span> : null}
      {Object.entries(result?.findingsSummary ?? {}).map(([code, count]) => count > 0 ? (
        <span className={css.chip} key={code}>{t('draft.categoryCount', { label: t(entityKey(code)), count })}</span>
      ) : null)}
      {masked !== undefined && result?.status === 'ok' ? (
        <button type="button" className={css.btn} disabled={locked === true} onClick={() => {
          inputActions.setDraft(masked)
          setApplied(masked)
          clearDraftHighlights()
        }}>{t('draft.maskNow')}</button>
      ) : null}
      {draft && !missing && !failed ? (
        <button type="button" className={css.iconBtn} aria-label={t('draft.dismiss')} onClick={() => { setDismissed(draft) }}>×</button>
      ) : null}
    </section>
  )
}
