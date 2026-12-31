/**
 * Shared Host/Client contract types for `@morancode/privacy-shield`.
 * Kept strictly browser-safe (no `node:*` imports) so both Host and Client
 * compilation units share one canonical schema.
 * @module @morancode/privacy-shield/types
 */

/** Protection strictness preset selectable by the user. */
export type PrivacyProtectionPreset = 'standard' | 'strict'

/** Persisted user settings for `@morancode/privacy-shield`. */
export interface PrivacySettings {
  /** Whether local protection is enabled once the bundle is active. */
  readonly enabled: boolean
  /** Active protection policy preset. */
  readonly preset: PrivacyProtectionPreset
  /** Number of ORT CPU intra-op threads (1..4). */
  readonly threads: number
  /** Whether low-risk findings may still be sent raw on explicit per-turn approval (disabled in strict mode). */
  readonly allowRawSendLowRisk: boolean
  /** Optional manual path override for the `moran-privacy-engine` binary. */
  readonly customBinaryPath?: string
  /** Optional manual path override for the ONNX Runtime dynamic library. */
  readonly customOrtPath?: string
  /** Optional manual path override for a verified local Kestrel model directory. */
  readonly customModelDir?: string
}

/** Partial update accepted by `updateSettings`. */
export interface PrivacySettingsPatch {
  readonly enabled?: boolean
  readonly preset?: PrivacyProtectionPreset
  readonly threads?: number
  readonly allowRawSendLowRisk?: boolean
  /** Pass empty string to clear a previously saved manual path. */
  readonly customBinaryPath?: string
  /** Pass empty string to clear a previously saved manual path. */
  readonly customOrtPath?: string
  /** Pass empty string to clear a previously saved manual path. */
  readonly customModelDir?: string
}

/** Model pack installation lifecycle phase. */
export type PrivacyModelPhase =
  | 'not_installed'
  | 'checking'
  | 'downloading'
  | 'verifying'
  | 'importing'
  | 'ready'
  | 'failed'
  | 'cancelled'

/** Provenance of the currently active verified model directory. */
export type PrivacyModelSource =
  | 'none'
  | 'managed'
  | 'bundled'
  | 'offline_imported'
  | 'custom'

/** Current status of the Kestrel Edu NER model pack. */
export interface PrivacyModelStatus {
  readonly phase: PrivacyModelPhase
  readonly modelName: string
  readonly repo: string
  readonly revision: string
  readonly license: string
  readonly source: PrivacyModelSource
  readonly modelDir?: string
  readonly coreBytes: number
  readonly completedBytes: number
  readonly totalBytes: number
  readonly percent: number
  readonly currentFile?: string
  readonly activeOrigin?: string
  readonly bundledAvailable: boolean
  readonly message?: string
  readonly errorCode?: string
}

/** Sidecar engine lifecycle state. */
export type PrivacyEngineState =
  | 'stopped'
  | 'starting'
  | 'ready'
  | 'restarting'
  | 'failed'
  | 'unavailable'

/** Source from which the sidecar binary was discovered. */
export type PrivacyEngineBinarySource =
  | 'missing'
  | 'bundled'
  | 'env'
  | 'manual'

/** Current health and metadata of the warm `moran-privacy-engine` sidecar. */
export interface PrivacyEngineStatus {
  readonly state: PrivacyEngineState
  readonly available: boolean
  readonly source: PrivacyEngineBinarySource
  readonly binaryPath?: string
  readonly ortPath?: string
  readonly engineVersion?: string
  readonly protocolVersion?: string
  readonly specVersion?: string
  readonly specBundleSha256?: string
  readonly unicodeVersion?: string
  readonly modelLoaded: boolean
  readonly modelName?: string
  readonly modelVersion?: string
  readonly activeScopes: number
  readonly queueDepth: number
  readonly restartCount: number
  readonly lastError?: string
}

/** Explicit Phase 1 scope disclosure shown in the settings UI. */
export interface PrivacyPhase1ScopeNotice {
  readonly protectedAreas: readonly string[]
  readonly unprotectedAreas: readonly string[]
}

/** Complete Host-owned status snapshot streamed to Client UI via `follow()`. */
export interface PrivacyShieldSnapshot {
  readonly settings: PrivacySettings
  readonly model: PrivacyModelStatus
  readonly engine: PrivacyEngineStatus
  readonly phase1Notice: PrivacyPhase1ScopeNotice
  readonly pendingReviews?: readonly PrivacyPendingReviewSummary[]
  /** Whether user prompts can wait for a review decision. */
  readonly interactiveReviewActive?: boolean
  readonly updatedAt: number
}

