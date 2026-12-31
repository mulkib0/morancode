/** Document-scoped approval for a new, privacy-masked HWP copy. */
import { useCallback, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import type { PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar-documentpreview/client'
import type { HwpApplyCopyMaskResult, HwpReviewFinding, HwpReviewLocation, HwpScanDocumentResult } from '../types.ts'
import { entityKey } from './pending-review.ts'
import type { PrivacyShieldClientApi } from './remote-face.ts'
import { type ShieldStore, useShieldSnapshot } from './store.ts'
import css from './ShieldStyles.module.css'

interface HwpShieldActionInjected {
  readonly store: ShieldStore
  readonly openDocumentFile: (sessionId: string, path: string) => void
}

type Locale = PropsLocale<'moranPrivacyShield'>
type Props = PropsRuntime<'sidebar.right.tab.document.actions'> & Locale & HwpShieldActionInjected
type DocumentProps = Pick<Props, 'absolutePath' | 'sessionId' | 't' | 'store' | 'openDocumentFile'>

type Phase =
  | { kind: 'scanning' }
  | { kind: 'passwordRequired'; invalid: boolean }
  | { kind: 'scanned'; scan: HwpScanDocumentResult; applying: boolean }
  | { kind: 'failed' }
  | { kind: 'done'; result: HwpApplyCopyMaskResult }

const highRiskTypes = new Set(['SECRET', 'RRN', 'ACCOUNT', 'CONFIDENTIAL'])

function highRisk(item: HwpReviewFinding): boolean {
  return highRiskTypes.has(item.entityType) || item.action === 'block'
}

function locationLabel(
  t: Locale['t'],
  location: HwpReviewLocation,
  duplicateFieldNames?: ReadonlySet<string>,
  hiddenFieldOrdinal?: number,
): string {
  switch (location.kind) {
    case 'field': {
      const hidden = location.nameHidden || !location.name
      const baseName = hidden
        ? t('review.foldedSecret', { label: t('entity.unknown') })
        : location.name
      const name = hidden && hiddenFieldOrdinal !== undefined
        ? `${baseName} (${String(hiddenFieldOrdinal)})`
        : !hidden && (location.occurrence > 0 || duplicateFieldNames?.has(baseName))
          ? `${baseName} (${String(location.occurrence + 1)})`
          : baseName
      return t('hwp.locField', { name })
    }
    case 'cell': return t('hwp.locCell', { table: location.table + 1, row: location.row + 1, col: location.col + 1 })
    case 'paragraph': return t('hwp.locParagraph', { page: location.page + 1, line: location.line + 1 })
  }
}

async function cancelReview(api: PrivacyShieldClientApi, id: string): Promise<void> {
  try {
    await api.cancelHwpReview(id)
  } catch {
    // A disconnected Host also expires unclaimed reviews. Never log document or transport details.
  }
}

/**
 * Offer document review only for supported files while protection is enabled.
 * @param props - Session file, localized labels and injected client capabilities.
 * @returns Header action scoped to the current file, or nothing when unavailable.
 */
export function HwpShieldAction(props: Props) {
  const snapshot = useShieldSnapshot(props.store)
  if (!/\.(?:hwp|hwpx|hml)$/iu.test(props.absolutePath) || snapshot?.settings.enabled === false) return null
  return <DocumentAction key={`${props.sessionId}\0${props.absolutePath}`} {...props} />
}

function DocumentAction(props: DocumentProps) {
  const [open, setOpen] = useState(false)
  const close = useCallback(() => { setOpen(false) }, [])
  return (
    <>
      <button type="button" className={css.btn} aria-label={props.t('hwp.actionAriaLabel')} onClick={() => { setOpen(true) }}>
        {props.t('hwp.actionButton')}
      </button>
      {open ? createPortal(<ReviewDialog {...props} close={close} />, document.body) : null}
    </>
  )
}

function ReviewDialog({ store, sessionId, absolutePath, openDocumentFile, t, close }: DocumentProps & { close: () => void }) {
  const dialog = useRef<HTMLDivElement>(null)
  const password = useRef('')
  const passwordInput = useRef<HTMLInputElement | null>(null)
  const bindPassword = useCallback((input: HTMLInputElement | null) => {
    if (passwordInput.current) passwordInput.current.value = ''
    passwordInput.current = input
    input?.focus()
  }, [])
  const [attempt, setAttempt] = useState(0)
  const [phase, setPhase] = useState<Phase>({ kind: 'scanning' })
  const active = useRef<{ api: PrivacyShieldClientApi; controller: AbortController; reviewId?: string } | null>(null)

  useEffect(() => {
    const previous = document.activeElement
    dialog.current?.querySelector('button')?.focus()
    function keydown(event: KeyboardEvent): void {
      if (event.isComposing || event.defaultPrevented) return
      if (event.key === 'Escape') {
        event.preventDefault()
        event.stopPropagation()
        close()
      } else if (event.key === 'Tab') {
        const controls = dialog.current?.querySelectorAll<HTMLElement>('button:enabled, input:enabled')
        const first = controls?.[0]
        const last = controls?.[controls.length - 1]
        if (first && last && (!dialog.current?.contains(document.activeElement)
          || document.activeElement === (event.shiftKey ? first : last))) {
          event.preventDefault()
          if (event.shiftKey) last.focus()
          else first.focus()
        }
      }
    }
    document.addEventListener('keydown', keydown, true)
    return () => {
      password.current = ''
      document.removeEventListener('keydown', keydown, true)
      if (previous instanceof HTMLElement && previous.isConnected) previous.focus()
    }
  }, [close])

  useEffect(() => {
    const api = store.getApi()
    if (!api) {
      password.current = ''
      setPhase({ kind: 'failed' })
      return
    }
    const controller = new AbortController()
    const { signal } = controller
    active.current = { api, controller }
    setPhase({ kind: 'scanning' })
    async function scanDocument(remote: PrivacyShieldClientApi): Promise<void> {
      try {
        const response = await remote.scanHwpDocument({
          sessionId, path: absolutePath, ...(password.current ? { password: password.current } : {}),
        }, signal)
        if (signal.aborted || !active.current) {
          if (response.ok) void cancelReview(remote, response.value.reviewId)
          return
        }
        if (response.ok) {
          active.current.reviewId = response.value.reviewId
          setPhase({ kind: 'scanned', scan: response.value, applying: false })
          return
        }
        const { code, details } = response.error
        const codes = [code, details && typeof details === 'object' && 'code' in details ? details.code : undefined]
        password.current = ''
        if (codes.includes('password-required') || codes.includes('invalid-password')) {
          setPhase({ kind: 'passwordRequired', invalid: codes.includes('invalid-password') })
          return
        }
      } catch {
        // Surface only a localized error, never transport contents.
      }
      if (!signal.aborted) {
        password.current = ''
        setPhase({ kind: 'failed' })
      }
    }
    void scanDocument(api)
    return () => {
      controller.abort()
      if (active.current?.reviewId) void cancelReview(api, active.current.reviewId)
      active.current = null
    }
  }, [store, absolutePath, sessionId, attempt])

  async function approve(outputPath: string, excludeFindingIds: string[]): Promise<void> {
    const current = active.current
    if (phase.kind !== 'scanned' || phase.applying || !current || current.reviewId !== phase.scan.reviewId) return
    if (Date.now() >= phase.scan.expiresAt) return
    const { signal } = current.controller
    setPhase({ ...phase, applying: true })
    try {
      const response = await current.api.applyHwpCopyMask({
        sessionId, reviewId: current.reviewId, expectedSourceSha256: phase.scan.sourceSha256, outputPath,
        excludeFindingIds, ...(password.current ? { password: password.current } : {}),
      }, signal)
      if (signal.aborted) return
      if (response.ok) {
        delete current.reviewId
        password.current = ''
        setPhase({ kind: 'done', result: response.value })
        return
      }
    } catch {
      // A failed save may already have consumed the approval. Require another scan.
    }
    if (!signal.aborted) {
      password.current = ''
      setPhase({ kind: 'failed' })
    }
  }

  function rescan(): void {
    setAttempt(value => value + 1)
  }

  return (
    <div className={css.scrim}>
      <div ref={dialog} role="dialog" aria-modal="true" aria-label={t('hwp.modalTitle')} className={css.review}>
        <header className={css.row}>
          <strong className={css.grow}>{t('hwp.modalTitle')}</strong>
          <button type="button" className={css.iconBtn} aria-label={t('hwp.close')} onClick={close}>×</button>
        </header>
        {phase.kind === 'scanning' ? <span role="status">{t('hwp.scanning')}</span> : null}
        {phase.kind === 'passwordRequired' ? (
          <form className={css.reviewBody} onSubmit={(event) => {
            event.preventDefault()
            const input = passwordInput.current
            if (!input?.value) return
            password.current = input.value
            input.value = ''
            rescan()
          }}>
            <div role="alert" className={`${css.banner} ${css.bannerWarn}`}>
              {phase.invalid ? t('hwp.errorFallback') : null} {t('hwp.passwordPrompt')}
            </div>
            <label className={css.field}>{t('hwp.passwordLabel')}
              <input ref={bindPassword} className={css.input} type="password" autoComplete="off" required />
            </label>
            <button type="submit" className={`${css.btn} ${css.btnPrimary}`}>{t('hwp.passwordSubmit')}</button>
          </form>
        ) : null}
        {phase.kind === 'failed' ? (
          <>
            <div role="alert" className={`${css.banner} ${css.bannerErr}`}>{t('hwp.errorFallback')}</div>
            <footer className={css.row}>
              <button type="button" className={css.btn} onClick={rescan}>{t('hwp.rescan')}</button>
              <button type="button" className={css.btn} onClick={close}>{t('hwp.cancel')}</button>
            </footer>
          </>
        ) : null}
        {phase.kind === 'scanned' ? (
          <Findings key={phase.scan.reviewId} t={t} scan={phase.scan} applying={phase.applying}
            approve={approve} rescan={rescan} close={close} />
        ) : null}
        {phase.kind === 'done' ? (
          <>
            <div className={css.reviewBody}>
              <div role="status" className={`${css.banner} ${css.bannerOk}`}>
                <strong>{t('hwp.successTitle')}</strong>
                <div>{t('hwp.successDesc', { count: phase.result.maskedCount })}</div>
              </div>
              <span>{t('hwp.successPathLabel')}</span>
              <span className={css.mono}>{phase.result.outputPath}</span>
              <small className={css.muted}>{t('hwp.disclaimer')}</small>
            </div>
            <footer className={css.row}>
              <button type="button" className={css.btn} onClick={close}>{t('hwp.close')}</button>
              <button type="button" className={`${css.btn} ${css.btnPrimary}`} onClick={() => {
                openDocumentFile(sessionId, phase.result.outputPath)
                close()
              }}>{t('hwp.btnOpenCopy')}</button>
            </footer>
          </>
        ) : null}
      </div>
    </div>
  )
}

interface FindingsProps extends Locale {
  scan: HwpScanDocumentResult
  applying: boolean
  approve: (path: string, excluded: string[]) => Promise<void>
  rescan: () => void
  close: () => void
}

function Findings({ scan, t, applying, approve, rescan, close }: FindingsProps) {
  const [excluded, setExcluded] = useState<ReadonlySet<string>>(() => new Set())
  const [outputPath, setOutputPath] = useState(scan.suggestedOutputPath)
  const [expired, setExpired] = useState(() => Date.now() >= scan.expiresAt)
  useEffect(() => {
    const remaining = scan.expiresAt - Date.now()
    if (remaining <= 0) {
      setExpired(true)
      return
    }
    setExpired(false)
    const timer = setTimeout(() => { setExpired(true) }, remaining)
    return () => { clearTimeout(timer) }
  }, [scan.expiresAt])
  const { findings, coverage, readOnly } = scan
  const count = findings.length
  const strict = scan.preset === 'strict'
  const highRiskCount = findings.filter(highRisk).length
  const categories = new Map<string, number>()
  const fieldNameCounts = new Map<string, number>()
  const hiddenFieldOrdinals = new Map<string, number>()
  let hiddenFieldTotal = 0
  for (const item of findings) {
    categories.set(item.entityType, (categories.get(item.entityType) ?? 0) + 1)
    if (item.location.kind === 'field') {
      if (item.location.nameHidden || !item.location.name) {
        hiddenFieldTotal++
        hiddenFieldOrdinals.set(item.id, hiddenFieldTotal)
      } else {
        fieldNameCounts.set(item.location.name, (fieldNameCounts.get(item.location.name) ?? 0) + 1)
      }
    }
  }
  const duplicateFieldNames = new Set(
    Array.from(fieldNameCounts.entries()).filter(([, n]) => n > 1).map(([name]) => name),
  )
  const selected = findings.filter(item => !excluded.has(item.id))
  const uneditable = selected.some(item => !item.editable)
  const disabled = applying || expired || readOnly || !selected.length || uneditable || !outputPath.trim()

  return (
    <>
      <div className={css.reviewBody}>
        <div className={`${css.banner} ${css.bannerWarn}`}>
          <strong>{t('hwp.partialCoverageTitle')}</strong>
          <div>{t('hwp.partialCoverageDesc')}</div>
          <div className={css.row}>
            {coverage.uninspectedAreas.map(area => (
              <span key={area} className={`${css.chip} ${css.chipWarn}`}>{t(`hwp.area.${area}`)}</span>
            ))}
          </div>
        </div>
        {expired ? (
          <div role="alert" className={`${css.banner} ${css.bannerErr}`}>
            {t('review.ttlRemaining', { seconds: 0 })} · {t('hwp.errorFallback')}
          </div>
        ) : null}
        {readOnly ? <div className={css.banner}>{t('hwp.readOnlyNotice')}</div> : null}
        {!count ? (
          <>
            <strong>{t('hwp.noFindingsTitle')}</strong>
            <span>{t('hwp.noFindingsDesc')}</span>
          </>
        ) : (
          <>
            <strong>{t('hwp.summaryFound', { count, pages: scan.pageCount })}</strong>
            <div className={css.row}>
              {Array.from(categories, ([code, total]) => (
                <span key={code} className={css.chip}>{t('draft.categoryCount', { label: t(entityKey(code)), count: total })}</span>
              ))}
            </div>
            {highRiskCount > 0 ? (
              <div className={`${css.banner} ${css.bannerErr}`}>{t('hwp.highRiskNotice', { count: highRiskCount })}</div>
            ) : null}
            {strict ? <div className={css.banner}>{t('hwp.strictNotice')}</div> : null}
            {uneditable ? <div role="alert" className={`${css.banner} ${css.bannerWarn}`}>{t('hwp.uneditableNotice')}</div> : null}
            <strong>{t('hwp.findingsHeading', { count })}</strong>
            <ul className={css.hwpFindings}>
              {findings.map((item) => {
                const required = strict || item.mandatory || highRisk(item)
                const label = t(entityKey(item.entityType))
                const hiddenOrdinal = hiddenFieldTotal > 1 ? hiddenFieldOrdinals.get(item.id) : undefined
                const loc = locationLabel(t, item.location, duplicateFieldNames, hiddenOrdinal)
                const previewText = item.previewHidden || !item.contextPreview
                  ? t('review.foldedSecret', { label })
                  : item.contextPreview
                return (
                  <li key={item.id}>
                    <label className={css.choice}>
                      <input type="checkbox" aria-label={`${loc} · ${t('hwp.includeItemAria', { label })}`}
                        checked={required || !excluded.has(item.id)} disabled={required || applying || expired || readOnly}
                        onChange={() => {
                          if (required || applying || expired || readOnly) return
                          const next = new Set(excluded)
                          if (!next.delete(item.id)) next.add(item.id)
                          setExcluded(next)
                        }} />
                      <span className={css.grow}>
                        <span className={css.row}>
                          <span className={css.chip}>{loc}</span>
                          <span className={css.chip}>{label}</span>
                          {required ? <span className={`${css.chip} ${css.chipWarn}`}>{t('hwp.mandatoryBadge')}</span> : null}
                          {!item.editable ? <span className={`${css.chip} ${css.chipErr}`}>{t('hwp.uneditableBadge')}</span> : null}
                        </span>
                        <span className={css.mono}>{t('hwp.replacementLabel', { value: item.replacement })}</span>
                        <span className={css.preview}>{previewText}</span>
                      </span>
                    </label>
                  </li>
                )
              })}
            </ul>
            <label className={css.field}>{t('hwp.outputPathLabel')}
              <input type="text" className={css.input} disabled={applying || expired || readOnly} value={outputPath}
                onChange={(event) => { setOutputPath(event.currentTarget.value) }} />
            </label>
            <small className={css.muted}>{t('hwp.outputPathHint')}</small>
          </>
        )}
        <small className={css.muted}>{t('hwp.disclaimer')}</small>
      </div>
      <footer className={css.row}>
        <button type="button" className={css.btn} disabled={applying} onClick={rescan}>{t('hwp.rescan')}</button>
        <span className={css.grow} />
        <button type="button" className={css.btn} onClick={close}>{t('hwp.cancel')}</button>
        <button type="button" className={`${css.btn} ${css.btnPrimary}`} disabled={disabled}
          onClick={() => {
            if (Date.now() >= scan.expiresAt) {
              setExpired(true)
              return
            }
            if (!disabled) void approve(outputPath.trim(), [...excluded])
          }}>
          {t(applying ? 'hwp.creatingCopy' : 'hwp.btnCreateCopy')}
        </button>
      </footer>
    </>
  )
}
