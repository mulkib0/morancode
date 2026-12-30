/**
 * `hwp_edit` — structural and formatting edits backed by `rhwp edit <op>` chained in a temp directory
 * with atomic commit and rollback on failure.
 * @module @morancode/hwp/tools/edit
 */

import type { Context } from '@deepseek-ai/cordis'
import { defineTool, type ToolDefinition } from '@deepseek-ai/dsh-tools'
import type { HwpEditOp } from '../runner.ts'
import { assertReadableHostPath, assertWritableHostPath } from '../security.ts'
import type { HwpToolPresentationMeta } from '../types.ts'
import { boundedJson, requireHwpKit, resolveExecCwd, toJsonMeta } from './helpers.ts'

/**
 * Create the `hwp_edit` structural and formatting edit tool.
 * @param ctx - Host plugin context.
 * @returns tool definition ready for registration.
 */
export function createHwpEditTool(ctx: Context): ToolDefinition {
  return defineTool({
    name: 'hwp_edit',
    description: 'Sequential structural/formatting edits via rhwp edit (insert_table, insert_row, insert_col, merge_cells, set_column_widths, apply_char_format, apply_para_format, insert_header_footer, insert_image, insert_picture, replace_image, insert_footnote, insert_equation, redact, sanitize). Runs in a temp copy and rolls back on failure.',
    parameters: {
      input: { type: 'string', required: true, description: 'Source document path (.hwp/.hwpx/.hml).' },
      output: { type: 'string', description: 'Output path inside the workspace (defaults to overwriting input with backup).' },
      operationsJson: { type: 'string', required: true, description: 'JSON array of {op, params} entries applied sequentially.' },
      expectedInputSha256: { type: 'string', description: 'Optional expected source SHA-256 for CAS check.' },
      backupOriginal: { type: 'boolean', description: 'Override default .bak backup setting.' },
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
      const outputTarget = assertWritableHostPath(ctx, exec.agent?.session, cwd, args.output ?? inputTarget.hostPath)
      let parsed: unknown
      try {
        parsed = JSON.parse(args.operationsJson)
      } catch (error) {
        throw new Error(`operationsJson 파싱 실패: ${error instanceof Error ? error.message : String(error)}`, { cause: error })
      }
      if (!Array.isArray(parsed)) throw new Error('operationsJson은 JSON 배열이어야 합니다.')
      const ops: HwpEditOp[] = parsed.map((entry) => {
        if (typeof entry !== 'object' || entry === null) {
          throw new Error('각 연산 항목에는 문자열 op 필드가 필요합니다.')
        }
        const rec = entry as Record<string, unknown>
        if (typeof rec.op !== 'string') {
          throw new Error('각 연산 항목에는 문자열 op 필드가 필요합니다.')
        }
        const params = typeof rec.params === 'object' && rec.params !== null && !Array.isArray(rec.params)
          ? rec.params as Readonly<Record<string, unknown>>
          : undefined
        return { op: rec.op, ...(params === undefined ? {} : { params }) }
      })

      // Resolve any image paths inside params through ctx.fs read permission before invoking rhwp.
      const resolvedOps: HwpEditOp[] = []
      for (const item of ops) {
        if (item.params && typeof item.params.image === 'string') {
          const img = await assertReadableHostPath(ctx, item.params.image, { cwd, signal: exec.signal })
          resolvedOps.push({ ...item, params: { ...item.params, image: img.hostPath } })
        } else {
          resolvedOps.push(item)
        }
      }

      const settings = kit.getSettings()
      const res = await kit.runner.editOperations(inputTarget.hostPath, outputTarget, resolvedOps, {
        backupOriginal: args.backupOriginal ?? settings.backupOriginal,
        expectedInputSha256: args.expectedInputSha256,
        password: args.password,
        signal: exec.signal,
      })
      const meta: HwpToolPresentationMeta = {
        toolName: 'hwp_edit',
        status: 'ok',
        path: res.outputPath,
        ...(res.backupPath === undefined ? {} : { backupPath: res.backupPath }),
        counts: { replacements: res.operationCount },
        details: [
          `적용 연산: ${ops.map(o => o.op).join(', ')}`,
          `결과 SHA-256: ${res.outputSha256.slice(0, 16)}…`,
          ...(res.backupPath ? [`원본 백업: ${res.backupPath}`] : []),
        ],
      }
      return { text: boundedJson(res), path: res.outputPath, meta: toJsonMeta(meta) }
    },
    presentCall: args => ({
      card: 'generic',
      title: `Structural edit ${args.output ?? args.input}`,
      kind: 'edit',
      locations: [{ path: args.output ?? args.input }],
    }),
  })
}
