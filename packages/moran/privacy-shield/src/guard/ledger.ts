/**
 * HMAC-SHA256 inspection approval ledger and single-use `PendingReview` ledger.
 * Persists only keyed digests on disk (never raw text, student names, or secrets).
 * @module @morancode/privacy-shield/guard/ledger
 */

import { createHash, createHmac, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { PrivacyShieldError } from '../errors.ts'
import type {
  PrivacyPendingReviewSummary,
  PrivacyReviewDecision,
  PrivacySegment,
  PrivacySettings,
  PrivacyWireFinding,
} from '../types.ts'

/** High-risk entity categories that may never be sent raw even in standard mode. */
export const HIGH_RISK_RAW_BLOCK_TYPES: ReadonlySet<string> = new Set([
  'SECRET',
  'RRN',
  'ACCOUNT',
  'CONFIDENTIAL',
])

/** Default TTL for a pending interactive review (2 minutes). */
export const DEFAULT_REVIEW_TTL_MS = 120_000

const MAX_LEDGER_ENTRIES = 4_096

/**
 * Load or generate the Host-local 32-byte HMAC secret stored at `<stateRoot>/ledger-key.hex` (`0o600`).
 * @param stateRoot - privacy-shield state directory.
 * @returns raw 32-byte HMAC key.
 */
export function loadOrCreateLedgerKey(stateRoot: string): Buffer {
  const keyPath = join(stateRoot, 'ledger-key.hex')
  try {
    if (existsSync(keyPath)) {
      const hex = readFileSync(keyPath, 'utf8').trim()
      if (/^[0-9a-f]{64}$/iu.test(hex)) {
        return Buffer.from(hex, 'hex')
      }
    }
  } catch {
    // Regenerate a fresh key when the existing file cannot be read.
  }
  const key = randomBytes(32)
  try {
    mkdirSync(dirname(keyPath), { recursive: true })
    const tempPath = `${keyPath}.tmp`
    writeFileSync(tempPath, `${key.toString('hex')}\n`, { encoding: 'utf8', mode: 0o600 })
    renameSync(tempPath, keyPath)
  } catch {
    // Fall back to process-local key when the state directory is read-only.
  }
  return key
}

/**
 * Compute a domain-separated HMAC-SHA256 hex digest.
 * @param key - Host-local secret key.
 * @param domain - fixed namespace separating digest purposes.
 * @param payload - canonical text payload.
 * @returns 64-character lowercase hex digest.
 */
export function hmacDigest(key: Buffer, domain: string, payload: string): string {
  return createHmac('sha256', key)
    .update(domain)
    .update('\0')
    .update(payload)
    .digest('hex')
}

/**
 * Constant-time equality check for two hex digests.
 * @param a - expected digest.
 * @param b - candidate digest.
 * @returns whether both digests match identically.
 */
export function digestsEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false
  return timingSafeEqual(Buffer.from(a, 'utf8'), Buffer.from(b, 'utf8'))
}

/**
 * Compute a policy digest binding inspection approvals to active protection settings and spec hash.
 * @param settings - active privacy settings.
 * @param specBundleSha256 - sidecar spec bundle hash.
 * @returns deterministic policy fingerprint.
 */
export function computePolicyDigest(settings: PrivacySettings, specBundleSha256: string): string {
  return `${specBundleSha256}:${settings.enabled ? '1' : '0'}:${settings.preset}:${settings.allowRawSendLowRisk ? '1' : '0'}`
}

/**
 * Determine whether findings include any high-risk category that blocks raw send in all modes.
 * @param findingsSummary - entity count summary from engine.
 * @param findings - optional wire findings list.
 * @returns true when raw transmission must remain blocked.
 */
export function containsHighRiskCategory(
  findingsSummary: Readonly<Record<string, number>>,
  findings?: readonly PrivacyWireFinding[],
): boolean {
  for (const [entityType, count] of Object.entries(findingsSummary)) {
    if (count > 0 && HIGH_RISK_RAW_BLOCK_TYPES.has(entityType)) return true
  }
  if (findings !== undefined) {
    for (const finding of findings) {
      if (HIGH_RISK_RAW_BLOCK_TYPES.has(finding.entity_type)) return true
    }
  }
  return false
}

