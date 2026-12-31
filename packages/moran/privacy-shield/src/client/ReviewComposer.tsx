/** Interactive prompt admission, mounted only for the selected Session review. */
import { useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import type { PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import type { PrivacyReviewDecision } from '../types.ts'
import { FindingsText } from './FindingsText.tsx'
import { entityKey, hasHighRisk, mandatory, type PendingPrivacyReview, projectReview } from './pending-review.ts'
import { type ShieldStore, useShieldSnapshot } from './store.ts'
import css from './ShieldStyles.module.css'

type Props = Pick<PropsRuntime<'conversation.composer'>, 'useInput'> & PropsLocale<'moranPrivacyShield'>
  & { matched: PendingPrivacyReview; store: ShieldStore }

/**
 * Keep decisions, exceptions and focus scoped to a single pending request.
 * @param props - Matched interaction, input selector and plugin bindings.
 * @returns Review dialog outside the contained composer.
 */
export function ReviewComposer(props: Props) {
  return createPortal(<ReviewDialog key={props.matched.key} {...props} />, document.body)
}

function Countdown({ expiresAt, t }: PropsLocale<'moranPrivacyShield'> & { expiresAt: number }) {
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    const timer = setInterval(() => { setNow(Date.now()) }, 1000)
    return () => { clearInterval(timer) }
  }, [])
  return <small className={css.muted}>{t('review.ttlRemaining', { seconds: Math.max(0, Math.ceil((expiresAt - now) / 1000)) })}</small>
}

