/**
 * Shared Host and Client DTOs, constants, and Remote contracts for `@morancode/hwp`.
 * @module @morancode/hwp/types
 */

/** Target upstream `rhwp` release version recommended by the plugin design. */
export const RHWP_TARGET_VERSION = '0.9.3'

/** Default resource limits aligned with `office-kit` and the HWP plugin design. */
export const HWP_LIMITS = {
  maxConcurrent: 2,
  timeoutMs: 60_000,
  maxInputBytes: 50 * 1024 * 1024,
  maxOutputBytes: 100 * 1024 * 1024,
  maxRenderCacheBytes: 64 * 1024 * 1024,
} as const

/** Model-facing curated HWP tool names registered by `@morancode/hwp`. */
export const HWP_TOOL_NAMES = [
  'hwp_inspect',
  'hwp_render',
  'hwp_plan_edit',
  'hwp_edit',
  'hwp_create',
  'hwp_convert',
  'hwp_verify',
  'hwp_preset',
] as const

/** Union of the eight curated HWP tool names. */
export type HwpToolName = (typeof HWP_TOOL_NAMES)[number]

/** Document formats handled by the HWP preview and tools. */
export type HwpFormat = 'hwp' | 'hwpx' | 'hml'

/** Default format used when authoring a new document. */
export type HwpDefaultFormat = 'hwpx' | 'hwp'

/** Preset storage tier in resolution priority order: workspace > profile > builtin. */
export type HwpPresetScope = 'builtin' | 'profile' | 'workspace'

/** Classified error codes returned by Host HWP operations. */
export type HwpErrorCode =
  | 'unavailable'
  | 'input-too-large'
  | 'output-too-large'
  | 'timeout'
  | 'busy'
  | 'source-changed'
  | 'password-required'
  | 'invalid-password'
  | 'invalid-document'
  | 'unsupported-format'
  | 'permission-denied'
  | 'outside-workspace'
  | 'precondition-failed'
  | 'plan-invalid'
  | 'verify-failed'
  | 'command-failed'

/** Persisted plugin settings edited from the Plugins configuration page. */
export interface HwpPolicySettings {
  /** Optional explicit `rhwp` executable path overriding auto-discovery. */
  readonly binaryPath?: string
  /** Keep a `.bak` backup copy before overwriting an existing document. */
  readonly backupOriginal: boolean
  /** Run `layout-anomaly` automatically after edits. */
  readonly autoLayoutCheck: boolean
  /** Default format for newly authored documents. */
  readonly defaultFormat: HwpDefaultFormat
}

/** Patch accepted when updating {@link HwpPolicySettings}. */
export interface HwpPolicySettingsPatch {
  /** Explicit path override; empty string clears the manual override. */
  readonly binaryPath?: string
  /** Backup toggle override. */
  readonly backupOriginal?: boolean
  /** Auto layout check toggle override. */
  readonly autoLayoutCheck?: boolean
  /** Default output format override. */
  readonly defaultFormat?: HwpDefaultFormat
}

/** Source tier where the active `rhwp` binary was discovered. */
export type HwpBinarySource = 'manual' | 'bundled' | 'cache' | 'path' | 'none'

/** Engine capability flags probed from `rhwp capabilities`. */
export interface HwpEngineCapabilities {
  /** Whether native PNG rendering (`export-png`) is available. */
  readonly exportPng: boolean
  /** Whether PDF import (`import-pdf`) is available. */
  readonly importPdf: boolean
  /** Whether batch mail-merge (`batch fill`) is listed. */
  readonly batchFill: boolean
  /** Whether security inspection (`inspect`) is listed. */
  readonly securityInspect: boolean
}

/** Current progress state of an on-demand `rhwp` engine download. */
export interface HwpInstallState {
  /** Lifecycle status of the download/verification operation. */
  readonly state: 'idle' | 'downloading' | 'verifying' | 'installed' | 'error'
  /** Download percentage from 0 to 100. */
  readonly percent: number
  /** Localized diagnostic message or failure reason. */
  readonly message?: string
  /** Version installed or being installed. */
  readonly version?: string
  /** SHA-256 verification match flag once verified. */
  readonly checksumVerified?: boolean
}

