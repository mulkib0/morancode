/**
 * Durable interview state store and safe workspace path containment for `PRD.md`.
 * Keeps metadata under `dshHomePath('interview')` (or `stateRoot` override) so `school-bio-atlas/`
 * and workspace repositories are never polluted with internal plugin JSON files.
 * @module @morancode/interview/storage
 */

import { randomUUID } from 'node:crypto'
import { existsSync, lstatSync, mkdirSync, readFileSync, realpathSync, renameSync, statSync, unlinkSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, dirname, isAbsolute, join, relative, resolve } from 'node:path'
import { computePrdDiff, parsePrdMarkdown, sha256Hex } from './prd.ts'
import type {
  InterviewDecision,
  InterviewMode,
  InterviewPhase,
  InterviewReadSnapshot,
  InterviewSessionState,
  PrdApprovalRecord,
  PrdApprovalSummary,
  PrdDiffSummary,
} from './types.ts'

/** Canonical target specification after safe path validation. */
export interface ResolvedPrdTarget {
  /** Normalized workspace root path. */
  readonly workspaceRoot: string
  /** Target path relative to `workspaceRoot` using POSIX `/` separators. */
  readonly prdRelativePath: string
  /** Absolute filesystem path to the target PRD file. */
  readonly prdAbsolutePath: string
  /** Unique deterministic key identifying this `(workspaceRoot, prdRelativePath)` target. */
  readonly targetKey: string
}

/** Internal record persisted per `(workspaceRoot, prdRelativePath)`. */
export interface StoredTargetRecord {
  /** Target key hash. */
  readonly targetKey: string
  /** Last active session bound to this target. */
  readonly sessionId: string
  /** Workspace root path. */
  readonly workspaceRoot: string
  /** Relative PRD path. */
  readonly prdRelativePath: string
  /** Absolute filesystem path to the target PRD file. */
  readonly prdAbsolutePath: string
  /** Operating mode. */
  readonly mode: InterviewMode
  /** Tutorial chapter scope, if any. */
  readonly chapterScope?: string
  /** Current workflow phase. */
  readonly phase: InterviewPhase
  /** Shadowing external skill hint if detected. */
  readonly shadowedBy: string | null
  /** Prefer built-in skill instructions when shadowed. */
  readonly forceBuiltinSkill: boolean
  /** Recorded Q&A decisions. */
  readonly decisions: readonly InterviewDecision[]
  /** Latest explicit human approval record, or null. */
  readonly latestApproval: PrdApprovalRecord | null
  /** Historical approval versions in chronological order. */
  readonly history: readonly PrdApprovalRecord[]
  /** True if interview tools created the PRD on disk initially. */
  readonly prdCreatedByInterview: boolean
  /** True if an unrelated file already existed at `prdAbsolutePath` prior to first write. */
  readonly preExistingPrdDetected: boolean
  /** Backup path taken when overwriting an existing non-interview PRD, if any. */
  readonly backupFilePath?: string
  /** Selected requirements for the next implementation request. */
  readonly selectedRequirementIds: readonly string[]
  /** Last dispatched request deduplication key. */
  readonly lastClientRequestId: string | null
  /** SHA-256 of last dispatched implementation prompt. */
  readonly lastSentHash: string | null
  /** Last dispatched prompt epoch milliseconds. */
  readonly lastSentAt: number | null
  /** Criterion IDs verified by the user after implementation. */
  readonly verifiedCriterionIds?: readonly string[]
  /** Total implementation dispatches executed from this target. */
  readonly implementationSentCount: number
  /** Last updated epoch milliseconds. */
  readonly updatedAt: number
}

interface StoreFile {
  readonly version: 1
  readonly targets: Record<string, StoredTargetRecord>
  readonly sessionToTarget: Record<string, string>
}

const DESIGN_LOCKED_PHASES = new Set<InterviewPhase>([
  'interviewing',
  'drafting',
  'review',
  'stale',
  'approved',
  'preparing',
])

/**
 * Determine whether mutating workspace tools must stay locked for a given interview phase.
 * @param phase - current workflow phase.
 * @returns true while inside design / review / approval before implementation starts.
 */
