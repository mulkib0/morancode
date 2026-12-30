/**
 * Browser-safe shared types and Typert Remote contract for `@morancode/interview`.
 * @module @morancode/interview/types
 */

/** Lifecycle phase of one workspace interview & PRD flow. */
export type InterviewPhase =
  | 'idle'
  | 'interviewing'
  | 'drafting'
  | 'review'
  | 'approved'
  | 'preparing'
  | 'implementing'
  | 'verifying'
  | 'done'
  | 'stale'

/** Attribution source for one captured interview decision or requirement. */
export type DecisionOrigin = 'userAnswer' | 'lessonConstraint' | 'aiSuggestion'

/** Resolution state of an individual question or decision item. */
export type DecisionStatus = 'confirmed' | 'deferred' | 'revised'

/** Workspace operating mode controlling question scoping and default PRD target path. */
export type InterviewMode = 'general' | 'tutorial'

/** Single decision or deferred/revised answer recorded during the interview. */
export interface InterviewDecision {
  /** Stable identifier (e.g. `D1`, `D2`). */
  readonly id: string
  /** Short topic label shown in UI summaries and PRD tables. */
  readonly topic: string
  /** The exact question asked in this step. */
  readonly question: string
  /** The user's answer, constraint, or deferred note. */
  readonly answer: string
  /** Whether this came from user answer, lesson constraint, or AI suggestion. */
  readonly origin: DecisionOrigin
  /** Current status of the decision. */
  readonly status: DecisionStatus
  /** Requirement identifiers (`R1`, `R2`, ...) derived from this decision. */
  readonly requirementIds: readonly string[]
  /** Verification criterion identifiers (`C1`, `C2`, ...) derived from this decision. */
  readonly criterionIds: readonly string[]
  /** Optional exact UI guidance wording confirmed verbatim by the user. */
  readonly exactGuidanceCopy?: string
  /** Last update epoch milliseconds. */
  readonly updatedAt: number
}

/** One requirement entry extracted from or serialized into `PRD.md`. */
export interface PrdRequirement {
  /** Requirement code such as `R1`. */
  readonly id: string
  /** Concise requirement heading. */
  readonly title: string
  /** Full requirement body text. */
  readonly summary: string
  /** Primary attribution source. */
  readonly origin: DecisionOrigin
  /** Linked verification criterion codes (`C1`, ...). */
  readonly criterionIds: readonly string[]
  /** Linked decision codes (`D1`, ...). */
  readonly decisionIds: readonly string[]
  /** Exact user-confirmed UI guidance copy attached to this requirement, if any. */
  readonly exactGuidanceCopy?: string
  /** True when the requirement extends an earlier approved baseline. */
  readonly preserved?: boolean
}

/** One testable acceptance/completion criterion (`C1`, `C2`, ...). */
export interface PrdCriterion {
  /** Criterion code such as `C1`. */
  readonly id: string
  /** Concrete testable verification condition. */
  readonly text: string
  /** Requirement codes verified by this criterion. */
  readonly requirementIds: readonly string[]
  /** True once verified after implementation. */
  readonly verifiedByUser: boolean
}

/** Immutable snapshot created only when the user explicitly clicks Approve on `PRD.md`. */
export interface PrdApprovalRecord {
  /** Monotonic human-readable approval version (`1` => `v1`, `2` => `v2`). */
  readonly version: number
  /** Workspace-relative target PRD path (e.g. `PRD.md` or `school-bio-atlas-plan/PRD.md`). */
  readonly filePath: string
  /** SHA-256 hex digest of the exact approved Markdown text on disk. */
  readonly sha256: string
  /** Epoch milliseconds when the user approved this version. */
  readonly approvedAt: number
  /** Concise approval note or scope summary. */
  readonly summary: string
  /** Optional tutorial chapter identifier (`interview`, `supabase`, `own`). */
  readonly chapterScope?: string
  /** Parsed requirements captured at approval time. */
  readonly requirements: readonly PrdRequirement[]
  /** Parsed completion criteria captured at approval time. */
  readonly criteria: readonly PrdCriterion[]
  /** Explicitly excluded items from this version. */
  readonly excludedItems: readonly string[]
  /** Existing features required to remain intact. */
  readonly preservedFeatures: readonly string[]
  /** Remaining open/deferred items acknowledged at approval time. */
  readonly openQuestions: readonly string[]
  /** Verbatim confirmed guidance copy strings captured in this approval. */
  readonly confirmedGuidanceCopy: readonly string[]
  /** Full approved Markdown content. */
  readonly markdown: string
}

