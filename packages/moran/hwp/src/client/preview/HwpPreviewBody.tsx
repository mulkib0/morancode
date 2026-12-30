/**
 * Right-sidebar SVG lazy page preview for `.hwp`, `.hwpx`, and `.hml` documents.
 * Renders SVG strictly via `Blob URL` inside `<img>` (zero script execution),
 * supports page navigation, 25–400% zoom, auto-refresh on file changes,
 * memory-only password unlock, and anomaly/security banners.
 * @module @morancode/hwp/client/preview/HwpPreviewBody
 */

import { useEffect, useMemo, useState, type ReactNode } from 'react'
import type { PropsLocale, PropsStore } from '@deepseek-ai/dsh-client-ui-slots'
import type { DocumentPreviewProps } from '@deepseek-ai/dsh-client-ui-sidebar-documentpreview/client'
import type { HwpClientBridge } from '../remote-face.ts'
import { createSvgBlobUrl, resolveDocumentTarget } from '../remote-face.ts'
import type { HwpPreviewStore } from './store.ts'
import css from '../HwpStyles.module.css'

/** Additional runtime bridge injected into {@link HwpPreviewBody}. */
export interface HwpPreviewBodyInjected {
  readonly bridge: HwpClientBridge
}

/** Composed props for the lazy SVG HWP document preview body. */
export type HwpPreviewBodyProps =
  & DocumentPreviewProps
  & PropsStore<HwpPreviewStore>
  & PropsLocale<'moranHwp'>
  & HwpPreviewBodyInjected

/**
 * Render one HWP/HWPX/HML document page-by-page inside the right sidebar.
 * @param props - document body owner props, preview store, locale, and Remote bridge.
 * @returns interactive preview element with banners, SVG viewport, and page/zoom controls.
 */
