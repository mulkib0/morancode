/**
 * Conversation toolview cards (`tool.call.toolview`) for all eight curated HWP tools.
 * Displays structured counts, pass/dry-run/warn/error badges, untrustedContent alerts,
 * `.bak` backup notice, expandable details, and clickable file preview links.
 * @module @morancode/hwp/client/toolview/HwpToolRow
 */

import { useState, type ReactNode } from 'react'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots'
import type { ToolCallViewProps } from '@deepseek-ai/dsh-client-ui-tool/client'
import type { HwpToolName, HwpToolPresentationMeta } from '../../types.ts'
import css from '../HwpStyles.module.css'

/** Composed props for one HWP tool card row. */
export type HwpToolRowProps = ToolCallViewProps & PropsLocale<'moranHwp'>

function parseMeta(raw: unknown): HwpToolPresentationMeta | undefined {
  if (typeof raw !== 'object' || raw === null) return undefined
  const rec = raw as Partial<HwpToolPresentationMeta>
  if (typeof rec.toolName !== 'string' || typeof rec.status !== 'string') return undefined
  return rec as HwpToolPresentationMeta
}

function titleKeyOf(toolName: string): `tool.name.${HwpToolName}` {
  switch (toolName) {
    case 'hwp_inspect':
    case 'hwp_render':
    case 'hwp_plan_edit':
    case 'hwp_edit':
    case 'hwp_create':
    case 'hwp_convert':
    case 'hwp_verify':
    case 'hwp_preset':
      return `tool.name.${toolName}`
    default:
      return 'tool.name.hwp_inspect'
  }
}

/**
 * Render one compact HWP tool execution card in the chat stream.
 * @param props - tool call props and localized dictionary.
 * @returns interactive card opening output files in the right sidebar preview.
 */
export function HwpToolRow(props: HwpToolRowProps): ReactNode {
  const { toolName, openFile, t } = props
  const [expanded, setExpanded] = useState(false)
  const settled = 'kind' in props.block
  const isError = settled && props.block.isError
  const meta = settled ? parseMeta(props.block.meta) : undefined
  const counts = meta?.counts

  const badgeClass = isError || meta?.status === 'error'
    ? css.chipErr
    : meta?.status === 'warn'
      ? css.chipWarn
      : meta?.status === 'dry-run' || meta?.status === 'info'
        ? css.chipInfo
        : css.chipOk

  const badgeLabel = !settled
    ? t('tool.running')
    : isError || meta?.status === 'error'
      ? t('tool.badge.error')
      : meta?.status === 'dry-run'
        ? t('tool.badge.dryRun')
        : meta?.status === 'warn'
          ? t('tool.badge.warn')
          : meta?.status === 'info'
            ? t('tool.badge.info')
            : t('tool.badge.ok')

  const countChips: string[] = []
  if (counts?.fields !== undefined && counts.fields > 0) countChips.push(t('tool.counts.fields', { n: counts.fields }))
  if (counts?.cells !== undefined && counts.cells > 0) countChips.push(t('tool.counts.cells', { n: counts.cells }))
  if (counts?.replacements !== undefined && counts.replacements > 0) countChips.push(t('tool.counts.replacements', { n: counts.replacements }))
  if (counts?.checkboxes !== undefined && counts.checkboxes > 0) countChips.push(t('tool.counts.checkboxes', { n: counts.checkboxes }))
  if (counts?.irDiff !== undefined && counts.irDiff > 0) countChips.push(t('tool.counts.irDiff', { n: counts.irDiff }))
  if (counts?.anomalies !== undefined && counts.anomalies > 0) countChips.push(t('tool.counts.anomalies', { n: counts.anomalies }))
  if (counts?.securitySignals !== undefined && counts.securitySignals > 0) countChips.push(t('tool.counts.security', { n: counts.securitySignals }))
  if (counts?.batchCount !== undefined && counts.batchCount > 0) countChips.push(t('tool.counts.batch', { n: counts.batchCount }))

  const filePath = meta?.path
  const fileLabel = filePath?.split(/[\\/]/u).at(-1)

  return (
    <div className={css.toolCard} data-hwp-tool-card={toolName}>
      <div className={css.toolHeader}>
        <strong>{t(titleKeyOf(toolName))}</strong>
        <span className={`${css.chip} ${badgeClass}`}>{badgeLabel}</span>
        {meta?.untrustedContent === true && (
          <span className={`${css.chip} ${css.chipWarn}`}>{t('tool.untrusted')}</span>
        )}
        {countChips.map((label, idx) => (
          <span key={`${label}-${String(idx)}`} className={css.chip}>{label}</span>
        ))}
        <span className={css.grow} />
        {filePath !== undefined && (
          <button
            type="button"
            className={`${css.btn} ${css.btnCompact}`}
            onClick={() => { openFile(filePath) }}
          >
            {fileLabel ?? t('tool.openFile')}
          </button>
        )}
        {(meta?.details?.length ?? 0) > 0 && (
          <button
            type="button"
            className={`${css.btn} ${css.btnCompact}`}
            aria-expanded={expanded}
            onClick={() => { setExpanded(v => !v) }}
          >
            {expanded ? '−' : '+'}
          </button>
        )}
      </div>
      {meta?.backupPath !== undefined && (
        <small>{t('tool.backup', { path: meta.backupPath })}</small>
      )}
      {expanded && meta?.details !== undefined && (
        <div className={css.toolDetails}>
          {meta.details.map((line, idx) => (
            <span key={`d-${String(idx)}`}>{line}</span>
          ))}
        </div>
      )}
    </div>
  )
}