/** Complete status snapshot reported for the local `rhwp` engine and policy. */
export interface HwpEngineStatus {
  /** Whether a runnable `rhwp` binary is currently available. */
  readonly available: boolean
  /** Resolution tier that selected the active binary. */
  readonly source: HwpBinarySource
  /** Absolute path to the selected binary, when available. */
  readonly path?: string
  /** Reported engine version (for example `0.9.1`). */
  readonly version?: string
  /** Recommended target version (`0.9.3`). */
  readonly targetVersion: string
  /** True when the installed version is older than {@link RHWP_TARGET_VERSION}. */
  readonly updateAvailable: boolean
  /** Capabilities supported by the detected binary. */
  readonly capabilities: HwpEngineCapabilities
  /** Current on-demand download state. */
  readonly install: HwpInstallState
  /** Active user policy settings. */
  readonly settings: HwpPolicySettings
}

/** Self-check diagnostic result produced by running a real temporary round-trip. */
export interface HwpEngineDiagnostic {
  /** True when scaffold, info, and SVG export all succeeded. */
  readonly ok: boolean
  /** Engine version reported during the check. */
  readonly version?: string
  /** Binary source tier used for the check. */
  readonly source: HwpBinarySource
  /** Binary path used for the check. */
  readonly path?: string
  /** Whether `export-svg` succeeded. */
  readonly svgOk: boolean
  /** Whether `export-png` succeeded (optional). */
  readonly pngOk: boolean
  /** Elapsed wall time in milliseconds. */
  readonly durationMs: number
  /** Diagnostic summary or failure text. */
  readonly message: string
}

/** Metadata for one form field (`CLICK_HERE` / 누름틀) discovered in a document. */
export interface HwpFieldEntry {
  /** Field name as stored in the document. */
  readonly name: string
  /** Zero-based occurrence among fields with the same name. */
  readonly occurrence: number
  /** Canonical indexed selector (`name` or `name[N]`). */
  readonly selector: string
  /** Current field text value. */
  readonly value: string
  /** Field type label reported by `rhwp`. */
  readonly fieldType?: string
  /** Section index (0-based) where the field lives. */
  readonly section?: number
  /** Paragraph index (0-based) where the field lives. */
  readonly paragraph?: number
}

/** One cell entry within an exported document table. */
export interface HwpTableCellEntry {
  /** Zero-based row coordinate. */
  readonly row: number
  /** Zero-based column coordinate. */
  readonly col: number
  /** Number of rows spanned by this anchor cell. */
  readonly rowSpan: number
  /** Number of columns spanned by this anchor cell. */
  readonly colSpan: number
  /** Plain text value stored inside the cell. */
  readonly text: string
  /** True when this cell is marked as a header cell. */
  readonly isHeader?: boolean
}

/** Compact summary of one table inside a document. */
export interface HwpTableEntry {
  /** Zero-based table index (matches `rhwp --table`). */
  readonly index: number
  /** Number of rows detected. */
  readonly rowCount: number
  /** Number of columns detected. */
  readonly colCount: number
  /** All cells reported by `rhwp export-tables`. */
  readonly cells: readonly HwpTableCellEntry[]
}

/** One layout anomaly detected by `rhwp layout-anomaly`. */
export interface HwpLayoutAnomaly {
  /** Anomaly category (`overflow`, `off-canvas`, `overlap`, `text-overlap`, `stored-line-escape`, `empty_page`). */
  readonly kind: string
  /** Zero-based page index where the anomaly occurs. */
  readonly page: number
  /** Human-readable explanation of the anomaly. */
  readonly message: string
}

/** Prompt-injection and hidden-content safety summary for a document. */
export interface HwpSecuritySummary {
  /** True when document-derived text must be treated as untrusted data. */
  readonly untrustedContent: boolean
  /** Number of prompt-injection signals detected. */
  readonly injectionCount: number
  /** Brief descriptions of prompt-injection signals. */
  readonly injectionSignals: readonly string[]
  /** Number of hidden-text findings detected. */
  readonly hiddenTextCount: number
  /** Number of unicode deception findings detected. */
  readonly unicodeCount: number
}

/** Editable paragraph or heading line surfaced in the direct-edit sidebar mode. */
export interface HwpEditableParagraph {
  /** Zero-based paragraph identifier for UI tracking. */
  readonly index: number
  /** Current paragraph text. */
  readonly text: string
  /** Optional hint classifying heading vs body. */
  readonly kind: 'heading' | 'paragraph'
}

