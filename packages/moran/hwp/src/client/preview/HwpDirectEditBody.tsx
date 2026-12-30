/**
 * Right-sidebar direct-edit viewer mode for `.hwp`, `.hwpx`, and `.hml` documents.
 * Lets users edit form fields, table cells, checkboxes, and headings/paragraphs beside
 * a live SVG preview, committing via atomic CAS save with backup and layout re-check.
 * @module @morancode/hwp/client/preview/HwpDirectEditBody
 */

import { useEffect, useMemo, useState, type ReactNode } from 'react'
import type { PropsLocale, PropsStore } from '@deepseek-ai/dsh-client-ui-slots'
import type { DocumentPreviewProps } from '@deepseek-ai/dsh-client-ui-sidebar-documentpreview/client'
import type { HwpDirectEditModel } from '../../types.ts'
import type { HwpClientBridge } from '../remote-face.ts'
import { createSvgBlobUrl, resolveDocumentTarget } from '../remote-face.ts'
import type { HwpPreviewStore } from './store.ts'
import css from '../HwpStyles.module.css'

/** Additional runtime bridge injected into {@link HwpDirectEditBody}. */
export interface HwpDirectEditBodyInjected {
  readonly bridge: HwpClientBridge
}

/** Composed props for the direct-edit sidebar viewer. */
export type HwpDirectEditBodyProps =
  & DocumentPreviewProps
  & PropsStore<HwpPreviewStore>
  & PropsLocale<'moranHwp'>
  & HwpDirectEditBodyInjected

/**
 * Side-by-side live preview and structured direct editor backed by `hwpKit.applyDirectEdit`.
 * @param props - document owner props, preview store, locale, and Remote bridge.
 * @returns split editor UI with safe atomic verification save.
 */
