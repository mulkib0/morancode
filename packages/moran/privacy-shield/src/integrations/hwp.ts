import { randomUUID } from 'node:crypto'
import { lstatSync } from 'node:fs'
import { join, parse } from 'node:path'
import { PrivacyShieldError } from '../errors.ts'
import { HIGH_RISK_RAW_BLOCK_TYPES, digestsEqual, hmacDigest } from '../guard/ledger.ts'
import type {
  HwpApplyCopyMaskRequest, HwpApplyCopyMaskResult, HwpProtectInspectionInput, HwpProtectInspectionResult,
  HwpReviewFinding, HwpReviewLocation, HwpScanDocumentRequest, HwpScanDocumentResult,
  PrivacyInspectParams, PrivacyInspectResponse, PrivacyMappingEntry, PrivacySegment, PrivacySettings,
} from '../types.ts'
import type { HwpKitHostBridge, HwpSource, HwpUnit } from './hwp-bridge.ts'

interface Runtime {
  getSettings(): PrivacySettings
  inspectText(params: PrivacyInspectParams, options: { priority: 'hwp'; signal: AbortSignal }): Promise<PrivacyInspectResponse>
  readonly requireNer: boolean
}

interface Dependencies extends Runtime {
  readonly hwpKit: HwpKitHostBridge
  readonly reviews: HwpCopyReviewLedger
  getPolicyDigest(): string
  getEngineGeneration(): number
}

function blocked(): never {
  throw new PrivacyShieldError('PRIVACY_BLOCKED', '문서 보호 검증에 실패했습니다. 원본과 검사 결과를 다시 확인하세요.')
}

interface Span {
  unit: string
  start: number
  end: number
  entityType: string
  action: string
  replacement: string
}

interface Part {
  id: string
  text: string
}

interface Segment extends Part {
  // Positions in a joined row or adjacent paragraphs, measured in UTF-16.
  ranges?: { id: string; start: number; end: number }[]
}

function context(id: string, parts: Part[]): Segment {
  let text = ''
  const ranges = parts.map((part) => {
    if (text) text += ' '
    const start = text.length
    text += part.text
    return { id: part.id, start, end: text.length }
  })
  return { id, text, ranges }
}

function documentSegments(units: readonly HwpUnit[]): Segment[] {
  const segments: Segment[] = []
  const rows = new Map<string, Part[]>()
  let previous: Part | undefined
  for (const unit of units) {
    const part = { id: unit.id, text: inspectedText(unit) }
    segments.push(part)
    if (unit.kind === 'cell') {
      const id = `row:${unit.table}:${unit.row}`
      const row = rows.get(id) ?? []
      row.push(part)
      rows.set(id, row)
    } else if (unit.kind === 'paragraph') {
      if (previous) segments.push(context(`adjacent:${unit.id}`, [previous, part]))
      previous = part
    } else {
      segments.push(context(`label:${unit.id}`, [{ id: `label-name:${unit.id}`, text: unit.name }, part]))
    }
  }
  for (const [id, row] of rows) if (row.length > 1) segments.push(context(id, row))
  return segments
}

interface Window {
  segment: Segment
  offset: number
  wire: PrivacySegment
}

// Overlap long individual segments so a phone number or name split at a boundary is still inspected.
function* batches(segments: Segment[]) {
  let batch: Window[] = []
  let size = 0
  for (const segment of segments) {
    const chars = Array.from(segment.text)
    let offset = 0
    for (let pos = 0; pos < chars.length; pos += 15_488) {
      const slice = chars.slice(pos, pos + 16_000)
      if (batch.length === 380 || size + slice.length > 16_000) {
        yield batch
        batch = []
        size = 0
      }
      const id = pos === 0 ? segment.id : `${segment.id}#${pos}`
      batch.push({ segment, offset, wire: { id, text: slice.join(''), role: 'user' } })
      size += slice.length
      if (pos + slice.length >= chars.length) break
      offset += slice.slice(0, 15_488).join('').length
    }
  }
  if (batch.length) yield batch
}

function locked(span: Span) {
  return HIGH_RISK_RAW_BLOCK_TYPES.has(span.entityType) || span.action === 'block'
}

// Merge overlapping context and direct detections. A smaller mandatory span locks the whole union.
function merge(spans: Span[]) {
  const merged: Span[] = []
  for (const span of spans.sort((a, b) => a.start - b.start || b.end - a.end)) {
    const last = merged.at(-1)
    if (!last || last.end <= span.start) {
      merged.push({ ...span })
    } else {
      if (locked(span) && !locked(last)) {
        last.action = span.action
        last.entityType = span.entityType
        last.replacement = span.replacement
      }
      last.end = Math.max(last.end, span.end)
    }
  }
  return merged
}

