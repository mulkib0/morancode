/**
 * Document preview toolbar actions (`sidebar.right.tab.document.action`):
 * meta chip (`HWPX · Np · M fields`), layout warning popover with page jumps,
 * Export/Convert modal, Save-as-Preset modal, and CSV/Excel Batch Fill modal.
 * @module @morancode/hwp/client/preview/HwpDocumentAction
 */

import { useMemo, useState, type ReactNode } from 'react'
import type { PropsLocale, PropsRuntime, PropsStore } from '@deepseek-ai/dsh-client-ui-slots'
import type { HwpBatchPreviewResult, HwpExportOperation, HwpPresetAnalysis } from '../../types.ts'
import type { HwpClientBridge } from '../remote-face.ts'
import { readFileAsBase64, resolveDocumentTarget } from '../remote-face.ts'
import type { HwpPreviewStore } from './store.ts'
import css from '../HwpStyles.module.css'

/** Additional runtime bridge injected into {@link HwpDocumentAction}. */
export interface HwpDocumentActionInjected {
  readonly bridge: HwpClientBridge
}

/** Composed props for the HWP preview header action slot. */
export type HwpDocumentActionProps =
  & PropsRuntime<'sidebar.right.tab.document.action'>
  & PropsStore<HwpPreviewStore>
  & PropsLocale<'moranHwp'>
  & HwpDocumentActionInjected

const EXPORT_OPS: readonly HwpExportOperation[] = [
  'export_pdf',
  'export_hwpx',
  'convert_hwp5',
  'export_markdown',
  'table_to_csv',
  'csv_to_table',
  'chart_to_csv',
  'csv_to_chart',
  'extract_pages',
]

function defaultOutputPath(sourcePath: string, op: HwpExportOperation): string {
  const base = sourcePath.split(/[\\/]/u).at(-1) ?? 'document'
  const stem = base.replace(/\.[^.]+$/u, '')
  switch (op) {
    case 'export_pdf': return `${stem}.pdf`
    case 'export_hwpx': return `${stem}_copy.hwpx`
    case 'convert_hwp5': return `${stem}.hwp`
    case 'export_markdown': return `${stem}.md`
    case 'table_to_csv': return `${stem}_table0.csv`
    case 'chart_to_csv': return `${stem}_chart1.csv`
    case 'csv_to_table': return `${stem}_updated.hwpx`
    case 'csv_to_chart': return `${stem}_chart_updated.hwpx`
    case 'extract_pages': return `${stem}_pages.hwp`
  }
}

/**
 * Toolbar controls rendered next to the reload button for HWP/HWPX/HML previews.
 * @param props - slot runtime, shared preview store, locale, and Remote bridge.
 * @returns meta chip, warning popover, and modal action triggers.
 */