export function HwpDirectEditBody(props: HwpDirectEditBodyProps): ReactNode {
  const { tab } = props.useTabInfo()
  const { content, resourceAddress, sessionId, useStore, bridge, t } = props
  const tabState = useStore(state => state.byTab[tab.id])
  const password = tabState?.password
  const target = useMemo(() => resolveDocumentTarget(resourceAddress, sessionId), [resourceAddress, sessionId])
  const targetSessionId = target.sessionId
  const filePath = target.path
  const request = content.kind === 'renderer' ? content : undefined
  const revision = request?.revision

  const [model, setModel] = useState<HwpDirectEditModel>()
  const [svgText, setSvgText] = useState<string>()
  const [fieldEdits, setFieldEdits] = useState<Record<string, string>>({})
  const [cellEdits, setCellEdits] = useState<Record<string, string>>({})
  const [paraEdits, setParaEdits] = useState<Record<number, string>>({})
  const [checkedBoxes, setCheckedBoxes] = useState<number[]>([])
  const [saving, setSaving] = useState(false)
  const [statusMsg, setStatusMsg] = useState<{ readonly kind: 'ok' | 'warn' | 'err'; readonly text: string }>()
  const [conflict, setConflict] = useState(false)

  const loadAll = (): void => {
    const kit = bridge.getKit()
    if (kit === undefined) {
      setStatusMsg({ kind: 'err', text: t('preview.engineMissing') })
      request?.failed()
      return
    }
    const controller = new AbortController()
    const signal = AbortSignal.any([controller.signal, tab.signal])
    setConflict(false)
    void Promise.all([
      kit.getDirectEditModel(targetSessionId, filePath, password, signal),
      kit.renderPageSvg(targetSessionId, filePath, tabState?.pageIndex ?? 0, password, signal),
    ]).then(([mRes, sRes]) => {
      if (signal.aborted) return
      if (mRes.ok) {
        setModel(mRes.value)
        setFieldEdits({})
        setCellEdits({})
        setParaEdits({})
        setCheckedBoxes([])
        request?.loaded(mRes.value.version)
      } else {
        setStatusMsg({ kind: 'err', text: mRes.error.message })
        request?.failed()
      }
      if (sRes.ok) setSvgText(sRes.value.svg)
    })
  }

  useEffect(() => {
    loadAll()
  }, [revision, filePath, targetSessionId, password, tabState?.pageIndex])

  const blobUrl = useMemo(() => (svgText !== undefined ? createSvgBlobUrl(svgText) : undefined), [svgText])
  useEffect(() => {
    if (blobUrl === undefined) return
    return () => { URL.revokeObjectURL(blobUrl) }
  }, [blobUrl])

  const handleSave = async (): Promise<void> => {
    if (model === undefined || model.readOnly || saving) return
    const kit = bridge.getKit()
    if (kit === undefined) return

    const fieldValues: Record<string, string> = {}
    for (const field of model.fields) {
      const nextVal = fieldEdits[field.selector]
      if (nextVal !== undefined && nextVal !== field.value) {
        fieldValues[field.selector] = nextVal
      }
    }
    const cellUpdates = Object.entries(cellEdits)
      .map(([key, text]) => {
        const [tIdx, rIdx, cIdx] = key.split(':').map(n => Number.parseInt(n, 10))
        if (tIdx === undefined || rIdx === undefined || cIdx === undefined) return undefined
        const orig = model.tables[tIdx]?.cells.find(c => c.row === rIdx && c.col === cIdx)?.text ?? ''
        if (orig === text) return undefined
        return { table: tIdx, row: rIdx, col: cIdx, text }
      })
      .filter((item): item is { table: number; row: number; col: number; text: string } => item !== undefined)

    const textReplacements = Object.entries(paraEdits)
      .map(([idxStr, replace]) => {
        const idx = Number.parseInt(idxStr, 10)
        const orig = model.paragraphs[idx]?.text
        if (orig === undefined || orig === replace) return undefined
        return { find: orig, replace }
      })
      .filter((item): item is { find: string; replace: string } => item !== undefined)

    if (
      Object.keys(fieldValues).length === 0
      && cellUpdates.length === 0
      && textReplacements.length === 0
      && checkedBoxes.length === 0
    ) {
      setStatusMsg({ kind: 'warn', text: t('direct.noChanges') })
      return
    }

    setSaving(true)
    setStatusMsg(undefined)
    try {
      const res = await kit.applyDirectEdit({
        sessionId: targetSessionId,
        path: filePath,
        expectedSha256: model.sha256,
        fieldValues,
        cellUpdates,
        textReplacements,
        checkBoxes: checkedBoxes,
        ...(password === undefined ? {} : { password }),
      }, tab.signal)
      if (!res.ok) {
        const details = typeof res.error.details === 'object' && res.error.details !== null
          ? res.error.details as { readonly code?: unknown }
          : undefined
        const code = typeof details?.code === 'string' ? details.code : res.error.code
        if (code === 'precondition-failed') {
          setConflict(true)
          setStatusMsg({ kind: 'err', text: t('direct.conflict') })
        } else {
          setStatusMsg({ kind: 'err', text: res.error.message })
        }
        return
      }
      setStatusMsg({
        kind: res.value.anomalies.length > 0 ? 'warn' : 'ok',
        text: res.value.backupPath
          ? t('direct.savedBackup', { count: res.value.changedCount })
          : t('direct.saved', { count: res.value.changedCount }),
      })
      request?.reload()
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className={css.root} data-hwp-direct-edit>
      <div className={css.banner}>
        <span>{model?.readOnly ? t('direct.readOnly') : t('direct.banner')}</span>
        <div className={css.row}>
          {conflict && (
            <button type="button" className={`${css.btn} ${css.btnCompact}`} onClick={() => { request?.reload() }}>
              {t('direct.reloadLatest')}
            </button>
          )}
          <button
            type="button"
            className={`${css.btn} ${css.btnPrimary} ${css.btnCompact}`}
            disabled={model === undefined || model.readOnly || saving}
            onClick={() => { void handleSave() }}
          >
            {saving ? t('direct.saving') : t('direct.saveButton')}
          </button>
        </div>
      </div>
      {statusMsg !== undefined && (
        <div className={`${css.banner} ${statusMsg.kind === 'ok' ? css.bannerOk : statusMsg.kind === 'warn' ? css.bannerWarn : css.bannerErr}`} role="status">
          {statusMsg.text}
        </div>
      )}
      <div className={css.splitEdit}>
        <div className={css.editPane}>
          {blobUrl !== undefined ? (
            <img className={css.pageImage} src={blobUrl} alt={t('preview.modePreview')} referrerPolicy="no-referrer" />
          ) : (
            <div className={css.empty}>{t('preview.loading')}</div>
          )}
        </div>
        <div className={css.editPane}>
          {model === undefined ? (
            <div className={css.empty}>{t('preview.loading')}</div>
          ) : (
            <>
              {model.fields.length === 0 && model.tables.length === 0 && model.checkboxes.length === 0 && model.paragraphs.length === 0 && (
                <div className={css.empty}>{t('direct.empty')}</div>
              )}
              {model.fields.length > 0 && (
                <section className={css.editSection}>
                  <div className={css.editSectionTitle}>{t('direct.sectionFields')}</div>
                  {model.fields.map(field => (
                    <label key={field.selector} className={css.field}>
                      <span>{field.selector}</span>
                      <input
                        className={css.input}
                        disabled={model.readOnly}
                        value={fieldEdits[field.selector] ?? field.value}
                        onChange={(event) => {
                          setFieldEdits(prev => ({ ...prev, [field.selector]: event.target.value }))
                        }}
                      />
                    </label>
                  ))}
                </section>
              )}
              {model.checkboxes.some(b => !b.checked) && (
                <section className={css.editSection}>
                  <div className={css.editSectionTitle}>{t('direct.sectionCheckboxes')}</div>
                  {model.checkboxes.filter(b => !b.checked).map((box) => {
                    const selected = checkedBoxes.includes(box.occurrence)
                    return (
                      <label key={`box-${String(box.occurrence)}`} className={css.row}>
                        <input
                          type="checkbox"
                          disabled={model.readOnly}
                          checked={selected}
                          onChange={(event) => {
                            setCheckedBoxes(prev => event.target.checked
                              ? [...prev, box.occurrence]
                              : prev.filter(n => n !== box.occurrence))
                          }}
                        />
                        <span>{box.context}</span>
                      </label>
                    )
                  })}
                </section>
              )}
              {model.tables.length > 0 && (
                <section className={css.editSection}>
                  <div className={css.editSectionTitle}>{t('direct.sectionTables', { count: model.tables.length })}</div>
                  {model.tables.map(table => (
                    <div key={`table-${String(table.index)}`} className={css.editSection}>
                      <small>{t('direct.tableTitle', { index: table.index })}</small>
                      <table className={css.editTable}>
                        <tbody>
                          {Array.from({ length: table.rowCount }, (_, rIdx) => (
                            <tr key={`r-${String(rIdx)}`}>
                              {Array.from({ length: table.colCount }, (_, cIdx) => {
                                const cell = table.cells.find(c => c.row === rIdx && c.col === cIdx)
                                if (cell === undefined) return null
                                const key = `${String(table.index)}:${String(rIdx)}:${String(cIdx)}`
                                return (
                                  <td key={key} rowSpan={cell.rowSpan} colSpan={cell.colSpan}>
                                    <input
                                      disabled={model.readOnly}
                                      aria-label={`${String(table.index)}:${String(rIdx)}:${String(cIdx)}`}
                                      value={cellEdits[key] ?? cell.text}
                                      onChange={(event) => {
                                        setCellEdits(prev => ({ ...prev, [key]: event.target.value }))
                                      }}
                                    />
                                  </td>
                                )
                              })}
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  ))}
                </section>
              )}
              {model.paragraphs.length > 0 && (
                <section className={css.editSection}>
                  <div className={css.editSectionTitle}>{t('direct.sectionParagraphs')}</div>
                  {model.paragraphs.map(para => (
                    <input
                      key={`p-${String(para.index)}`}
                      className={css.input}
                      disabled={model.readOnly}
                      aria-label={`${para.kind}-${String(para.index)}`}
                      value={paraEdits[para.index] ?? para.text}
                      onChange={(event) => {
                        setParaEdits(prev => ({ ...prev, [para.index]: event.target.value }))
                      }}
                    />
                  ))}
                </section>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  )
}