export function isPhaseDesignLocked(phase: InterviewPhase): boolean {
  return DESIGN_LOCKED_PHASES.has(phase)
}

/**
 * Resolve symlinked OS ancestors (e.g. `/tmp` -> `/private/tmp` on macOS) cleanly even when
 * leaf subdirectories do not yet exist on disk.
 * @param rawPath - workspace path string.
 * @returns canonical resolved path.
 */
export function canonicalizeWorkspacePath(rawPath: string): string {
  const abs = resolve(rawPath || process.cwd())
  try {
    return realpathSync(abs)
  } catch {
    const parent = dirname(abs)
    if (parent === abs) return abs
    return join(canonicalizeWorkspacePath(parent), basename(abs))
  }
}

function defaultInterviewStateRoot(): string {
  const configured = process.env.DSH_HOME?.trim()
  const base = configured && configured !== '' ? resolve(configured) : join(homedir(), '.dsh')
  return join(base, 'interview')
}

/**
 * Verify that `prdAbsolutePath` stays strictly inside canonical `workspaceRoot` without
 * traversing or targeting any symbolic link.
 * @param workspaceRoot - canonical workspace root path.
 * @param prdAbsolutePath - candidate PRD file path.
 */
export function assertSafePrdPath(workspaceRoot: string, prdAbsolutePath: string): void {
  const canonicalRoot = canonicalizeWorkspacePath(workspaceRoot)
  const rel = relative(canonicalRoot, prdAbsolutePath).replaceAll('\\', '/')
  if (rel === '' || rel === '..' || rel.startsWith('../') || isAbsolute(rel)) {
    throw new Error(`PRD path escapes workspaceRoot: "${rel}"`)
  }
  const segments = rel.split('/').filter(Boolean)
  let cursor = canonicalRoot
  for (const seg of segments) {
    cursor = join(cursor, seg)
    if (!existsSync(cursor)) break
    const info = lstatSync(cursor)
    if (info.isSymbolicLink()) {
      throw new Error(`PRD path cannot traverse or target a symbolic link: "${rel}"`)
    }
  }
  const canonicalTarget = canonicalizeWorkspacePath(prdAbsolutePath)
  const canonicalRel = relative(canonicalRoot, canonicalTarget).replaceAll('\\', '/')
  if (canonicalRel === '' || canonicalRel === '..' || canonicalRel.startsWith('../') || isAbsolute(canonicalRel)) {
    throw new Error(`PRD path escapes workspaceRoot: "${rel}"`)
  }
}

/**
 * Compute target coordinates ensuring:
 * 1) Target remains strictly within `workspaceRoot` (rejects `..`, `.git`, non-`.md`, or outside paths).
 * 2) In `tutorial` mode, lifts `school-bio-atlas/` cwd to its parent root and puts plans in `school-bio-atlas-plan/PRD.md`,
 *    never placing `PRD.md` inside `school-bio-atlas/`.
 * @param rawWorkspaceRoot - session or workspace root directory.
 * @param requestedRelPath - optional custom relative path (defaults to `PRD.md` or `school-bio-atlas-plan/PRD.md`).
 * @param mode - `general` or `tutorial`.
 * @returns resolved {@link ResolvedPrdTarget}.
 */