interface PersistedLedgerData {
  readonly sanitized: readonly string[]
  readonly approvedRaw: readonly string[]
  readonly approvedRawRequests?: readonly string[]
  readonly approvedAttachments: readonly string[]
}

function addBounded(set: Set<string>, entry: string): void {
  if (set.has(entry)) {
    set.delete(entry)
  }
  set.add(entry)
  while (set.size > MAX_LEDGER_ENTRIES) {
    const oldest = set.values().next()
    if (oldest.done) break
    set.delete(oldest.value)
  }
}

/**
 * Bounded LRU ledger tracking HMAC fingerprints of sanitized text, approved raw low-risk text,
 * and approved attachment digests so `llm/stream` and `dispatchGuard` can skip redundant scans.
 */
export class InspectionLedger {
  private readonly key: Buffer
  private readonly filePath: string | undefined
  private readonly sanitized = new Set<string>()
  private readonly approvedRaw = new Set<string>()
  private readonly approvedRawRequests = new Set<string>()
  private readonly approvedAttachments = new Set<string>()

  /**
   * @param key - Host-local HMAC secret key.
   * @param filePath - optional disk path storing digests only (never raw text).
   */
  constructor(key: Buffer, filePath?: string) {
    this.key = key
    this.filePath = filePath
    this.load()
  }

  /** Key used for domain-separated HMAC computations. */
  get secretKey(): Buffer {
    return this.key
  }

  private entryDigest(domain: string, sessionId: string, policyDigest: string, payload: string): string {
    return hmacDigest(this.key, domain, `${sessionId}\0${policyDigest}\0${payload}`)
  }

  /**
   * Record text confirmed safe or already sanitized by `moran-privacy-engine`.
   * @param sessionId - owning session identifier.
   * @param policyDigest - active policy digest binding this approval.
   * @param text - sanitized text whose HMAC fingerprint is stored.
   */
  recordSanitized(sessionId: string, policyDigest: string, text: string): void {
    addBounded(this.sanitized, this.entryDigest('sanitized', sessionId, policyDigest, text))
    this.persist()
  }

  /**
   * Return whether `text` is already recorded as sanitized for this session and policy.
   * @param sessionId - owning session identifier.
   * @param policyDigest - active policy digest.
   * @param text - candidate text to look up.
   * @returns true when the fingerprint exists in the sanitized ledger.
   */
  isSanitized(sessionId: string, policyDigest: string, text: string): boolean {
    return this.sanitized.has(this.entryDigest('sanitized', sessionId, policyDigest, text))
  }

  /**
   * Record text explicitly approved for one-time low-risk raw transmission.
   * When `scopeId` (`requestId` or `messageId`) is provided, the approval is bound
   * strictly to that scope so neither subsequent prompts nor unrelated outbound messages
   * can reuse it.
   * @param sessionId - owning session identifier.
   * @param policyDigest - active policy digest.
   * @param text - approved low-risk raw text whose HMAC fingerprint is stored.
   * @param scopeId - prompt request or message identifier binding single-message reuse checks.
   */
  recordApprovedRaw(sessionId: string, policyDigest: string, text: string, scopeId?: string): void {
    if (scopeId !== undefined) {
      addBounded(this.approvedRawRequests, this.entryDigest('raw-req', sessionId, policyDigest, `${scopeId}\0${text}`))
    } else {
      addBounded(this.approvedRaw, this.entryDigest('raw', sessionId, policyDigest, text))
    }
    this.persist()
  }

  /**
   * Return whether `text` has an active low-risk raw transmission approval bound to one exact request or message.
   * @param sessionId - owning session identifier.
   * @param policyDigest - active policy digest.
   * @param text - candidate raw text to look up.
   * @param scopeId - exact prompt request or message identifier.
   * @returns true only when raw approval was granted for this exact scope.
   */
  isApprovedRawForRequest(sessionId: string, policyDigest: string, text: string, scopeId: string): boolean {
    return this.approvedRawRequests.has(this.entryDigest('raw-req', sessionId, policyDigest, `${scopeId}\0${text}`))
  }

