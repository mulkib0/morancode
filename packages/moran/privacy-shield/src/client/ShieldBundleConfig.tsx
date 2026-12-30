/**
 * Plugins detail page configuration panel (`plugins.bundle.config`, key `'@morancode/privacy-shield'`).
 * Provides Model & Engine setup (verified sequential download, offline folder import, self-diagnostic),
 * Protection Policy (preset, raw-send rules, threads, advanced overrides),
 * and an explicit Phase 1 protection scope disclosure.
 * @module @morancode/privacy-shield/client/ShieldBundleConfig
 */

import { useEffect, useState, type ReactNode } from 'react'
import type { PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import type {
  PrivacyDiagnosticResult,
  PrivacySettingsPatch,
  PrivacyShieldSnapshot,
} from '../types.ts'
import type { PrivacyShieldClientBridge } from './remote-face.ts'
import { type ShieldStore, useShieldSnapshot } from './store.ts'
import css from './ShieldStyles.module.css'

/** Additional runtime bridge injected into {@link ShieldBundleConfig}. */
export interface ShieldBundleConfigInjected {
  readonly bridge: PrivacyShieldClientBridge
  /** Shared interactive observation when mounted by the plugin. */
  readonly store?: ShieldStore
}

/** Composed props for the `@morancode/privacy-shield` bundle config page. */
export type ShieldBundleConfigProps =
  & PropsRuntime<'plugins.bundle.config'>
  & PropsLocale<'moranPrivacyShield'>
  & ShieldBundleConfigInjected

function formatMegabytes(bytes: number): string {
  return (bytes / (1024 * 1024)).toFixed(1)
}

/**
 * Render the native Plugins › Privacy Shield configuration UI.
 * @param props - plugin-config slot props, locale binder, and Remote bridge.
 * @returns tabbed settings panel.
 */
export function ShieldBundleConfig({ bridge, store, t }: ShieldBundleConfigProps): ReactNode {
  const [tab, setTab] = useState<'setup' | 'policy' | 'scope'>('setup')
  const [local, setSnapshot] = useState<PrivacyShieldSnapshot>()
  const shared = useShieldSnapshot(store)
  const snapshot = store ? shared : local
  const [offlinePath, setOfflinePath] = useState('')
  const [importing, setImporting] = useState(false)
  const [diagnosing, setDiagnosing] = useState(false)
  const [diag, setDiag] = useState<PrivacyDiagnosticResult>()
  const [feedback, setFeedback] = useState<{ readonly kind: 'ok' | 'warn' | 'err'; readonly text: string }>()
  const [manualBin, setManualBin] = useState('')
  const [manualOrt, setManualOrt] = useState('')
  const [manualModel, setManualModel] = useState('')

  useEffect(() => {
    setManualBin(snapshot?.settings.customBinaryPath ?? '')
    setManualOrt(snapshot?.settings.customOrtPath ?? '')
    setManualModel(snapshot?.settings.customModelDir ?? '')
  }, [snapshot?.settings.customBinaryPath, snapshot?.settings.customOrtPath, snapshot?.settings.customModelDir])

  useEffect(() => {
    if (store) return
    const api = bridge.getApi()
    if (api === undefined) return
    const controller = new AbortController()
    let ignore = false

    const applySnapshot = (next: PrivacyShieldSnapshot): void => {
      if (!ignore) setSnapshot(next)
    }
    void api.getStatus().then((res) => {
      if (res.ok) applySnapshot(res.value)
    }, () => { /* The following stream also supplies the initial status. */ })

    void (async () => {
      try {
        for await (const next of api.follow(controller.signal)) {
          applySnapshot(next)
        }
      } catch {
        // Stream cancellation or disconnect on unmount is expected.
      }
    })()

    return () => {
      ignore = true
      controller.abort()
    }
  }, [bridge, store])

  const patchSettings = async (patch: PrivacySettingsPatch): Promise<void> => {
    const api = bridge.getApi()
    if (api === undefined) return
    const res = await api.updateSettings(patch)
    if (res.ok) {
      setSnapshot(res.value)
      setFeedback({ kind: 'ok', text: t('config.settingsSaved') })
    } else {
      setFeedback({ kind: 'err', text: res.error.message })
    }
  }

  const handleStartDownload = async (): Promise<void> => {
    const api = bridge.getApi()
    if (api === undefined) return
    setFeedback(undefined)
    const res = await api.startModelDownload()
    if (res.ok) {
      setSnapshot(res.value)
      if (res.value.model.phase === 'ready') {
        setFeedback({ kind: 'ok', text: t('config.modelReadyNotice') })
      } else if (res.value.model.phase === 'failed') {
        setFeedback({ kind: 'err', text: res.value.model.message ?? t('config.modelFailedFallback') })
      }
    } else {
      setFeedback({ kind: 'err', text: res.error.message })
    }
  }

  const handleCancelDownload = async (): Promise<void> => {
    const api = bridge.getApi()
    if (api === undefined) return
    const res = await api.cancelModelDownload()
    if (res.ok) {
      setSnapshot(res.value)
      setFeedback({ kind: 'warn', text: t('config.modelCancelledNotice') })
    }
  }

  const handleRemoveModel = async (): Promise<void> => {
    const api = bridge.getApi()
    if (api === undefined) return
    const res = await api.removeModel()
    if (res.ok) {
      setSnapshot(res.value)
      setFeedback({ kind: 'warn', text: t('config.modelRemovedNotice') })
    } else {
      setFeedback({ kind: 'err', text: res.error.message })
    }
  }

  const handleOfflineImport = async (): Promise<void> => {
    const api = bridge.getApi()
    if (api === undefined || offlinePath.trim() === '') return
    setImporting(true)
    setFeedback(undefined)
    try {
      const res = await api.importOfflineModel(offlinePath.trim())
      if (res.ok) {
        setSnapshot(res.value.status)
        setOfflinePath('')
        setFeedback({ kind: 'ok', text: t('config.offlineSuccess', { count: res.value.verifiedFiles.length }) })
      } else {
        setFeedback({ kind: 'err', text: res.error.message })
      }
    } finally {
      setImporting(false)
    }
  }

  const handleDiagnose = async (): Promise<void> => {
    const api = bridge.getApi()
    if (api === undefined) return
    setDiagnosing(true)
    setFeedback(undefined)
    try {
      const res = await api.runDiagnostics()
      if (res.ok) {
        setDiag(res.value)
        setFeedback({
          kind: res.value.ok ? 'ok' : 'warn',
          text: res.value.ok
            ? t('config.diagPassSummary', { ms: res.value.elapsedMs, count: res.value.detectedCategories.length })
            : res.value.message,
        })
      } else {
        setFeedback({ kind: 'err', text: res.error.message })
      }
    } finally {
      setDiagnosing(false)
    }
  }

  const model = snapshot?.model
  const engine = snapshot?.engine
  const settings = snapshot?.settings
  const isDownloading = model?.phase === 'downloading' || model?.phase === 'verifying'

  return (
    <div className={css.configRoot} data-privacy-shield-config>
      <div className={css.tabs} role="tablist">
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'setup'}
          className={`${css.tabBtn} ${tab === 'setup' ? css.tabBtnActive : ''}`}
          onClick={() => { setTab('setup') }}
        >
          {t('config.tabSetup')}
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'policy'}
          className={`${css.tabBtn} ${tab === 'policy' ? css.tabBtnActive : ''}`}
          onClick={() => { setTab('policy') }}
        >
          {t('config.tabPolicy')}
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'scope'}
          className={`${css.tabBtn} ${tab === 'scope' ? css.tabBtnActive : ''}`}
          onClick={() => { setTab('scope') }}
        >
          {t('config.tabScope')}
        </button>
      </div>

      {feedback !== undefined && (
        <div
          className={`${css.banner} ${
            feedback.kind === 'ok'
              ? css.bannerOk
              : feedback.kind === 'warn'
                ? css.bannerWarn
                : css.bannerErr
          }`}
        >
          {feedback.text}
        </div>
      )}

      {tab === 'setup' && (
        <>
          <div className={css.card}>
            <div className={css.row}>
              <strong className={css.grow}>{t('config.modelSectionTitle')}</strong>
              {model !== undefined && (
                <span
                  className={`${css.chip} ${
                    model.phase === 'ready'
                      ? css.chipOk
                      : model.phase === 'failed'
                        ? css.chipErr
                        : css.chipWarn
                  }`}
                >
                  {t(`config.modelPhase.${model.phase}`)}
                </span>
              )}
            </div>

            {model !== undefined && (
              <>
                <div className={css.row}>
                  <span className={css.chip}>{model.modelName}</span>
                  <span className={css.chip}>{t(`config.modelSource.${model.source}`)}</span>
                  <span className={css.chip}>
                    {t('config.modelSizeMb', { mb: formatMegabytes(model.coreBytes) })}
                  </span>
                  <span className={css.chip}>{model.license}</span>
                </div>

                {isDownloading && (
                  <>
                    <progress className={css.progress} max={100} value={model.percent} />
                    <div className={css.row}>
                      <span className={css.muted}>
                        {t('config.downloadProgress', {
                          percent: model.percent,
                          done: formatMegabytes(model.completedBytes),
                          total: formatMegabytes(model.totalBytes),
                        })}
                      </span>
                      {model.activeOrigin !== undefined && (
                        <span className={css.mono}>{model.activeOrigin}</span>
                      )}
                    </div>
                  </>
                )}

                {model.modelDir !== undefined && (
                  <span className={css.mono}>{model.modelDir}</span>
                )}

                <div className={css.row}>
                  {isDownloading ? (
                    <button
                      type="button"
                      className={css.btn}
                      onClick={() => { void handleCancelDownload() }}
                    >
                      {t('config.cancelDownload')}
                    </button>
                  ) : (
                    <button
                      type="button"
                      className={`${css.btn} ${css.btnPrimary}`}
                      disabled={importing}
                      onClick={() => { void handleStartDownload() }}
                    >
                      {model.phase === 'ready' ? t('config.reverifyDownload') : t('config.startDownload')}
                    </button>
                  )}

                  {model.phase === 'ready' && (model.source === 'managed' || model.source === 'offline_imported') && (
                    <button
                      type="button"
                      className={`${css.btn} ${css.btnDanger}`}
                      disabled={isDownloading}
                      onClick={() => { void handleRemoveModel() }}
                    >
                      {t('config.removeModel')}
                    </button>
                  )}
                </div>
                <small className={css.muted}>{t('config.originFallbackHint')}</small>
              </>
            )}
          </div>

          <div className={css.card}>
            <strong>{t('config.offlineSectionTitle')}</strong>
            <small className={css.muted}>{t('config.offlineSectionDesc')}</small>
            <label className={css.field}>
              <span>{t('config.offlinePathLabel')}</span>
              <div className={css.row}>
                <input
                  className={`${css.input} ${css.grow}`}
                  placeholder={t('config.offlinePathPlaceholder')}
                  value={offlinePath}
                  onChange={(e) => { setOfflinePath(e.target.value) }}
                />
                <button
                  type="button"
                  className={css.btn}
                  disabled={importing || isDownloading || offlinePath.trim() === ''}
                  onClick={() => { void handleOfflineImport() }}
                >
                  {importing ? t('config.offlineImporting') : t('config.offlineImportBtn')}
                </button>
              </div>
            </label>
          </div>

          <div className={css.card}>
            <div className={css.row}>
              <strong className={css.grow}>{t('config.engineSectionTitle')}</strong>
              {engine !== undefined && (
                <span className={`${css.chip} ${engine.available ? css.chipOk : css.chipWarn}`}>
                  {t(`config.engineState.${engine.state}`)}
                </span>
              )}
            </div>
            {engine !== undefined && (
              <>
                <div className={css.row}>
                  <span className={css.chip}>{t(`config.engineSource.${engine.source}`)}</span>
                  {engine.protocolVersion !== undefined && (
                    <span className={css.chip}>{engine.protocolVersion}</span>
                  )}
                  {engine.specVersion !== undefined && (
                    <span className={css.chip}>{engine.specVersion}</span>
                  )}
                  <span className={css.chip}>
                    {engine.modelLoaded ? t('config.nerLoaded') : t('config.nerStandby')}
                  </span>
                </div>
                {engine.binaryPath !== undefined && (
                  <span className={css.mono}>{engine.binaryPath}</span>
                )}
              </>
            )}
            <div className={css.row}>
              <button
                type="button"
                className={css.btn}
                disabled={diagnosing || isDownloading}
                onClick={() => { void handleDiagnose() }}
              >
                {diagnosing ? t('config.diagnosing') : t('config.diagnoseBtn')}
              </button>
            </div>
            {diag !== undefined && (
              <div className={`${css.banner} ${diag.ok ? css.bannerOk : css.bannerWarn}`}>
                {diag.message}
              </div>
            )}
          </div>
        </>
      )}

      {tab === 'policy' && settings !== undefined && (
        <>
          <div className={css.card}>
            <div className={css.policyRow}>
              <div className={css.policyText}>
                <strong>{t('config.policyEnabledTitle')}</strong>
                <small className={css.muted}>{t('config.policyEnabledDesc')}</small>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={settings.enabled}
                aria-label={t('config.policyEnabledTitle')}
                className={`${css.switch} ${settings.enabled ? css.switchOn : ''}`}
                onClick={() => { void patchSettings({ enabled: !settings.enabled }) }}
              >
                <span className={css.switchKnob} />
              </button>
            </div>

            <div className={css.policyRow}>
              <div className={css.policyText}>
                <strong>{t('config.policyPresetTitle')}</strong>
                <small className={css.muted}>{t('config.policyPresetDesc')}</small>
              </div>
              <select
                className={css.select}
                style={{ width: '180px' }}
                aria-label={t('config.policyPresetTitle')}
                value={settings.preset}
                onChange={(e) => {
                  void patchSettings({ preset: e.target.value === 'strict' ? 'strict' : 'standard' })
                }}
              >
                <option value="standard">{t('config.presetStandard')}</option>
                <option value="strict">{t('config.presetStrict')}</option>
              </select>
            </div>

            <div className={css.policyRow}>
              <div className={css.policyText}>
                <strong>{t('config.policyRawSendTitle')}</strong>
                <small className={css.muted}>{t('config.policyRawSendDesc')}</small>
              </div>
              <button
                type="button"
                role="switch"
                disabled={settings.preset === 'strict'}
                aria-checked={settings.allowRawSendLowRisk}
                aria-label={t('config.policyRawSendTitle')}
                className={`${css.switch} ${settings.allowRawSendLowRisk ? css.switchOn : ''}`}
                onClick={() => { void patchSettings({ allowRawSendLowRisk: !settings.allowRawSendLowRisk }) }}
              >
                <span className={css.switchKnob} />
              </button>
            </div>

            <div className={css.policyRow}>
              <div className={css.policyText}>
                <strong>{t('config.policyThreadsTitle')}</strong>
                <small className={css.muted}>{t('config.policyThreadsDesc')}</small>
              </div>
              <select
                className={css.select}
                style={{ width: '100px' }}
                aria-label={t('config.policyThreadsTitle')}
                value={String(settings.threads)}
                onChange={(e) => { void patchSettings({ threads: Number(e.target.value) }) }}
              >
                <option value="1">1</option>
                <option value="2">2</option>
                <option value="3">3</option>
                <option value="4">4</option>
              </select>
            </div>
          </div>

          <div className={css.card}>
            <strong>{t('config.advancedPathsTitle')}</strong>
            <small className={css.muted}>{t('config.advancedPathsDesc')}</small>
            <label className={css.field}>
              <span>{t('config.customBinLabel')}</span>
              <input
                className={css.input}
                placeholder={t('config.customBinPlaceholder')}
                value={manualBin}
                onChange={(e) => { setManualBin(e.target.value) }}
              />
            </label>
            <label className={css.field}>
              <span>{t('config.customOrtLabel')}</span>
              <input
                className={css.input}
                placeholder={t('config.customOrtPlaceholder')}
                value={manualOrt}
                onChange={(e) => { setManualOrt(e.target.value) }}
              />
            </label>
            <label className={css.field}>
              <span>{t('config.customModelLabel')}</span>
              <input
                className={css.input}
                placeholder={t('config.customModelPlaceholder')}
                value={manualModel}
                onChange={(e) => { setManualModel(e.target.value) }}
              />
            </label>
            <div className={css.row}>
              <button
                type="button"
                className={css.btn}
                onClick={() => {
                  void patchSettings({
                    customBinaryPath: manualBin,
                    customOrtPath: manualOrt,
                    customModelDir: manualModel,
                  })
                }}
              >
                {t('config.applyPaths')}
              </button>
              <button
                type="button"
                className={css.btn}
                onClick={() => {
                  setManualBin('')
                  setManualOrt('')
                  setManualModel('')
                  void patchSettings({
                    customBinaryPath: '',
                    customOrtPath: '',
                    customModelDir: '',
                  })
                }}
              >
                {t('config.clearPaths')}
              </button>
            </div>
          </div>
        </>
      )}

      {tab === 'scope' && (
        <div className={css.card}>
          <strong>{t('config.scopeTitle')}</strong>
          <div className={`${css.banner} ${css.bannerWarn}`}>
            {t('config.scopeDisclaimer')}
          </div>
          <div className={css.scopeGrid}>
            <div>
              <strong>{t('config.scopeProtectedTitle')}</strong>
              <ul className={css.scopeList}>
                <li>{t('config.scopeProtectedEgress')}</li>
                <li>{t('config.scopeProtectedHighRisk')}</li>
                <li>{t('config.scopeProtectedHwp')}</li>
              </ul>
            </div>
            <div>
              <strong>{t('config.scopeUnprotectedTitle')}</strong>
              <ul className={css.scopeList}>
                <li>{t('config.scopeUnprotectedLocalDisk')}</li>
                <li>{t('config.scopeUnprotectedSubagentCli')}</li>
                <li>{t('config.scopeUnprotectedImages')}</li>
              </ul>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
