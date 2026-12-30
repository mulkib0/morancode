/**
 * Client-side Remote face contracts and browser Blob/base64 helpers for `@morancode/hwp/client`.
 * Keeps React components decoupled from Cordis `ctx`.
 * @module @morancode/hwp/client/remote-face
 */

import { parseFileAddress } from '@deepseek-ai/dsh-util-workspace-path'
import type {
  HwpBatchFillRequest,
  HwpBatchFillResult,
  HwpBatchPreviewResult,
  HwpDirectEditModel,
  HwpDirectEditRequest,
  HwpDirectEditResult,
  HwpDocumentInspectResult,
  HwpEngineDiagnostic,
  HwpEngineStatus,
  HwpExportRequest,
  HwpExportResult,
  HwpPageSvgResult,
  HwpPolicySettingsPatch,
  HwpPresetAnalysis,
  HwpPresetDetail,
  HwpPresetRegisterRequest,
  HwpPresetScope,
  HwpPresetSummary,
} from '../types.ts'

/** Normalized Remote call result matching Typert's `{ ok, value | error }` shape. */
export type HwpRemoteResult<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly error: { readonly code: string; readonly message: string; readonly details?: unknown } }

/** Subset of `ctx.remote.hwpKit` consumed by browser UI components. */
export interface HwpKitClientApi {
  readonly getEngineStatus: () => Promise<HwpRemoteResult<HwpEngineStatus>>
  readonly diagnoseEngine: () => Promise<HwpRemoteResult<HwpEngineDiagnostic>>
  readonly installEngine: (signal?: AbortSignal) => Promise<HwpRemoteResult<HwpEngineStatus>>
  readonly updateSettings: (patch: HwpPolicySettingsPatch) => Promise<HwpRemoteResult<HwpEngineStatus>>
  readonly inspectDocument: (
    sessionId: string,
    path: string,
    password?: string,
    signal?: AbortSignal,
  ) => Promise<HwpRemoteResult<HwpDocumentInspectResult>>
  readonly renderPageSvg: (
    sessionId: string,
    path: string,
    pageIndex: number,
    password?: string,
    signal?: AbortSignal,
  ) => Promise<HwpRemoteResult<HwpPageSvgResult>>
  readonly getDirectEditModel: (
    sessionId: string,
    path: string,
    password?: string,
    signal?: AbortSignal,
  ) => Promise<HwpRemoteResult<HwpDirectEditModel>>
  readonly applyDirectEdit: (request: HwpDirectEditRequest, signal?: AbortSignal) => Promise<HwpRemoteResult<HwpDirectEditResult>>
  readonly exportDocument: (request: HwpExportRequest, signal?: AbortSignal) => Promise<HwpRemoteResult<HwpExportResult>>
  readonly previewBatchData: (fileName: string, base64Data: string, sheetName?: string) => Promise<HwpRemoteResult<HwpBatchPreviewResult>>
  readonly runBatchFill: (request: HwpBatchFillRequest, signal?: AbortSignal) => Promise<HwpRemoteResult<HwpBatchFillResult>>
}

/** Subset of `ctx.remote.hwpPresets` consumed by browser UI components. */
export interface HwpPresetsClientApi {
  readonly list: (sessionId?: string, scope?: HwpPresetScope) => Promise<HwpRemoteResult<readonly HwpPresetSummary[]>>
  readonly get: (idOrName: string, sessionId?: string) => Promise<HwpRemoteResult<HwpPresetDetail>>
  readonly analyzeFile: (sessionId: string, path: string, signal?: AbortSignal) => Promise<HwpRemoteResult<HwpPresetAnalysis>>
  readonly analyzeUpload: (fileName: string, base64Data: string, signal?: AbortSignal) => Promise<HwpRemoteResult<HwpPresetAnalysis>>
  readonly registerPreset: (request: HwpPresetRegisterRequest, signal?: AbortSignal) => Promise<HwpRemoteResult<HwpPresetSummary>>
  readonly renamePreset: (id: string, scope: HwpPresetScope, name: string, sessionId?: string) => Promise<HwpRemoteResult<HwpPresetSummary>>
  readonly deletePreset: (id: string, scope: HwpPresetScope, sessionId?: string) => Promise<HwpRemoteResult<void>>
}