/** Compact summary metadata of an older approval record kept in history. */
export interface PrdApprovalSummary {
  /** Approval version number. */
  readonly version: number
  /** SHA-256 hex digest of that version. */
  readonly sha256: string
  /** Approval timestamp in epoch milliseconds. */
  readonly approvedAt: number
  /** Approval summary text. */
  readonly summary: string
  /** Requirement count at that version. */
  readonly requirementCount: number
  /** Criterion count at that version. */
  readonly criterionCount: number
}

/** Line diff comparing the latest approved PRD version against the current file on disk. */
export interface PrdDiffSummary {
  /** True when at least one approved baseline exists for comparison. */
  readonly hasApprovedBaseline: boolean
  /** True when current disk content differs from the latest approved SHA-256. */
  readonly changedSinceApproval: boolean
  /** Approved baseline version compared against, or null when unapproved. */
  readonly baseVersion: number | null
  /** Approved baseline SHA-256, or null when unapproved. */
  readonly baseSha256: string | null
  /** Current disk SHA-256, or null when `PRD.md` does not yet exist. */
  readonly currentSha256: string | null
  /** Unified diff string between approved baseline and current disk text. */
  readonly unifiedDiff: string
  /** Added line count. */
  readonly addedLines: number
  /** Removed line count. */
  readonly removedLines: number
}

/** Full state tracked per workspace target + bound session. */
export interface InterviewSessionState {
  /** Session currently bound to this target (or empty string if queried without active session). */
  readonly sessionId: string
  /** Canonical workspace root directory path. */
  readonly workspaceRoot: string
  /** Target PRD path relative to `workspaceRoot`. */
  readonly prdRelativePath: string
  /** Absolute filesystem path to the target PRD file. */
  readonly prdAbsolutePath: string
  /** General vs Tutorial scope. */
  readonly mode: InterviewMode
  /** Optional chapter scope key in tutorial mode (`interview`, `supabase`, `own`). */
  readonly chapterScope?: string
  /** Current workflow phase. */
  readonly phase: InterviewPhase
  /** True while tool guard blocks mutating/exec tools prior to approved implementation. */
  readonly toolLocked: boolean
  /** Count of confirmed/revised Q&A decisions recorded cleanly in this target. */
  readonly questionCount: number
  /** Name/path of an external custom skill with same name if detected (null when unshadowed). */
  readonly shadowedBy: string | null
  /** True when built-in interview skill instructions take precedence over external custom skills. */
  readonly forceBuiltinSkill: boolean
  /** Recorded Q&A decisions with origin & mapping. */
  readonly decisions: readonly InterviewDecision[]
  /** Parsed requirements currently reflected by disk PRD or draft. */
  readonly requirements: readonly PrdRequirement[]
  /** Parsed criteria currently reflected by disk PRD or draft. */
  readonly criteria: readonly PrdCriterion[]
  /** Features that must remain untouched during implementation. */
  readonly preservedFeatures: readonly string[]
  /** Items explicitly excluded from implementation. */
  readonly excludedItems: readonly string[]
  /** Deferred or unresolved questions still open. */
  readonly openQuestions: readonly string[]
  /** Verbatim UI guidance lines captured during Q&A / PRD. */
  readonly confirmedGuidanceCopy: readonly string[]
  /** Latest approved snapshot, or null before first explicit approval. */
  readonly latestApproval: PrdApprovalRecord | null
  /** Summaries of prior approvals preserved across revisions/extensions. */
  readonly history: readonly PrdApprovalSummary[]
  /** Whether the target PRD file currently exists on disk. */
  readonly prdExists: boolean
  /** Current SHA-256 hex digest of the target PRD on disk, or null if absent. */
  readonly prdSha256: string | null
  /** Last modified timestamp of the disk PRD file in epoch ms, or null if absent. */
  readonly prdUpdatedAt: number | null
  /** True if an unrelated PRD file existed on disk before interview created/updated it. */
  readonly preExistingPrdDetected: boolean
  /** True when disk PRD changed externally after the latest approval. */
  readonly externalModified: boolean
  /** Default selected requirement IDs for implementation dispatch. */
  readonly selectedRequirementIds: readonly string[]
  /** Hash of the last implementation payload dispatched, guarding duplicate sends. */
  readonly lastSentHash: string | null
  /** Epoch ms of the most recent implementation dispatch. */
  readonly lastSentAt: number | null
  /** Number of approved implementation requests dispatched in this workspace target. */
  readonly implementationSentCount: number
  /** Last state persistence timestamp in epoch ms. */
  readonly updatedAt: number
}

/** Combined state + disk PRD text + approval diff returned by read/mutation RPCs. */
export interface InterviewReadSnapshot {
  /** Authoritative interview & PRD state after disk reconciliation. */
  readonly state: InterviewSessionState
  /** Current Markdown content of the target PRD file on disk (empty string if absent). */
  readonly prdMarkdown: string
  /** Unified diff against the latest approved version. */
  readonly diff: PrdDiffSummary
}

