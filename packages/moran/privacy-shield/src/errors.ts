/**
 * Typed fail-closed error hierarchy for `@morancode/privacy-shield`.
 * Never includes raw student text, names, or secrets in error messages.
 * @module @morancode/privacy-shield/errors
 */

/** Canonical fail-closed error codes emitted by `@morancode/privacy-shield`. */
export type PrivacyShieldErrorCode =
  | 'ENGINE_UNAVAILABLE'
  | 'ENGINE_CRASHED'
  | 'ENGINE_TIMEOUT'
  | 'ENGINE_PROTOCOL_ERROR'
  | 'ENGINE_SPEC_MISMATCH'
  | 'ENGINE_OVERLOADED'
  | 'ENGINE_CANCELLED'
  | 'MODEL_NOT_INSTALLED'
  | 'MODEL_NOT_LOADED'
  | 'MODEL_INTEGRITY_FAILED'
  | 'MODEL_DOWNLOAD_FAILED'
  | 'MODEL_CANCELLED'
  | 'OFFLINE_IMPORT_INVALID'
  | 'PAYLOAD_TOO_LARGE'
  | 'INVALID_SETTINGS'
  | 'PRIVACY_BLOCKED'

/**
 * Structured error thrown by Host privacy-shield operations.
 * Every failure defaults to fail-closed semantics.
 */
export class PrivacyShieldError extends Error {
  /** Machine-readable error code. */
  readonly code: PrivacyShieldErrorCode
  /** Optional non-sensitive diagnostic details (never raw text). */
  readonly details?: Readonly<Record<string, unknown>>

  /**
   * @param code - canonical fail-closed error code.
   * @param message - safe human-readable diagnostic without raw user input.
   * @param options - optional non-sensitive details and underlying cause.
   */
  constructor(
    code: PrivacyShieldErrorCode,
    message: string,
    options?: { readonly details?: Readonly<Record<string, unknown>>; readonly cause?: unknown },
  ) {
    super(message, options?.cause === undefined ? undefined : { cause: options.cause })
    this.name = 'PrivacyShieldError'
    this.code = code
    if (options?.details !== undefined) this.details = options.details
  }
}

/**
 * Map a JSON-RPC error code returned by `moran-privacy-engine` onto a {@link PrivacyShieldErrorCode}.
 * @param rpcCode - JSON-RPC numeric error code.
 * @returns normalized {@link PrivacyShieldErrorCode}.
 */
export function mapRpcErrorCode(rpcCode: number): PrivacyShieldErrorCode {
  switch (rpcCode) {
    case -32001: return 'MODEL_NOT_LOADED'
    case -32002: return 'MODEL_INTEGRITY_FAILED'
    case -32003:
    case -32008: return 'PAYLOAD_TOO_LARGE'
    case -32005: return 'ENGINE_TIMEOUT'
    case -32006: return 'ENGINE_CANCELLED'
    case -32007: return 'ENGINE_OVERLOADED'
    default: return 'ENGINE_PROTOCOL_ERROR'
  }
}