/** Shared client service facade injected into slots without exposing Cordis `ctx`. */
export interface HwpClientBridge {
  readonly getKit: () => HwpKitClientApi | undefined
  readonly getPresets: () => HwpPresetsClientApi | undefined
  readonly getActiveSessionId?: () => string | undefined
  readonly openPluginSettings: () => void
  readonly openDocumentFile: (sessionId: string, path: string) => void
}

/** Resolved Host document target decoded from a sidebar resource address. */
export interface HwpDocumentTarget {
  /** Session identifier that owns workspace resolution for the path. */
  readonly sessionId: string
  /** Decoded workspace-relative or absolute path. */
  readonly path: string
}

/**
 * Decode a `dsh-resource://file/...` address (or legacy `file://` / plain path) into
 * its owning Session id and decoded file path.
 * @param resourceAddress - sidebar resource URI string.
 * @param fallbackSessionId - active Session id used when the URI carries no session scope.
 * @returns resolved `{ sessionId, path }` pair.
 */
export function resolveDocumentTarget(resourceAddress: string, fallbackSessionId: string): HwpDocumentTarget {
  const parsed = parseFileAddress(resourceAddress)
  if (parsed?.scope === 'session') {
    return { sessionId: parsed.sessionId, path: parsed.path }
  }
  if (parsed?.scope === 'absolute') {
    return { sessionId: fallbackSessionId, path: parsed.path }
  }
  return { sessionId: fallbackSessionId, path: pathFromResourceAddress(resourceAddress) }
}

/**
 * Decode a `file://` or workspace resource address into its path relative to or absolute on the Host.
 * @param resourceAddress - sidebar resource URI string.
 * @returns decoded path string.
 */
export function pathFromResourceAddress(resourceAddress: string): string {
  const hashIdx = resourceAddress.indexOf('#')
  const withoutHash = hashIdx === -1 ? resourceAddress : resourceAddress.slice(0, hashIdx)
  const qIdx = withoutHash.indexOf('?')
  const withoutQuery = qIdx === -1 ? withoutHash : withoutHash.slice(0, qIdx)
  const prefix = 'dsh://file/'
  if (withoutQuery.startsWith(prefix)) {
    const rest = withoutQuery.slice(prefix.length)
    const slashIdx = rest.indexOf('/')
    return decodeURIComponent(slashIdx === -1 ? rest : rest.slice(slashIdx + 1))
  }
  const filePrefix = 'file://'
  if (withoutQuery.startsWith(filePrefix)) {
    return decodeURIComponent(withoutQuery.slice(filePrefix.length))
  }
  return decodeURIComponent(withoutQuery)
}

/**
 * Convert raw SVG markup into an image-only Blob URL (preventing script execution).
 * @param svg - UTF-8 SVG text.
 * @returns object URL (caller must revoke on cleanup).
 */
export function createSvgBlobUrl(svg: string): string {
  const blob = new Blob([svg], { type: 'image/svg+xml' })
  return URL.createObjectURL(blob)
}

/**
 * Read a browser `File` into a standard base64 string.
 * @param file - selected file handle.
 * @returns base64-encoded bytes.
 */
export async function readFileAsBase64(file: File): Promise<string> {
  const buf = new Uint8Array(await file.arrayBuffer())
  let binary = ''
  const chunkSize = 0x8000
  for (let i = 0; i < buf.length; i += chunkSize) {
    binary += String.fromCharCode(...buf.subarray(i, i + chunkSize))
  }
  return btoa(binary)
}