function maskWithPositions(text: string, spans: readonly Span[]): {
  readonly text: string
  readonly positions: ReadonlyMap<Span, { readonly start: number; readonly end: number }>
} {
  const ordered = [...spans].sort((a, b) => a.start - b.start || a.end - b.end)
  const positions = new Map<Span, { readonly start: number; readonly end: number }>()
  let result = ''
  let cursor = 0
  for (const s of ordered) {
    result += text.slice(cursor, s.start)
    const maskedStart = result.length
    result += s.replacement
    positions.set(s, { start: maskedStart, end: result.length })
    cursor = s.end
  }
  result += text.slice(cursor)
  return { text: result, positions }
}

function mask(text: string, spans: readonly Span[]): string {
  return maskWithPositions(text, spans).text
}

const MAX_ENGINE_HINTS = 500

function hintWavesForBatch(
  batch: readonly Window[],
  known: ReadonlySet<string>,
  issued: ReadonlyMap<string, PrivacyMappingEntry>,
): readonly { readonly knownSlice: readonly string[]; readonly issuedSlice: readonly PrivacyMappingEntry[] }[] {
  if (known.size <= MAX_ENGINE_HINTS && issued.size <= MAX_ENGINE_HINTS) {
    return [{ knownSlice: [...known], issuedSlice: [...issued.values()] }]
  }
  const haystack = batch.map(item => item.wire.text).join('\n')
  const matchedKnown: string[] = []
  const otherKnown: string[] = []
  for (const value of known) {
    if (haystack.includes(value)) matchedKnown.push(value)
    else otherKnown.push(value)
  }
  const orderedKnown = [...matchedKnown, ...otherKnown]
  const matchedIssued: PrivacyMappingEntry[] = []
  const otherIssued: PrivacyMappingEntry[] = []
  for (const entry of issued.values()) {
    if (haystack.includes(entry.original)) matchedIssued.push(entry)
    else otherIssued.push(entry)
  }
  const orderedIssued = [...matchedIssued, ...otherIssued]
  const waveCount = Math.max(
    1,
    Math.ceil(orderedKnown.length / MAX_ENGINE_HINTS),
    Math.ceil(orderedIssued.length / MAX_ENGINE_HINTS),
  )
  const waves: { readonly knownSlice: readonly string[]; readonly issuedSlice: readonly PrivacyMappingEntry[] }[] = []
  for (let i = 0; i < waveCount; i++) {
    waves.push({
      knownSlice: orderedKnown.slice(i * MAX_ENGINE_HINTS, (i + 1) * MAX_ENGINE_HINTS),
      issuedSlice: orderedIssued.slice(i * MAX_ENGINE_HINTS, (i + 1) * MAX_ENGINE_HINTS),
    })
  }
  return waves
}

function hasUncoveredKnownInEditable(
  segments: readonly Segment[],
  known: ReadonlySet<string>,
  groups: ReadonlyMap<string, Span[]>,
): boolean {
  if (known.size === 0) return false
  for (const seg of segments) {
    if (seg.ranges) continue
    const maskedText = mask(seg.text, merge([...(groups.get(seg.id) ?? [])]))
    for (const value of known) {
      if (value.length >= 2 && maskedText.includes(value)) return true
    }
  }
  return false
}