  /**
   * Return whether `text` has an active low-risk raw transmission approval matching any candidate scope identifier.
   * @param sessionId - owning session identifier.
   * @param policyDigest - active policy digest.
   * @param text - candidate raw text to look up.
   * @param scopeIds - candidate request/message identifiers attached to the outbound message.
   * @returns true only when at least one scope matches a recorded approval.
   */
  isApprovedRawForAnyScope(
    sessionId: string,
    policyDigest: string,
    text: string,
    scopeIds?: readonly string[],
  ): boolean {
    if (scopeIds === undefined || scopeIds.length === 0) return false
    return scopeIds.some(scopeId => this.isApprovedRawForRequest(sessionId, policyDigest, text, scopeId))
  }

  /**
   * Return whether `text` has an active low-risk raw transmission approval.
   * @param sessionId - owning session identifier.
   * @param policyDigest - active policy digest.
   * @param text - candidate raw text to look up.
   * @returns true when raw approval exists for this session and policy.
   */
  isApprovedRaw(sessionId: string, policyDigest: string, text: string): boolean {
    return this.approvedRaw.has(this.entryDigest('raw', sessionId, policyDigest, text))
  }

  /**
   * Record an attachment bundle digest admitted with user content.
   * @param sessionId - owning session identifier.
   * @param policyDigest - active policy digest.
   * @param attachmentDigest - keyed digest of the admitted attachment reference.
   */
  recordApprovedAttachment(sessionId: string, policyDigest: string, attachmentDigest: string): void {
    addBounded(this.approvedAttachments, this.entryDigest('attachment', sessionId, policyDigest, attachmentDigest))
    this.persist()
  }

  /**
   * Return whether an attachment digest was approved for this session and policy.
   * @param sessionId - owning session identifier.
   * @param policyDigest - active policy digest.
   * @param attachmentDigest - keyed digest of the attachment reference.
   * @returns true when the attachment digest is recorded.
   */
  isApprovedAttachment(sessionId: string, policyDigest: string, attachmentDigest: string): boolean {
    return this.approvedAttachments.has(this.entryDigest('attachment', sessionId, policyDigest, attachmentDigest))
  }

  /**
   * Return whether `text` is either sanitized or explicitly approved raw.
   * @param sessionId - owning session identifier.
   * @param policyDigest - active policy digest.
   * @param text - candidate text to look up.
   * @returns true when either sanitized or raw approval matches.
   */
  isVerified(sessionId: string, policyDigest: string, text: string): boolean {
    return this.isSanitized(sessionId, policyDigest, text) || this.isApprovedRaw(sessionId, policyDigest, text)
  }

  private load(): void {
    if (this.filePath === undefined || !existsSync(this.filePath)) return
    try {
      const parsed: unknown = JSON.parse(readFileSync(this.filePath, 'utf8'))
      if (typeof parsed !== 'object' || parsed === null) return
      const data = parsed as Partial<PersistedLedgerData>
      if (Array.isArray(data.sanitized)) {
        for (const item of data.sanitized) {
          if (typeof item === 'string') addBounded(this.sanitized, item)
        }
      }
      if (Array.isArray(data.approvedRaw)) {
        for (const item of data.approvedRaw) {
          if (typeof item === 'string') addBounded(this.approvedRaw, item)
        }
      }
      if (Array.isArray(data.approvedRawRequests)) {
        for (const item of data.approvedRawRequests) {
          if (typeof item === 'string') addBounded(this.approvedRawRequests, item)
        }
      }
      if (Array.isArray(data.approvedAttachments)) {
        for (const item of data.approvedAttachments) {
          if (typeof item === 'string') addBounded(this.approvedAttachments, item)
        }
      }
    } catch {
      // Corrupted digest cache resets cleanly and fails closed by re-inspecting text.
    }
  }

  private persist(): void {
    if (this.filePath === undefined) return
    try {
      mkdirSync(dirname(this.filePath), { recursive: true })
      const payload: PersistedLedgerData = {
        sanitized: [...this.sanitized],
        approvedRaw: [...this.approvedRaw],
        approvedRawRequests: [...this.approvedRawRequests],
        approvedAttachments: [...this.approvedAttachments],
      }
      const tempPath = `${this.filePath}.tmp`
      writeFileSync(tempPath, `${JSON.stringify(payload)}\n`, { encoding: 'utf8', mode: 0o600 })
      renameSync(tempPath, this.filePath)
    } catch {
      // Disk persistence failure leaves in-memory digests intact without failing protection.
    }
  }
}

