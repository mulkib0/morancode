/**
 * Client-side Remote face contracts decoupling React components from Cordis `ctx`.
 * @module @morancode/privacy-shield/client/remote-face
 */

import type {
  PrivacyDiagnosticResult,
  PrivacyOfflineImportResult,
  PrivacySettingsPatch,
  PrivacyShieldSnapshot,
} from '../types.ts'

/** Normalized Remote call result matching Typert's `{ ok, value | error }` shape. */
export type PrivacyRemoteResult<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly error: { readonly code: string; readonly message: string; readonly details?: unknown } }

/** Subset of `ctx.remote.privacyShield` consumed by browser UI components. */
export interface PrivacyShieldClientApi {
  readonly getStatus: () => Promise<PrivacyRemoteResult<PrivacyShieldSnapshot>>
  readonly follow: (signal: AbortSignal) => AsyncIterable<PrivacyShieldSnapshot>
  readonly updateSettings: (patch: PrivacySettingsPatch) => Promise<PrivacyRemoteResult<PrivacyShieldSnapshot>>
  readonly startModelDownload: () => Promise<PrivacyRemoteResult<PrivacyShieldSnapshot>>
  readonly cancelModelDownload: () => Promise<PrivacyRemoteResult<PrivacyShieldSnapshot>>
  readonly removeModel: () => Promise<PrivacyRemoteResult<PrivacyShieldSnapshot>>
  readonly importOfflineModel: (
    folderPath: string,
    signal?: AbortSignal,
  ) => Promise<PrivacyRemoteResult<PrivacyOfflineImportResult>>
  readonly runDiagnostics: (signal?: AbortSignal) => Promise<PrivacyRemoteResult<PrivacyDiagnosticResult>>
}

/** Shared client service facade injected into slots without exposing Cordis `ctx`. */
export interface PrivacyShieldClientBridge {
  readonly getApi: () => PrivacyShieldClientApi | undefined
}