async function inspect(
  runtime: Runtime, sessionId: string | undefined, segments: Segment[], signal: AbortSignal, residual = false,
) {
  const issued = new Map<string, PrivacyMappingEntry>()
  const known = new Set<string>()
  const warnings = new Set<string>()
  const groups = new Map<string, Span[]>()
  let passes = 0
  const state = { contextFound: false }
  const run = async (
    batch: Window[],
    hints?: { readonly knownSlice: readonly string[]; readonly issuedSlice: readonly PrivacyMappingEntry[] },
  ) => {
    signal.throwIfAborted()
    const knownSlice = hints?.knownSlice ?? [...known].slice(0, MAX_ENGINE_HINTS)
    const issuedSlice = hints?.issuedSlice ?? [...issued.values()].slice(0, MAX_ENGINE_HINTS)
    const response = await runtime.inspectText({
      request_id: `hwp-${randomUUID()}`, direction: 'input', profile: 'moran-desktop', mode: 'server_only',
      scope: { tenant_id: 'local', user_id: 'owner', session_id: sessionId ?? null },
      segments: batch.map(item => item.wire), offset_unit: 'utf16', include_findings: true,
      known_originals: knownSlice, issued: issuedSlice,
      require_ner: runtime.requireNer,
    }, { priority: 'hwp', signal })
    signal.throwIfAborted()
    if (response.decision !== 'allow' || response.offset_unit !== 'utf16' || !response.findings) blocked()
    const windows = new Map(batch.map(item => [item.wire.id, item]))
    const outputs = new Map(response.segments.map(item => [item.id, item.text]))
    for (const { wire } of batch) {
      const output = outputs.get(wire.id)
      if (typeof output !== 'string' || (output !== wire.text && !response.findings.some(f => f.segment_id === wire.id))) blocked()
    }
    for (const [type, count] of Object.entries(response.findings_summary)) {
      if (count > 0 && (residual && HIGH_RISK_RAW_BLOCK_TYPES.has(type)
        || !response.findings.some(f => f.entity_type === type))) blocked()
    }
    for (const type of response.warn_types) warnings.add(type)
    for (const entry of response.mapping) {
      if (!entry.original) continue
      if (!issued.has(entry.original)) issued.set(entry.original, entry)
      known.add(entry.original)
    }
    for (const f of response.findings) {
      const item = windows.get(f.segment_id)
      if (!item || !Number.isInteger(f.start) || !Number.isInteger(f.end)
        || f.start < 0 || f.end <= f.start || f.end > item.wire.text.length) blocked()
      const original = item.wire.text.slice(f.start, f.end)
      if (f.action === 'allow' && !HIGH_RISK_RAW_BLOCK_TYPES.has(f.entity_type)) continue
      if (residual && (HIGH_RISK_RAW_BLOCK_TYPES.has(f.entity_type) || f.action === 'block')) blocked()
      known.add(original)
      const start = item.offset + f.start
      const end = item.offset + f.end
      const segment = item.segment
      if (segment.ranges) state.contextFound = true
      const ranges = segment.ranges ?? [{ id: segment.id, start: 0, end: segment.text.length }]
      for (const range of ranges) {
        const left = Math.max(start, range.start)
        const right = Math.min(end, range.end)
        if (left >= right) continue
        const value = segment.text.slice(left, right)
        if (!value.trim()) continue
        known.add(value)
        const token = issued.get(value)?.token
        const span = {
          unit: range.id, start: left - range.start, end: right - range.start, entityType: f.entity_type,
          action: f.action, replacement: token && token !== value ? token : `[REDACTED_${f.entity_type}]`,
        }
        const spans = groups.get(range.id) ?? []
        spans.push(span)
        groups.set(range.id, spans)
      }
    }
  }
  try {
    for (const batch of batches(segments)) {
      passes++
      await run(batch)
    }
    const needsPass2 = !residual && (
      passes > 1
      || state.contextFound
      || known.size > MAX_ENGINE_HINTS
      || issued.size > MAX_ENGINE_HINTS
      || hasUncoveredKnownInEditable(segments, known, groups)
    )
    if (needsPass2) {
      for (const batch of batches(segments.filter(item => !item.ranges))) {
        for (const wave of hintWavesForBatch(batch, known, issued)) {
          await run(batch, wave)
        }
      }
    }
    for (const [id, spans] of groups) groups.set(id, merge(spans))
    return { groups, warnTypes: [...warnings], known }
  } catch {
    blocked()
  }
}

const TECHNICAL = new Set(['sha256', 'schemaVersion', 'format', 'version', 'mode', 'nextStep', 'nonce',
  'fenceOpen', 'fenceClose', 'note', 'untrustedFields', 'scanScopes', 'status', 'product', 'confidence',
  'kind', 'type', 'fieldType'])

/**
 * Sanitize document strings before truncation, leaving protocol values and nonce fences intact.
 * @param runtime - Host detector and active settings.
 * @param input - structured inspection envelope.
 * @param signal - cancellation.
 * @returns protected envelope or the unchanged input when disabled.
 */
export async function protectHwpInspectionData(
  runtime: Runtime, input: HwpProtectInspectionInput, signal: AbortSignal,
): Promise<HwpProtectInspectionResult> {
  if (!runtime.getSettings().enabled) return { protected: false, data: input.data }
  const parts: Segment[] = []
  const data = structuredClone(input.data)
  const setters: (() => void)[] = []
  const visit = (value: unknown) => {
    if (!value || typeof value !== 'object') return
    for (const [key, child] of Object.entries(value)) {
      if (TECHNICAL.has(key)) continue
      if (typeof child !== 'string') {
        visit(child)
        continue
      }
      let text = child
      let prefix = ''
      let suffix = ''
      if (key === 'armoredText') {
        const open = /^⟦UNTRUSTED:([^⟧\r\n]+)⟧/u.exec(child)
        if (!open) blocked()
        prefix = open[0]
        suffix = `⟦/UNTRUSTED:${open[1]}⟧`
        if (!child.endsWith(suffix)) blocked()
        text = child.slice(prefix.length, -suffix.length)
      } else if (key === 'selector') {
        suffix = /\[\d+\]$/u.exec(child)?.[0] ?? ''
        text = child.slice(0, child.length - suffix.length)
      }
      if (!text.trim()) continue
      const part = { id: `value:${parts.length}`, text }
      parts.push(part)
      setters.push(() => { Reflect.set(value, key, prefix + part.text + suffix) })
    }
  }
  visit(data)
  const { groups, known } = await inspect(runtime, input.sessionId, parts, signal)
  if (hasUncoveredKnownInEditable(parts, known, groups)) blocked()
  for (const part of parts) part.text = mask(part.text, groups.get(part.id) ?? [])
  for (const set of setters) set()
  return { protected: true, data }
}