function ReviewDialog({ matched: { review }, store, useInput, t }: Props) {
  const snapshot = useShieldSnapshot(store)
  const draft = useInput(state => state.draft)
  const draftRev = useInput(state => state.draftRev)
  const [initialDraftRev] = useState(() => draftRev)
  const [excluded, setExcluded] = useState<ReadonlySet<number>>(() => new Set())
  const [confirm, setConfirm] = useState(false)
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  const [expired, setExpired] = useState(() => Date.now() >= review.expiresAt)
  const primary = useRef<HTMLButtonElement>(null)
  const dialog = useRef<HTMLDivElement>(null)
  const strict = snapshot?.settings.preset !== 'standard'
  const allowLowRiskRaw = !strict && snapshot.settings.allowRawSendLowRisk
  const high = hasHighRisk(review)
  const draftMutated = draftRev !== initialDraftRev
  const rawProjection = useMemo(
    () => projectReview(draft, review, allowLowRiskRaw ? excluded : new Set()),
    [draft, review, allowLowRiskRaw, excluded],
  )
  const projection = draftMutated
    ? { hasSpanMismatch: true, spans: [], masked: review.sanitizedPreview, source: draft }
    : rawProjection
  const locked = !allowLowRiskRaw || projection.hasSpanMismatch
  const blocked = high || !allowLowRiskRaw || review.rawSendBlocked || !review.allowRawSend || projection.hasSpanMismatch
  const count = review.findings.length
  const disabled = busy || expired

  useEffect(() => {
    const previous = document.activeElement
    primary.current?.focus()
    const timer = setTimeout(() => { setExpired(true) }, Math.max(0, review.expiresAt - Date.now()))
    return () => {
      clearTimeout(timer)
      if (previous instanceof HTMLElement && previous.isConnected) previous.focus()
    }
  }, [review.expiresAt])

  async function decide(kind: PrivacyReviewDecision['kind']): Promise<void> {
    if (busy || (kind !== 'edit' && (disabled || Date.now() >= review.expiresAt))) return
    if (kind === 'send-raw') {
      if (blocked) return
      if (!confirm) {
        setConfirm(true)
        return
      }
    }
    const indices = locked ? [] : review.findings.flatMap((item, i) => !mandatory(item) && excluded.has(i) ? [i] : [])
    const decision: PrivacyReviewDecision = kind === 'mask'
      ? { kind, ...(indices.length ? { excludeFindingIndices: indices } : {}) }
      : { kind }
    setBusy(true)
    setFailed(false)
    setConfirm(false)
    try {
      const res = await store.getApi()?.resolveReview({ reviewId: review.reviewId, decision })
      if (res?.ok && res.value.resolved) return
    } catch {
      // Keep the review open and avoid displaying transport details.
    }
    setFailed(true)
    setBusy(false)
  }

  useEffect(() => {
    const keydown = (event: KeyboardEvent): void => {
      if (event.isComposing || event.key === 'Process' || Reflect.get(event, 'keyCode') === 229 || event.defaultPrevented) return
      if (event.key === 'Tab') {
        const controls = dialog.current?.querySelectorAll<HTMLElement>('button:enabled, input:enabled')
        const first = controls?.[0]
        const last = controls?.[controls.length - 1]
        if (first && last && document.activeElement === (event.shiftKey ? first : last)) {
          event.preventDefault()
          if (event.shiftKey) last.focus()
          else first.focus()
        }
        return
      }
      if (event.key !== 'Enter' && event.key !== 'Escape') return
      if (event.key === 'Enter') {
        const target = event.target instanceof Element ? event.target : null
        const interactive = target?.closest('button, input, select, textarea, a[href], [role="button"], [role="checkbox"], [contenteditable="true"]')
        if (interactive !== null && interactive !== undefined && interactive !== primary.current) return
      }
      event.preventDefault()
      event.stopPropagation()
      if (!event.repeat) void decide(event.key === 'Escape' ? 'edit' : 'mask')
    }
    document.addEventListener('keydown', keydown, true)
    return () => { document.removeEventListener('keydown', keydown, true) }
  })

  return (
    <div className={css.scrim}>
      <div ref={dialog} role="dialog" aria-modal="true" aria-label={t('review.regionLabel')} className={css.review}>
        <header className={css.row}>
          <strong className={css.grow}>{t('review.title')}</strong>
          <Countdown t={t} expiresAt={review.expiresAt} />
          <button type="button" className={css.iconBtn} aria-label={t('review.closeAriaLabel')} disabled={busy}
            onClick={() => { void decide('edit') }}>×</button>
        </header>
        <div className={css.reviewBody}>
          <span>{t('review.subtitle', { count })}</span>
          {high ? <div className={`${css.banner} ${css.bannerErr}`}>{t('review.highRiskNotice')}</div> : null}
          {strict ? <div className={css.banner}>{t('review.strictNotice')}</div> : null}
          {review.warnTypes.length > 0 ? <div className={css.banner}>{t('review.sensitiveNotice')}</div> : null}
          <strong>{t('review.findingsHeading', { count })}</strong>
          <div className={css.row}>
            {review.findings.map((item, index) => {
              const required = locked || mandatory(item)
              const category = t(entityKey(item.entity_type))
              return (
                <label key={index} className={css.choice}>
                  <input type="checkbox" aria-label={t('review.optionalIncludeLabel', { label: category })}
                    disabled={disabled || required} checked={required || !excluded.has(index)}
                    onChange={() => {
                      if (required) return
                      setConfirm(false)
                      const next = new Set(excluded)
                      if (!next.delete(index)) next.add(index)
                      setExcluded(next)
                    }} />
                  {category}
                  {required ? <small className={css.muted}>{t('review.mandatoryBadge')}</small> : null}
                </label>
              )
            })}
          </div>
          <FindingsText t={t} draft={draft} projection={projection} />
          <small className={css.muted}>{t('review.disclaimer')}</small>
          {failed ? <div role="alert" className={css.bannerErr}>{t('review.errorFallback')}</div> : null}
        </div>
        <footer className={css.row}>
          <button type="button" className={css.btn} disabled={disabled || blocked}
            title={blocked ? t(high ? 'review.btnAllowRawDisabledHighRisk' : 'review.btnAllowRawDisabledStrict') : undefined}
            onClick={() => { void decide('send-raw') }}>
            {t(confirm && !blocked ? 'review.btnAllowRawConfirm' : 'review.btnAllowRaw')}
          </button>
          <span className={css.grow} />
          <button type="button" className={css.btn} disabled={busy} onClick={() => { void decide('edit') }}>{t('review.btnEdit')}</button>
          <button ref={primary} type="button" className={`${css.btn} ${css.btnPrimary}`} disabled={disabled}
            onClick={() => { void decide('mask') }}>{t(busy ? 'review.submitting' : 'review.btnMaskSend')}</button>
        </footer>
      </div>
    </div>
  )
}