/** Request to read current interview state and reconcile disk `PRD.md`. */
export interface InterviewStateRequest {
  /** Active conversation session ID, if any. */
  readonly sessionId?: string
  /** Workspace root override (used when session has no cwd yet or switching folders). */
  readonly workspaceRoot?: string
  /** Optional relative PRD path override (`PRD.md` or `school-bio-atlas-plan/PRD.md`). */
  readonly prdRelativePath?: string
  /** General vs tutorial mode hint. */
  readonly mode?: InterviewMode
  /** Tutorial chapter scope hint. */
  readonly chapterScope?: string
}

/** Request to start or resume an interactive interview. */
export interface InterviewStartRequest {
  /** Conversation session ID. */
  readonly sessionId: string
  /** Workspace root path (defaults to session cwd when omitted). */
  readonly workspaceRoot?: string
  /** Target PRD relative path (`PRD.md` in general mode, `school-bio-atlas-plan/PRD.md` in tutorial mode). */
  readonly prdRelativePath?: string
  /** General project vs MoRan World tutorial mode. */
  readonly mode?: InterviewMode
  /** Tutorial chapter scope (`interview`, `supabase`, `own`). */
  readonly chapterScope?: string
  /** Optional initial user goal / topic passed when opening the interview. */
  readonly initialGoal?: string
  /** Optional explicit memo or rule seeds pre-recorded as confirmed/constraint context. */
  readonly forceBuiltinSkill?: boolean
  /** When true and `sessionController` is present, sends an opening turn immediately. */
  readonly startTurn?: boolean
  /** Optional existing target to resume in extend mode (e.g. Ch7 extension). */
  readonly extendApproved?: boolean
}

/** Request to update or defer a decision from the client UI. */
export interface InterviewDecisionRequest {
  /** Active conversation session ID. */
  readonly sessionId?: string
  /** Workspace root path. */
  readonly workspaceRoot?: string
  /** Relative PRD path. */
  readonly prdRelativePath?: string
  /** Mode context. */
  readonly mode?: InterviewMode
  /** Decision ID to update, or omitted to append a new decision. */
  readonly decisionId?: string
  /** Short topic label. */
  readonly topic: string
  /** Prompt question. */
  readonly question: string
  /** Recorded answer text. */
  readonly answer: string
  /** Decision attribution source. */
  readonly origin: DecisionOrigin
  /** Updated status (`confirmed`, `deferred`, or `revised`). */
  readonly status: DecisionStatus
  /** Exact user-confirmed UI wording if applicable. */
  readonly exactGuidanceCopy?: string
}

/** Request to save directly edited Markdown into the target `PRD.md` file. */
export interface InterviewSavePrdRequest {
  /** Active conversation session ID. */
  readonly sessionId?: string
  /** Workspace root path. */
  readonly workspaceRoot?: string
  /** Relative PRD path. */
  readonly prdRelativePath?: string
  /** Mode context. */
  readonly mode?: InterviewMode
  /** Updated full Markdown content to write atomically. */
  readonly markdown: string
}

/** User-initiated approval request with optimistic hash verification. */
export interface InterviewApproveRequest {
  /** Active conversation session ID. */
  readonly sessionId?: string
  /** Workspace root path. */
  readonly workspaceRoot?: string
  /** Relative PRD path. */
  readonly prdRelativePath?: string
  /** Mode context. */
  readonly mode?: InterviewMode
  /** Optional chapter scope recorded on the approval snapshot. */
  readonly chapterScope?: string
  /** SHA-256 hex digest currently viewed by the user; must match disk `PRD.md`. */
  readonly expectedSha256: string
  /** Optional human summary note for this approval version. */
  readonly summary?: string
}

/** Result of explicit version approval. */
export interface InterviewApproveResult {
  /** Updated snapshot after committing approval. */
  readonly snapshot: InterviewReadSnapshot
  /** Newly committed approval record. */
  readonly approval: PrdApprovalRecord
}

/** Request to prepare implementation selection options from an approved PRD. */
export interface InterviewPrepareImplRequest {
  /** Active conversation session ID. */
  readonly sessionId?: string
  /** Workspace root path. */
  readonly workspaceRoot?: string
  /** Relative PRD path. */
  readonly prdRelativePath?: string
  /** Mode context. */
  readonly mode?: InterviewMode
}