/** Outcome of a live draft inspection, independent of the mandatory send-time check. */
export type PrivacyDraftPreviewStatus = 'ok' | 'disabled' | 'model_not_installed' | 'engine_unavailable' | 'too_large'

/** Unsent text to inspect locally within one conversation. */
export interface PrivacyDraftPreviewRequest {
  readonly sessionId: string
  readonly text: string
}

/** Draft findings with UTF-16 offsets and an optional masked replacement. */
export interface PrivacyDraftPreviewResult {
  readonly active: boolean
  readonly nerReady: boolean
  readonly status: PrivacyDraftPreviewStatus
  readonly findings: readonly PrivacyWireFinding[]
  readonly findingsSummary: Readonly<Record<string, number>>
  readonly warnTypes: readonly string[]
  readonly rawSendBlocked: boolean
  readonly maskedDraft?: string
  readonly elapsedMs: number
}

/** User decision resolving one pending privacy review. */
export type PrivacyReviewDecision =
  | {
    /** Send the sanitized text, optionally omitting low-risk finding indices. */
    readonly kind: 'mask'
    readonly excludeFindingIndices?: readonly number[]
  }
  | {
    /** Allow raw transmission once (forbidden for high-risk 4 categories, `rawSendBlocked`, and strict mode). */
    readonly kind: 'send-raw'
  }
  | {
    /** Cancel sending and return the draft for editing (preserving staged attachments). */
    readonly kind: 'edit'
  }

/** Public summary of one pending review item streamed to Client UI without raw student text. */
export interface PrivacyPendingReviewSummary {
  readonly reviewId: string
  readonly sessionId: string
  readonly findingsSummary: Readonly<Record<string, number>>
  readonly warnTypes: readonly string[]
  readonly rawSendBlocked: boolean
  readonly allowRawSend: boolean
  readonly sanitizedPreview: string
  readonly findings: readonly PrivacyWireFinding[]
  /** Per-review random hex nonce paired with {@link draftCheckHash} for client-side draft integrity verification. */
  readonly draftCheckNonce?: string
  /** Salted SHA-256 hex digest of `${draftCheckNonce}\0${originalText}` (never raw text). */
  readonly draftCheckHash?: string
  readonly createdAt: number
  readonly expiresAt: number
}

/** Request payload for `privacyShield.resolveReview`. */
export interface PrivacyResolveReviewRequest {
  readonly reviewId: string
  readonly decision: PrivacyReviewDecision
}

/** Result returned by `privacyShield.resolveReview`. */
export interface PrivacyResolveReviewResult {
  readonly resolved: boolean
  readonly reviewId: string
  readonly decision: PrivacyReviewDecision['kind']
}

/** Result of importing a verified model folder from offline media. */
export interface PrivacyOfflineImportResult {
  readonly ok: boolean
  readonly modelDir: string
  readonly verifiedFiles: readonly string[]
  readonly status: PrivacyShieldSnapshot
}

/** Result of running a live self-diagnostic check against the sidecar and model. */
export interface PrivacyDiagnosticResult {
  readonly ok: boolean
  readonly engineReachable: boolean
  readonly modelVerified: boolean
  readonly modelLoaded: boolean
  readonly samplePassed: boolean
  readonly rawSendBlocked: boolean
  readonly detectedCategories: readonly string[]
  readonly elapsedMs: number
  readonly message: string
}

/** Priority class for requests queued into {@link EngineSupervisor}. */
export type PrivacyRequestPriority = 'gate' | 'tool' | 'hwp' | 'draft'

/** Direction of text inspection relative to the LLM boundary. */
export type PrivacyDirection = 'input' | 'output'

/** Operation mode passed to `moran-privacy-engine`. */
export type PrivacyEngineMode = 'server_only' | 'client_assisted'

/** Offset unit negotiated with `moran-privacy-engine`. */
export type PrivacyOffsetUnit = 'utf16' | 'codepoint'

/** Scope identifiers used for deterministic HMAC alias tokens. */
export interface PrivacyInspectScope {
  readonly tenant_id: string
  readonly user_id: string
  readonly session_id?: string | null
}

/** Text segment passed to `privacy.inspect` or `privacy.scan`. */
export interface PrivacySegment {
  readonly id: string
  readonly role: string
  readonly text: string
}

/** Dictionary override entry passed to the detector. */
export interface PrivacyDictionaryEntry {
  readonly text: string
  readonly entity_type: string
  readonly action?: string
}