/** Input required to register one pending interactive privacy review. */
export interface CreatePendingReviewInput {
  readonly sessionId: string
  readonly ownerId: string
  readonly requestId?: string
  readonly originalText: string
  readonly sanitizedText: string
  readonly attachmentDigest: string
  readonly policyDigest: string
  readonly engineGeneration: number
  readonly findingsSummary: Readonly<Record<string, number>>
  readonly warnTypes: readonly string[]
  readonly rawSendBlocked: boolean
  readonly allowRawSend: boolean
  readonly sanitizedSegments: readonly PrivacySegment[]
  readonly findings: readonly PrivacyWireFinding[]
}

/** Optional verification invariants checked before honoring a review resolution. */
export interface ReviewVerificationContext {
  readonly ownerId?: string
  readonly sessionId?: string
  readonly originalDigest?: string
  readonly attachmentDigest?: string
  readonly policyDigest?: string
  readonly engineGeneration?: number
}

/** Settlement produced once a pending review is resolved, cancelled, or expired. */
export type ReviewResolution =
  | {
    readonly kind: 'mask'
    readonly excludeFindingIndices: readonly number[]
    readonly review: PendingReviewRecord
  }
  | {
    readonly kind: 'send-raw'
    readonly review: PendingReviewRecord
  }
  | {
    readonly kind: 'edit'
    readonly reason: 'user' | 'expired' | 'cancelled' | 'invalidated'
    readonly review: PendingReviewRecord
  }

/** Immutable snapshot of a resolved review record before memory scrub. */
export interface PendingReviewRecord {
  readonly reviewId: string
  readonly sessionId: string
  readonly ownerId: string
  readonly requestId?: string
  readonly originalDigest: string
  readonly sanitizedDigest: string
  readonly attachmentDigest: string
  readonly policyDigest: string
  readonly engineGeneration: number
  readonly createdAt: number
  readonly expiresAt: number
  readonly findingsSummary: Readonly<Record<string, number>>
  readonly warnTypes: readonly string[]
  readonly rawSendBlocked: boolean
  readonly allowRawSend: boolean
  readonly sanitizedSegments: readonly PrivacySegment[]
  readonly findings: readonly PrivacyWireFinding[]
  readonly draftCheckNonce: string
  readonly draftCheckHash: string
}

interface InternalReviewEntry {
  readonly record: PendingReviewRecord
  originalText: string
  sanitizedText: string
  timer: ReturnType<typeof setTimeout> | undefined
  settled: boolean
  resolveWait: (resolution: ReviewResolution) => void
}

/**
 * In-memory, single-use `PendingReview` ledger enforcing HMAC integrity,
 * high-risk raw-send prohibition, and 2-minute TTL expiry.
 */
export class ReviewLedger {
  private readonly key: Buffer
  private readonly ttlMs: number
  private readonly entries = new Map<string, InternalReviewEntry>()
  private readonly listeners = new Set<() => void>()

  /**
   * @param key - Host-local HMAC secret key.
   * @param ttlMs - review validity window in milliseconds (default 120s).
   */
  constructor(key: Buffer, ttlMs = DEFAULT_REVIEW_TTL_MS) {
    this.key = key
    this.ttlMs = ttlMs
  }

  /**
   * Subscribe to review queue additions/removals for `follow()` streaming.
   * @param listener - invalidation callback invoked on queue changes.
   * @returns unsubscribe disposer.
   */
  subscribe(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }

  private emit(): void {
    for (const listener of this.listeners) listener()
  }