export function HwpPreviewBody(props: HwpPreviewBodyProps): ReactNode {
  const { tab } = props.useTabInfo()
  const { content, resourceAddress, sessionId, useStore, actions, bridge, t } = props
  const tabState = useStore(state => state.byTab[tab.id])
  const pageIndex = tabState?.pageIndex ?? 0
  const zoom = tabState?.zoom ?? 100
  const inspect = tabState?.inspect
  const password = tabState?.password
  const target = useMemo(() => resolveDocumentTarget(resourceAddress, sessionId), [resourceAddress, sessionId])
  const targetSessionId = target.sessionId
  const filePath = target.path
  const request = content.kind === 'renderer' ? content : undefined
  const revision = request?.revision

  const [svgState, setSvgState] = useState<{ readonly key: string; readonly svg: string }>()
  const [svgErrorKey, setSvgErrorKey] = useState<string>()
  const [loading, setLoading] = useState(false)
  const [passwordDraft, setPasswordDraft] = useState('')
  const [showRefreshed, setShowRefreshed] = useState(false)

  // Inspect document metadata on mount or whenever TextPreview bumps content revision.
  useEffect(() => {
    if (request === undefined || revision === undefined) return
    const kit = bridge.getKit()
    if (kit === undefined) {
      actions.setError(tab.id, revision, 'unavailable', t('preview.engineMissing'))
      request.failed()
      return
    }
    const controller = new AbortController()
    const signal = AbortSignal.any([controller.signal, tab.signal])
    setLoading(true)
    const hadPrevious = tabState?.revision !== undefined && tabState.revision !== revision
    void kit.inspectDocument(targetSessionId, filePath, password, signal).then((res) => {
      if (signal.aborted) return
      if (res.ok) {
        actions.setInspect(tab.id, revision, res.value, hadPrevious)
        if (hadPrevious) setShowRefreshed(true)
        request.loaded(res.value.version)
      } else {
        const details = typeof res.error.details === 'object' && res.error.details !== null
          ? res.error.details as { readonly code?: unknown }
          : undefined
        const code = typeof details?.code === 'string' ? details.code : res.error.code
        actions.setError(tab.id, revision, code, res.error.message)
        request.failed()
      }
    }, (error: unknown) => {
      if (signal.aborted) return
      actions.setError(tab.id, revision, 'command-failed', error instanceof Error ? error.message : String(error))
      request.failed()
    }).finally(() => {
      if (!signal.aborted) setLoading(false)
    })
    return () => { controller.abort() }
  }, [revision, filePath, targetSessionId, password, tab.id, tab.signal, bridge, actions, t])

  // Render the active page SVG lazily whenever pageIndex or inspected SHA changes.
  const pageKey = inspect ? `${inspect.sha256}:${String(pageIndex)}` : undefined
  useEffect(() => {
    if (inspect === undefined || pageKey === undefined) return
    if (svgState?.key === pageKey) return
    const kit = bridge.getKit()
    if (kit === undefined) return
    const controller = new AbortController()
    const signal = AbortSignal.any([controller.signal, tab.signal])
    setLoading(true)
    setSvgErrorKey(undefined)
    void kit.renderPageSvg(targetSessionId, filePath, pageIndex, password, signal).then((res) => {
      if (signal.aborted) return
      if (res.ok) {
        setSvgState({ key: pageKey, svg: res.value.svg })
      } else {
        setSvgErrorKey(pageKey)
        const details = typeof res.error.details === 'object' && res.error.details !== null
          ? res.error.details as { readonly code?: unknown }
          : undefined
        const code = typeof details?.code === 'string' ? details.code : res.error.code
        actions.setError(tab.id, revision ?? 0, code, res.error.message)
      }
    }).catch(() => {
      if (!signal.aborted) setSvgErrorKey(pageKey)
    }).finally(() => {
      if (!signal.aborted) setLoading(false)
    })
    return () => { controller.abort() }
  }, [inspect, pageKey, pageIndex, targetSessionId, filePath, password, tab.id, tab.signal, bridge, actions, revision, svgState?.key])

  const blobUrl = useMemo(() => {
    if (svgState === undefined || svgState.key !== pageKey) return undefined
    return createSvgBlobUrl(svgState.svg)
  }, [svgState, pageKey])

  useEffect(() => {
    if (blobUrl === undefined) return
    return () => { URL.revokeObjectURL(blobUrl) }
  }, [blobUrl])

  useEffect(() => {
    if (!showRefreshed) return
    const timer = setTimeout(() => { setShowRefreshed(false) }, 3500)
    return () => { clearTimeout(timer) }
  }, [showRefreshed])

  if (tabState?.errorCode === 'password-required' || tabState?.errorCode === 'invalid-password') {
    return (
      <div className={css.root} data-hwp-preview-state="password">
        <div className={css.empty}>
          <form
            className={css.passwordForm}
            onSubmit={(event) => {
              event.preventDefault()
              const nextPw = passwordDraft
              setPasswordDraft('')
              actions.setPassword(tab.id, nextPw)
              request?.reload()
            }}
          >
            <strong>{t('preview.passwordTitle')}</strong>
            {tabState.errorCode === 'invalid-password' && (
              <span className={css.chipWarn}>{t('preview.passwordWrong')}</span>
            )}
            <input
              type="password"
              autoComplete="off"
              className={css.input}
              placeholder={t('preview.passwordPlaceholder')}
              value={passwordDraft}
              onChange={(event) => { setPasswordDraft(event.target.value) }}
            />
            <small>{t('preview.passwordHint')}</small>
            <button type="submit" className={`${css.btn} ${css.btnPrimary}`} disabled={passwordDraft.length === 0}>
              {t('preview.passwordUnlock')}
            </button>
          </form>
        </div>
      </div>
    )
  }

  if (tabState?.errorCode === 'unavailable') {
    return (
      <div className={css.root} data-hwp-preview-state="unavailable">
        <div className={css.empty}>
          <p>{t('preview.engineMissing')}</p>
          <button type="button" className={`${css.btn} ${css.btnPrimary}`} onClick={() => { bridge.openPluginSettings() }}>
            {t('preview.openSettings')}
          </button>
        </div>
      </div>
    )
  }

  if (tabState?.errorCode !== undefined && inspect === undefined) {
    return (
      <div className={css.root} data-hwp-preview-state="error">
        <div className={css.empty}>
          <p>{tabState.errorMessage}</p>
          <button type="button" className={css.btn} onClick={() => { request?.reload() }}>
            {t('preview.retry')}
          </button>
        </div>
      </div>
    )
  }

  const pageCount = inspect?.pageCount ?? 1
  const sec = inspect?.security
  const hasSecurityAlert = sec !== undefined && (sec.injectionCount > 0 || sec.hiddenTextCount > 0)
  const anomalies = inspect?.anomalies ?? []
  const waitingForSvg = inspect !== undefined
    && svgState?.key !== pageKey
    && svgErrorKey !== pageKey
    && tabState?.errorCode === undefined
  const showLoading = loading || waitingForSvg

  return (
    <div className={css.root} data-hwp-preview-state="ready">
      {showRefreshed && (
        <div className={`${css.banner} ${css.bannerOk}`} role="status">{t('preview.autoRefreshed')}</div>
      )}
      {hasSecurityAlert && (
        <div className={`${css.banner} ${css.bannerWarn}`} role="alert">
          <span>{t('preview.untrustedBanner', { injection: sec.injectionCount, hidden: sec.hiddenTextCount })}</span>
        </div>
      )}
      {anomalies.length > 0 && (
        <div className={`${css.banner} ${css.bannerWarn}`}>
          <span>{t('preview.anomalyBanner', { count: anomalies.length })}</span>
          <div className={css.row}>
            {anomalies.slice(0, 3).map((item, idx) => (
              <button
                key={`${String(item.page)}-${item.kind}-${String(idx)}`}
                type="button"
                className={`${css.btn} ${css.btnCompact}`}
                onClick={() => { actions.setPage(tab.id, item.page) }}
              >
                {t('preview.anomalyJump', { page: item.page + 1 })}
              </button>
            ))}
          </div>
        </div>
      )}
      <div className={css.desk}>
        {blobUrl !== undefined ? (
          <div className={css.pageCard} style={{ width: `${String(Math.round(zoom * 5.2))}px` }}>
            <img
              className={css.pageImage}
              src={blobUrl}
              alt={t('preview.pageIndicator', { current: pageIndex + 1, total: pageCount })}
              referrerPolicy="no-referrer"
            />
          </div>
        ) : showLoading ? (
          <div className={css.empty}>{t('preview.loading')}</div>
        ) : (
          <div className={css.empty}>{t('preview.noSvg')}</div>
        )}
      </div>
      <div className={css.footer}>
        <button
          type="button"
          className={`${css.btn} ${css.btnCompact}`}
          disabled={pageIndex <= 0}
          aria-label={t('preview.prevPage')}
          onClick={() => { actions.setPage(tab.id, pageIndex - 1) }}
        >
          ‹
        </button>
        <span>{t('preview.pageIndicator', { current: pageIndex + 1, total: pageCount })}</span>
        <button
          type="button"
          className={`${css.btn} ${css.btnCompact}`}
          disabled={pageIndex >= pageCount - 1}
          aria-label={t('preview.nextPage')}
          onClick={() => { actions.setPage(tab.id, pageIndex + 1) }}
        >
          ›
        </button>
        <span className={css.sep} />
        <button
          type="button"
          className={`${css.btn} ${css.btnCompact}`}
          disabled={zoom <= 25}
          aria-label={t('preview.zoomOut')}
          onClick={() => { actions.setZoom(tab.id, zoom - 25) }}
        >
          −
        </button>
        <span>{t('preview.zoomValue', { percent: zoom })}</span>
        <button
          type="button"
          className={`${css.btn} ${css.btnCompact}`}
          disabled={zoom >= 400}
          aria-label={t('preview.zoomIn')}
          onClick={() => { actions.setZoom(tab.id, zoom + 25) }}
        >
          +
        </button>
        <button
          type="button"
          className={`${css.btn} ${css.btnCompact}`}
          onClick={() => { actions.setZoom(tab.id, 100) }}
        >
          {t('preview.zoomFit')}
        </button>
      </div>
    </div>
  )
}