/** Mapping entry associating a deterministic alias token with its original span. */
export interface PrivacyMappingEntry {
  readonly token: string
  readonly original: string
  readonly entity_type: string
}

/** Wire finding span returned when `include_findings` is enabled or via `privacy.scan`. */
export interface PrivacyWireFinding {
  readonly segment_id: string
  readonly start: number
  readonly end: number
  readonly entity_type: string
  readonly action: string
  readonly confidence: number
  readonly detector_id: string
}

/** Parameters for `privacy.inspect`. */
export interface PrivacyInspectParams {
  readonly request_id: string
  readonly profile?: string
  readonly direction: PrivacyDirection
  readonly mode: PrivacyEngineMode
  readonly scope: PrivacyInspectScope
  readonly segments: readonly PrivacySegment[]
  readonly known_originals?: readonly string[]
  readonly dictionary?: readonly PrivacyDictionaryEntry[]
  readonly policy_version?: string
  readonly issued?: readonly PrivacyMappingEntry[]
  readonly vault_scope_id?: string
  readonly offset_unit?: PrivacyOffsetUnit
  readonly include_findings?: boolean
  readonly require_ner?: boolean
}

/** Response from `privacy.inspect`. */
export interface PrivacyInspectResponse {
  readonly decision: 'allow' | 'block'
  readonly block_category: string | null
  readonly segments: readonly PrivacySegment[]
  readonly mapping: readonly PrivacyMappingEntry[]
  readonly findings_summary: Readonly<Record<string, number>>
  readonly warnings: Readonly<Record<string, number>>
  readonly warn_types: readonly string[]
  readonly raw_send_blocked: boolean
  readonly policy_version: string
  readonly profile: string
  readonly detector_versions: Readonly<Record<string, string>>
  readonly offset_unit: PrivacyOffsetUnit
  readonly findings?: readonly PrivacyWireFinding[]
  readonly elapsed_ms: number
}

/** Parameters for `privacy.scan`. */
export interface PrivacyScanParams {
  readonly request_id: string
  readonly profile?: string
  readonly direction?: PrivacyDirection
  readonly mode?: PrivacyEngineMode
  readonly segments: readonly PrivacySegment[]
  readonly dictionary?: readonly PrivacyDictionaryEntry[]
  readonly offset_unit?: PrivacyOffsetUnit
  readonly require_ner?: boolean
}

/** Response from `privacy.scan`. */
export interface PrivacyScanResponse {
  readonly findings: readonly PrivacyWireFinding[]
  readonly findings_summary: Readonly<Record<string, number>>
  readonly warn_types: readonly string[]
  readonly raw_send_blocked: boolean
  readonly offset_unit: PrivacyOffsetUnit
  readonly detector_versions: Readonly<Record<string, string>>
  readonly elapsed_ms: number
}

/** Response from `engine.hello`. */
export interface PrivacyEngineHelloResult {
  readonly protocol_version: string
  readonly engine_version: string
  readonly spec_version: string
  readonly spec_bundle_sha256: string
  readonly unicode_version: string
  readonly offset_unit: PrivacyOffsetUnit
  readonly profiles: readonly string[]
}

/** Response from `engine.load`. */
export interface PrivacyEngineLoadResult {
  readonly model_name: string
  readonly model_version: string
  readonly pad_token_id: number
  readonly window_chars: number
  readonly window_overlap: number
  readonly batch_size: number
}

/** Response from `engine.health`. */
export interface PrivacyEngineHealthResult {
  readonly state: string
  readonly model_loaded: boolean
  readonly model_name: string | null
  readonly model_version: string | null
  readonly active_scopes: number
  readonly uptime_ms: number
  readonly idle_ms: number
}

/** Response from `privacy.restore`. */
export interface PrivacyRestoreResult {
  readonly text: string
  readonly restored_count: number
}

/** One pinned file entry inside `runtime/model-lock.json`. */
export interface PrivacyModelLockFile {
  readonly path: string
  readonly bytes: number
  readonly sha256: string
  readonly role: 'model' | 'tokenizer' | 'config' | 'notice' | 'docs'
  readonly requiredOffline: boolean
}

/** Trust anchor schema for `runtime/model-lock.json`. */
export interface PrivacyModelLock {
  readonly schema: 'moran-privacy-model-lock/1'
  readonly modelName: string
  readonly repo: string
  readonly revision: string
  readonly license: string
  readonly baseModel: string
  readonly coreBytes: number
  readonly origins: readonly string[]
  readonly files: readonly PrivacyModelLockFile[]
}