  /**
   * Register a pending review bound to exact HMAC digests and policy/engine generation.
   * @param input - review metadata and in-memory candidate texts.
   * @returns public summary and a `wait(signal?)` promise settling once resolved or cancelled.
   */
  create(input: CreatePendingReviewInput): {
    readonly summary: PrivacyPendingReviewSummary
    readonly wait: (signal?: AbortSignal) => Promise<ReviewResolution>
  } {
    const now = Date.now()
    const expiresAt = now + this.ttlMs
    const reviewId = `rev-${randomUUID()}`
    const draftCheckNonce = randomBytes(16).toString('hex')
    const draftCheckHash = createHash('sha256')
      .update(draftCheckNonce)
      .update('\0')
      .update(input.originalText)
      .digest('hex')
    const effectiveAllowRawSend = input.allowRawSend
      && !input.rawSendBlocked
      && !containsHighRiskCategory(input.findingsSummary, input.findings)
    const record: PendingReviewRecord = {
      reviewId,
      sessionId: input.sessionId,
      ownerId: input.ownerId,
      ...(input.requestId === undefined ? {} : { requestId: input.requestId }),
      originalDigest: hmacDigest(this.key, 'review-original', input.originalText),
      sanitizedDigest: hmacDigest(this.key, 'review-sanitized', input.sanitizedText),
      attachmentDigest: input.attachmentDigest,
      policyDigest: input.policyDigest,
      engineGeneration: input.engineGeneration,
      createdAt: now,
      expiresAt,
      findingsSummary: { ...input.findingsSummary },
      warnTypes: [...input.warnTypes],
      rawSendBlocked: input.rawSendBlocked,
      allowRawSend: effectiveAllowRawSend,
      sanitizedSegments: input.sanitizedSegments.map(seg => ({ ...seg })),
      findings: input.findings.map(item => ({ ...item })),
      draftCheckNonce,
      draftCheckHash,
    }

    let resolveWait!: (resolution: ReviewResolution) => void
    const promise = new Promise<ReviewResolution>((resolve) => { resolveWait = resolve })

    const entry: InternalReviewEntry = {
      record,
      originalText: input.originalText,
      sanitizedText: input.sanitizedText,
      timer: undefined,
      settled: false,
      resolveWait,
    }
    entry.timer = setTimeout(() => {
      this.settleEntry(entry, { kind: 'edit', reason: 'expired', review: record })
    }, this.ttlMs)
    this.entries.set(reviewId, entry)
    this.emit()

    const summary: PrivacyPendingReviewSummary = {
      reviewId: record.reviewId,
      sessionId: record.sessionId,
      findingsSummary: record.findingsSummary,
      warnTypes: record.warnTypes,
      rawSendBlocked: record.rawSendBlocked,
      allowRawSend: record.allowRawSend,
      sanitizedPreview: input.sanitizedText,
      findings: record.findings,
      draftCheckNonce: record.draftCheckNonce,
      draftCheckHash: record.draftCheckHash,
      createdAt: record.createdAt,
      expiresAt: record.expiresAt,
    }

    const wait = (signal?: AbortSignal): Promise<ReviewResolution> => {
      if (signal === undefined) return promise
      if (signal.aborted) {
        this.settleEntry(entry, { kind: 'edit', reason: 'cancelled', review: record })
        return promise
      }
      const onAbort = (): void => {
        this.settleEntry(entry, { kind: 'edit', reason: 'cancelled', review: record })
      }
      signal.addEventListener('abort', onAbort, { once: true })
      return promise.finally(() => {
        signal.removeEventListener('abort', onAbort)
      })
    }

    return { summary, wait }
  }