export function resolvePrdTarget(
  rawWorkspaceRoot: string,
  requestedRelPath: string | undefined,
  mode: InterviewMode,
): ResolvedPrdTarget {
  const initialRoot = canonicalizeWorkspacePath(rawWorkspaceRoot)
  const effectiveRoot = mode === 'tutorial' && basename(initialRoot).toLowerCase() === 'school-bio-atlas'
    ? dirname(initialRoot)
    : initialRoot

  const defaultRel = mode === 'tutorial' ? 'school-bio-atlas-plan/PRD.md' : 'PRD.md'
  const candidateRel = (requestedRelPath ?? defaultRel).replaceAll('\\', '/').trim() || defaultRel
  if (isAbsolute(candidateRel)) {
    throw new Error(`PRD path must be relative to workspaceRoot: "${candidateRel}"`)
  }
  const abs = resolve(effectiveRoot, candidateRel)
  const rel = relative(effectiveRoot, abs).replaceAll('\\', '/')
  if (rel === '' || rel === '..' || rel.startsWith('../') || isAbsolute(rel)) {
    throw new Error(`PRD path escapes workspaceRoot: "${candidateRel}"`)
  }
  const segments = rel.split('/')
  if (segments.some(seg => seg.toLowerCase() === '.git')) {
    throw new Error(`PRD path cannot reside inside .git: "${rel}"`)
  }
  if (!rel.toLowerCase().endsWith('.md')) {
    throw new Error(`PRD path must end with .md: "${rel}"`)
  }
  const lowerRel = rel.toLowerCase()
  if (lowerRel === 'school-bio-atlas' || lowerRel.startsWith('school-bio-atlas/')) {
    throw new Error('PRD.md must never be placed inside school-bio-atlas/; use school-bio-atlas-plan/PRD.md')
  }
  const targetKey = sha256Hex(`${effectiveRoot}::${rel}`)
  return {
    workspaceRoot: effectiveRoot,
    prdRelativePath: rel,
    prdAbsolutePath: abs,
    targetKey,
  }
}

/**
 * Durable storage manager for `@morancode/interview`.
 */
export class InterviewStore {
  private readonly storeRoot: string
  private readonly storeFilePath: string
  private readonly backupsDir: string
  private data: StoreFile

  /**
   * Create an interview store rooted at `stateRoot` (defaults to `dshHomePath('interview')`).
   * @param stateRoot - optional explicit directory override (used in tests and isolated sessions).
   */
  constructor(stateRoot?: string) {
    this.storeRoot = stateRoot ? resolve(stateRoot) : defaultInterviewStateRoot()
    this.storeFilePath = join(this.storeRoot, 'state.json')
    this.backupsDir = join(this.storeRoot, 'backups')
    this.data = this.loadFromDisk()
  }

  private loadFromDisk(): StoreFile {
    try {
      if (!existsSync(this.storeFilePath)) {
        return { version: 1, targets: {}, sessionToTarget: {} }
      }
      const parsed = JSON.parse(readFileSync(this.storeFilePath, 'utf8')) as Partial<StoreFile>
      if (parsed.version === 1 && parsed.targets && typeof parsed.targets === 'object') {
        return {
          version: 1,
          targets: { ...parsed.targets },
          sessionToTarget: parsed.sessionToTarget ? { ...parsed.sessionToTarget } : {},
        }
      }
    } catch {
      // Corrupt state falls back cleanly rather than blocking session startup.
    }
    return { version: 1, targets: {}, sessionToTarget: {} }
  }

  private persist(): void {
    mkdirSync(this.storeRoot, { recursive: true })
    const temp = `${this.storeFilePath}.${String(process.pid)}.${randomUUID()}.tmp`
    try {
      writeFileSync(temp, `${JSON.stringify(this.data, null, 2)}\n`, 'utf8')
      renameSync(temp, this.storeFilePath)
    } catch (error) {
      try {
        unlinkSync(temp)
      } catch {
        // Ignore cleanup failure.
      }
      throw error
    }
  }

  /**
   * Look up which `(workspaceRoot, prdRelativePath)` target a session was last bound to.
   * @param sessionId - conversation session ID.
   * @returns stored record if found, else undefined.
   */
  getBySession(sessionId: string): StoredTargetRecord | undefined {
    const key = this.data.sessionToTarget[sessionId]
    return key ? this.data.targets[key] : undefined
  }

  /**
   * Look up stored record by target key.
   * @param targetKey - deterministic key returned by {@link resolvePrdTarget}.
   * @returns stored record if found.
   */
  getByKey(targetKey: string): StoredTargetRecord | undefined {
    return this.data.targets[targetKey]
  }

