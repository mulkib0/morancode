/**
 * `hwp_create` — creates new HWPX/HWP5 documents from presets, scaffold JSON specs,
 * PDF imports, or CSV/JSONL/Excel batch mail-merge (`rhwp batch fill`).
 * @module @morancode/hwp/tools/create
 */

import { copyFileSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { extname, join } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import { defineTool, type ToolDefinition } from '@deepseek-ai/dsh-tools'
import { HwpKitError } from '../errors.ts'
import { assertReadableHostPath, assertWritableHostPath, commitTempOutput } from '../security.ts'
import type { HwpToolPresentationMeta } from '../types.ts'
import { boundedJson, requireHwpKit, resolveExecCwd, toJsonMeta } from './helpers.ts'

/**
 * Create the `hwp_create` document creation tool (`preset` | `scaffold` | `pdf` | `batch`).
 * @param ctx - Host plugin context.
 * @returns tool definition ready for registration.
 */
export function createHwpCreateTool(ctx: Context): ToolDefinition {
  return defineTool({
    name: 'hwp_create',
    description: 'Create new HWPX/HWP5 documents from a preset (source:"preset"), scaffold JSON spec (source:"scaffold"), PDF import (source:"pdf"), or CSV/JSONL/XLSX mail-merge batch (source:"batch").',
    parameters: {
      source: { type: 'string', required: true, enum: ['preset', 'scaffold', 'pdf', 'batch'], description: 'Creation source mode.' },
      output: { type: 'string', required: true, description: 'Output file path (or output directory for source:"batch") inside the workspace.' },
      presetId: { type: 'string', description: 'Preset id or name for source:"preset" or source:"batch".' },
      formPath: { type: 'string', description: 'Existing .hwp/.hwpx form path for source:"batch" (alternative to presetId).' },
      stepsJson: { type: 'string', description: 'Optional rhwp run steps JSON array applied after cloning a preset.' },
      scaffoldJson: { type: 'string', description: 'Scaffold JSON specification ({title, blocks:[{type:"heading"|"paragraph"|"table",...}]}).' },
      pdfPath: { type: 'string', description: 'Source PDF path for source:"pdf".' },
      sourcePages: { type: 'string', description: 'Optional PDF page range (e.g. "1-3").' },
      dataPath: { type: 'string', description: 'CSV/JSONL/XLSX roster path for source:"batch".' },
      sheet: { type: 'string', description: 'Optional Excel worksheet name for source:"batch".' },
      columnMapJson: { type: 'string', description: 'Optional JSON map from data column to form field name.' },
      nameField: { type: 'string', description: 'Optional field name used for output filenames in batch mode.' },
      dryRun: { type: 'boolean', description: 'Validate batch fill without writing output files.' },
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
      const settings = kit.getSettings()

      if (args.source === 'preset') {
        if (!args.presetId) throw new HwpKitError('plan-invalid', 'source:"preset"에는 presetId가 필요합니다.')
        const preset = kit.presets.get(args.presetId, cwd)
        if (preset === undefined) throw new HwpKitError('invalid-document', `서식 "${args.presetId}"을(를) 찾지 못했습니다.`)
        const outputPath = assertWritableHostPath(ctx, exec.agent?.session, cwd, args.output)
        if (args.stepsJson && args.stepsJson.trim() !== '') {
          const steps = JSON.parse(args.stepsJson) as Readonly<Record<string, unknown>>[]
          const edited = await kit.runner.planEdit(preset.templatePath, outputPath, {
            steps,
            verify: true,
            backupOriginal: settings.backupOriginal,
            signal: exec.signal,
          })
          const meta: HwpToolPresentationMeta = {
            toolName: 'hwp_create',
            status: 'ok',
            path: edited.outputPath,
            counts: edited.counts,
            details: [`서식: ${preset.name} (${preset.scope})`, ...(edited.outputSha256 ? [`SHA-256: ${edited.outputSha256.slice(0, 16)}…`] : [])],
          }
          return { text: boundedJson({ preset: preset.id, ...edited }), path: edited.outputPath, meta: toJsonMeta(meta) }
        }
        const tempDir = mkdtempSync(join(tmpdir(), 'morancode-hwp-clone-'))
        try {
          const tempCopy = join(tempDir, 'template.hwpx')
          copyFileSync(preset.templatePath, tempCopy)
          const needsConvert = extname(outputPath).toLowerCase() === '.hwp'
          if (needsConvert) {
            const conv = await kit.runner.convertDocument(tempCopy, outputPath, 'convert_hwp5', {
              backupOriginal: settings.backupOriginal,
              signal: exec.signal,
            })
            const meta: HwpToolPresentationMeta = {
              toolName: 'hwp_create',
              status: 'ok',
              path: conv.outputPath,
              details: [`서식: ${preset.name} (${preset.scope}) → HWP5`],
            }
            return { text: boundedJson({ preset: preset.id, ...conv }), path: conv.outputPath, meta: toJsonMeta(meta) }
          }
          const committed = commitTempOutput(tempCopy, outputPath, { backupOriginal: settings.backupOriginal })
          const meta: HwpToolPresentationMeta = {
            toolName: 'hwp_create',
            status: 'ok',
            path: outputPath,
            details: [`서식: ${preset.name} (${preset.scope})`, `SHA-256: ${committed.sha256.slice(0, 16)}…`],
          }
          return { text: boundedJson({ preset: preset.id, outputPath, ...committed }), path: outputPath, meta: toJsonMeta(meta) }
        } finally {
          rmSync(tempDir, { recursive: true, force: true })
        }
      }

      if (args.source === 'scaffold') {
        if (!args.scaffoldJson) throw new HwpKitError('plan-invalid', 'source:"scaffold"에는 scaffoldJson이 필요합니다.')
        const spec = JSON.parse(args.scaffoldJson) as Readonly<Record<string, unknown>>
        const outputPath = assertWritableHostPath(ctx, exec.agent?.session, cwd, args.output)
        const created = await kit.runner.createFromScaffold(outputPath, spec, {
          backupOriginal: settings.backupOriginal,
          signal: exec.signal,
        })
        const meta: HwpToolPresentationMeta = {
          toolName: 'hwp_create',
          status: 'ok',
          path: created.outputPath,
          details: ['개요(scaffold) 생성 완료', `크기: ${String(created.bytes)} bytes`],
        }
        return { text: boundedJson(created), path: created.outputPath, meta: toJsonMeta(meta) }
      }

      if (args.source === 'pdf') {
        if (!args.pdfPath) throw new HwpKitError('plan-invalid', 'source:"pdf"에는 pdfPath가 필요합니다.')
        const pdf = await assertReadableHostPath(ctx, args.pdfPath, { cwd, signal: exec.signal })
        const outputPath = assertWritableHostPath(ctx, exec.agent?.session, cwd, args.output)
        const created = await kit.runner.createFromPdf(pdf.hostPath, outputPath, {
          sourcePages: args.sourcePages,
          backupOriginal: settings.backupOriginal,
          signal: exec.signal,
        })
        const meta: HwpToolPresentationMeta = {
          toolName: 'hwp_create',
          status: 'ok',
          path: created.outputPath,
          details: [`PDF 가져오기 완료: ${pdf.target.displayPath}`, `크기: ${String(created.bytes)} bytes`],
        }
        return { text: boundedJson(created), path: created.outputPath, meta: toJsonMeta(meta) }
      }

      // Batch mail-merge (CSV / JSONL / XLSX)
      if (!args.dataPath) throw new HwpKitError('plan-invalid', 'source:"batch"에는 dataPath가 필요합니다.')
      const dataTarget = await assertReadableHostPath(ctx, args.dataPath, { cwd, signal: exec.signal })
      let formHostPath: string
      if (args.presetId) {
        const preset = kit.presets.get(args.presetId, cwd)
        if (preset === undefined) throw new HwpKitError('invalid-document', `서식 "${args.presetId}"을(를) 찾지 못했습니다.`)
        formHostPath = preset.templatePath
      } else if (args.formPath) {
        const formTarget = await assertReadableHostPath(ctx, args.formPath, { cwd, signal: exec.signal })
        formHostPath = formTarget.hostPath
      } else {
        throw new HwpKitError('plan-invalid', 'source:"batch"에는 presetId 또는 formPath가 필요합니다.')
      }
      const outputDir = assertWritableHostPath(ctx, exec.agent?.session, cwd, args.output)
      const columnMap = args.columnMapJson ? JSON.parse(args.columnMapJson) as Readonly<Record<string, string>> : undefined
      const result = await kit.runner.runBatchFill(formHostPath, { filePath: dataTarget.hostPath }, outputDir, {
        sheet: args.sheet,
        columnMap,
        nameField: args.nameField,
        dryRun: args.dryRun === true,
        password: args.password,
        signal: exec.signal,
      })
      const meta: HwpToolPresentationMeta = {
        toolName: 'hwp_create',
        status: result.failed > 0 ? 'warn' : result.dryRun ? 'dry-run' : 'ok',
        path: result.outputDir,
        counts: { batchCount: result.succeeded },
        details: [
          `일괄 생성: 총 ${String(result.totalRows)}건 중 성공 ${String(result.succeeded)}건 · 실패 ${String(result.failed)}건`,
          `출력 폴더: ${result.outputDir}`,
        ],
      }
      return { text: boundedJson(result), ...(result.dryRun ? {} : { path: result.outputDir }), meta: toJsonMeta(meta) }
    },
    presentCall: args => ({
      card: 'generic',
      title: `Create (${args.source}) ${args.output}`,
      kind: args.dryRun ? 'read' : 'edit',
      locations: [{ path: args.output }],
    }),
  })
}