  /**
   * Resolve a pending review once, verifying TTL, HMAC bindings, and high-risk raw-send rules.
   * @param reviewId - pending review identifier.
   * @param decision - chosen user action (`mask`, `send-raw`, or `edit`).
   * @param verification - optional binding invariants to verify against the pending record.
   * @returns settled decision kind.
   */
  resolve(
    reviewId: string,
    decision: PrivacyReviewDecision,
    verification?: ReviewVerificationContext,
  ): PrivacyReviewDecision['kind'] {
    const entry = this.entries.get(reviewId)
    if (entry === undefined || entry.settled) {
      throw new PrivacyShieldError('PRIVACY_BLOCKED', '검토 요청이 이미 처리되었거나 존재하지 않습니다.')
    }
    const { record } = entry
    if (Date.now() > record.expiresAt) {
      this.settleEntry(entry, { kind: 'edit', reason: 'expired', review: record })
      throw new PrivacyShieldError('PRIVACY_BLOCKED', '검토 요청 유효시간(2분)이 만료되었습니다.')
    }
    if (verification !== undefined) {
      const mismatch = (verification.ownerId !== undefined && verification.ownerId !== record.ownerId)
        || (verification.sessionId !== undefined && verification.sessionId !== record.sessionId)
        || (verification.policyDigest !== undefined && verification.policyDigest !== record.policyDigest)
        || (verification.engineGeneration !== undefined && verification.engineGeneration !== record.engineGeneration)
        || (verification.attachmentDigest !== undefined && !digestsEqual(verification.attachmentDigest, record.attachmentDigest))
        || (verification.originalDigest !== undefined && !digestsEqual(verification.originalDigest, record.originalDigest))
      if (mismatch) {
        this.settleEntry(entry, { kind: 'edit', reason: 'invalidated', review: record })
        throw new PrivacyShieldError('PRIVACY_BLOCKED', '원문·첨부·정책 또는 엔진 상태가 변경되어 승인이 무효화되었습니다.')
      }
    }
    if (decision.kind === 'send-raw' && !record.allowRawSend) {
      throw new PrivacyShieldError(
        'PRIVACY_BLOCKED',
        '고위험 항목(SECRET/RRN/ACCOUNT/CONFIDENTIAL) 또는 엄격 모드에서는 원문 전송이 금지됩니다.',
      )
    }

    if (decision.kind === 'mask') {
      const excluded = decision.excludeFindingIndices === undefined
        ? []
        : [...decision.excludeFindingIndices].filter(idx => Number.isInteger(idx) && idx >= 0 && idx < record.findings.length)
      this.settleEntry(entry, { kind: 'mask', excludeFindingIndices: excluded, review: record })
      return 'mask'
    }
    if (decision.kind === 'send-raw') {
      this.settleEntry(entry, { kind: 'send-raw', review: record })
      return 'send-raw'
    }
    this.settleEntry(entry, { kind: 'edit', reason: 'user', review: record })
    return 'edit'
  }

  /**
   * Cancel and scrub every pending review owned by a disposed session.
   * @param sessionId - disposed session identifier.
   */
  cancelSession(sessionId: string): void {
    for (const entry of [...this.entries.values()]) {
      if (entry.record.sessionId === sessionId) {
        this.settleEntry(entry, { kind: 'edit', reason: 'cancelled', review: entry.record })
      }
    }
  }

  /**
   * Return public pending review summaries without raw student text.
   * @returns immutable array of active review summaries.
   */
  listSummaries(): readonly PrivacyPendingReviewSummary[] {
    const now = Date.now()
    const summaries: PrivacyPendingReviewSummary[] = []
    for (const entry of [...this.entries.values()]) {
      if (now > entry.record.expiresAt) {
        this.settleEntry(entry, { kind: 'edit', reason: 'expired', review: entry.record })
        continue
      }
      summaries.push({
        reviewId: entry.record.reviewId,
        sessionId: entry.record.sessionId,
        findingsSummary: entry.record.findingsSummary,
        warnTypes: entry.record.warnTypes,
        rawSendBlocked: entry.record.rawSendBlocked,
        allowRawSend: entry.record.allowRawSend,
        sanitizedPreview: entry.sanitizedText,
        findings: entry.record.findings,
        draftCheckNonce: entry.record.draftCheckNonce,
        draftCheckHash: entry.record.draftCheckHash,
        createdAt: entry.record.createdAt,
        expiresAt: entry.record.expiresAt,
      })
    }
    return summaries
  }

  /** Cancel all pending reviews and scrub all in-memory texts. */
  dispose(): void {
    for (const entry of [...this.entries.values()]) {
      this.settleEntry(entry, { kind: 'edit', reason: 'cancelled', review: entry.record })
    }
  }

  private settleEntry(entry: InternalReviewEntry, resolution: ReviewResolution): void {
    if (entry.settled) return
    entry.settled = true
    if (entry.timer !== undefined) {
      clearTimeout(entry.timer)
      entry.timer = undefined
    }
    // Scrub raw and preview texts immediately upon settlement.
    entry.originalText = ''
    entry.sanitizedText = ''
    this.entries.delete(entry.record.reviewId)
    this.emit()
    entry.resolveWait(resolution)
  }
}