/** Editable checkbox occurrence discovered in document text. */
export interface HwpEditableCheckbox {
  /** Zero-based occurrence among unchecked (`□`) boxes, or sequential index for checked boxes. */
  readonly occurrence: number
  /** Current checkbox state. */
  readonly checked: boolean
  /** Short surrounding snippet to help identify which box to toggle. */
  readonly context: string
}

/** Document inspection snapshot shared by the right-sidebar preview. */
export interface HwpDocumentInspectResult {
  /** Canonical absolute path of the inspected document. */
  readonly absolutePath: string
  /** Document extension (`hwp`, `hwpx`, or `hml`). */
  readonly format: HwpFormat
  /** SHA-256 fingerprint of the inspected file bytes. */
  readonly sha256: string
  /** Host file version token used for refresh tracking. */
  readonly version: string
  /** Total byte size of the source file. */
  readonly sizeBytes: number
  /** Total page count reported by `rhwp`. */
  readonly pageCount: number
  /** Paragraph count reported by `rhwp`. */
  readonly paraCount: number
  /** Document title metadata, if present. */
  readonly title?: string
  /** Fonts declared in the document. */
  readonly fonts: readonly string[]
  /** Fields discovered in the document. */
  readonly fieldCount: number
  /** Table count discovered in the document. */
  readonly tableCount: number
  /** Chart count discovered in the document. */
  readonly chartCount: number
  /** Unchecked checkbox count (`□`). */
  readonly checkboxCount: number
  /** Whether the session permits modifying this file. */
  readonly readOnly: boolean
  /** Whether the file requires a password before reading. */
  readonly passwordProtected: boolean
  /** Detected layout anomalies when auto-check is enabled or requested. */
  readonly anomalies: readonly HwpLayoutAnomaly[]
  /** Security scan findings for untrusted external documents. */
  readonly security: HwpSecuritySummary
  /** Current renderer generation token. */
  readonly generation: string
}

/** Single rendered SVG page payload returned to the right-sidebar preview. */
export interface HwpPageSvgResult {
  /** Zero-based page index rendered. */
  readonly pageIndex: number
  /** Total page count of the source document. */
  readonly pageCount: number
  /** UTF-8 SVG markup safe to load via Blob URL inside `<img>`. */
  readonly svg: string
  /** Source file SHA-256 fingerprint at render time. */
  readonly sha256: string
  /** Host version token matching the rendered bytes. */
  readonly version: string
}

/** Direct-edit model presented alongside the sidebar preview. */
export interface HwpDirectEditModel {
  /** Canonical absolute path of the target document. */
  readonly absolutePath: string
  /** SHA-256 fingerprint required for compare-and-swap save. */
  readonly sha256: string
  /** Host version token when read. */
  readonly version: string
  /** Document format (`hwp`, `hwpx`, `hml`). */
  readonly format: HwpFormat
  /** Whether editing is blocked by session permissions. */
  readonly readOnly: boolean
  /** Editable form fields (`CLICK_HERE`). */
  readonly fields: readonly HwpFieldEntry[]
  /** Editable tables and cells. */
  readonly tables: readonly HwpTableEntry[]
  /** Editable unchecked/checked boxes. */
  readonly checkboxes: readonly HwpEditableCheckbox[]
  /** Editable top-level paragraphs/headings for plain text replacement. */
  readonly paragraphs: readonly HwpEditableParagraph[]
}

/** Request payload to commit changes made in the direct-edit sidebar mode. */
export interface HwpDirectEditRequest {
  /** Owning Session identifier. */
  readonly sessionId: string
  /** Workspace-relative or absolute document path. */
  readonly path: string
  /** Expected source SHA-256 fingerprint for conflict detection. */
  readonly expectedSha256: string
  /** Optional form field updates keyed by selector (`name` or `name[N]`). */
  readonly fieldValues?: Readonly<Record<string, string>>
  /** Optional cell updates to apply. */
  readonly cellUpdates?: readonly {
    readonly table: number
    readonly row: number
    readonly col: number
    readonly text: string
  }[]
  /** Optional exact text replacements (for headings/paragraphs). */
  readonly textReplacements?: readonly {
    readonly find: string
    readonly replace: string
    readonly occurrence?: number
  }[]
  /** Optional unchecked checkbox indices (0-based) to check (`□` → `☑`). */
  readonly checkBoxes?: readonly number[]
  /** Optional password supplied in memory only (never logged or saved). */
  readonly password?: string
}