  /**
   * Bind a session ID to a target key, preserving any earlier target record intact on disk.
   * @param sessionId - conversation session ID.
   * @param target - resolved workspace target.
   * @param mode - operating mode.
   * @param chapterScope - optional chapter scope.
   * @returns existing or newly initialized stored record.
   */
  ensureTarget(
    sessionId: string,
    target: ResolvedPrdTarget,
    mode: InterviewMode,
    chapterScope?: string,
  ): StoredTargetRecord {
    const existing = this.data.targets[target.targetKey]
    const now = Date.now()
    if (existing !== undefined) {
      const prevScope = existing.chapterScope !== undefined
        ? { chapterScope: existing.chapterScope }
        : {}
      const next: StoredTargetRecord = {
        ...existing,
        prdAbsolutePath: existing.prdAbsolutePath || target.prdAbsolutePath,
        sessionId: sessionId || existing.sessionId,
        mode,
        ...(chapterScope !== undefined ? { chapterScope } : prevScope),
        updatedAt: now,
      }
      this.data.targets[target.targetKey] = next
      if (sessionId) this.data.sessionToTarget[sessionId] = target.targetKey
      this.persist()
      return next
    }

    const fresh: StoredTargetRecord = {
      ...this.emptyTarget(sessionId, target, mode, chapterScope),
      preExistingPrdDetected: existsSync(target.prdAbsolutePath),
      updatedAt: now,
    }
    this.data.targets[target.targetKey] = fresh
    if (sessionId) this.data.sessionToTarget[sessionId] = target.targetKey
    this.persist()
    return fresh
  }

  private emptyTarget(sessionId: string, target: ResolvedPrdTarget, mode: InterviewMode, chapterScope?: string): StoredTargetRecord {
    return {
      targetKey: target.targetKey,
      sessionId,
      workspaceRoot: target.workspaceRoot,
      prdRelativePath: target.prdRelativePath,
      prdAbsolutePath: target.prdAbsolutePath,
      mode,
      ...(chapterScope !== undefined ? { chapterScope } : {}),
      phase: 'idle',
      shadowedBy: null,
      forceBuiltinSkill: true,
      decisions: [],
      latestApproval: null,
      history: [],
      prdCreatedByInterview: false,
      preExistingPrdDetected: false,
      selectedRequirementIds: [],
      lastClientRequestId: null,
      lastSentHash: null,
      lastSentAt: null,
      implementationSentCount: 0,
      updatedAt: 0,
    }
  }

  /**
   * Read an existing target record or synthesize an in-memory idle record WITHOUT mutating
   * `sessionToTarget`, `updatedAt`, or `state.json` on disk.
   * When an existing target is actively owned by a different session, returns an unbound idle
   * view for `sessionId` so unrelated conversations never hijack each other's design locks.
   * @param sessionId - querying conversation session ID.
   * @param target - resolved workspace target.
   * @param mode - operating mode.
   * @param chapterScope - optional chapter scope.
   * @returns stored record (if owned/unowned) or synthesized idle record, plus whether it is persisted.
   */
  readTarget(
    sessionId: string,
    target: ResolvedPrdTarget,
    mode: InterviewMode,
    chapterScope?: string,
  ): { readonly record: StoredTargetRecord; readonly persisted: boolean } {
    const existing = this.data.targets[target.targetKey]
    if (existing !== undefined) {
      const ownedByAnotherActiveSession = Boolean(
        sessionId
        && existing.sessionId
        && existing.sessionId !== sessionId
        && isPhaseDesignLocked(existing.phase),
      )
      if (!ownedByAnotherActiveSession) {
        return { record: existing, persisted: true }
      }
    }
    const fresh: StoredTargetRecord = {
      ...this.emptyTarget(sessionId, target, mode, chapterScope),
      preExistingPrdDetected: existsSync(target.prdAbsolutePath),
    }
    return { record: fresh, persisted: false }
  }