/** Selectable scope & baseline prepared from disk-verified approved `PRD.md`. */
export interface InterviewPrepareImplResult {
  /** Current reconciled snapshot. */
  readonly snapshot: InterviewReadSnapshot
  /** True when disk PRD exists, has an approval record, and matches its SHA-256 cleanly. */
  readonly readyToSend: boolean
  /** Reason blocking readiness (`unapproved` | `external-modified` | `missing-file`), or null when ready. */
  readonly blockedReason: 'unapproved' | 'external-modified' | 'missing-file' | null
  /** Selectable requirement entries from the approved PRD. */
  readonly requirements: readonly PrdRequirement[]
  /** Features that will be explicitly preserved. */
  readonly preservedFeatures: readonly string[]
  /** Items that will be explicitly excluded. */
  readonly excludedItems: readonly string[]
  /** Criteria linked to the approved PRD. */
  readonly criteria: readonly PrdCriterion[]
  /** Confirmed exact guidance copy lines extracted from disk PRD. */
  readonly confirmedGuidanceCopy: readonly string[]
}

/** Request to unlock & send the chosen approved requirements into actual implementation. */
export interface InterviewSendImplRequest {
  /** Active conversation session ID. */
  readonly sessionId: string
  /** Workspace root path. */
  readonly workspaceRoot?: string
  /** Relative PRD path. */
  readonly prdRelativePath?: string
  /** Mode context. */
  readonly mode?: InterviewMode
  /** Selected requirement IDs (`R1`, `R2`, ...) to implement now. Defaults to all if empty/omitted. */
  readonly selectedRequirementIds?: readonly string[]
  /** Additional user exclusions selected in the scope picker. */
  readonly extraExcludedItems?: readonly string[]
  /** Optional extra note added when sending implementation. */
  readonly note?: string
  /** Client-generated request deduplication ID. */
  readonly clientRequestId?: string
  /** When false, constructs prompt & unlocks tools without invoking `sessionController.prompt`. */
  readonly dispatchPrompt?: boolean
}

/** Result of sending an approved implementation request. */
export interface InterviewSendImplResult {
  /** Reconciled snapshot now in `implementing` phase with editing tools unlocked. */
  readonly snapshot: InterviewReadSnapshot
  /** Complete formatted implementation prompt carrying full requirements, exclusions, and criteria. */
  readonly promptText: string
  /** True when Host dispatched the prompt into `sessionController`, false when caller handles dispatch. */
  readonly dispatched: boolean
  /** True if the request matched an already-dispatched identical clientRequestId. */
  readonly deduplicated: boolean
}

/** Request to end the design workflow cleanly after approval without sending implementation. */
export interface InterviewFinishRequest {
  /** Active conversation session ID. */
  readonly sessionId?: string
  /** Workspace root path. */
  readonly workspaceRoot?: string
  /** Relative PRD path. */
  readonly prdRelativePath?: string
  /** Mode context. */
  readonly mode?: InterviewMode
}

/** Request to mark one or more PRD criteria as verified or update phase to `done`/`verifying`. */
export interface InterviewVerifyRequest {
  /** Active conversation session ID. */
  readonly sessionId?: string
  /** Workspace root path. */
  readonly workspaceRoot?: string
  /** Relative PRD path. */
  readonly prdRelativePath?: string
  /** Mode context. */
  readonly mode?: InterviewMode
  /** Criterion IDs confirmed working in verification. */
  readonly verifiedCriterionIds: readonly string[]
}

/** Request to reset or detach a session's interview target. */
export interface InterviewResetRequest {
  /** Active conversation session ID. */
  readonly sessionId?: string
  /** Workspace root path. */
  readonly workspaceRoot?: string
  /** Relative PRD path. */
  readonly prdRelativePath?: string
  /** Mode context. */
  readonly mode?: InterviewMode
  /** When true, also removes stored interview state metadata (never deletes `PRD.md` on disk). */
  readonly clearState?: boolean
}

/** Structural interface implemented by the Interview Host Remote service. */
export interface InterviewRemoteApi {
  getState(req: InterviewStateRequest): Promise<InterviewReadSnapshot>
  start(req: InterviewStartRequest): Promise<InterviewReadSnapshot>
  recordDecision(req: InterviewDecisionRequest): Promise<InterviewReadSnapshot>
  savePrd(req: InterviewSavePrdRequest): Promise<InterviewReadSnapshot>
  approve(req: InterviewApproveRequest): Promise<InterviewApproveResult>
  prepareImplementation(req: InterviewPrepareImplRequest): Promise<InterviewPrepareImplResult>
  sendImplementation(req: InterviewSendImplRequest): Promise<InterviewSendImplResult>
  finishDesignOnly(req: InterviewFinishRequest): Promise<InterviewReadSnapshot>
  markVerified(req: InterviewVerifyRequest): Promise<InterviewReadSnapshot>
  reset(req: InterviewResetRequest): Promise<InterviewReadSnapshot>
}