/** One pinned runtime binary/library entry inside `runtime/engine-lock.json`. */
export interface PrivacyEngineLockFile {
  readonly filename: string
  readonly role: 'engine' | 'ort' | 'crt'
  readonly version?: string
  readonly sha256: string | null
  readonly bytes: number | null
  readonly vendor_signed: boolean
  readonly signer?: string
}

/** Per-target runtime pin entry inside `runtime/engine-lock.json`. */
export interface PrivacyEngineTargetLock {
  readonly rust_triple: string
  readonly ort_version: string
  readonly archive: {
    readonly filename: string
    readonly url?: string
    readonly sha256: string | null
    readonly bytes: number | null
  }
  readonly files: readonly PrivacyEngineLockFile[]
}

/** Trust anchor schema for `runtime/engine-lock.json`. */
export interface PrivacyEngineLock {
  readonly schema: 'moran-privacy-engine-lock/1'
  readonly engine_version: string
  readonly protocol_version: string
  readonly spec_version: string
  readonly spec_bundle_sha256: string
  readonly unicode_version: string
  readonly targets: Readonly<Record<string, PrivacyEngineTargetLock>>
}

/** Supported desktop runtime target keys. */
export type PrivacyPlatformTarget = 'darwin-arm64' | 'darwin-x64' | 'win32-x64'

declare module '@deepseek-ai/dsh-typert-protocol' {
  interface RemoteErrorDetailsMap {
    /** Structured failure raised by `privacyShield` Host operations. */
    'privacyShield/failed': {
      readonly code: string
      readonly details?: Readonly<Record<string, unknown>>
    }
  }
}

/** Areas which require manual review before sharing a copy. */
export type HwpCoverageArea =
  | 'headers_footers' | 'footnotes_endnotes' | 'comments' | 'images' | 'thumbnails'
  | 'metadata' | 'nested_tables' | 'charts' | 'shapes_textboxes'

/** Partial coverage of the automatic HWP inspection. */
export interface HwpProtectionCoverageSummary {
  readonly level: 'partial'
  readonly inspectedAreas: readonly ('body_paragraphs' | 'tables' | 'fields')[]
  readonly uninspectedAreas: readonly HwpCoverageArea[]
}

/** Zero-based location, with a sanitized field label. */
export type HwpReviewLocation =
  | { readonly kind: 'field'; readonly name: string; readonly nameHidden?: boolean; readonly occurrence: number }
  | { readonly kind: 'cell'; readonly table: number; readonly row: number; readonly col: number }
  | { readonly kind: 'paragraph'; readonly page: number; readonly line: number }

/** Browser-visible finding without raw text or editing instructions. */
export interface HwpReviewFinding {
  readonly id: string
  readonly entityType: string
  readonly action: string
  readonly replacement: string
  readonly location: HwpReviewLocation
  readonly contextPreview: string
  readonly previewHidden?: boolean
  readonly mandatory: boolean
  readonly editable: boolean
  readonly uneditableReason?: 'multiline_cell' | 'paragraph'
}

/** Inspect the document in the active workspace. Passwords are never retained. */
export interface HwpScanDocumentRequest {
  readonly sessionId: string
  readonly path: string
  readonly password?: string
}

/** Safe review data bound to one document version and policy. */
export interface HwpScanDocumentResult {
  readonly reviewId: string
  readonly sourceSha256: string
  readonly pageCount: number
  readonly readOnly: boolean
  readonly preset: PrivacyProtectionPreset
  readonly expiresAt: number
  readonly suggestedOutputPath: string
  readonly coverage: HwpProtectionCoverageSummary
  readonly findings: readonly HwpReviewFinding[]
  readonly warnTypes: readonly string[]
}

/** User choices for a single-use review. Edits are computed exclusively on the Host. */
export interface HwpApplyCopyMaskRequest {
  readonly sessionId: string
  readonly reviewId: string
  readonly expectedSourceSha256: string
  readonly outputPath: string
  readonly excludeFindingIds?: readonly string[]
  readonly password?: string
}

/** Published copy and the number of approved findings. */
export interface HwpApplyCopyMaskResult {
  readonly outputPath: string
  readonly outputSha256: string
  readonly sourceSha256: string
  readonly bytes: number
  readonly maskedCount: number
}

/** Host-only inspection before tool output truncation. */
export interface HwpProtectInspectionInput {
  readonly mode: string
  readonly sessionId?: string | undefined
  readonly sourcePath: string
  readonly data: Readonly<Record<string, unknown>>
}

/** Structured inspection result retaining the original envelope. */
export interface HwpProtectInspectionResult {
  readonly protected: boolean
  readonly data: Readonly<Record<string, unknown>>
}
