/**
 * Weakly-coupled bridge forwarding withheld/cancelled student inputs to
 * `@morancode/literacy`'s `LessonRuntime.inspectWithheld()` so safety risk alerts
 * survive privacy redaction or edit cancellation without hard package coupling.
 * @module @morancode/privacy-shield/guard/literacy-bridge
 */

import type { Context } from '@deepseek-ai/cordis'
import type { Session } from '@deepseek-ai/dsh-session'

interface LiteracyWithheldRuntime {
  inspectWithheld(session: Session, text: string, safeExcerptText?: string): number
}

function isLiteracyWithheldRuntime(value: unknown): value is LiteracyWithheldRuntime {
  return typeof value === 'object'
    && value !== null
    && 'inspectWithheld' in value
    && typeof value.inspectWithheld === 'function'
}

/**
 * Notify `ctx.lessonRuntime.inspectWithheld()` if the optional literacy service is mounted.
 * Failures are contained so risk-signal notification never breaks fail-closed protection.
 * @param ctx - Host plugin context.
 * @param session - student session owning the withheld input.
 * @param rawText - original student text evaluated only in memory for risk keywords.
 * @param safeExcerptText - sanitized text used for the alert excerpt (or empty string to omit).
 */
export function notifyLiteracyWithheld(
  ctx: Context,
  session: Session | undefined,
  rawText: string,
  safeExcerptText?: string,
): void {
  if (session === undefined || rawText.trim() === '') return
  try {
    const runtime: unknown = ctx.get('lessonRuntime')
    if (isLiteracyWithheldRuntime(runtime)) {
      runtime.inspectWithheld(session, rawText, safeExcerptText)
    }
  } catch {
    // Contain optional literacy bridge failures without altering privacy enforcement.
  }
}
