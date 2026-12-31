/** Compact conversation control for local protection and model setup. */
import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import type { PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import type { PrivacyShieldSnapshot } from '../types.ts'
import type { PrivacyRemoteResult } from './remote-face.ts'
import { type ShieldStore, useShieldSnapshot } from './store.ts'
import css from './ShieldStyles.module.css'

type Props = PropsLocale<'moranPrivacyShield'> & Pick<PropsRuntime<'conversation.input.right'>, 'sessionId'>
  & { store: ShieldStore }

/**
 * Expose the focused session's protection state and a viewport-bound popover.
 * @param props - Session identity, translation function and shared service.
 * @returns Toolbar button and optional portal.
 */
export function ShieldStatusPill({ store, sessionId, t }: Props) {
  const snapshot = useShieldSnapshot(store)
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string>()
  const trigger = useRef<HTMLButtonElement>(null)
  const panel = useRef<HTMLDivElement>(null)
  const id = useId()
  const visible = open && !!snapshot

  useLayoutEffect(() => {
    if (!visible) return
    const position = (): void => {
      const anchor = trigger.current?.getBoundingClientRect()
      const box = panel.current
      if (!anchor || !box) return
      const left = Math.max(8, Math.min(anchor.right - box.offsetWidth, window.innerWidth - box.offsetWidth - 8))
      const top = anchor.top > box.offsetHeight + 16 ? anchor.top - box.offsetHeight - 8
        : Math.max(8, Math.min(anchor.bottom + 8, window.innerHeight - box.offsetHeight - 8))
      box.style.left = `${left}px`
      box.style.top = `${top}px`
    }
    position()
    panel.current?.focus()
    window.addEventListener('resize', position)
    window.addEventListener('scroll', position, true)
    return () => {
      window.removeEventListener('resize', position)
      window.removeEventListener('scroll', position, true)
    }
  }, [visible])

  useEffect(() => {
    if (!visible) return
    const dismiss = (event: Event): void => {
      if (event.target instanceof Node && !panel.current?.contains(event.target)
        && !trigger.current?.contains(event.target)) setOpen(false)
    }
    const escape = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape' || event.isComposing) return
      event.preventDefault()
      setOpen(false)
      trigger.current?.focus()
    }
    document.addEventListener('pointerdown', dismiss, true)
    document.addEventListener('click', dismiss, true)
    document.addEventListener('keydown', escape)
    return () => {
      document.removeEventListener('pointerdown', dismiss, true)
      document.removeEventListener('click', dismiss, true)
      document.removeEventListener('keydown', escape)
    }
  }, [visible])

  async function run(operation: Promise<PrivacyRemoteResult<PrivacyShieldSnapshot>> | undefined): Promise<void> {
    setBusy(true)
    setError(undefined)
    try {
      const res = await operation
      if (!res?.ok) setError(res?.error.message ?? t('pill.unavailable'))
    } catch {
      setError(t('pill.unavailable'))
    } finally {
      setBusy(false)
    }
  }

  if (!snapshot) return null
  const { model, engine, settings } = snapshot
  const downloading = model.phase === 'verifying' || model.phase === 'downloading'
  const reviewing = snapshot.pendingReviews?.some(review => review.sessionId === sessionId)
  const ready = model.phase === 'ready'
  const failed = !engine.available || engine.state === 'failed' || engine.state === 'unavailable'
  const status = reviewing ? t('pill.reviewing') : !settings.enabled ? t('pill.off')
    : downloading ? t('pill.downloading', { percent: model.percent }) : !ready ? t('pill.setupNeeded')
      : failed ? t('pill.unavailable') : t(settings.preset === 'strict' ? 'pill.activeStrict' : 'pill.activeStandard')
  const tone = !settings.enabled ? '' : reviewing || !ready ? css.chipWarn : failed ? css.chipErr : css.chipOk

  return (
    <>
      <button type="button" ref={trigger} className={`${css.pill} ${tone}`} aria-label={t('pill.ariaLabel')}
        aria-expanded={visible} aria-haspopup="dialog" aria-controls={visible ? id : undefined}
        aria-describedby={`${id}-status`} onClick={() => { setOpen(!open) }}>
        <svg aria-hidden="true" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor"
          strokeWidth="1.8" strokeLinejoin="round" strokeLinecap="round">
          <path d="M12 2 3.5 5.5V11c0 5 4 8.8 8.5 11 4.5-2.2 8.5-6 8.5-11V5.5Z" />
          {settings.enabled && ready && !failed ? <path d="m8 12 2.5 2.5L16 9" /> : null}
        </svg>
        <span id={`${id}-status`}>{status}</span>
      </button>
      {visible ? createPortal(
        <div ref={panel} id={id} role="dialog" tabIndex={-1} aria-label={t('pill.popoverTitle')} className={css.popover}>
          <div className={css.row}>
            <strong className={css.grow}>{t('pill.popoverTitle')}</strong>
            <button type="button" className={css.iconBtn} aria-label={t('pill.closePopover')}
              onClick={() => { setOpen(false); trigger.current?.focus() }}>×</button>
          </div>
          <span className={css.muted}>{t('pill.popoverDesc')}</span>
          <button type="button" className={css.btn} disabled={busy}
            onClick={() => { void run(store.getApi()?.updateSettings({ enabled: !settings.enabled })) }}>
            {t(settings.enabled ? 'pill.toggleDisable' : 'pill.toggleEnable')}
          </button>
          <label className={css.field}>
            {t('pill.presetLabel')}
            <select className={css.select} disabled={busy} value={settings.preset}
              onChange={(event) => { void run(store.getApi()?.updateSettings({ preset: event.target.value === 'strict' ? 'strict' : 'standard' })) }}>
              <option value="standard">{t('pill.presetStandard')}</option>
              <option value="strict">{t('pill.presetStrict')}</option>
            </select>
          </label>
          <div className={css.row}>
            <span className={css.grow}>{t('pill.modelStatusLabel')}</span>
            <span>{t(`config.modelPhase.${model.phase}`)}</span>
          </div>
          {downloading ? <progress className={css.progress} max={100} value={model.percent} /> : null}
          {!ready ? (
            <button type="button" className={css.btn} disabled={(!downloading && busy) || model.phase === 'importing' || model.phase === 'checking'}
              onClick={() => { void run(downloading ? store.getApi()?.cancelModelDownload() : store.getApi()?.startModelDownload()) }}>
              {t(downloading ? 'pill.cancelDownload' : 'pill.downloadModel')}
            </button>
          ) : null}
          <div className={css.row}>
            <span className={css.grow}>{t('pill.engineStatusLabel')}</span>
            <span>{t(`config.engineState.${engine.state}`)}</span>
          </div>
          {error ? <span role="alert" className={css.bannerErr}>{error}</span> : null}
          <small className={css.muted}>{t('pill.phase1Hint')}</small>
        </div>, document.body,
      ) : null}
    </>
  )
}
