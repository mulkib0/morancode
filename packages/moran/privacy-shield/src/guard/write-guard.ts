/**
 * Monotonic `ctx.tools.guard` write guard preventing alias/redaction placeholders
 * (`[ALIAS_...]`, `[REDACTED_...]`, `[REDACTED]`) from overwriting real workspace files.
 * @module @morancode/privacy-shield/guard/write-guard
 */

import type { ToolExecution, ToolGuardDenial } from '@deepseek-ai/dsh-tools'

const PROTECTED_WRITE_TOOLS: ReadonlySet<string> = new Set([
  'write',
  'edit',
  'apply_patch',
  'str_replace_editor',
  'hwp_edit',
  'hwp_create',
  'hwp_plan_edit',
  'hwp_convert',
])

const HWP_PRESET_WRITE_ACTIONS: ReadonlySet<string> = new Set([
  'register_from_file',
  'register',
  'save',
  'update',
  'delete',
])

const PLACEHOLDER_TOKEN_RE = /\[(?:ALIAS|REDACTED)_[A-Z0-9_]*\]?|\[REDACTED\]/u
const MAX_SCAN_DEPTH = 32

function isProtectedWriteCall(exec: Readonly<ToolExecution>): boolean {
  if (PROTECTED_WRITE_TOOLS.has(exec.name)) return true
  if (exec.name === 'hwp_preset' && typeof exec.arguments === 'object' && exec.arguments !== null) {
    const action = (exec.arguments as { action?: unknown }).action
    return typeof action === 'string' && HWP_PRESET_WRITE_ACTIONS.has(action)
  }
  return false
}

function containsPlaceholderToken(value: unknown, seen: Set<object>, depth: number): boolean {
  if (depth > MAX_SCAN_DEPTH || value === null || value === undefined) return false
  if (typeof value === 'string') {
    return PLACEHOLDER_TOKEN_RE.test(value)
  }
  if (typeof value !== 'object') return false
  if (seen.has(value)) return false
  seen.add(value)
  if (Array.isArray(value)) {
    for (const item of value) {
      if (containsPlaceholderToken(item, seen, depth + 1)) return true
    }
    return false
  }
  for (const nested of Object.values(value as Record<string, unknown>)) {
    if (containsPlaceholderToken(nested, seen, depth + 1)) return true
  }
  return false
}

/**
 * Check a pending tool call and deny mutating file/document calls whose arguments carry
 * privacy placeholders (`[ALIAS_...]`, `[REDACTED_...]`, `[REDACTED]`).
 * @param exec - pending tool execution metadata and frozen arguments.
 * @param enabled - whether privacy-shield protection is currently active.
 * @returns denial descriptor when blocked, or `undefined` to leave the call allowed.
 */
export function evaluateWriteGuard(
  exec: Readonly<ToolExecution>,
  enabled: boolean,
): ToolGuardDenial | undefined {
  if (!enabled) return undefined
  if (!isProtectedWriteCall(exec)) return undefined
  if (!containsPlaceholderToken(exec.arguments, new Set(), 0)) return undefined
  return {
    reason: `개인정보 보호 쓰기 차단: 가명·삭제 토큰([ALIAS_*]/[REDACTED_*])이 포함된 인자로 "${exec.name}" 도구를 실행할 수 없습니다. 원본 파일이 가명으로 덮어써지는 것을 방지합니다.`,
    info: {
      name: 'PrivacyWriteGuardError',
      code: 'PRIVACY_WRITE_GUARD_BLOCKED',
    },
  }
}
