/**
 * Classified error type and secret-scrubbing utilities for `@morancode/hwp`.
 * @module @morancode/hwp/errors
 */

import type { HwpErrorCode } from './types.ts'

/** Classified failure raised by the Host `rhwp` kit, security guards, or preset store. */
export class HwpKitError extends Error {
  override readonly name = 'HwpKitError'

  /**
   * Construct a classified HWP error.
   * @param code - machine-readable failure category.
   * @param message - human-readable diagnostic message (must not contain raw passwords).
   * @param details - optional structured metadata (for example `invalid[]` or `preconditionFailed`).
   * @param options - standard Error options such as `cause`.
   */
  constructor(
    readonly code: HwpErrorCode,
    message: string,
    readonly details?: Readonly<Record<string, unknown>>,
    options?: ErrorOptions,
  ) {
    super(message, options)
  }
}

/**
 * Redact an exact password string from any text before logging or returning to the model or UI.
 * @param text - raw stdout, stderr, or error text.
 * @param secrets - secret strings supplied for this invocation.
 * @returns sanitized string with every non-empty secret replaced by `[REDACTED]`.
 */
export function scrubSecrets(text: string, secrets: readonly (string | undefined)[]): string {
  let out = text
  for (const secret of secrets) {
    if (secret !== undefined && secret.length > 0) {
      out = out.replaceAll(secret, '[REDACTED]')
    }
  }
  return out
}

/**
 * Narrow an arbitrary caught error into a readable message with secrets removed.
 * @param error - caught value.
 * @param secrets - optional secret strings to mask.
 * @returns safe error message text.
 */
export function formatErrorMessage(error: unknown, secrets: readonly (string | undefined)[] = []): string {
  const raw = error instanceof Error ? error.message : String(error)
  return scrubSecrets(raw, secrets)
}