/** Outcome of a direct-edit commit operation. */
export interface HwpDirectEditResult {
  /** Whether edits were committed cleanly. */
  readonly ok: boolean
  /** Updated file SHA-256 fingerprint after commit. */
  readonly sha256: string
  /** Path to `.bak` backup file when created. */
  readonly backupPath?: string
  /** Count of applied edit steps. */
  readonly changedCount: number
  /** Layout anomalies detected after saving (when auto-check is enabled). */
  readonly anomalies: readonly HwpLayoutAnomaly[]
}

/** Supported sidebar export / data-exchange operations. */
export type HwpExportOperation =
  | 'export_pdf'
  | 'export_hwpx'
  | 'convert_hwp5'
  | 'export_markdown'
  | 'table_to_csv'
  | 'csv_to_table'
  | 'chart_to_csv'
  | 'csv_to_chart'
  | 'extract_pages'

/** Request payload for exporting or converting a document from the preview toolbar. */
export interface HwpExportRequest {
  /** Owning Session identifier. */
  readonly sessionId: string
  /** Source document path. */
  readonly path: string
  /** Conversion operation to run. */
  readonly operation: HwpExportOperation
  /** Workspace-relative or absolute destination path. */
  readonly outputPath: string
  /** Zero-based table index for `table_to_csv` / `csv_to_table`. */
  readonly tableIndex?: number
  /** One-based chart index for `chart_to_csv` / `csv_to_chart`. */
  readonly chartIndex?: number
  /** Source CSV path for `csv_to_table` / `csv_to_chart`. */
  readonly csvPath?: string
  /** Allow structural updates for `csv_to_chart`. */
  readonly structure?: boolean
  /** One-based starting page for `extract_pages`. */
  readonly fromPage?: number
  /** One-based ending page for `extract_pages`. */
  readonly toPage?: number
  /** Optional password supplied in memory only. */
  readonly password?: string
}

/** Result returned after exporting or converting a document. */
export interface HwpExportResult {
  /** Canonical absolute path of the written output file. */
  readonly outputPath: string
  /** Size in bytes of the written file. */
  readonly bytes: number
  /** Output format label. */
  readonly format: string
}

/** Preview of rows and headers parsed from a CSV, JSONL, or Excel (`.xlsx`) file. */
export interface HwpBatchPreviewResult {
  /** Source filename analyzed. */
  readonly fileName: string
  /** Detected sheet names (for `.xlsx`). */
  readonly sheets: readonly string[]
  /** Active sheet name used for preview. */
  readonly activeSheet?: string
  /** Header column names found in order. */
  readonly columns: readonly string[]
  /** Total row count parsed. */
  readonly rowCount: number
  /** Up to five sample rows for UI confirmation. */
  readonly sampleRows: readonly Readonly<Record<string, string>>[]
}

/** Request payload for CSV / JSONL / Excel mail-merge batch generation. */
export interface HwpBatchFillRequest {
  /** Owning Session identifier. */
  readonly sessionId: string
  /** Form template path (`.hwp`/`.hwpx`) or preset id when `usePreset` is true. */
  readonly formPath: string
  /** Whether `formPath` refers to a registered preset id instead of a workspace file. */
  readonly usePreset?: boolean
  /** Uploaded data file name (`.csv`, `.jsonl`, or `.xlsx`). */
  readonly dataFileName: string
  /** Base64-encoded bytes of the uploaded data file (or omit when `dataPath` is provided). */
  readonly dataBase64?: string
  /** Workspace path to a CSV/JSONL/XLSX file. */
  readonly dataPath?: string
  /** Optional worksheet name for `.xlsx`. */
  readonly sheet?: string
  /** Workspace-relative or absolute directory where generated files are written. */
  readonly outputDir: string
  /** Optional column mapping from data column header to form field name. */
  readonly columnMap?: Readonly<Record<string, string>>
  /** Optional field name used to name each output file. */
  readonly nameField?: string
  /** Run dry-run validation without writing files. */
  readonly dryRun?: boolean
  /** Optional password supplied in memory only. */
  readonly password?: string
}