  /**
   * Observe a composer without joining another session's workspace interview.
   * @param sessionId - Conversation being displayed.
   * @param target - Resolved workspace document.
   * @param mode - Workflow mode to use for an unbound conversation.
   * @returns A bound snapshot, or an ephemeral idle snapshot without reading the document.
   */
  observeSession(sessionId: string, target: ResolvedPrdTarget, mode: InterviewMode): InterviewReadSnapshot {
    const bound = this.getBySession(sessionId)
    if (bound?.targetKey === target.targetKey) {
      return this.reconcileWithDisk({ ...bound, sessionId }, { persistTransition: false })
    }
    return this.projectSnapshot(this.emptyTarget(sessionId, target, mode), false, false)
  }

  /**
   * Persist an updated target record and optionally rebind a session ID.
   * @param record - updated record.
   * @returns committed record.
   */
  saveTarget(record: StoredTargetRecord): StoredTargetRecord {
    const next: StoredTargetRecord = { ...record, updatedAt: Date.now() }
    this.data.targets[next.targetKey] = next
    if (next.sessionId) this.data.sessionToTarget[next.sessionId] = next.targetKey
    this.persist()
    return next
  }

  /**
   * Back up pre-existing disk `PRD.md` content once before first interview overwrite.
   * @param record - current target record.
   * @param existingDiskContent - original UTF-8 text on disk.
   * @returns updated record recording the backup file path.
   */
  backupPreExistingPrd(record: StoredTargetRecord, existingDiskContent: string): StoredTargetRecord {
    if (record.backupFilePath && existsSync(record.backupFilePath)) {
      return record
    }
    mkdirSync(this.backupsDir, { recursive: true })
    const backupFilePath = join(this.backupsDir, `${record.targetKey.slice(0, 16)}-${String(Date.now())}.PRD.bak.md`)
    writeFileSync(backupFilePath, existingDiskContent, 'utf8')
    return this.saveTarget({
      ...record,
      preExistingPrdDetected: true,
      backupFilePath,
    })
  }

  /**
   * Unbind a session or reset target state cleanly (never deletes `PRD.md` on disk).
   * @param sessionId - optional session to unbind.
   * @param targetKey - optional target key to reset.
   * @param clearState - true resets state to `idle` while keeping `PRD.md` untouched on disk.
   */
  reset(sessionId?: string, targetKey?: string, clearState = false): void {
    if (sessionId) {
      Reflect.deleteProperty(this.data.sessionToTarget, sessionId)
    }
    if (targetKey && clearState) {
      for (const [id, key] of Object.entries(this.data.sessionToTarget)) {
        if (key === targetKey) Reflect.deleteProperty(this.data.sessionToTarget, id)
      }
      Reflect.deleteProperty(this.data.targets, targetKey)
    } else if (targetKey && this.data.targets[targetKey]) {
      const prev = this.data.targets[targetKey]
      const remaining = Object.keys(this.data.sessionToTarget).find(id => this.data.sessionToTarget[id] === targetKey)
      this.data.targets[targetKey] = {
        ...prev,
        sessionId: remaining ?? '',
        phase: remaining ? prev.phase : prev.latestApproval ? 'done' : 'idle',
        updatedAt: Date.now(),
      }
    }
    this.persist()
  }

  /**
   * Reconcile a stored target record with the live `PRD.md` file on disk,
   * automatically detecting external modifications made outside Interview after approval.
   * @param record - stored target record.
   * @param options - reconciliation options (set `persistTransition: false` for strictly read-only reads).
   * @returns reconciled state, raw disk Markdown, and line diff summary.
   */
  reconcileWithDisk(
    record: StoredTargetRecord,
    options: { readonly persistTransition?: boolean } = {},
  ): {
    record: StoredTargetRecord
    state: InterviewSessionState
    prdMarkdown: string
    diff: PrdDiffSummary
  } {
    const persistTransition = options.persistTransition !== false
    return this.projectSnapshot(record, existsSync(record.prdAbsolutePath), persistTransition)
  }

