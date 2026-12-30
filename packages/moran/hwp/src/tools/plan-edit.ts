/**
 * `hwp_plan_edit` — primary atomic declarative editing tool backed by `rhwp run`.
 * Supports `dryRun` preflight, CAS `inputSha256`, `assertions.verify`, and automatic `.bak` backup.
 * @module @morancode/hwp/tools/plan-edit
 */

import type { Context } from '@deepseek-ai/cordis'
import { defineTool, type ToolDefinition } from '@deepseek-ai/dsh-tools'
import { assertReadableHostPath, assertWritableHostPath } from '../security.ts'
import type { HwpToolPresentationMeta } from '../types.ts'
import { boundedJson, requireHwpKit, resolveExecCwd, toJsonMeta } from './helpers.ts'

/**
 * Create the `hwp_plan_edit` atomic declarative edit tool.
 * @param ctx - Host plugin context.
 * @returns tool definition ready for registration.
 */
export function createHwpPlanEditTool(ctx: Context): ToolDefinition {
  return defineTool({
    name: 'hwp_plan_edit',
    description: 'Primary atomic HWP/HWPX edit tool using rhwp run. Supports fill_fields, replace_text, set_cell, set_checkbox, and standalone fill_template / repeat_and_fill_table_rows / repeat_and_fill_paragraph_block / import_paragraph_block. Always pass inputSha256 from hwp_inspect; run dryRun:true first when unsure.',
    parameters: {
      input: { type: 'string', required: true, description: 'Source document path (.hwp/.hwpx/.hml).' },
      output: { type: 'string', description: 'Output path inside the workspace (defaults to overwriting input with backup).' },
      inputSha256: { type: 'string', description: 'Expected 64-hex SHA-256 fingerprint from hwp_inspect.' },
      stepsJson: { type: 'string', required: true, description: 'JSON array of rhwp run steps (e.g. [{"action":"fill_fields","data":{"학교명":"새봄초"}}]).' },
      dryRun: { type: 'boolean', description: 'Validate plan without writing any file.' },
      verify: { type: 'boolean', description: 'Verify saved IR against in-memory result (default true).' },
      backupOriginal: { type: 'boolean', description: 'Override default .bak backup setting.' },
      password: { type: 'string', description: 'Optional password passed via --password-stdin (never logged).' },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          text: { type: 'string', required: true },
          path: { type: 'string' },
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
        parsed = JSON.parse(args.stepsJson)
      } catch (error) {
        throw new Error(`stepsJson 파싱 실패: ${error instanceof Error ? error.message : String(error)}`, { cause: error })
      }
      if (!Array.isArray(parsed)) throw new Error('stepsJson은 JSON 배열이어야 합니다.')
      const steps = parsed as Readonly<Record<string, unknown>>[]
      const settings = kit.getSettings()
      const res = await kit.runner.planEdit(inputTarget.hostPath, outputTarget, {
        inputSha256: args.inputSha256,
        steps,
        dryRun: args.dryRun === true,
        verify: args.verify !== false,
        backupOriginal: args.backupOriginal ?? settings.backupOriginal,
        password: args.password,
        signal: exec.signal,
      })
      const meta: HwpToolPresentationMeta = {
        toolName: 'hwp_plan_edit',
        status: res.dryRun ? 'dry-run' : 'ok',
        path: res.outputPath,
        ...(res.backupPath === undefined ? {} : { backupPath: res.backupPath }),
        counts: res.counts,
        details: [
          res.dryRun ? '예행 검사 통과 · 원본 파일은 변경되지 않았습니다.' : '임시 작업본 검증 통과 후 원자적으로 교체했습니다.',
          ...(res.outputSha256 ? [`결과 SHA-256: ${res.outputSha256.slice(0, 16)}…`] : []),
          ...(res.backupPath ? [`원본 백업: ${res.backupPath}`] : []),
        ],
      }
      return {
        text: boundedJson({
          ok: res.ok,
          dryRun: res.dryRun,
          outputPath: res.outputPath,
          ...(res.outputSha256 ? { outputSha256: res.outputSha256 } : {}),
          ...(res.backupPath ? { backupPath: res.backupPath } : {}),
          counts: res.counts,
          journal: res.journal,
        }),
        ...(res.dryRun ? {} : { path: res.outputPath }),
        meta: toJsonMeta(meta),
      }
    },
    presentCall: args => ({
      card: 'generic',
      title: `${args.dryRun ? 'Plan (dry-run)' : 'Edit'} ${args.output ?? args.input}`,
      kind: args.dryRun ? 'read' : 'edit',
      locations: [{ path: args.output ?? args.input }],
    }),
  })
}