/** Five minutes to review a copy before a fresh inspection is required. */
export const DEFAULT_HWP_REVIEW_TTL_MS = 300_000

interface Binding {
  sessionId: string
  sourcePath: string
  sourceSha256: string
  policyDigest: string
  engineGeneration: number
}

interface Approval extends Binding {
  expiresAt: number
  spans: (Span & { id: string; mandatory: boolean; editable: boolean })[]
  excludedSpans?: (Span & { id: string; mandatory: boolean; editable: boolean })[]
  readOnly: boolean
}

/** Single-use approvals. Retain only offsets and aliases and reread authorized bytes at apply time. */
export class HwpCopyReviewLedger {
  private readonly entries = new Map<string, { record: Approval; digest: string; timer: NodeJS.Timeout }>()

  /**
   * @param key - Host-local HMAC secret.
   * @param ttlMs - expiry interval.
   */
  constructor(private readonly key: Buffer, private readonly ttlMs = DEFAULT_HWP_REVIEW_TTL_MS) {}

  private digest(id: string, binding: Binding) {
    return hmacDigest(this.key, 'hwp-review', JSON.stringify([id, binding.sessionId, binding.sourcePath,
      binding.sourceSha256, binding.policyDigest, binding.engineGeneration]))
  }

  /**
   * Store a short-lived approval without the extracted text, previews or password.
   * @param approval - immutable scan facts and selectable offsets.
   * @returns review identifier and expiry.
   */
  issue(approval: Omit<Approval, 'expiresAt'>): { reviewId: string; expiresAt: number } {
    const reviewId = randomUUID()
    const expiresAt = Date.now() + this.ttlMs
    const timer = setTimeout(() => { this.cancel(reviewId) }, this.ttlMs)
    timer.unref()
    this.entries.set(reviewId, { record: { ...approval, expiresAt }, digest: this.digest(reviewId, approval), timer })
    return { reviewId, expiresAt }
  }

  /**
   * Validate active bindings and user choices synchronously before taking the review.
   * @param request - approved version and excluded IDs.
   * @param runtime - active policy and process generation.
   * @returns validated one-shot selection.
   */
  consume(request: HwpApplyCopyMaskRequest, runtime: Dependencies): Approval {
    const entry = this.entries.get(request.reviewId)
    if (!entry) blocked()
    const { record } = entry
    const binding = { sourcePath: record.sourcePath, sourceSha256: request.expectedSourceSha256,
      sessionId: request.sessionId, policyDigest: runtime.getPolicyDigest(), engineGeneration: runtime.getEngineGeneration() }
    if (Date.now() >= record.expiresAt || !digestsEqual(entry.digest, this.digest(request.reviewId, binding))) {
      this.cancel(request.reviewId)
      blocked()
    }
    const excluded = new Set(request.excludeFindingIds)
    if (record.readOnly || (excluded.size && runtime.getSettings().preset === 'strict')) blocked()
    for (const id of excluded) {
      if (record.spans.find(item => item.id === id)?.mandatory !== false) blocked()
    }
    const spans = record.spans.filter(item => !excluded.has(item.id))
    const excludedSpans = record.spans.filter(item => excluded.has(item.id))
    if (!spans.length || spans.some(item => !item.editable)) blocked()
    const approved = { ...record, spans, excludedSpans }
    this.cancel(request.reviewId)
    return approved
  }

  /**
   * Release an approval and scrub the only source string retained by the ledger.
   * @param id - review ID.
   */
  cancel(id: string): void {
    const entry = this.entries.get(id)
    if (!entry) return
    clearTimeout(entry.timer)
    entry.record.sourcePath = ''
    entry.record.spans = []
    entry.record.excludedSpans = []
    this.entries.delete(id)
  }

  /**
   * Discard pending approvals owned by a closing session.
   * @param sessionId - disposed session.
   */
  cancelSession(sessionId: string): void {
    for (const [id, entry] of this.entries) if (entry.record.sessionId === sessionId) this.cancel(id)
  }

  /** Remove all pending approvals and timers. */
  dispose(): void {
    for (const id of this.entries.keys()) this.cancel(id)
  }
}

function location(unit: HwpUnit, label: string, nameHidden: boolean): HwpReviewLocation {
  switch (unit.kind) {
    case 'field': return { kind: unit.kind, name: label, ...(nameHidden ? { nameHidden: true } : {}), occurrence: unit.occurrence }
    case 'cell': return { kind: unit.kind, table: unit.table, row: unit.row, col: unit.col }
    case 'paragraph': return { kind: unit.kind, page: unit.page, line: unit.line }
  }
}

