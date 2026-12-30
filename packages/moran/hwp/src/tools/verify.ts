/**
 * `hwp_verify` — automated quality gate running `verify`, `ir-diff`, `layout-anomaly`,
 * optional `render-diff`, and security scans.
 * @module @morancode/hwp/tools/verify
 */

import type { Context } from '@deepseek-ai/cordis'
import { defineTool, type ToolDefinition } from '@deepseek-ai/dsh-tools'
import { assertReadableHostPath } from '../security.ts'
import type { HwpToolPresentationMeta } from '../types.ts'
import { boundedJson, requireHwpKit, resolveExecCwd, toJsonMeta } from './helpers.ts'

/**
 * Create the `hwp_verify` verification and diffing tool.
 * @param ctx - Host plugin context.
 * @returns tool definition ready for registration.
 */
export function createHwpVerifyTool(ctx: Context): ToolDefinition {
  return defineTool({
    name: 'hwp_verify',
    description: 'Verify document expectations (pages, chars, tables, contains, notContains, fields, format), IR diff against a baseline file, layout anomalies, render diff, and injection/hidden-text security.',
    parameters: {
      input: { type: 'string', required: true, description: 'Document path to verify.' },
      compareTo: { type: 'string', description: 'Optional original/baseline file path for ir-diff and render-diff.' },
      expectPages: { type: 'integer', description: 'Exact expected page count.' },
      minPages: { type: 'integer', description: 'Minimum expected page count.' },
      maxPages: { type: 'integer', description: 'Maximum expected page count.' },
      minChars: { type: 'integer', description: 'Minimum character count.' },
      minTables: { type: 'integer', description: 'Minimum table count.' },
      tableCount: { type: 'integer', description: 'Exact table count.' },
      contains: { type: 'array', items: { type: 'string' }, description: 'Substrings that must appear.' },
      notContains: { type: 'array', items: { type: 'string' }, description: 'Substrings that must not appear.' },
      fields: { type: 'array', items: { type: 'string' }, description: 'Expected field assertions (name=value).' },
      format: { type: 'string', description: 'Expected format (hwp5, hwpx, hml).' },
      checkLayout: { type: 'boolean', description: 'Run layout-anomaly inspection (default true).' },
      checkRenderDiff: { type: 'boolean', description: 'Run render-diff when compareTo is set.' },
      checkSecurity: { type: 'boolean', description: 'Run prompt-injection and hidden-text security inspection.' },
      password: { type: 'string', description: 'Optional password passed via --password-stdin (never logged).' },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          text: { type: 'string', required: true },
          meta: { type: 'object', additionalProperties: true, required: true },
        },
      },
      render: (_args, value) => [{ type: 'text', text: value.text }],
      presentationMeta: (_args, value) => value.meta,
    },
    isConcurrencySafe: () => true,
    async execute(args, exec) {
      const kit = requireHwpKit(ctx)
      const cwd = await resolveExecCwd(ctx, exec)
      const target = await assertReadableHostPath(ctx, args.input, { cwd, signal: exec.signal })
      const compareTarget = args.compareTo !== undefined
        ? await assertReadableHostPath(ctx, args.compareTo, { cwd, signal: exec.signal })
        : undefined
      const res = await kit.runner.verifyDocument(target.hostPath, {
        compareTo: compareTarget?.hostPath,
        expectPages: args.expectPages,
        minPages: args.minPages,
        maxPages: args.maxPages,
        minChars: args.minChars,
        minTables: args.minTables,
        tableCount: args.tableCount,
        contains: args.contains,
        notContains: args.notContains,
        fields: args.fields,
        format: args.format,
        checkLayout: args.checkLayout ?? true,
        checkRenderDiff: args.checkRenderDiff ?? false,
        checkSecurity: args.checkSecurity ?? true,
        password: args.password,
        signal: exec.signal,
      })
      const secCount = (res.security?.injectionCount ?? 0) + (res.security?.hiddenTextCount ?? 0)
      const meta: HwpToolPresentationMeta = {
        toolName: 'hwp_verify',
        status: res.verdict === 'fail' ? 'error' : res.verdict === 'warn' ? 'warn' : 'ok',
        path: target.hostPath,
        untrustedContent: res.security?.untrustedContent ?? false,
        counts: {
          irDiff: res.irDiffCount,
          anomalies: res.anomalies.length,
          securitySignals: secCount,
        },
        details: [
          `판정: ${res.verdict === 'pass' ? '통과' : res.verdict === 'warn' ? '경고' : '실패'}`,
          `IR 변경: ${String(res.irDiffCount)}건`,
          `레이아웃 이상: ${String(res.anomalies.length)}건`,
          ...(res.security ? [`보안 신호: 주입 ${String(res.security.injectionCount)}건 · 은닉 ${String(res.security.hiddenTextCount)}건`] : []),
          ...res.anomalies.slice(0, 5).map(a => `${String(a.page + 1)}쪽 [${a.kind}]: ${a.message}`),
        ],
      }
      return { text: boundedJson(res), meta: toJsonMeta(meta) }
    },
    presentCall: args => ({
      card: 'generic',
      title: `Verify ${args.input}`,
      kind: 'read',
      locations: [{ path: args.input }],
    }),
  })
}