export function HwpDocumentAction({
  useTabInfo, useStore, actions, bridge, sessionId, t,
}: HwpDocumentActionProps): ReactNode {
  const { tab } = useTabInfo()
  const held = useStore(state => state.byTab[tab.id])
  const inspect = held?.inspect
  const target = useMemo(() => resolveDocumentTarget(tab.contentId, sessionId), [tab.contentId, sessionId])
  const targetSessionId = target.sessionId
  const filePath = target.path

  const [modal, setModal] = useState<'none' | 'export' | 'preset' | 'batch'>('none')
  const [warnOpen, setWarnOpen] = useState(false)
  const [notice, setNotice] = useState<string>()

  // Export state
  const [exportOp, setExportOp] = useState<HwpExportOperation>('export_pdf')
  const [exportOut, setExportOut] = useState(() => defaultOutputPath(filePath, 'export_pdf'))
  const [tableIdx, setTableIdx] = useState(0)
  const [chartIdx, setChartIdx] = useState(1)
  const [csvPath, setCsvPath] = useState('')
  const [structure, setStructure] = useState(false)
  const [fromPage, setFromPage] = useState(1)
  const [toPage, setToPage] = useState(1)
  const [busy, setBusy] = useState(false)

  // Save Preset state
  const [analysis, setAnalysis] = useState<HwpPresetAnalysis>()
  const [presetName, setPresetName] = useState('')
  const [presetScope, setPresetScope] = useState<'profile' | 'workspace'>('profile')

  // Batch Fill state
  const [batchFileName, setBatchFileName] = useState('')
  const [batchBase64, setBatchBase64] = useState('')
  const [batchPreview, setBatchPreview] = useState<HwpBatchPreviewResult>()
  const [batchSheet, setBatchSheet] = useState<string>()
  const [batchOutDir, setBatchOutDir] = useState('batch-output')
  const [batchNameField, setBatchNameField] = useState('')

  if (inspect === undefined) return null

  const openSavePreset = async (): Promise<void> => {
    setModal('preset')
    setNotice(undefined)
    setAnalysis(undefined)
    const presets = bridge.getPresets()
    if (presets === undefined) return
    setBusy(true)
    try {
      const res = await presets.analyzeFile(targetSessionId, filePath, tab.signal)
      if (res.ok) {
        setAnalysis(res.value)
        setPresetName(res.value.suggestedName)
      } else {
        setNotice(res.error.message)
      }
    } finally {
      setBusy(false)
    }
  }

  const runExport = async (): Promise<void> => {
    const kit = bridge.getKit()
    if (kit === undefined) return
    setBusy(true)
    setNotice(undefined)
    try {
      const res = await kit.exportDocument({
        sessionId: targetSessionId,
        path: filePath,
        operation: exportOp,
        outputPath: exportOut,
        tableIndex: tableIdx,
        chartIndex: chartIdx,
        ...(csvPath.trim() ? { csvPath: csvPath.trim() } : {}),
        structure,
        fromPage,
        toPage,
        ...(held?.password === undefined ? {} : { password: held.password }),
      }, tab.signal)
      if (res.ok) {
        setNotice(t('export.success', { path: res.value.outputPath, bytes: res.value.bytes }))
        setModal('none')
        bridge.openDocumentFile(targetSessionId, res.value.outputPath)
      } else {
        setNotice(t('export.failed', { message: res.error.message }))
      }
    } finally {
      setBusy(false)
    }
  }

  const savePreset = async (): Promise<void> => {
    if (analysis === undefined) return
    const presets = bridge.getPresets()
    if (presets === undefined) return
    setBusy(true)
    setNotice(undefined)
    try {
      const res = await presets.registerPreset({
        stagingToken: analysis.stagingToken,
        name: presetName,
        scope: presetScope,
        sessionId: targetSessionId,
      }, tab.signal)
      if (res.ok) {
        setModal('none')
      } else {
        setNotice(res.error.message)
      }
    } finally {
      setBusy(false)
    }
  }

  const handleBatchFile = async (file: File | undefined, nextSheet?: string): Promise<void> => {
    if (file === undefined) return
    const kit = bridge.getKit()
    if (kit === undefined) return
    const b64 = await readFileAsBase64(file)
    setBatchFileName(file.name)
    setBatchBase64(b64)
    const res = await kit.previewBatchData(file.name, b64, nextSheet)
    if (res.ok) {
      setBatchPreview(res.value)
      setBatchSheet(res.value.activeSheet)
      setBatchNameField(res.value.columns[0] ?? '')
      setNotice(undefined)
    } else {
      setNotice(res.error.message)
    }
  }

  const runBatch = async (dryRun: boolean): Promise<void> => {
    if (!batchBase64) return
    const kit = bridge.getKit()
    if (kit === undefined) return
    setBusy(true)
    setNotice(undefined)
    try {
      const res = await kit.runBatchFill({
        sessionId: targetSessionId,
        formPath: filePath,
        dataFileName: batchFileName,
        dataBase64: batchBase64,
        ...(batchSheet === undefined ? {} : { sheet: batchSheet }),
        outputDir: batchOutDir,
        ...(batchNameField ? { nameField: batchNameField } : {}),
        dryRun,
        ...(held?.password === undefined ? {} : { password: held.password }),
      }, tab.signal)
      if (res.ok) {
        setNotice(t(dryRun ? 'batch.dryDone' : 'batch.done', {
          total: res.value.totalRows,
          ok: res.value.succeeded,
          fail: res.value.failed,
        }))
      } else {
        setNotice(res.error.message)
      }
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className={css.actionRow}>
      <span className={css.chip}>
        {t('preview.metaChip', {
          format: inspect.format.toUpperCase(),
          pages: inspect.pageCount,
          fields: inspect.fieldCount,
        })}
      </span>

      {inspect.anomalies.length > 0 && (
        <div className={css.popoverWrap}>
          <button
            type="button"
            className={`${css.btn} ${css.btnCompact} ${css.chipWarn}`}
            aria-label={t('preview.anomalyBanner', { count: inspect.anomalies.length })}
            onClick={() => { setWarnOpen(v => !v) }}
          >
            ! {inspect.anomalies.length}
          </button>
          {warnOpen && (
            <div className={css.popover} role="dialog">
              {inspect.anomalies.map((item, idx) => (
                <button
                  key={`${String(item.page)}-${item.kind}-${String(idx)}`}
                  type="button"
                  className={css.btn}
                  onClick={() => {
                    actions.setPage(tab.id, item.page)
                    setWarnOpen(false)
                  }}
                >
                  <span>{t('preview.anomalyKind', { page: item.page + 1, kind: item.kind })}</span>
                  <small>{item.message}</small>
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      <button
        type="button"
        className={`${css.btn} ${css.btnCompact}`}
        disabled={inspect.readOnly}
        onClick={() => {
          setExportOut(defaultOutputPath(filePath, exportOp))
          setNotice(undefined)
          setModal('export')
        }}
      >
        {t('action.export')}
      </button>

      {inspect.format !== 'hml' && (
        <>
          <button
            type="button"
            className={`${css.btn} ${css.btnCompact}`}
            onClick={() => { void openSavePreset() }}
          >
            {t('action.savePreset')}
          </button>
          <button
            type="button"
            className={`${css.btn} ${css.btnCompact}`}
            disabled={inspect.readOnly}
            onClick={() => {
              setNotice(undefined)
              setModal('batch')
            }}
          >
            {t('action.batch')}
          </button>
        </>
      )}

      {modal === 'export' && (
        <div className={css.modalBackdrop} role="presentation" onClick={() => { setModal('none') }}>
          <div className={css.modalPanel} role="dialog" aria-label={t('export.title')} onClick={(e) => { e.stopPropagation() }}>
            <div className={css.modalHeader}>
              <strong>{t('export.title')}</strong>
              <button type="button" className={`${css.btn} ${css.btnCompact}`} onClick={() => { setModal('none') }}>{t('action.close')}</button>
            </div>
            <label className={css.field}>
              <span>{t('export.operationLabel')}</span>
              <select
                className={css.select}
                value={exportOp}
                onChange={(event) => {
                  const next = event.target.value as HwpExportOperation
                  setExportOp(next)
                  setExportOut(defaultOutputPath(filePath, next))
                }}
              >
                {EXPORT_OPS.map(op => (
                  <option key={op} value={op}>{t(`export.op.${op}`)}</option>
                ))}
              </select>
            </label>
            {(exportOp === 'table_to_csv' || exportOp === 'csv_to_table') && (
              <label className={css.field}>
                <span>{t('export.tableIndexLabel')}</span>
                <input type="number" min={0} className={css.input} value={tableIdx} onChange={(e) => { setTableIdx(Number.parseInt(e.target.value, 10) || 0) }} />
              </label>
            )}
            {(exportOp === 'chart_to_csv' || exportOp === 'csv_to_chart') && (
              <label className={css.field}>
                <span>{t('export.chartIndexLabel')}</span>
                <input type="number" min={1} className={css.input} value={chartIdx} onChange={(e) => { setChartIdx(Number.parseInt(e.target.value, 10) || 1) }} />
              </label>
            )}
            {(exportOp === 'csv_to_table' || exportOp === 'csv_to_chart') && (
              <label className={css.field}>
                <span>{t('export.csvPathLabel')}</span>
                <input className={css.input} value={csvPath} onChange={(e) => { setCsvPath(e.target.value) }} />
              </label>
            )}
            {exportOp === 'csv_to_chart' && (
              <label className={css.row}>
                <input type="checkbox" checked={structure} onChange={(e) => { setStructure(e.target.checked) }} />
                <span>{t('export.structureLabel')}</span>
              </label>
            )}
            {exportOp === 'extract_pages' && (
              <div className={css.row}>
                <label className={`${css.field} ${css.grow}`}>
                  <span>{t('export.fromPageLabel')}</span>
                  <input type="number" min={1} max={inspect.pageCount} className={css.input} value={fromPage} onChange={(e) => { setFromPage(Number.parseInt(e.target.value, 10) || 1) }} />
                </label>
                <label className={`${css.field} ${css.grow}`}>
                  <span>{t('export.toPageLabel')}</span>
                  <input type="number" min={1} max={inspect.pageCount} className={css.input} value={toPage} onChange={(e) => { setToPage(Number.parseInt(e.target.value, 10) || 1) }} />
                </label>
              </div>
            )}
            <label className={css.field}>
              <span>{t('export.outputPathLabel')}</span>
              <input className={css.input} value={exportOut} onChange={(e) => { setExportOut(e.target.value) }} />
            </label>
            {notice !== undefined && <div className={`${css.banner} ${css.bannerErr}`}>{notice}</div>}
            <div className={css.row}>
              <button type="button" className={`${css.btn} ${css.btnPrimary}`} disabled={busy || exportOut.trim() === ''} onClick={() => { void runExport() }}>
                {t('action.confirm')}
              </button>
              <button type="button" className={css.btn} onClick={() => { setModal('none') }}>{t('action.cancel')}</button>
            </div>
          </div>
        </div>
      )}

      {modal === 'preset' && (
        <div className={css.modalBackdrop} role="presentation" onClick={() => { setModal('none') }}>
          <div className={css.modalPanel} role="dialog" aria-label={t('action.savePreset')} onClick={(e) => { e.stopPropagation() }}>
            <div className={css.modalHeader}>
              <strong>{t('action.savePreset')}</strong>
              <button type="button" className={`${css.btn} ${css.btnCompact}`} onClick={() => { setModal('none') }}>{t('action.close')}</button>
            </div>
            {busy && analysis === undefined && <p>{t('config.analyzing')}</p>}
            {analysis !== undefined && (
              <>
                <div className={css.codeList}>
                  {analysis.fields.map((f, idx) => (
                    <span key={`${f.name}-${String(idx)}`} className={`${css.chip} ${css.chipInfo}`}>{f.name}</span>
                  ))}
                </div>
                <label className={css.field}>
                  <span>{t('config.presetNameLabel')}</span>
                  <input className={css.input} value={presetName} onChange={(e) => { setPresetName(e.target.value) }} />
                </label>
                <label className={css.field}>
                  <span>{t('config.presetScopeLabel')}</span>
                  <select className={css.select} value={presetScope} onChange={(e) => { setPresetScope(e.target.value === 'workspace' ? 'workspace' : 'profile') }}>
                    <option value="profile">{t('config.presetScope.profile')}</option>
                    <option value="workspace">{t('config.presetScope.workspace')}</option>
                  </select>
                </label>
              </>
            )}
            {notice !== undefined && <div className={`${css.banner} ${css.bannerErr}`}>{notice}</div>}
            <div className={css.row}>
              <button type="button" className={`${css.btn} ${css.btnPrimary}`} disabled={busy || analysis === undefined || presetName.trim() === ''} onClick={() => { void savePreset() }}>
                {t('config.presetSave')}
              </button>
              <button type="button" className={css.btn} onClick={() => { setModal('none') }}>{t('action.cancel')}</button>
            </div>
          </div>
        </div>
      )}

      {modal === 'batch' && (
        <div className={css.modalBackdrop} role="presentation" onClick={() => { setModal('none') }}>
          <div className={css.modalPanel} role="dialog" aria-label={t('batch.title')} onClick={(e) => { e.stopPropagation() }}>
            <div className={css.modalHeader}>
              <strong>{t('batch.title')}</strong>
              <button type="button" className={`${css.btn} ${css.btnCompact}`} onClick={() => { setModal('none') }}>{t('action.close')}</button>
            </div>
            <label className={css.field}>
              <span>{t('batch.dataFileLabel')}</span>
              <input
                type="file"
                accept=".csv,.jsonl,.xlsx"
                onChange={(e) => { void handleBatchFile(e.target.files?.[0]) }}
              />
            </label>
            {batchPreview !== undefined && (
              <>
                <span className={css.chip}>{t('batch.previewSummary', { rows: batchPreview.rowCount, cols: batchPreview.columns.length })}</span>
                {batchPreview.sheets.length > 1 && (
                  <label className={css.field}>
                    <span>{t('batch.sheetLabel')}</span>
                    <select
                      className={css.select}
                      value={batchSheet ?? batchPreview.activeSheet ?? ''}
                      onChange={(e) => {
                        const next = e.target.value
                        setBatchSheet(next)
                        const kit = bridge.getKit()
                        if (kit !== undefined && batchBase64) {
                          void kit.previewBatchData(batchFileName, batchBase64, next).then((res) => {
                            if (res.ok) setBatchPreview(res.value)
                          })
                        }
                      }}
                    >
                      {batchPreview.sheets.map(name => <option key={name} value={name}>{name}</option>)}
                    </select>
                  </label>
                )}
                <label className={css.field}>
                  <span>{t('batch.nameFieldLabel')}</span>
                  <select className={css.select} value={batchNameField} onChange={(e) => { setBatchNameField(e.target.value) }}>
                    <option value="">{t('batch.autoName')}</option>
                    {batchPreview.columns.map(col => <option key={col} value={col}>{col}</option>)}
                  </select>
                </label>
              </>
            )}
            <label className={css.field}>
              <span>{t('batch.outputDirLabel')}</span>
              <input className={css.input} value={batchOutDir} onChange={(e) => { setBatchOutDir(e.target.value) }} />
            </label>
            {notice !== undefined && <div className={css.banner}>{notice}</div>}
            <div className={css.row}>
              <button type="button" className={css.btn} disabled={busy || !batchBase64} onClick={() => { void runBatch(true) }}>
                {t('batch.dryRun')}
              </button>
              <button type="button" className={`${css.btn} ${css.btnPrimary}`} disabled={busy || !batchBase64 || batchOutDir.trim() === ''} onClick={() => { void runBatch(false) }}>
                {t('batch.run')}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