function suggestedPath(source: string, hideStem: boolean, known: Set<string>) {
  const { dir, name, ext } = parse(source)
  const protectedDir = [...known].some(value => dir.includes(value))
  const stem = hideStem || !name || [...known].some(value => name.includes(value)) ? '가림-문서' : name
  for (let n = 1; n <= 10_000; n++) {
    const filename = `${stem}_가림${n === 1 ? '' : `-${n}`}${ext}`
    if (!lstatSync(join(dir, filename), { throwIfNoEntry: false })) return protectedDir ? filename : join(dir, filename)
  }
  return blocked()
}

function readOptions(request: { password?: string }, signal: AbortSignal) {
  return { signal, ...(request.password === undefined ? {} : { password: request.password }) }
}

/**
 * Inspect fields, rows and neighboring lines before issuing a single-use review.
 * @param deps - Host services and policy.
 * @param request - session and source file.
 * @param signal - cancellation.
 * @returns sanitized review and partial coverage.
 */
export async function scanHwpDocumentForMask(
  deps: Dependencies, request: HwpScanDocumentRequest, signal: AbortSignal,
): Promise<HwpScanDocumentResult> {
  const settings = deps.getSettings()
  const policyDigest = deps.getPolicyDigest()
  if (!settings.enabled || !request.sessionId) blocked()
  const source = await deps.hwpKit.extractProtectionSourceForHost(request.sessionId, request.path, readOptions(request, signal))
  const segments = documentSegments(source.units)
  segments.push({ id: 'filename', text: parse(source.sourcePath).name })
  const { groups, warnTypes, known } = await inspect(deps, request.sessionId, segments, signal)
  const originals = [...known]
  if (policyDigest !== deps.getPolicyDigest()) blocked()
  const strict = settings.preset === 'strict' || !settings.allowRawSendLowRisk
  const spans: Approval['spans'] = []
  const findings: HwpReviewFinding[] = []
  for (const unit of source.units) {
    const matches = groups.get(unit.id) ?? []
    if (!matches.length) continue
    const text = inspectedText(unit)
    const { text: preview, positions } = maskWithPositions(text, matches)
    const hideFieldName = unit.kind === 'field' && (strict || groups.has(`label-name:${unit.id}`)
      || originals.some(value => unit.name.includes(value)))
    const label = unit.kind === 'field' && !hideFieldName ? unit.name : ''
    for (const span of matches) {
      const id = randomUUID()
      const mandatory = strict || locked(span)
      const reason = unit.kind === 'paragraph' && !unit.editableText.trim() ? 'paragraph'
        : unit.kind === 'cell' && unit.multiLine && /[\r\n\t]/u.test(text.slice(span.start, span.end))
          ? 'multiline_cell' : undefined
      const editable = reason === undefined
      spans.push({ ...span, id, mandatory, editable })
      const pos = positions.get(span) ?? { start: 0, end: 0 }
      const excerpt = preview.slice(Math.max(0, pos.start - 24), Math.min(preview.length, pos.end + 24))
      const hidePreview = mandatory || originals.some(value => excerpt.includes(value))
      findings.push({ id, entityType: span.entityType, action: span.action, replacement: span.replacement,
        location: location(unit, label, hideFieldName), mandatory, editable,
        ...(reason ? { uneditableReason: reason } : {}),
        contextPreview: hidePreview ? '' : excerpt,
        ...(hidePreview ? { previewHidden: true } : {}) })
    }
  }
  const suggestedOutputPath = suggestedPath(source.sourcePath, groups.has('filename'), known)
  const { readOnly, pageCount, sourceSha256, coverage } = source
  signal.throwIfAborted()
  const issued = deps.reviews.issue({ sessionId: request.sessionId, sourcePath: source.sourcePath, sourceSha256,
    policyDigest, engineGeneration: deps.getEngineGeneration(), readOnly, spans })
  return { ...issued, sourceSha256, readOnly, pageCount, coverage, findings, warnTypes,
    preset: settings.preset, suggestedOutputPath }
}

function editableText(unit: HwpUnit) {
  return unit.kind === 'paragraph' ? unit.editableText : unit.text
}

function inspectedText(unit: HwpUnit) {
  return unit.kind === 'paragraph' ? unit.editableText || unit.text : unit.text
}

interface PhasePlan {
  readonly phase1Steps: readonly Record<string, unknown>[]
  readonly hasFieldChanges: boolean
  readonly hasPhase2Candidates: boolean
  readonly originals: ReadonlySet<string>
  readonly expected: Map<string, string>
  readonly filled: readonly { readonly before: string; readonly after: string; readonly spans: readonly Span[] }[]
  readonly unitSpans: ReadonlyMap<string, readonly Span[]>
}

