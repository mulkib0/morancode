/**
 * `hwp_convert` — converts between HWP/HWPX/PDF/Markdown, exchanges tables/charts with CSV,
 * and extracts page ranges directly inside the authorized workspace.
 * @module @morancode/hwp/tools/convert
 */

import type { Context } from '@deepseek-ai/cordis'
import { defineTool, type ToolDefinition } from '@deepseek-ai/dsh-tools'
import { assertReadableHostPath, assertWritableHostPath } from '../security.ts'
import type { HwpExportOperation, HwpToolPresentationMeta } from '../types.ts'
import { boundedJson, requireHwpKit, resolveExecCwd, toJsonMeta } from './helpers.ts'

const OPERATIONS = [
  'export_pdf',
  'export_hwpx',
  'convert_hwp5',
  'export_markdown',
  'table_to_csv',
  'csv_to_table',
  'chart_to_csv',
  'csv_to_chart',
  'extract_pages',
] as const satisfies readonly HwpExportOperation[]

/**
 * Create the `hwp_convert` format conversion and CSV data-exchange tool.
 * @param ctx - Host plugin context.
 * @returns tool definition ready for registration.
 */
export function createHwpConvertTool(ctx: Context): ToolDefinition {
  return defineTool({
    name: 'hwp_convert',
    description: 'Convert HWP/HWPX/HML to PDF, HWPX, HWP5, Markdown, extract page ranges (1-based fromPage/toPage), or exchange table CSV (0-based tableIndex) and chart CSV (1-based chartIndex). Writes directly inside the session workspace.',
    parameters: {
      input: { type: 'string', required: true, description: 'Source document path.' },
      operation: { type: 'string', required: true, enum: OPERATIONS, description: 'Conversion or data-exchange operation.' },
      output: { type: 'string', required: true, description: 'Output path inside the session workspace.' },
      tableIndex: { type: 'integer', description: 'Zero-based table index for table_to_csv / csv_to_table.' },
      chartIndex: { type: 'integer', description: 'One-based chart index for chart_to_csv / csv_to_chart.' },
      csvPath: { type: 'string', description: 'Source CSV path for csv_to_table / csv_to_chart.' },
      structure: { type: 'boolean', description: 'Allow series/row structure updates in csv_to_chart.' },
      fromPage: { type: 'integer', description: 'One-based start page for extract_pages.' },
      toPage: { type: 'integer', description: 'One-based end page for extract_pages.' },
      password: { type: 'string', description: 'Optional password passed via --password-stdin (never logged).' },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          text: { type: 'string', required: true },
          path: { type: 'string', required: true },
          meta: { type: 'object', additionalProperties: true, required: true },
        },
      },
      render: (_args, value) => [{ type: 'text', text: value.text }],
      presentationMeta: (_args, value) => value.meta,
    },
    isConcurrencySafe: () => false,
    async execute(args, exec) {
      const kit = requireHwpKit(ctx)
      const cwd = await resolveExecCwd(ctx, exec)
      const inputTarget = await assertReadableHostPath(ctx, args.input, { cwd, signal: exec.signal })
      const outputPath = assertWritableHostPath(ctx, exec.agent?.session, cwd, args.output)
      const csvTarget = args.csvPath !== undefined
        ? await assertReadableHostPath(ctx, args.csvPath, { cwd, signal: exec.signal })
        : undefined
      const settings = kit.getSettings()
      const res = await kit.runner.convertDocument(
        inputTarget.hostPath,
        outputPath,
        args.operation,
        {
          tableIndex: args.tableIndex,
          chartIndex: args.chartIndex,
          csvPath: csvTarget?.hostPath,
          structure: args.structure,
          fromPage: args.fromPage,
          toPage: args.toPage,
          backupOriginal: settings.backupOriginal,
          password: args.password,
          signal: exec.signal,
        },
      )
      const meta: HwpToolPresentationMeta = {
        toolName: 'hwp_convert',
        status: 'ok',
        path: res.outputPath,
        details: [
          `변환 작업: ${args.operation}`,
          `크기: ${String(res.bytes)} bytes`,
        ],
      }
      return { text: boundedJson(res), path: res.outputPath, meta: toJsonMeta(meta) }
    },
    presentCall: args => ({
      card: 'generic',
      title: `Convert (${args.operation}) → ${args.output}`,
      kind: 'edit',
      locations: [{ path: args.output }],
    }),
  })
}