/** Per-row result emitted by `batch fill`. */
export interface HwpBatchRowResult {
  /** Zero-based row index. */
  readonly row: number
  /** True when the row validated or generated cleanly. */
  readonly ok: boolean
  /** Generated output path (empty on dry-run or error). */
  readonly output?: string
  /** Number of fields populated. */
  readonly filledCount: number
  /** Field names not found in the form. */
  readonly notFound: readonly string[]
  /** Error message when this row failed. */
  readonly error?: string
}

/** Aggregate result returned after a batch fill operation. */
export interface HwpBatchFillResult {
  /** Whether the run was dry-run only. */
  readonly dryRun: boolean
  /** Canonical output directory path. */
  readonly outputDir: string
  /** Total rows processed. */
  readonly totalRows: number
  /** Count of succeeded rows. */
  readonly succeeded: number
  /** Count of failed rows. */
  readonly failed: number
  /** Per-row journal entries (bounded for UI/tool rendering). */
  readonly rows: readonly HwpBatchRowResult[]
}

/** Metadata describing one field slot inside a reusable document preset. */
export interface HwpPresetFieldSpec {
  /** Field name (`CLICK_HERE` name). */
  readonly name: string
  /** Zero-based occurrence for duplicate names. */
  readonly occurrence: number
  /** Default sample value stored in the template. */
  readonly defaultValue: string
}

/** Summary row displayed in preset galleries and listings. */
export interface HwpPresetSummary {
  /** Stable identifier (slug). */
  readonly id: string
  /** Human-readable preset name. */
  readonly name: string
  /** Domain category (`학교·교육`, `공문·행정`, `업무·일반`, `서식·일반`, `사용자`). */
  readonly category: string
  /** Short description of the preset purpose. */
  readonly description: string
  /** Storage tier where this winning preset lives. */
  readonly scope: HwpPresetScope
  /** Lower-priority tiers shadowed by this preset's id or name. */
  readonly shadowedScopes: readonly HwpPresetScope[]
  /** Generation strategy (`hwpx` template clone or `scaffold` JSON). */
  readonly kind: 'hwpx' | 'scaffold'
  /** Page count of the base template. */
  readonly pageCount: number
  /** Table count detected in the base template. */
  readonly tableCount: number
  /** Unchecked checkbox count (`□`) detected in the base template. */
  readonly checkboxCount: number
  /** Field slots exposed by the preset. */
  readonly fields: readonly HwpPresetFieldSpec[]
  /** Fonts referenced by the base template. */
  readonly fonts: readonly string[]
  /** First-page SVG thumbnail markup (if available). */
  readonly thumbnailSvg?: string
  /** ISO-8601 creation timestamp. */
  readonly createdAt: string
}

/** Full preset record including optional scaffold JSON specification. */
export interface HwpPresetDetail extends HwpPresetSummary {
  /** Raw scaffold JSON string for `kind: 'scaffold'` presets. */
  readonly scaffoldJson?: string
  /** Absolute path to the stored `template.hwpx` file. */
  readonly templatePath: string
}

/** Automatic analysis result produced before registering an existing HWP/HWPX as a preset. */
export interface HwpPresetAnalysis {
  /** Source filename analyzed. */
  readonly sourceName: string
  /** Suggested preset name derived from filename. */
  readonly suggestedName: string
  /** Suggested slug id derived from filename. */
  readonly suggestedId: string
  /** Page count detected. */
  readonly pageCount: number
  /** Table count detected. */
  readonly tableCount: number
  /** Unchecked checkbox count (`□`). */
  readonly checkboxCount: number
  /** Fonts referenced by the document. */
  readonly fonts: readonly string[]
  /** Extracted form field slots. */
  readonly fields: readonly HwpPresetFieldSpec[]
  /** Rendered first-page SVG thumbnail markup. */
  readonly thumbnailSvg?: string
  /** Temporary token identifying the staged template on the Host. */
  readonly stagingToken: string
}