function buildPlan(source: HwpSource, approved: Approval['spans']): PhasePlan {
  const byUnit = new Map<string, Span[]>()
  for (const span of approved) {
    const list = byUnit.get(span.unit) ?? []
    list.push(span)
    byUnit.set(span.unit, list)
  }
  const originals = new Set<string>()
  const expected = new Map<string, string>()
  const fields = new Map<string, string>()
  const phase1Steps: Record<string, unknown>[] = []
  const filled: { readonly before: string; readonly after: string; readonly spans: readonly Span[] }[] = []
  for (const unit of source.units) {
    const before = editableText(unit)
    const selections = byUnit.get(unit.id) ?? []
    const after = mask(before, selections)
    for (const span of selections) {
      if (!before.slice(span.start, span.end).trim() || span.end > before.length) blocked()
      originals.add(before.slice(span.start, span.end))
    }
    expected.set(unit.id, after)
    if (unit.kind === 'field' && before !== after) {
      if (fields.has(unit.selector)) blocked()
      fields.set(unit.selector, after)
      filled.push({ before, after, spans: [...selections].sort((a, b) => a.start - b.start || a.end - b.end) })
    }
  }
  if (fields.size) phase1Steps.push({ action: 'fill_fields', data: Object.fromEntries(fields) })
  let hasPhase2Candidates = false
  for (const unit of source.units) {
    const before = editableText(unit)
    const after = expected.get(unit.id) ?? blocked()
    if (unit.kind === 'field') continue
    if (unit.kind === 'cell' && !unit.multiLine) {
      if (before !== after) {
        phase1Steps.push({ action: 'set_cell', table: unit.table, row: unit.row, col: unit.col, text: after, keepStyle: true })
      }
      continue
    }
    if (before !== after) hasPhase2Candidates = true
  }
  if ((!phase1Steps.length && !hasPhase2Candidates)
    || byUnit.size !== source.units.filter(unit => byUnit.has(unit.id)).length) blocked()
  return {
    phase1Steps,
    hasFieldChanges: fields.size > 0,
    hasPhase2Candidates,
    originals,
    expected,
    filled,
    unitSpans: byUnit,
  }
}

/**
 * Compute an exact character-level alignment from `origText` to `liveText` using the known
 * Phase-1 field replacements, then project only this paragraph's approved spans onto exact
 * live coordinates. Fails closed if the alignment or any approved span boundary is ambiguous.
 */
function applyParagraphSpansOntoLive(
  origText: string,
  liveText: string,
  selections: readonly Span[],
  filled: readonly { readonly before: string; readonly after: string; readonly spans: readonly Span[] }[],
): string {
  if (selections.length === 0) return liveText
  if (liveText === origText) return mask(origText, selections)

  // Map every original character index to its exact live index, or -1 ONLY for truly mutated field spans.
  const origToLive = new Int32Array(origText.length).fill(-1)
  const replacedIntervals: { readonly start: number; readonly end: number; readonly liveStart: number; readonly liveEnd: number }[] = []
  const candidates = [...filled].sort((a, b) => b.before.length - a.before.length)
  let origIdx = 0
  let liveIdx = 0
  while (origIdx < origText.length || liveIdx < liveText.length) {
    if (origIdx < origText.length && liveIdx < liveText.length && origText[origIdx] === liveText[liveIdx]) {
      origToLive[origIdx] = liveIdx
      origIdx++
      liveIdx++
      continue
    }
    let matched: { readonly before: string; readonly after: string; readonly spans: readonly Span[]; readonly back: number } | undefined
    for (const item of candidates) {
      if (!item.before) continue
      const maxBack = Math.min(item.before.length - 1, origIdx, liveIdx)
      for (let back = 0; back <= maxBack; back++) {
        if (origText.startsWith(item.before, origIdx - back) && liveText.startsWith(item.after, liveIdx - back)) {
          matched = { before: item.before, after: item.after, spans: item.spans, back }
          break
        }
      }
      if (matched !== undefined) break
    }
    if (matched === undefined) blocked()
    const startOrig = origIdx - matched.back
    const startLive = liveIdx - matched.back
    // Walk each approved field span individually so multiple disjoint replacements stay separate intervals.
    let fOrig = 0
    let fLive = 0
    for (const fSpan of matched.spans) {
      for (let k = fOrig; k < fSpan.start; k++) {
        origToLive[startOrig + k] = startLive + fLive
        fLive++
      }
      const mutLiveStart = startLive + fLive
      const mutLiveEnd = mutLiveStart + fSpan.replacement.length
      for (let k = fSpan.start; k < fSpan.end; k++) origToLive[startOrig + k] = -1
      replacedIntervals.push({
        start: startOrig + fSpan.start,
        end: startOrig + fSpan.end,
        liveStart: mutLiveStart,
        liveEnd: mutLiveEnd,
      })
      fOrig = fSpan.end
      fLive += fSpan.replacement.length
    }
    for (let k = fOrig; k < matched.before.length; k++) {
      origToLive[startOrig + k] = startLive + fLive
      fLive++
    }
    origIdx = startOrig + matched.before.length
    liveIdx = startLive + matched.after.length
  }
  if (origIdx !== origText.length || liveIdx !== liveText.length) blocked()

  const ordered = [...selections].sort((a, b) => a.start - b.start || a.end - b.end)
  const mapped: Span[] = []
  for (const span of ordered) {
    if (span.start < 0 || span.end <= span.start || span.end > origText.length) blocked()
    const exactMatch = replacedIntervals.find(r => r.start === span.start && r.end === span.end)
    if (exactMatch !== undefined) {
      // Confirm Phase 1 already emitted the exact approved replacement token for this span.
      if (liveText.slice(exactMatch.liveStart, exactMatch.liveEnd) !== span.replacement) blocked()
      continue
    }
    const overlapsMutated = replacedIntervals.some(r => span.start < r.end && span.end > r.start)
    if (overlapsMutated) blocked()
    const liveStart = origToLive[span.start] ?? -1
    const liveLast = origToLive[span.end - 1] ?? -1
    if (liveStart < 0 || liveLast < liveStart) blocked()
    const liveEnd = liveLast + 1
    if (liveEnd - liveStart !== span.end - span.start
      || liveText.slice(liveStart, liveEnd) !== origText.slice(span.start, span.end)) blocked()
    mapped.push({ ...span, start: liveStart, end: liveEnd })
  }
  return mapped.length > 0 ? mask(liveText, mapped) : liveText
}

