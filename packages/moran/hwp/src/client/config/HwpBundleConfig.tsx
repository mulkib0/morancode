/**
 * Plugins detail page configuration panel (`plugins.bundle.config`, key `'@morancode/hwp'`).
 * Provides three tabs: Engine Status (probe, diagnose, SHA-256 install, manual path),
 * Document Presets (3-tier gallery, SVG thumbnails, drag-drop upload analysis, rename/delete),
 * and Edit & Verify Policy (backup, auto layout check, default format, default path).
 * @module @morancode/hwp/client/config/HwpBundleConfig
 */

import { useEffect, useState, type ReactNode } from 'react'
import type { PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import { RHWP_TARGET_VERSION, type HwpEngineDiagnostic, type HwpEngineStatus, type HwpPresetAnalysis, type HwpPresetScope, type HwpPresetSummary } from '../../types.ts'
import type { HwpClientBridge } from '../remote-face.ts'
import { createSvgBlobUrl, readFileAsBase64 } from '../remote-face.ts'
import css from '../HwpStyles.module.css'

/** Additional runtime bridge injected into {@link HwpBundleConfig}. */
export interface HwpBundleConfigInjected {
  readonly bridge: HwpClientBridge
}

/** Composed props for the `@morancode/hwp` bundle config page. */
export type HwpBundleConfigProps =
  & PropsRuntime<'plugins.bundle.config'>
  & PropsLocale<'moranHwp'>
  & HwpBundleConfigInjected

function SvgThumb({ svg, alt }: { readonly svg?: string | undefined; readonly alt: string }): ReactNode {
  const [url, setUrl] = useState<string>()
  useEffect(() => {
    if (svg === undefined || svg === '') {
      setUrl(undefined)
      return
    }
    const next = createSvgBlobUrl(svg)
    setUrl(next)
    return () => { URL.revokeObjectURL(next) }
  }, [svg])
  if (url === undefined) return <div className={css.presetThumb} />
  return (
    <div className={css.presetThumb}>
      <img src={url} alt={alt} referrerPolicy="no-referrer" />
    </div>
  )
}

/**
 * Render the native Plugins › HWP Document configuration UI.
 * @param props - plugin-config slot props, locale, and Remote bridge.
 * @returns tabbed settings panel.
 */
export function HwpBundleConfig({ bridge, t }: HwpBundleConfigProps): ReactNode {
  const [tab, setTab] = useState<'engine' | 'presets' | 'policy'>('engine')
  const [status, setStatus] = useState<HwpEngineStatus>()
  const [diag, setDiag] = useState<HwpEngineDiagnostic>()
  const [diagnosing, setDiagnosing] = useState(false)
  const [installing, setInstalling] = useState(false)
  const [manualPath, setManualPath] = useState('')
  const [engineMsg, setEngineMsg] = useState<string>()

  const [presets, setPresets] = useState<readonly HwpPresetSummary[]>([])
  const [scopeFilter, setScopeFilter] = useState<'all' | HwpPresetScope>('all')
  const [selected, setSelected] = useState<HwpPresetSummary>()
  const [renameDraft, setRenameDraft] = useState('')
  const [renaming, setRenaming] = useState(false)
  const [presetMsg, setPresetMsg] = useState<string>()
  const [dragging, setDragging] = useState(false)
  const [analyzing, setAnalyzing] = useState(false)
  const [analysis, setAnalysis] = useState<HwpPresetAnalysis>()
  const [newName, setNewName] = useState('')
  const [newScope, setNewScope] = useState<'profile' | 'workspace'>('profile')

  const refreshStatus = async (): Promise<void> => {
    const kit = bridge.getKit()
    if (kit === undefined) return
    const res = await kit.getEngineStatus()
    if (res.ok) {
      setStatus(res.value)
      setManualPath(res.value.settings.binaryPath ?? '')
    }
  }

  const refreshPresets = async (): Promise<void> => {
    const api = bridge.getPresets()
    if (api === undefined) return
    const res = await api.list(bridge.getActiveSessionId?.())
    if (res.ok) setPresets(res.value)
  }

  useEffect(() => {
    void refreshStatus()
    void refreshPresets()
  }, [bridge])

  const handleDiagnose = async (): Promise<void> => {
    const kit = bridge.getKit()
    if (kit === undefined) return
    setDiagnosing(true)
    setEngineMsg(undefined)
    try {
      const res = await kit.diagnoseEngine()
      if (res.ok) {
        setDiag(res.value)
        setEngineMsg(res.value.message)
      } else {
        setEngineMsg(res.error.message)
      }
    } finally {
      setDiagnosing(false)
    }
  }

  const handleInstall = async (): Promise<void> => {
    const kit = bridge.getKit()
    if (kit === undefined) return
    setInstalling(true)
    setEngineMsg(undefined)
    try {
      const res = await kit.installEngine()
      if (res.ok) {
        setStatus(res.value)
        setEngineMsg(res.value.install.message)
      } else {
        setEngineMsg(res.error.message)
      }
    } finally {
      setInstalling(false)
    }
  }

  const handlePolicyPatch = async (patch: {
    readonly binaryPath?: string
    readonly backupOriginal?: boolean
    readonly autoLayoutCheck?: boolean
    readonly defaultFormat?: 'hwpx' | 'hwp'
  }): Promise<void> => {
    const kit = bridge.getKit()
    if (kit === undefined) return
    const res = await kit.updateSettings(patch)
    if (res.ok) setStatus(res.value)
  }

  const handleUploadFile = async (file: File | undefined): Promise<void> => {
    if (file === undefined) return
    const api = bridge.getPresets()
    if (api === undefined) return
    setAnalyzing(true)
    setPresetMsg(undefined)
    setAnalysis(undefined)
    try {
      const b64 = await readFileAsBase64(file)
      const res = await api.analyzeUpload(file.name, b64)
      if (res.ok) {
        setAnalysis(res.value)
        setNewName(res.value.suggestedName)
      } else {
        setPresetMsg(res.error.message)
      }
    } finally {
      setAnalyzing(false)
    }
  }

  const handleRegister = async (): Promise<void> => {
    if (analysis === undefined) return
    const api = bridge.getPresets()
    if (api === undefined) return
    const sessionId = bridge.getActiveSessionId?.()
    const res = await api.registerPreset({
      stagingToken: analysis.stagingToken,
      name: newName,
      scope: newScope,
      ...(sessionId === undefined ? {} : { sessionId }),
    })
    if (res.ok) {
      setAnalysis(undefined)
      setNewName('')
      setSelected(res.value)
      await refreshPresets()
    } else {
      setPresetMsg(res.error.message)
    }
  }

  const handleRename = async (): Promise<void> => {
    if (selected === undefined) return
    const api = bridge.getPresets()
    if (api === undefined) return
    const res = await api.renamePreset(selected.id, selected.scope, renameDraft, bridge.getActiveSessionId?.())
    if (res.ok) {
      setSelected(res.value)
      setRenaming(false)
      await refreshPresets()
    } else {
      setPresetMsg(res.error.message)
    }
  }

  const handleDelete = async (): Promise<void> => {
    if (selected === undefined) return
    const api = bridge.getPresets()
    if (api === undefined) return
    const res = await api.deletePreset(selected.id, selected.scope, bridge.getActiveSessionId?.())
    if (res.ok) {
      setSelected(undefined)
      await refreshPresets()
    } else {
      setPresetMsg(res.error.message)
    }
  }

  const filteredPresets = presets.filter(item => scopeFilter === 'all' || item.scope === scopeFilter)
  const settings = status?.settings

  return (
    <div className={css.configRoot} data-hwp-bundle-config>
      <div className={css.tabs} role="tablist">
        <button type="button" role="tab" aria-selected={tab === 'engine'} className={`${css.tabBtn} ${tab === 'engine' ? css.tabBtnActive : ''}`} onClick={() => { setTab('engine') }}>
          {t('config.tabEngine')}
        </button>
        <button type="button" role="tab" aria-selected={tab === 'presets'} className={`${css.tabBtn} ${tab === 'presets' ? css.tabBtnActive : ''}`} onClick={() => { setTab('presets') }}>
          {t('config.tabPresets')}
        </button>
        <button type="button" role="tab" aria-selected={tab === 'policy'} className={`${css.tabBtn} ${tab === 'policy' ? css.tabBtnActive : ''}`} onClick={() => { setTab('policy') }}>
          {t('config.tabPolicy')}
        </button>
      </div>

      {tab === 'engine' && (
        <div className={css.card}>
          <div className={css.row}>
            <strong className={css.grow}>
              {status?.version ? t('config.engineTitleVersion', { version: status.version }) : t('config.engineTitle')}
            </strong>
            <span className={`${css.chip} ${status?.available ? (status.updateAvailable ? css.chipWarn : css.chipOk) : css.chipWarn}`}>
              {status?.available
                ? t(status.updateAvailable ? 'config.engineUpdate' : 'config.engineAvailable')
                : t('config.engineMissing')}
            </span>
          </div>
          {status !== undefined && (
            <>
              <div className={css.row}>
                <span className={css.chip}>{t(`config.engineSource.${status.source}`)}</span>
                <span className={css.chip}>{t('config.engineTarget', { target: status.targetVersion })}</span>
                {status.path !== undefined && <span className={css.mono}>{status.path}</span>}
              </div>
              <div className={css.codeList}>
                <span className={css.chip}>{t('config.capSvg')}</span>
                {status.capabilities.exportPng && <span className={`${css.chip} ${css.chipOk}`}>{t('config.capPng')}</span>}
                {status.capabilities.importPdf && <span className={`${css.chip} ${css.chipOk}`}>{t('config.capPdf')}</span>}
                {status.capabilities.batchFill && <span className={`${css.chip} ${css.chipOk}`}>{t('config.capBatch')}</span>}
                {status.capabilities.securityInspect && <span className={`${css.chip} ${css.chipOk}`}>{t('config.capSecurity')}</span>}
              </div>
              {status.install.state === 'downloading' || status.install.state === 'verifying' ? (
                <progress className={css.progress} max={100} value={status.install.percent} />
              ) : null}
              <div className={css.row}>
                <button type="button" className={css.btn} disabled={diagnosing || !status.available} onClick={() => { void handleDiagnose() }}>
                  {diagnosing ? t('config.diagnosing') : t('config.diagnose')}
                </button>
                {(!status.available || status.updateAvailable) && (
                  <button type="button" className={`${css.btn} ${css.btnPrimary}`} disabled={installing} onClick={() => { void handleInstall() }}>
                    {installing ? t('config.installing') : t(status.updateAvailable ? 'config.update' : 'config.install', { version: RHWP_TARGET_VERSION })}
                  </button>
                )}
              </div>
              {engineMsg !== undefined && (
                <div className={`${css.banner} ${diag?.ok === false || status.install.state === 'error' ? css.bannerWarn : css.bannerOk}`}>
                  {engineMsg}
                </div>
              )}
            </>
          )}
          <label className={css.field}>
            <span>{t('config.manualPathLabel')}</span>
            <div className={css.row}>
              <input
                className={`${css.input} ${css.grow}`}
                placeholder={t('config.manualPathPlaceholder')}
                value={manualPath}
                onChange={(e) => { setManualPath(e.target.value) }}
              />
              <button type="button" className={css.btn} onClick={() => { void handlePolicyPatch({ binaryPath: manualPath }) }}>
                {t('config.manualApply')}
              </button>
              {status?.settings.binaryPath !== undefined && (
                <button type="button" className={css.btn} onClick={() => { setManualPath(''); void handlePolicyPatch({ binaryPath: '' }) }}>
                  {t('config.manualClear')}
                </button>
              )}
            </div>
          </label>
          <small>{t('config.discoveryOrder')}</small>
        </div>
      )}

      {tab === 'presets' && (
        <div className={css.card}>
          {selected !== undefined ? (
            <>
              <div className={css.row}>
                <button type="button" className={`${css.btn} ${css.btnCompact}`} onClick={() => { setSelected(undefined); setRenaming(false) }}>
                  ‹ {t('config.presetBack')}
                </button>
                <strong className={css.grow}>{selected.name}</strong>
                <span className={css.chip}>{t(`config.presetScope.${selected.scope}`)}</span>
              </div>
              <div className={css.row}>
                <SvgThumb svg={selected.thumbnailSvg} alt={selected.name} />
                <div className={css.grow}>
                  <p>{selected.description}</p>
                  <small>
                    {t('config.presetMeta', {
                      scope: t(`config.presetScope.${selected.scope}`),
                      category: selected.category,
                      pages: selected.pageCount,
                      tables: selected.tableCount,
                      boxes: selected.checkboxCount,
                    })}
                  </small>
                  <div className={css.codeList}>
                    {selected.fields.map((f, idx) => (
                      <span key={`${f.name}-${String(idx)}`} className={`${css.chip} ${css.chipInfo}`}>{f.name}</span>
                    ))}
                  </div>
                  <small>{t('config.presetUseHint', { name: selected.name })}</small>
                </div>
              </div>
              {selected.scope === 'builtin' ? (
                <span className={css.chip}>{t('config.presetReadOnly')}</span>
              ) : renaming ? (
                <div className={css.row}>
                  <input className={`${css.input} ${css.grow}`} value={renameDraft} onChange={(e) => { setRenameDraft(e.target.value) }} />
                  <button type="button" className={`${css.btn} ${css.btnPrimary}`} onClick={() => { void handleRename() }}>{t('action.save')}</button>
                  <button type="button" className={css.btn} onClick={() => { setRenaming(false) }}>{t('action.cancel')}</button>
                </div>
              ) : (
                <div className={css.row}>
                  <button type="button" className={css.btn} onClick={() => { setRenameDraft(selected.name); setRenaming(true) }}>
                    {t('config.presetRename')}
                  </button>
                  <button type="button" className={`${css.btn} ${css.chipErr}`} onClick={() => { void handleDelete() }}>
                    {t('config.presetDelete')}
                  </button>
                </div>
              )}
              {presetMsg !== undefined && <div className={`${css.banner} ${css.bannerErr}`}>{presetMsg}</div>}
            </>
          ) : (
            <>
              <div className={css.row}>
                {(['all', 'builtin', 'profile', 'workspace'] as const).map(key => (
                  <button
                    key={key}
                    type="button"
                    className={`${css.tabBtn} ${scopeFilter === key ? css.tabBtnActive : ''}`}
                    onClick={() => { setScopeFilter(key) }}
                  >
                    {t(key === 'all' ? 'config.presetFilterAll' : key === 'builtin' ? 'config.presetFilterBuiltin' : key === 'profile' ? 'config.presetFilterProfile' : 'config.presetFilterWorkspace')}
                  </button>
                ))}
              </div>

              <div
                className={`${css.dropzone} ${dragging ? css.dropzoneDrag : ''}`}
                onDragOver={(e) => { e.preventDefault(); setDragging(true) }}
                onDragLeave={() => { setDragging(false) }}
                onDrop={(e) => {
                  e.preventDefault()
                  setDragging(false)
                  void handleUploadFile(e.dataTransfer.files[0])
                }}
              >
                <span>{analyzing ? t('config.analyzing') : t('config.dropHint')}</span>
                <label className={css.btn}>
                  <span>{t('config.analyzeButton')}</span>
                  <input
                    type="file"
                    accept=".hwp,.hwpx"
                    hidden
                    onChange={(e) => { void handleUploadFile(e.target.files?.item(0) ?? undefined) }}
                  />
                </label>
              </div>

              {analysis !== undefined && (
                <div className={css.card}>
                  <strong>{analysis.sourceName}</strong>
                  <div className={css.codeList}>
                    {analysis.fields.map((f, idx) => (
                      <span key={`${f.name}-${String(idx)}`} className={`${css.chip} ${css.chipInfo}`}>{f.name}</span>
                    ))}
                  </div>
                  <div className={css.row}>
                    <label className={`${css.field} ${css.grow}`}>
                      <span>{t('config.presetNameLabel')}</span>
                      <input className={css.input} value={newName} onChange={(e) => { setNewName(e.target.value) }} />
                    </label>
                    <label className={css.field}>
                      <span>{t('config.presetScopeLabel')}</span>
                      <select className={css.select} value={newScope} onChange={(e) => { setNewScope(e.target.value === 'workspace' ? 'workspace' : 'profile') }}>
                        <option value="profile">{t('config.presetScope.profile')}</option>
                        <option value="workspace">{t('config.presetScope.workspace')}</option>
                      </select>
                    </label>
                  </div>
                  <button type="button" className={`${css.btn} ${css.btnPrimary}`} disabled={newName.trim() === ''} onClick={() => { void handleRegister() }}>
                    {t('config.presetSave')}
                  </button>
                </div>
              )}

              {presetMsg !== undefined && <div className={`${css.banner} ${css.bannerErr}`}>{presetMsg}</div>}

              {filteredPresets.length === 0 ? (
                <div className={css.empty}>{t('config.presetEmpty')}</div>
              ) : (
                <div className={css.gallery}>
                  {filteredPresets.map(item => (
                    <button key={`${item.scope}-${item.id}`} type="button" className={css.presetCard} onClick={() => { setSelected(item) }}>
                      <SvgThumb svg={item.thumbnailSvg} alt={item.name} />
                      <div className={css.presetCaption}>
                        <strong>{item.name}</strong>
                        <small>{t('config.presetCardMeta', { scope: t(`config.presetScope.${item.scope}`), category: item.category, pages: item.pageCount })}</small>
                      </div>
                    </button>
                  ))}
                </div>
              )}
              <small>{t('config.presetPriorityHint')}</small>
            </>
          )}
        </div>
      )}

      {tab === 'policy' && settings !== undefined && (
        <div className={css.card}>
          <div className={css.policyRow}>
            <div>
              <strong>{t('config.policyBackupTitle')}</strong>
              <small>{t('config.policyBackupDesc')}</small>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={settings.backupOriginal}
              aria-label={t('config.policyBackupTitle')}
              className={`${css.switch} ${settings.backupOriginal ? css.switchOn : ''}`}
              onClick={() => { void handlePolicyPatch({ backupOriginal: !settings.backupOriginal }) }}
            >
              <span className={css.switchKnob} />
            </button>
          </div>
          <div className={css.policyRow}>
            <div>
              <strong>{t('config.policyAutoLayoutTitle')}</strong>
              <small>{t('config.policyAutoLayoutDesc')}</small>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={settings.autoLayoutCheck}
              aria-label={t('config.policyAutoLayoutTitle')}
              className={`${css.switch} ${settings.autoLayoutCheck ? css.switchOn : ''}`}
              onClick={() => { void handlePolicyPatch({ autoLayoutCheck: !settings.autoLayoutCheck }) }}
            >
              <span className={css.switchKnob} />
            </button>
          </div>
          <div className={css.policyRow}>
            <div>
              <strong>{t('config.policyFormatTitle')}</strong>
              <small>{t('config.policyFormatDesc')}</small>
            </div>
            <select
              className={css.select}
              style={{ width: '160px' }}
              aria-label={t('config.policyFormatTitle')}
              value={settings.defaultFormat}
              onChange={(e) => { void handlePolicyPatch({ defaultFormat: e.target.value === 'hwp' ? 'hwp' : 'hwpx' }) }}
            >
              <option value="hwpx">{t('config.formatHwpx')}</option>
              <option value="hwp">{t('config.formatHwp')}</option>
            </select>
          </div>
          <div className={css.policyRow}>
            <div>
              <strong>{t('config.policyBinaryTitle')}</strong>
              <small>{settings.binaryPath ?? t('config.policyBinaryDesc')}</small>
            </div>
            <button type="button" className={css.btn} onClick={() => { setTab('engine') }}>
              {t('config.tabEngine')}
            </button>
          </div>
        </div>
      )}
    </div>
  )
}