/** Request to finalize saving an analyzed document as a reusable preset. */
export interface HwpPresetRegisterRequest {
  /** Staging token returned by `analyzeFile` or `analyzeUpload`. */
  readonly stagingToken: string
  /** Display name chosen by the user. */
  readonly name: string
  /** Optional category label. */
  readonly category?: string
  /** Optional description text. */
  readonly description?: string
  /** Storage tier (`profile` or `workspace`; `builtin` is read-only). */
  readonly scope: 'profile' | 'workspace'
  /** Owning Session identifier (required when `scope === 'workspace'`). */
  readonly sessionId?: string
}

/** Structured metadata attached to HWP tool results for rich chat `ToolView` cards. */
export interface HwpToolPresentationMeta {
  /** Tool name that emitted the card. */
  readonly toolName: HwpToolName
  /** Primary verdict badge (`ok`, `dry-run`, `warn`, `error`, `info`). */
  readonly status: 'ok' | 'dry-run' | 'warn' | 'error' | 'info'
  /** Concise Korean/neutral summary counts for the card header. */
  readonly counts?: {
    readonly fields?: number
    readonly cells?: number
    readonly replacements?: number
    readonly checkboxes?: number
    readonly irDiff?: number
    readonly anomalies?: number
    readonly securitySignals?: number
    readonly batchCount?: number
  }
  /** Canonical path of the primary input or output file clickable in the card. */
  readonly path?: string
  /** Optional backup `.bak` file path created before overwrite. */
  readonly backupPath?: string
  /** True when untrusted document signals were detected. */
  readonly untrustedContent?: boolean
  /** Detail lines expanded when inspecting the tool row. */
  readonly details?: readonly string[]
}

declare module '@deepseek-ai/dsh-typert-protocol' {
  interface RemoteErrorDetailsMap {
    /** Structured failure raised by `hwpKit` or `hwpPresets` Host operations. */
    'hwp/failed': { readonly code: HwpErrorCode }
  }
}

/** Document areas outside the automatic inspection and editing guarantee. */
export type HwpProtectionCoverageArea =
  | 'headers_footers' | 'footnotes_endnotes' | 'comments' | 'images' | 'thumbnails'
  | 'metadata' | 'nested_tables' | 'charts' | 'shapes_textboxes'

/** Coverage reported alongside every protection scan. */
export interface HwpProtectionCoverage {
  readonly level: 'partial'
  readonly inspectedAreas: readonly ('body_paragraphs' | 'tables' | 'fields')[]
  readonly uninspectedAreas: readonly HwpProtectionCoverageArea[]
}

/** Host-only original text and its stable editing address. */
export type HwpProtectionUnit = { readonly id: string; readonly text: string } & (
  | { readonly kind: 'field'; readonly name: string; readonly occurrence: number; readonly selector: string }
  | {
    readonly kind: 'cell'
    readonly table: number
    readonly row: number
    readonly col: number
    readonly rowSpan: number
    readonly colSpan: number
    readonly multiLine: boolean
  }
  | { readonly kind: 'paragraph'; readonly page: number; readonly line: number; readonly editableText: string }
)

/** Full, version-bound Host extraction, never sent over Remote. */
export interface HwpProtectionSource {
  readonly sourcePath: string
  readonly sourceSha256: string
  readonly sourceVersion: string
  readonly format: HwpFormat
  readonly readOnly: boolean
  readonly pageCount: number
  readonly units: readonly HwpProtectionUnit[]
  readonly coverage: HwpProtectionCoverage
}

/** Host-assembled copy plan following user review. */
export interface HwpStagedCopyRequest {
  readonly sessionId: string
  readonly sourcePath: string
  readonly outputPath: string
  readonly expectedSourceSha256: string
  readonly steps: readonly Readonly<Record<string, unknown>>[]
  /** Optional second-phase step builder evaluated on the live Phase-1 staged output. */
  readonly buildNextSteps?: (
    intermediate: HwpProtectionSource,
  ) => Promise<readonly Readonly<Record<string, unknown>>[]> | readonly Readonly<Record<string, unknown>>[]
  readonly password?: string
}

/** Verified source and copy fingerprints after exclusive creation. */
export interface HwpStagedCopyResult {
  readonly outputPath: string
  readonly outputSha256: string
  readonly sourceSha256: string
  readonly bytes: number
}