function buildPhase2ReplaceSteps(
  intermediate: HwpSource,
  original: HwpSource,
  plan: PhasePlan,
): readonly Record<string, unknown>[] {
  const originalById = new Map(original.units.map(unit => [unit.id, unit]))
  const origParagraphs = original.units.filter(unit => unit.kind === 'paragraph')
  const interParagraphs = intermediate.units.filter(unit => unit.kind === 'paragraph')
  const origByLiveParaId = new Map<string, HwpUnit>()
  if (origParagraphs.length === interParagraphs.length) {
    for (let i = 0; i < interParagraphs.length; i++) {
      const liveUnit = interParagraphs[i]
      const origUnit = origParagraphs[i]
      if (liveUnit && origUnit) origByLiveParaId.set(liveUnit.id, origUnit)
    }
  } else {
    let cursor = 0
    for (const liveUnit of interParagraphs) {
      const byId = originalById.get(liveUnit.id)
      if (byId && byId.kind === 'paragraph') {
        origByLiveParaId.set(liveUnit.id, byId)
        continue
      }
      const liveText = editableText(liveUnit)
      const found = origParagraphs.findIndex((p, idx) => idx >= cursor && editableText(p) === liveText)
      if (found !== -1) {
        const matched = origParagraphs[found]
        if (matched) origByLiveParaId.set(liveUnit.id, matched)
        cursor = found + 1
      }
    }
  }

  const lines: { find: string; replace: string }[] = []
  for (const unit of intermediate.units) {
    if (unit.kind === 'field') continue
    const live = editableText(unit)
    if (unit.kind === 'cell') {
      if (!unit.multiLine) {
        lines.push({ find: live, replace: live })
        continue
      }
      const origCell = originalById.get(unit.id)
      const target = origCell ? (plan.expected.get(origCell.id) ?? live) : live
      const liveParts = live.split(/[\r\n\t]/u)
      const targetParts = target.split(/[\r\n\t]/u)
      if (liveParts.length !== targetParts.length) blocked()
      for (const [i, find] of liveParts.entries()) {
        const replace = targetParts[i] ?? blocked()
        if (find) lines.push({ find, replace })
      }
      continue
    }
    const origUnit = origByLiveParaId.get(unit.id)
    const selections = origUnit ? (plan.unitSpans.get(origUnit.id) ?? []) : []
    const target = origUnit
      ? applyParagraphSpansOntoLive(editableText(origUnit), live, selections, plan.filled)
      : live
    if (origUnit) {
      // Bind verifyCopy's expected text to this exact paragraph's real Phase-1 + Phase-2 result.
      plan.expected.set(origUnit.id, target)
    }
    const liveParts = live.split(/[\r\n\t]/u)
    const targetParts = target.split(/[\r\n\t]/u)
    if (liveParts.length !== targetParts.length) blocked()
    for (const [i, find] of liveParts.entries()) {
      const replace = targetParts[i] ?? blocked()
      if (find) lines.push({ find, replace })
    }
  }
  const steps: Record<string, unknown>[] = []
  for (const [i, line] of lines.entries()) {
    if (line.find === line.replace) continue
    if (!line.find.trim()) blocked()
    let occurrence = 0
    for (let j = 0; j < i; j++) occurrence += (lines[j] ?? blocked()).replace.split(line.find).length - 1
    steps.push({ action: 'replace_text', find: line.find, replace: line.replace, occurrence })
  }
  return steps
}