  private projectSnapshot(record: StoredTargetRecord, prdExists: boolean, persistTransition = true) {
    let working = record
    let prdMarkdown = ''
    let prdSha256: string | null = null
    let prdUpdatedAt: number | null = null

    if (prdExists) {
      assertSafePrdPath(working.workspaceRoot, working.prdAbsolutePath)
      prdMarkdown = readFileSync(working.prdAbsolutePath, 'utf8')
      prdSha256 = sha256Hex(prdMarkdown)
      try {
        prdUpdatedAt = statSync(working.prdAbsolutePath).mtimeMs
      } catch {
        // Ignore stat error if file disappears concurrently.
      }
    }

    const emptyParsed = {
      title: '설계서 (PRD)',
      decisions: [],
      requirements: [],
      criteria: [],
      preservedFeatures: [],
      excludedItems: [],
      openQuestions: working.decisions.filter(d => d.status === 'deferred').map(d => `${d.topic}: ${d.answer}`),
      confirmedGuidanceCopy: working.decisions.flatMap(d => d.exactGuidanceCopy ? [d.exactGuidanceCopy] : []),
    }
    const parsed = prdExists
      ? parsePrdMarkdown(prdMarkdown, working.decisions)
      : emptyParsed

    let externalModified = false
    let phase = working.phase
    if (working.latestApproval !== null) {
      if (!prdExists || prdSha256 !== working.latestApproval.sha256) {
        externalModified = true
        if (phase === 'approved' || phase === 'preparing' || phase === 'done' || phase === 'verifying' || phase === 'implementing') {
          phase = 'stale'
          working = persistTransition ? this.saveTarget({ ...working, phase }) : { ...working, phase }
        }
      } else if (phase === 'stale') {
        // Disk reverted cleanly to exact approved hash.
        phase = 'approved'
        working = persistTransition ? this.saveTarget({ ...working, phase }) : { ...working, phase }
      }
    }

    const diff = computePrdDiff(
      working.latestApproval?.markdown ?? null,
      prdMarkdown,
      working.latestApproval?.version ?? null,
      working.prdRelativePath,
    )

    const effectiveDecisions = working.decisions.length > 0 ? working.decisions : parsed.decisions
    const confirmedDecisions = effectiveDecisions.filter(d => d.status === 'confirmed' || d.status === 'revised')
    const historySummaries: readonly PrdApprovalSummary[] = working.history.map(item => ({
      version: item.version,
      sha256: item.sha256,
      approvedAt: item.approvedAt,
      summary: item.summary,
      requirementCount: item.requirements.length,
      criterionCount: item.criteria.length,
    }))

    const selectedRequirementIds = working.selectedRequirementIds.length > 0
      ? working.selectedRequirementIds
      : parsed.requirements.map(req => req.id)

    const verifiedSet = new Set(working.verifiedCriterionIds ?? [])
    const mergedCriteria = parsed.criteria.map(item => ({
      ...item,
      verifiedByUser: item.verifiedByUser || verifiedSet.has(item.id),
    }))

    const state: InterviewSessionState = {
      sessionId: working.sessionId,
      workspaceRoot: working.workspaceRoot,
      prdRelativePath: working.prdRelativePath,
      prdAbsolutePath: working.prdAbsolutePath,
      mode: working.mode,
      ...(working.chapterScope !== undefined ? { chapterScope: working.chapterScope } : {}),
      phase,
      toolLocked: isPhaseDesignLocked(phase),
      questionCount: confirmedDecisions.length,
      shadowedBy: working.shadowedBy,
      forceBuiltinSkill: working.forceBuiltinSkill,
      decisions: effectiveDecisions,
      requirements: parsed.requirements,
      criteria: mergedCriteria,
      preservedFeatures: parsed.preservedFeatures,
      excludedItems: parsed.excludedItems,
      openQuestions: parsed.openQuestions,
      confirmedGuidanceCopy: parsed.confirmedGuidanceCopy,
      latestApproval: working.latestApproval,
      history: historySummaries,
      prdExists,
      prdSha256,
      prdUpdatedAt,
      preExistingPrdDetected: working.preExistingPrdDetected,
      externalModified,
      selectedRequirementIds,
      lastSentHash: working.lastSentHash,
      lastSentAt: working.lastSentAt,
      implementationSentCount: working.implementationSentCount,
      updatedAt: working.updatedAt,
    }

    return { record: working, state, prdMarkdown, diff }
  }
}
