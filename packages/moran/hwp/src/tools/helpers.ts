/**
 * Shared helpers for bounded tool text output, runtime lookup, and path authorization.
 * @module @morancode/hwp/tools/helpers
 */

import type { Context } from '@deepseek-ai/cordis'
import type { ToolExecution } from '@deepseek-ai/dsh-tools'
import type {} from '@deepseek-ai/dsh-working-directory'
import { HwpKitError } from '../errors.ts'
import type { HwpKitService } from '../service.ts'
import type { HwpToolPresentationMeta } from '../types.ts'

/** Mutable JSON value matching `defineTool`'s inferred `Record<string, JsonValue>` schema. */
export type HwpJsonValue =
  | string
  | number
  | boolean
  | null
  | HwpJsonValue[]
  | { [key: string]: HwpJsonValue }

/**
 * Convert a typed {@link HwpToolPresentationMeta} object into a plain mutable JSON record
 * accepted by `defineTool` output schemas without unsafe casts.
 * @param meta - structured HWP tool card metadata.
 * @returns JSON-serializable record preserving all defined fields.
 */
export function toJsonMeta(meta: HwpToolPresentationMeta): Record<string, HwpJsonValue> {
  const out: Record<string, HwpJsonValue> = {
    toolName: meta.toolName,
    status: meta.status,
  }
  if (meta.counts !== undefined) {
    const counts: Record<string, HwpJsonValue> = {}
    if (meta.counts.fields !== undefined) counts.fields = meta.counts.fields
    if (meta.counts.cells !== undefined) counts.cells = meta.counts.cells
    if (meta.counts.replacements !== undefined) counts.replacements = meta.counts.replacements
    if (meta.counts.checkboxes !== undefined) counts.checkboxes = meta.counts.checkboxes
    if (meta.counts.irDiff !== undefined) counts.irDiff = meta.counts.irDiff
    if (meta.counts.anomalies !== undefined) counts.anomalies = meta.counts.anomalies
    if (meta.counts.securitySignals !== undefined) counts.securitySignals = meta.counts.securitySignals
    if (meta.counts.batchCount !== undefined) counts.batchCount = meta.counts.batchCount
    out.counts = counts
  }
  if (meta.path !== undefined) out.path = meta.path
  if (meta.backupPath !== undefined) out.backupPath = meta.backupPath
  if (meta.untrustedContent !== undefined) out.untrustedContent = meta.untrustedContent
  if (meta.details !== undefined) out.details = [...meta.details]
  return out
}

/** Maximum characters returned in one tool text block before compaction truncation. */
export const MAX_TOOL_TEXT_CHARS = 7_500

/**
 * Resolve the live `hwpKit` Host service or throw a classified `unavailable` error.
 * @param ctx - Host plugin context.
 * @returns active {@link HwpKitService}.
 */
export function requireHwpKit(ctx: Context): HwpKitService {
  const service = ctx.get('hwpKit')
  if (service === undefined) {
    throw new HwpKitError('unavailable', '한글 문서(@morancode/hwp) 서비스가 꺼져 있습니다. 플러그인 화면에서 다시 켜 주세요.')
  }
  return service
}

/**
 * Resolve the calling Agent's working directory for relative path resolution.
 * @param ctx - Host plugin context.
 * @param exec - tool execution metadata.
 * @returns canonical session working directory string.
 */
export async function resolveExecCwd(ctx: Context, exec: ToolExecution): Promise<string> {
  const agent = exec.agent
  if (agent === undefined) {
    throw new HwpKitError('permission-denied', '한글 문서 도구는 활성 대화 세션 안에서만 실행할 수 있습니다.')
  }
  const wd = ctx.get('workingDirectory')
  if (wd !== undefined) return await wd.ensure(agent, exec.signal)
  return agent.session.header.cwd ?? process.cwd()
}

/**
 * Serialize a payload with a hard character ceiling so tool pruners preserve JSON framing.
 * @param payload - structured object to stringify.
 * @param maxChars - maximum output characters (defaults to {@link MAX_TOOL_TEXT_CHARS}).
 * @returns bounded JSON string.
 */
export function boundedJson(payload: object, maxChars = MAX_TOOL_TEXT_CHARS): string {
  const raw = JSON.stringify(payload, null, 2)
  if (raw.length <= maxChars) return raw
  return `${raw.slice(0, maxChars)}\n... [출력 생략: 전체 ${String(raw.length)}자 중 ${String(maxChars)}자 표시]`
}