function normalized(value: string) {
  return value.normalize('NFC').replace(/\s+/gu, '')
}

async function verifyCopy(
  deps: Dependencies, approval: Approval, original: HwpSource, staged: HwpSource,
  plan: ReturnType<typeof buildPlan>, signal: AbortSignal,
) {
  const actual = new Map(staged.units.map(unit => [unit.id, unit]))
  const expectedParagraphs: string[] = []
  const permitted = new Map<string, number>()
  const allow = (text: string) => {
    for (const value of plan.originals) {
      const key = normalized(value)
      permitted.set(key, (permitted.get(key) ?? 0) + normalized(text).split(key).length - 1)
    }
  }
  for (const unit of original.units) {
    const expected = plan.expected.get(unit.id) ?? blocked()
    allow(expected)
    if (unit.kind === 'paragraph') {
      expectedParagraphs.push(expected)
    } else if (expected !== unit.text && actual.get(unit.id)?.text !== expected) {
      blocked()
    }
  }
  // Page numbers and visual line breaks may change after replacing a long name with a token.
  const paragraphs = staged.units.filter(unit => unit.kind === 'paragraph').map(editableText)
  if (normalized(paragraphs.join('')) !== normalized(expectedParagraphs.join(''))) blocked()
  const stagedText = staged.units.map(unit => normalized(editableText(unit)))
  for (const [key, count] of permitted) {
    if (stagedText.reduce((sum, text) => sum + text.split(key).length - 1, 0) > count) blocked()
  }
  const originalById = new Map(original.units.map(unit => [unit.id, inspectedText(unit)]))
  const residualAllowed = new Map<string, number>()
  for (const span of approval.excludedSpans ?? []) {
    const unitText = originalById.get(span.unit)
    if (unitText === undefined) blocked()
    const key = normalized(unitText.slice(span.start, span.end))
    if (key) residualAllowed.set(key, (residualAllowed.get(key) ?? 0) + 1)
  }
  const emittedReplacements = new Set(approval.spans.map(span => span.replacement).filter(Boolean))
  const isInsideEmittedReplacement = (text: string, start: number, end: number): boolean => {
    for (const token of emittedReplacements) {
      if (token.length < end - start) continue
      const minStart = Math.max(0, end - token.length)
      for (let at = text.indexOf(token, minStart); at >= 0 && at <= start; at = text.indexOf(token, at + 1)) {
        if (at + token.length >= end) return true
      }
    }
    return false
  }
  const { groups } = await inspect(deps, approval.sessionId, documentSegments(staged.units), signal, true)
  for (const unit of staged.units) {
    const unitText = inspectedText(unit)
    for (const span of groups.get(unit.id) ?? []) {
      if (isInsideEmittedReplacement(unitText, span.start, span.end)) continue
      const value = normalized(unitText.slice(span.start, span.end))
      const count = residualAllowed.get(value)
      if (count === undefined || count <= 0) blocked()
      residualAllowed.set(value, count - 1)
    }
  }
  if (approval.policyDigest !== deps.getPolicyDigest() || approval.engineGeneration !== deps.getEngineGeneration()) blocked()
}

/**
 * Re-authorize the reviewed bytes and publish only after a clean, in-memory second inspection.
 * @param deps - active Host services.
 * @param request - one-shot user approval and destination.
 * @param signal - cancellation.
 * @returns fingerprints and approved finding count.
 */
export async function applyHwpCopyMask(
  deps: Dependencies, request: HwpApplyCopyMaskRequest, signal: AbortSignal,
): Promise<HwpApplyCopyMaskResult> {
  const approval = deps.reviews.consume(request, deps)
  const { sessionId, sourcePath, sourceSha256 } = approval
  const original = await deps.hwpKit.extractProtectionSourceForHost(sessionId, sourcePath, readOptions(request, signal))
  if (original.readOnly || original.sourceSha256 !== sourceSha256 || original.sourcePath !== sourcePath) blocked()
  const plan = buildPlan(original, approval.spans)
  const result = await deps.hwpKit.createProtectedCopyForHost({
    sessionId, sourcePath, expectedSourceSha256: sourceSha256, outputPath: request.outputPath,
    steps: plan.phase1Steps,
    ...(plan.hasPhase2Candidates || plan.hasFieldChanges
      ? { buildNextSteps: (intermediate: HwpSource) => buildPhase2ReplaceSteps(intermediate, original, plan) }
      : {}),
    ...(request.password === undefined ? {} : { password: request.password }),
  }, staged => verifyCopy(deps, approval, original, staged, plan, signal), signal)
  return { ...result, maskedCount: approval.spans.length }
}
