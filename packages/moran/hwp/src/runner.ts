/**
 * High-level `rhwp` operations wrapper owning inspection, SVG/PNG rendering,
 * atomic plan/structural editing, creation (preset/scaffold/pdf/batch),
 * conversion, verification, security inspection, and direct-edit commits.
 * @module @morancode/hwp/runner
 */

import {
  copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, extname, join, resolve } from 'node:path'
import type { RhwpBinaryManager } from './binary.ts'
import { HwpKitError } from './errors.ts'
import { parseTabularBytes, parseTabularFile, serializeBatchJsonl } from './excel.ts'
import type { HwpExecutionQueue, HwpJobPriority } from './queue.ts'
import { assertInsideWorkspace, assertNewCopyTarget, commitTempOutput, commitTempOutputCreateOnly, sha256File } from './security.ts'
import type {
  HwpBatchFillResult,
  HwpBatchPreviewResult,
  HwpBatchRowResult,
  HwpDirectEditModel,
  HwpDirectEditResult,
  HwpEditableCheckbox,
  HwpEditableParagraph,
  HwpExportOperation,
  HwpFieldEntry,
  HwpFormat,
  HwpLayoutAnomaly,
  HwpProtectionCoverageArea,
  HwpProtectionSource,
  HwpProtectionUnit,
  HwpStagedCopyResult,
  HwpSecuritySummary,
  HwpTableCellEntry,
  HwpTableEntry,
} from './types.ts'

/** Inspection modes exposed by `hwp_inspect`. */
export type HwpInspectMode =
  | 'info'
  | 'digest'
  | 'structure'
  | 'fields'
  | 'tables'
  | 'charts'
  | 'text'
  | 'search'
  | 'security'
  | 'armor'

/** Generic edit operation accepted by {@link RhwpRunner.editOperations}. */
export interface HwpEditOp {
  /** Subcommand operation identifier (snake_case or kebab-case). */
  readonly op: string
  /** Named CLI options mapped to `--<kebab-key> <value>` flags. */
  readonly params?: Readonly<Record<string, unknown>>
}

/** Options shared by read/render operations. */
export interface HwpReadOptions {
  /** In-memory password passed via `--password-stdin`. */
  readonly password?: string | undefined
  /** Cancellation signal. */
  readonly signal?: AbortSignal | undefined
  /** Queue priority. */
  readonly priority?: HwpJobPriority | undefined
}

/** Options accepted by {@link RhwpRunner.planEdit}. */
export interface HwpPlanEditOptions {
  /** Expected input SHA-256 fingerprint for compare-and-swap protection. */
  readonly inputSha256?: string | undefined
  /** Declarative `rhwp run` steps (`fill_fields`, `replace_text`, `set_cell`, `set_checkbox`, etc.). */
  readonly steps: readonly Readonly<Record<string, unknown>>[]
  /** Validate without writing to disk when true. */
  readonly dryRun?: boolean | undefined
  /** Run IR round-trip verification before commit (default `true`). */
  readonly verify?: boolean | undefined
  /** Back up existing target file as `.bak` before overwriting. */
  readonly backupOriginal: boolean
  /** Optional in-memory password. */
  readonly password?: string | undefined
  /** Optional cancellation signal. */
  readonly signal?: AbortSignal | undefined
}

/** Result returned by {@link RhwpRunner.planEdit}. */
export interface HwpPlanEditResult {
  /** True when validation/execution succeeded. */
  readonly ok: boolean
  /** True when no file was modified (`dryRun`). */
  readonly dryRun: boolean
  /** Canonical output path. */
  readonly outputPath: string
  /** Resulting SHA-256 digest when committed. */
  readonly outputSha256?: string
  /** Backup `.bak` path when created. */
  readonly backupPath?: string
  /** Raw journal envelope from `rhwp run`. */
  readonly journal: Readonly<Record<string, unknown>>
  /** Per-step summary counts extracted for UI cards. */
  readonly counts: {
    readonly fields: number
    readonly cells: number
    readonly replacements: number
    readonly checkboxes: number
  }
}

/** Result returned by {@link RhwpRunner.editOperations}. */
export interface HwpStructuralEditResult {
  /** Output path committed. */
  readonly outputPath: string
  /** Updated SHA-256 fingerprint. */
  readonly outputSha256: string
  /** Optional `.bak` backup path. */
  readonly backupPath?: string
  /** Applied operation count. */
  readonly operationCount: number
  /** Envelopes reported by each underlying `rhwp edit` invocation. */
  readonly results: readonly Readonly<Record<string, unknown>>[]
}

/** Result returned by {@link RhwpRunner.renderPages}. */
export interface HwpRenderedPagesResult {
  /** Format actually emitted (`png` or `svg` fallback). */
  readonly format: 'png' | 'svg'
  /** Total page count of the source document. */
  readonly pageCount: number
  /** Rendered page payloads in ascending order. */
  readonly pages: readonly {
    readonly page: number
    readonly data: Buffer
    readonly mediaType: 'image/png' | 'image/svg+xml'
  }[]
  /** Optional layout anomalies collected alongside rendering. */
  readonly anomalies: readonly HwpLayoutAnomaly[]
}

/** Expectations accepted by {@link RhwpRunner.verifyDocument}. */
export interface HwpVerifyOptions {
  /** Exact expected page count. */
  readonly expectPages?: number | undefined
  /** Minimum expected page count. */
  readonly minPages?: number | undefined
  /** Maximum expected page count. */
  readonly maxPages?: number | undefined
  /** Minimum character count. */
  readonly minChars?: number | undefined
  /** Minimum table count. */
  readonly minTables?: number | undefined
  /** Exact expected table count. */
  readonly tableCount?: number | undefined
  /** Required text substrings. */
  readonly contains?: readonly string[] | undefined
  /** Forbidden text substrings. */
  readonly notContains?: readonly string[] | undefined
  /** Expected field values (`name=value`). */
  readonly fields?: readonly string[] | undefined
  /** Expected format (`hwp5`, `hwpx`, `hml`). */
  readonly format?: string | undefined
  /** Optional baseline document path for `ir-diff` and `render-diff`. */
  readonly compareTo?: string | undefined
  /** Run `layout-anomaly` check (default `true`). */
  readonly checkLayout?: boolean | undefined
  /** Run `render-diff` when `compareTo` is set (default `false`). */
  readonly checkRenderDiff?: boolean | undefined
  /** Run security inspection (`injection`, `hidden-text`). */
  readonly checkSecurity?: boolean | undefined
  /** Optional in-memory password. */
  readonly password?: string | undefined
  /** Optional cancellation signal. */
  readonly signal?: AbortSignal | undefined
}

/** Structured verdict returned by {@link RhwpRunner.verifyDocument}. */
export interface HwpVerifyResult {
  /** Overall verdict across expectations, layout, and security checks. */
  readonly verdict: 'pass' | 'warn' | 'fail'
  /** Raw `rhwp verify` envelope when expectations were supplied. */
  readonly verify?: Readonly<Record<string, unknown>>
  /** Raw `rhwp ir-diff` envelope when `compareTo` was supplied. */
  readonly irDiff?: Readonly<Record<string, unknown>>
  /** Count of IR differences against `compareTo`. */
  readonly irDiffCount: number
  /** Raw `rhwp render-diff` envelope when requested. */
  readonly renderDiff?: Readonly<Record<string, unknown>>
  /** Detected layout anomalies. */
  readonly anomalies: readonly HwpLayoutAnomaly[]
  /** Security scan findings when requested. */
  readonly security?: HwpSecuritySummary
}

function asString(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined
}

function asNumber(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined
}

function asArray(value: unknown): readonly unknown[] {
  return Array.isArray(value) ? value : []
}

function asRecord(value: unknown): Readonly<Record<string, unknown>> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as Readonly<Record<string, unknown>>
    : undefined
}

function detectFormat(filePath: string): HwpFormat {
  const ext = extname(filePath).slice(1).toLowerCase()
  if (ext === 'hwp') return 'hwp'
  if (ext === 'hml') return 'hml'
  return 'hwpx'
}

function parseFields(envelope: Readonly<Record<string, unknown>> | undefined): HwpFieldEntry[] {
  const list = asArray(envelope?.fields)
  const seen = new Map<string, number>()
  const entries: HwpFieldEntry[] = []
  for (const item of list) {
    const rec = asRecord(item)
    const name = asString(rec?.name)
    if (name === undefined) continue
    const occurrence = seen.get(name) ?? 0
    seen.set(name, occurrence + 1)
    const loc = asRecord(rec?.location)
    const fieldType = asString(rec?.fieldType)
    const section = asNumber(loc?.section)
    const paragraph = asNumber(loc?.paragraph)
    entries.push({
      name,
      occurrence,
      selector: occurrence === 0 ? name : `${name}[${String(occurrence)}]`,
      value: asString(rec?.value) ?? '',
      ...(fieldType === undefined ? {} : { fieldType }),
      ...(section === undefined ? {} : { section }),
      ...(paragraph === undefined ? {} : { paragraph }),
    })
  }
  // If duplicate names exist, normalize the first occurrence selector too for clarity in callers
  for (let i = 0; i < entries.length; i += 1) {
    const item = entries[i]
    if (item !== undefined && (seen.get(item.name) ?? 0) > 1 && item.occurrence === 0) {
      entries[i] = { ...item, selector: `${item.name}[0]` }
    }
  }
  return entries
}

function parseTables(envelope: Readonly<Record<string, unknown>> | undefined): HwpTableEntry[] {
  const tables = asArray(envelope?.tables)
  return tables.map((rawTable, idx) => {
    const rec = asRecord(rawTable)
    const rawCells = asArray(rec?.cells)
    let maxRow = 0
    let maxCol = 0
    const cells: HwpTableCellEntry[] = []
    for (const rawCell of rawCells) {
      const cell = asRecord(rawCell)
      const row = asNumber(cell?.row) ?? 0
      const col = asNumber(cell?.col) ?? 0
      const rowSpan = asNumber(cell?.rowSpan) ?? 1
      const colSpan = asNumber(cell?.colSpan) ?? 1
      const isHeader = typeof cell?.isHeader === 'boolean' ? cell.isHeader : undefined
      maxRow = Math.max(maxRow, row + rowSpan)
      maxCol = Math.max(maxCol, col + colSpan)
      cells.push({
        row,
        col,
        rowSpan,
        colSpan,
        text: asString(cell?.text) ?? '',
        ...(isHeader === undefined ? {} : { isHeader }),
      })
    }
    return {
      index: idx,
      rowCount: asNumber(rec?.rowCount) ?? maxRow,
      colCount: asNumber(rec?.colCount) ?? maxCol,
      cells,
    }
  })
}

function parseAnomalies(envelope: Readonly<Record<string, unknown>> | undefined): HwpLayoutAnomaly[] {
  const raw = asArray(envelope?.anomalies ?? envelope?.findings ?? envelope?.items)
  return raw.map((item) => {
    const rec = asRecord(item)
    const kind = asString(rec?.kind) ?? asString(rec?.type) ?? 'anomaly'
    const page = asNumber(rec?.page) ?? 0
    const message = asString(rec?.message) ?? asString(rec?.detail) ?? asString(rec?.reason) ?? kind
    return { kind, page, message }
  })
}

function countSteps(steps: readonly Readonly<Record<string, unknown>>[]): HwpPlanEditResult['counts'] {
  let fields = 0
  let cells = 0
  let replacements = 0
  let checkboxes = 0
  for (const step of steps) {
    const action = asString(step.action)
    if (action === 'fill_fields') {
      const data = asRecord(step.data)
      fields += data ? Object.keys(data).length : 1
    } else if (action === 'set_cell') {
      cells += 1
    } else if (action === 'replace_text') {
      replacements += 1
    } else if (action === 'set_checkbox') {
      checkboxes += 1
    }
  }
  return { fields, cells, replacements, checkboxes }
}

function extractFlags(params: Readonly<Record<string, unknown>> | undefined): string[] {
  if (params === undefined) return []
  const args: string[] = []
  for (const [rawKey, value] of Object.entries(params)) {
    if (value === undefined || value === null) continue
    if (rawKey === 'output' || rawKey === 'o' || rawKey === 'password') continue
    const kebab = rawKey.replace(/([a-z0-9])([A-Z])/gu, '$1-$2').replaceAll('_', '-').toLowerCase()
    const flag = `--${kebab}`
    if (typeof value === 'boolean') {
      if (value) args.push(flag)
    } else if (typeof value === 'string' || typeof value === 'number') {
      args.push(flag, String(value))
    } else {
      args.push(flag, JSON.stringify(value))
    }
  }
  return args
}

function normalizeEditSubcommand(op: string): string {
  return op.trim().replaceAll('_', '-').toLowerCase()
}

function formatExtensionForOutput(outputPath: string, fallback: HwpFormat): string {
  const ext = extname(outputPath).slice(1).toLowerCase()
  return ext || fallback
}

function withTempDir<T>(prefix: string, fn: (dir: string) => Promise<T>): Promise<T> {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  return fn(dir).finally(() => {
    rmSync(dir, { recursive: true, force: true })
  })
}

/**
 * Executes high-level document workflows against the local `rhwp` executable.
 */
export class RhwpRunner {
  /**
   * @param binary - binary resolver/prober.
   * @param queue - bounded concurrency queue and SVG LRU cache.
   * @param generation - opaque generation token invalidated on engine/settings change.
   */
  constructor(
    private readonly binary: RhwpBinaryManager,
    private readonly queue: HwpExecutionQueue,
    private readonly generation: string,
  ) {}

  /**
   * Run read-only document inspection in the requested mode and return its SHA-256 fingerprint.
   * @param filePath - canonical readable document path.
   * @param mode - inspection command mode.
   * @param opts - search query, page, limits, password, and cancellation signal.
   * @returns structured inspection payload including `sha256` and `untrustedContent`.
   */
  async inspect(
    filePath: string,
    mode: HwpInspectMode,
    opts: HwpReadOptions & {
      readonly privateInput?: boolean
      readonly query?: string | undefined
      readonly page?: number | undefined
      readonly maxChars?: number | undefined
      readonly limit?: number | undefined
    } = {},
  ): Promise<Readonly<Record<string, unknown>>> {
    const bin = this.binary.requireBinary()
    const sha256 = sha256File(filePath)
    if (opts.privateInput) {
      return withTempDir('morancode-hwp-inspect-', async (dir) => {
        const input = join(dir, `input.${detectFormat(filePath)}`)
        copyFileSync(filePath, input)
        const result = await this.inspect(input, mode, { ...opts, privateInput: false })
        if (result.sha256 !== sha256) throw new HwpKitError('source-changed', '원본이 변경되었습니다.')
        return { ...result, ...(result.source === input ? { source: filePath } : {}) }
      })
    }
    if (mode === 'security') {
      const security = await this.scanSecurity(filePath, opts)
      const armor = await this.queue.execRhwp(bin.path, ['armor', filePath, '--json'], opts)
      return {
        mode,
        source: filePath,
        sha256,
        security,
        untrustedContent: security.untrustedContent,
        armor: armor.json ?? {},
      }
    }
    const args: string[] = []
    switch (mode) {
      case 'info':
        args.push('info', filePath, '--json')
        break
      case 'digest':
        args.push('digest', filePath, '--json')
        if (opts.maxChars !== undefined) args.push('--max-chars', String(opts.maxChars))
        break
      case 'structure':
        args.push('export-structure', filePath, '--json')
        break
      case 'fields':
        args.push('fields', filePath, '--json')
        break
      case 'tables':
        args.push('export-tables', filePath, '--json')
        break
      case 'charts':
        args.push('charts', filePath, '--json')
        break
      case 'text':
        args.push('export-text', filePath, '--json')
        if (opts.page !== undefined) args.push('-p', String(opts.page))
        if (opts.maxChars !== undefined) args.push('--max-chars', String(opts.maxChars))
        break
      case 'search':
        if (!opts.query || opts.query.trim() === '') {
          throw new HwpKitError('plan-invalid', 'search 모드에는 query 인자가 필요합니다.')
        }
        // rhwp search has no stdin query channel. Keep the query out of process listings.
        return this.searchPages(filePath, opts.query, opts.limit, opts)
      case 'armor':
        args.push('armor', filePath, '--json')
        break
    }
    const res = await this.queue.execRhwp(bin.path, args, opts)
    const data = res.json ?? { raw: res.stdout }
    return {
      ...data,
      sha256,
      ...(mode === 'fields' ? { parsedFields: parseFields(data) } : {}),
    }
  }

  private collectLogicalParagraphs(structure: Readonly<Record<string, unknown>> | undefined): string[] {
    const out: string[] = []
    const structRoot = asRecord(structure?.structure) ?? structure
    for (const item of asArray(structRoot?.preamble)) {
      const s = asString(item)?.trim()
      if (s) out.push(s)
    }
    const collect = (nodes: unknown): void => {
      for (const node of asArray(nodes)) {
        const rec = asRecord(node)
        const heading = asString(rec?.heading)?.trim()
        if (heading) out.push(heading)
        for (const bodyLine of asArray(rec?.body)) {
          const s = asString(bodyLine)?.trim()
          if (s) out.push(s)
        }
        collect(rec?.children)
      }
    }
    collect(structRoot?.roots)
    return out
  }

  private buildPageSearchView(
    pageText: string,
    logicalCompacts: readonly string[],
    cursorState: { index: number },
  ): { readonly text: string; readonly offsets: readonly number[] } {
    const rawLines: {
      readonly start: number
      readonly end: number
      readonly raw: string
      readonly exact: string
      readonly bare: string
    }[] = []
    let pos = 0
    while (pos <= pageText.length) {
      const nl = pageText.indexOf('\n', pos)
      const lineEnd = nl === -1 ? pageText.length : nl
      const cleanEnd = lineEnd > pos && pageText[lineEnd - 1] === '\r' ? lineEnd - 1 : lineEnd
      const raw = pageText.slice(pos, cleanEnd)
      const trimmed = raw.trim()
      rawLines.push({
        start: pos,
        end: cleanEnd,
        raw,
        exact: trimmed.replace(/\s+/gu, ''),
        bare: trimmed.replace(/^(?:\d+\.)+\s*/u, '').replace(/\s+/gu, ''),
      })
      if (nl === -1) break
      pos = nl + 1
    }
    const joinWithNext = new Set<number>()
    let lineIdx = 0
    while (lineIdx < rawLines.length) {
      const first = rawLines[lineIdx]
      if (!first || !first.exact) {
        lineIdx++
        continue
      }
      const expected = logicalCompacts[cursorState.index]
      if (expected !== undefined) {
        if (first.exact === expected || (first.bare !== '' && first.bare === expected)) {
          cursorState.index++
          lineIdx++
          continue
        }
        const seed = expected.startsWith(first.exact) && expected.length > first.exact.length
          ? first.exact
          : first.bare !== '' && expected.startsWith(first.bare) && expected.length > first.bare.length
            ? first.bare
            : undefined
        if (seed !== undefined) {
          let acc = seed
          let endIdx = lineIdx
          while (endIdx + 1 < rawLines.length && acc.length < expected.length) {
            const next = rawLines[endIdx + 1]
            if (!next || !next.exact) break
            acc += next.exact
            endIdx++
            if (!expected.startsWith(acc)) {
              acc = ''
              break
            }
          }
          if (acc === expected && endIdx > lineIdx) {
            for (let k = lineIdx; k < endIdx; k++) joinWithNext.add(k)
            cursorState.index++
            lineIdx = endIdx + 1
            continue
          }
        }
      }
      // If a non-body line (header/table) intervened, do not join lines using a future paragraph.
      lineIdx++
    }
    let text = ''
    const offsets: number[] = []
    for (let i = 0; i < rawLines.length; i++) {
      const entry = rawLines[i]
      if (!entry) continue
      for (let c = 0; c < entry.raw.length; c++) {
        text += entry.raw.charAt(c)
        offsets.push(entry.start + c)
      }
      if (i + 1 < rawLines.length && !joinWithNext.has(i)) {
        text += '\n'
        offsets.push(entry.end)
      }
    }
    return { text, offsets }
  }

  private async searchPages(filePath: string, query: string, limit: number | undefined, opts: HwpReadOptions) {
    const result = await this.inspect(filePath, 'text', { password: opts.password, signal: opts.signal })
    const structure = await this.inspect(filePath, 'structure', { password: opts.password, signal: opts.signal }).catch(() => undefined)
    const logicalCompacts = this.collectLogicalParagraphs(structure)
      .map(p => p.replace(/\s+/gu, ''))
      .filter(Boolean)
    const cursorState = { index: 0 }
    const maxMatches = limit ?? Infinity
    const matches: Record<string, unknown>[] = []
    let count = 0
    for (const [idx, raw] of asArray(result.pages).entries()) {
      const record = asRecord(raw)
      const page = asNumber(record?.page) ?? idx
      const pageText = asString(record?.text) ?? ''
      const view = this.buildPageSearchView(pageText, logicalCompacts, cursorState)
      for (let at = view.text.indexOf(query); at !== -1; at = view.text.indexOf(query, at + query.length)) {
        count++
        if (matches.length < maxMatches) {
          matches.push({
            page,
            offset: view.offsets[at] ?? at,
            text: query,
            context: view.text.slice(Math.max(0, at - 40), at + query.length + 40),
          })
        }
      }
    }
    return { source: filePath, sha256: result.sha256, query, matches, matchCount: matches.length,
      truncated: count > matches.length, omittedCount: count - matches.length, untrustedContent: true }
  }

  /**
   * Extract all pages and structured editing addresses from a single private snapshot.
   * @param filePath - authorized original or temporary output.
   * @param opts - read credentials, cancellation, version and policy.
   * @returns Host-only original text and partial coverage.
   */
  async extractProtectionSource(
    filePath: string, opts: HwpReadOptions & { version?: string; readOnly?: boolean } = {},
  ): Promise<HwpProtectionSource> {
    const format = detectFormat(filePath)
    const sourceSha256 = sha256File(filePath)
    return withTempDir('morancode-hwp-source-', async (dir) => {
      const input = join(dir, `input.${format}`)
      copyFileSync(filePath, input)
      if (sha256File(input) !== sourceSha256) throw new HwpKitError('source-changed', '원본이 변경되었습니다.')
      const read = async (command: string) => {
        const res = await this.queue.execRhwp(this.binary.requireBinary().path, [command, input, '--json'], opts)
        if (res.exitCode !== 0 || !res.json || res.json.truncated === true) {
          if (/암호|password|encrypt/iu.test(res.stderr + res.stdout)) {
            throw new HwpKitError(opts.password ? 'invalid-password' : 'password-required', '문서 암호를 확인하세요.')
          }
          throw new HwpKitError('command-failed', '문서 전체를 읽을 수 없습니다.')
        }
        return res.json
      }
      const info = await read('info')
      const fields = await read('fields')
      const tables = await read('export-tables')
      const text = await read('export-text')
      const structure = await read('export-structure').catch(() => undefined)
      const charts = await read('charts').catch(() => undefined)
      opts.signal?.throwIfAborted()
      if (!Array.isArray(fields.fields) || !Array.isArray(tables.tables) || !Array.isArray(text.pages)
        || text.pages.length !== info.pageCount) throw new HwpKitError('verify-failed', '문서 추출이 불완전합니다.')

      const exportedLines: { readonly page: number; readonly line: number; readonly text: string; claimed: boolean }[] = []
      for (const [index, raw] of asArray(text.pages).entries()) {
        const page = asNumber(asRecord(raw)?.page) ?? index
        const body = asString(asRecord(raw)?.text)
        if (body === undefined) throw new HwpKitError('verify-failed', '페이지 본문을 읽지 못했습니다.')
        for (const [line, value] of body.split(/\r\n?|\n/u).entries()) {
          const original = value.trim()
          if (!original) continue
          exportedLines.push({ page, line, text: original, claimed: false })
        }
      }

      // Map logical body paragraphs from export-structure to their visual line span in export-text
      // so wrapped paragraphs advance visual line hints accurately for table/field alignment.
      const logicalParagraphs = this.collectLogicalParagraphs(structure)
      const logicalVisualEnd = new Map<number, number>()
      let logicalCursor = 0
      for (const [pIdx, para] of logicalParagraphs.entries()) {
        const targetCompact = para.replace(/\s+/gu, '')
        if (!targetCompact) continue
        for (let start = logicalCursor; start < exportedLines.length; start++) {
          const first = exportedLines[start]
          if (!first) continue
          const firstExact = first.text.replace(/\s+/gu, '')
          const firstBare = first.text.replace(/^(?:\d+\.)+\s*/u, '').replace(/\s+/gu, '')
          const firstCompact = firstExact && targetCompact.startsWith(firstExact)
            ? firstExact
            : firstBare && targetCompact.startsWith(firstBare)
              ? firstBare
              : ''
          if (!firstCompact) continue
          let acc = firstCompact
          let end = start
          while (end + 1 < exportedLines.length && acc.length < targetCompact.length) {
            const next = exportedLines[end + 1]
            if (!next) break
            acc += next.text.replace(/\s+/gu, '')
            end++
            if (!targetCompact.startsWith(acc)) {
              acc = ''
              break
            }
          }
          if (acc === targetCompact) {
            logicalVisualEnd.set(pIdx, end)
            logicalCursor = end + 1
            break
          }
        }
      }
      const visualHintForDocParagraph = (docPara: number | undefined, earlierTables: number): number | undefined => {
        if (docPara === undefined) return undefined
        const bodyBefore = docPara - earlierTables
        if (bodyBefore <= 0) return 0
        const cappedBefore = Math.min(bodyBefore, logicalParagraphs.length)
        for (let idx = bodyBefore - 1; idx >= 0; idx--) {
          const prevEnd = logicalVisualEnd.get(idx)
          if (prevEnd !== undefined) {
            const unmappedBetween = Math.max(0, cappedBefore - 1 - idx)
            return prevEnd + 1 + unmappedBetween
          }
        }
        return undefined
      }

      const units: HwpProtectionUnit[] = []
      const position = new Map<string, number>()

      const uninspectedAreas: HwpProtectionCoverageArea[] = ['headers_footers', 'footnotes_endnotes',
        'comments', 'images', 'thumbnails', 'metadata', 'shapes_textboxes']
      if (tables.tables.some(t => asArray(asRecord(t)?.cells).some(c => asRecord(c)?.nested !== undefined))) {
        uninspectedAreas.push('nested_tables')
      }
      if (!charts || asArray(charts.charts).length || (asNumber(charts.count) ?? 0) > 0) uninspectedAreas.push('charts')

      // 1. Align each table's contiguous cell-line sequence using visual-line-mapped paragraph proximity
      // so an earlier body paragraph (even after wrapped lines) is never stolen by a later table cell.
      const parsedTables = parseTables(tables)
      const tableParagraphs: number[] = []
      let tableCursor = 0
      for (const [tIdx, parsedTable] of parsedTables.entries()) {
        const rawTable = asRecord(tables.tables[tIdx])
        const rawPara = asNumber(rawTable?.paragraph)
        const earlierTables = rawPara !== undefined
          ? tableParagraphs.filter(p => p < rawPara).length
          : tIdx
        if (rawPara !== undefined) tableParagraphs.push(rawPara)
        const paraHint = visualHintForDocParagraph(rawPara, earlierTables)
        const seq: { readonly line: string; readonly unitId: string }[] = []
        for (const { row, col, rowSpan, colSpan, text: value } of parsedTable.cells) {
          if (!value.trim()) continue
          const id = `table:${parsedTable.index}/row:${row}/col:${col}`
          units.push({ kind: 'cell', id, table: parsedTable.index, row, col, rowSpan,
            colSpan, text: value, multiLine: /[\r\n\t]/u.test(value) })
          for (const part of value.split(/\r\n?|\n/u).map(s => s.trim()).filter(Boolean)) {
            seq.push({ line: part, unitId: id })
          }
        }
        if (seq.length === 0) continue
        const candidates: number[] = []
        for (let start = tableCursor; start <= exportedLines.length - seq.length; start++) {
          let ok = true
          for (let k = 0; k < seq.length; k++) {
            const target = exportedLines[start + k]
            if (!target || target.claimed || target.text !== seq[k]?.line) {
              ok = false
              break
            }
          }
          if (ok) candidates.push(start)
        }
        let chosen: number | undefined
        if (candidates.length > 0) {
          const first = candidates[0]
          if (paraHint !== undefined && first !== undefined) {
            const atOrAfter = candidates.filter(idx => idx >= paraHint)
            const pool = atOrAfter.length > 0 ? atOrAfter : candidates
            const seed = pool[0] ?? first
            chosen = pool.reduce((best, cur) =>
              Math.abs(cur - paraHint) < Math.abs(best - paraHint) ? cur : best, seed)
          } else {
            chosen = first
          }
        }
        if (chosen !== undefined) {
          for (let k = 0; k < seq.length; k++) {
            const idx = chosen + k
            const lineEntry = exportedLines[idx]
            if (lineEntry) lineEntry.claimed = true
            const unitId = seq[k]?.unitId
            if (unitId && !position.has(unitId)) position.set(unitId, idx)
          }
          tableCursor = chosen + seq.length
        } else {
          // Fallback when cells were broken across wraps: match sequentially at/after visual paragraph hint.
          let scan = Math.max(tableCursor, paraHint ?? 0)
          for (const entry of seq) {
            let found = -1
            for (let idx = scan; idx < exportedLines.length; idx++) {
              const lineEntry = exportedLines[idx]
              if (lineEntry && !lineEntry.claimed && lineEntry.text === entry.line) {
                found = idx
                break
              }
            }
            if (found === -1) {
              for (let idx = tableCursor; idx < scan; idx++) {
                const lineEntry = exportedLines[idx]
                if (lineEntry && !lineEntry.claimed && lineEntry.text === entry.line) {
                  found = idx
                  break
                }
              }
            }
            if (found !== -1) {
              const lineEntry = exportedLines[found]
              if (lineEntry) lineEntry.claimed = true
              if (!position.has(entry.unitId)) position.set(entry.unitId, found)
              scan = found + 1
            }
          }
          tableCursor = Math.max(tableCursor, scan)
        }
      }

      // 2. Register form fields and claim only standalone lines matching a non-nested field near its visual paragraph index.
      for (const [i, field] of parseFields(fields).entries()) {
        if (!field.value.trim()) continue
        const { name, occurrence, selector, value, paragraph: rawFieldPara } = field
        const fieldPara = visualHintForDocParagraph(
          rawFieldPara,
          rawFieldPara !== undefined ? tableParagraphs.filter(p => p < rawFieldPara).length : 0,
        )
        const id = `field:${i}`
        units.push({ kind: 'field', id, name, occurrence, selector, text: value })
        const isNested = asArray(asRecord(asRecord(fields.fields[i])?.location)?.nested).length > 0
        if (isNested) continue
        const fieldLines = value.split(/\r\n?|\n/u).map(part => part.trim()).filter(Boolean)
        if (fieldLines.length === 0) continue
        const candidates: number[] = []
        for (let start = 0; start <= exportedLines.length - fieldLines.length; start++) {
          let ok = true
          for (let k = 0; k < fieldLines.length; k++) {
            const target = exportedLines[start + k]
            if (!target || target.claimed || target.text !== fieldLines[k]) {
              ok = false
              break
            }
          }
          if (ok) candidates.push(start)
        }
        const firstCandidate = candidates[0]
        if (firstCandidate !== undefined) {
          const chosen = fieldPara !== undefined
            ? (() => {
              const atOrAfter = candidates.filter(idx => idx >= fieldPara)
              const pool = atOrAfter.length > 0 ? atOrAfter : candidates
              const seed = pool[0] ?? firstCandidate
              return pool.reduce((best, cur) =>
                Math.abs(cur - fieldPara) < Math.abs(best - fieldPara) ? cur : best, seed)
            })()
            : firstCandidate
          for (let k = 0; k < fieldLines.length; k++) {
            const lineEntry = exportedLines[chosen + k]
            if (lineEntry) lineEntry.claimed = true
          }
          position.set(id, chosen)
        } else if (fieldPara !== undefined) {
          position.set(id, fieldPara)
        }
      }

      // 3. Every remaining unclaimed line in export-text is a true body paragraph at its real (page, line).
      const headings = new Set<string>()
      const collect = (nodes: unknown) => {
        for (const node of asArray(nodes)) {
          const record = asRecord(node)
          const heading = asString(record?.heading)
          if (heading) headings.add(heading.trim())
          collect(record?.children)
        }
      }
      collect(asRecord(structure?.structure)?.roots ?? structure?.roots)
      for (const [idx, entry] of exportedLines.entries()) {
        if (entry.claimed) continue
        const bare = entry.text.replace(/^(?:\d+\.)+\s*/u, '')
        const editableText = headings.has(bare) ? bare : entry.text
        const id = `page:${entry.page}/line:${entry.line}`
        position.set(id, idx)
        units.push({ kind: 'paragraph', id, page: entry.page, line: entry.line, text: entry.text, editableText })
      }

      if (sha256File(filePath) !== sourceSha256) throw new HwpKitError('source-changed', '원본이 변경되었습니다.')
      // Keep cell lines and paragraphs in true export order for occurrence-sensitive replacements.
      units.sort((a, b) => (position.get(a.id) ?? -1) - (position.get(b.id) ?? -1))
      return { sourcePath: filePath, sourceSha256, sourceVersion: opts.version ?? sourceSha256, format,
        readOnly: opts.readOnly ?? false, pageCount: text.pages.length, units,
        coverage: { level: 'partial', inspectedAreas: ['body_paragraphs', 'tables', 'fields'], uninspectedAreas } }
    })
  }

  /**
   * Run a private edit plan (single-phase or two-phase) and publish only the exact document
   * approved by the residual check.
   * @param inputPath - original authorized input.
   * @param outputPath - new copy destination.
   * @param opts - source fingerprint, Host steps, optional second-phase builder, verifier, roots and cancellation.
   * @returns committed fingerprints and byte count.
   */
  async stagePlanEdit(inputPath: string, outputPath: string, opts: HwpReadOptions & {
    readonly expectedSourceSha256: string
    readonly steps: readonly Readonly<Record<string, unknown>>[]
    readonly buildNextSteps?: (
      intermediate: HwpProtectionSource,
    ) => Promise<readonly Readonly<Record<string, unknown>>[]> | readonly Readonly<Record<string, unknown>>[]
    readonly verifyStagedCopy: (staged: HwpProtectionSource) => Promise<void>
    readonly workspaceRoot?: string
    readonly additionalRoots?: readonly string[]
  }): Promise<HwpStagedCopyResult> {
    if (!opts.steps.length && opts.buildNextSteps === undefined) {
      throw new HwpKitError('plan-invalid', '사본에 적용할 변경이 없습니다.')
    }
    assertNewCopyTarget(inputPath, outputPath, opts.expectedSourceSha256)
    if (opts.workspaceRoot) assertInsideWorkspace(resolve(outputPath), opts.workspaceRoot, opts.additionalRoots)
    if (!/\.(?:hwpx?|hml)$/iu.test(outputPath)) throw new HwpKitError('unsupported-format', '한글 문서 확장자를 지정하세요.')
    return withTempDir('morancode-hwp-shield-', async (dir) => {
      const ext = detectFormat(outputPath)
      const binPath = this.binary.requireBinary().path
      const runPhase = async (
        src: string, dst: string, steps: readonly Readonly<Record<string, unknown>>[],
        planName: string, checkInputSha: boolean,
      ): Promise<void> => {
        const planPath = join(dir, planName)
        writeFileSync(planPath, JSON.stringify({
          planVersion: '1.0',
          input: src,
          output: dst,
          ...(checkInputSha ? { preconditions: { inputSha256: opts.expectedSourceSha256 } } : {}),
          assertions: { verify: true, notFoundEmpty: true },
          steps,
        }), { encoding: 'utf8', mode: 0o600 })
        const res = await this.queue.execRhwp(binPath, ['run', planPath, '--json'], {
          password: opts.password, signal: opts.signal,
        })
        if (res.exitCode !== 0 || !existsSync(dst)) throw new HwpKitError('verify-failed', '사본 편집에 실패했습니다.')
      }

      let currentPath = inputPath
      let checkedSourceSha = false
      if (opts.steps.length > 0) {
        const phase1Out = join(dir, opts.buildNextSteps === undefined ? `staged.${ext}` : `phase1.${ext}`)
        await runPhase(inputPath, phase1Out, opts.steps, 'plan-phase1.json', true)
        currentPath = phase1Out
        checkedSourceSha = true
      }
      if (opts.buildNextSteps !== undefined) {
        const intermediate = await this.extractProtectionSource(currentPath, {
          password: opts.password, signal: opts.signal, readOnly: true,
        })
        const nextSteps = await opts.buildNextSteps(intermediate)
        if (nextSteps.length > 0) {
          const phase2Out = join(dir, `staged.${ext}`)
          await runPhase(currentPath, phase2Out, nextSteps, 'plan-phase2.json', !checkedSourceSha)
          currentPath = phase2Out
          checkedSourceSha = true
        } else if (!checkedSourceSha) {
          throw new HwpKitError('plan-invalid', '사본에 적용할 변경이 없습니다.')
        }
      }
      const staged = await this.extractProtectionSource(currentPath, { password: opts.password, signal: opts.signal, readOnly: true })
      await opts.verifyStagedCopy(staged)
      opts.signal?.throwIfAborted()
      if (sha256File(currentPath) !== staged.sourceSha256) throw new HwpKitError('verify-failed', '검사 후 사본이 변경되었습니다.')
      const result = commitTempOutputCreateOnly(currentPath, outputPath, inputPath, opts)
      return { outputPath, outputSha256: result.sha256, sourceSha256: opts.expectedSourceSha256, bytes: result.bytes }
    })
  }

  /**
   * Run read-only security probes (`injection`, `hidden-text`, `unicode`) on a document.
   * @param filePath - canonical document path.
   * @param opts - optional password and abort signal.
   * @returns aggregated security summary.
   */
  async scanSecurity(filePath: string, opts: HwpReadOptions = {}): Promise<HwpSecuritySummary> {
    const bin = this.binary.requireBinary()
    const [inj, hid, uni] = await Promise.all([
      this.queue.execRhwp(bin.path, ['inspect', 'injection', filePath, '--json'], opts).catch(() => undefined),
      this.queue.execRhwp(bin.path, ['inspect', 'hidden-text', filePath, '--json'], opts).catch(() => undefined),
      this.queue.execRhwp(bin.path, ['inspect', 'unicode', filePath, '--json'], opts).catch(() => undefined),
    ])
    const injList = asArray(inj?.json?.signals ?? inj?.json?.findings ?? inj?.json?.matches)
    const hidList = asArray(hid?.json?.findings ?? hid?.json?.items ?? hid?.json?.hiddenTexts)
    const uniList = asArray(uni?.json?.findings ?? uni?.json?.items ?? uni?.json?.matches)
    const signals = injList
      .map((entry) => {
        const rec = asRecord(entry)
        return asString(rec?.message) ?? asString(rec?.kind) ?? asString(rec?.pattern) ?? asString(rec?.text) ?? ''
      })
      .filter(Boolean)
      .slice(0, 10)
    const untrusted = injList.length > 0 || hidList.length > 0 || uniList.length > 0
      || inj?.json?.untrustedContent === true
    return {
      untrustedContent: untrusted,
      injectionCount: injList.length,
      injectionSignals: signals,
      hiddenTextCount: hidList.length,
      unicodeCount: uniList.length,
    }
  }

  /**
   * Collect layout anomaly entries for a document.
   * @param filePath - canonical document path.
   * @param opts - optional password, page index (0-based), and signal.
   * @returns array of normalized anomalies.
   */
  async checkLayoutAnomalies(
    filePath: string,
    opts: HwpReadOptions & { readonly page?: number | undefined } = {},
  ): Promise<readonly HwpLayoutAnomaly[]> {
    const bin = this.binary.requireBinary()
    const args = ['layout-anomaly', filePath, '--json']
    if (opts.page !== undefined) args.push('-p', String(opts.page))
    try {
      const res = await this.queue.execRhwp(bin.path, args, opts)
      return parseAnomalies(res.json)
    } catch {
      // Documents that cannot run geometry probes yield no fatal error here.
      return []
    }
  }

  /**
   * Render one page as SVG with 64 MiB LRU caching keyed by generation, path, SHA-256, and page.
   * @param filePath - canonical readable document path.
   * @param pageIndex - zero-based page index.
   * @param opts - optional password, priority, and abort signal.
   * @returns SVG string, page count, and SHA-256 fingerprint.
   */
  async renderPageSvg(
    filePath: string,
    pageIndex: number,
    opts: HwpReadOptions = {},
  ): Promise<{ readonly svg: string; readonly pageCount: number; readonly sha256: string }> {
    const bin = this.binary.requireBinary()
    const sha256 = sha256File(filePath)
    const cacheKey = `${this.generation}:${filePath}:${sha256}:p${String(pageIndex)}`
    const infoRes = await this.queue.execRhwp(bin.path, ['info', filePath, '--json'], opts)
    const pageCount = Math.max(1, asNumber(infoRes.json?.pageCount) ?? 1)
    const bounded = Math.min(Math.max(0, pageIndex), pageCount - 1)
    const cached = this.queue.getCachedSvg(cacheKey)
    if (cached !== undefined) return { svg: cached, pageCount, sha256 }
    const svg = await withTempDir('morancode-hwp-svg-', async (dir) => {
      await this.queue.execRhwp(bin.path, ['export-svg', filePath, '-p', String(bounded), '-o', dir, '--json'], opts)
      const svgFile = readdirSync(dir).find(file => file.endsWith('.svg'))
      if (svgFile === undefined) {
        throw new HwpKitError('command-failed', `페이지 ${String(bounded + 1)} SVG 렌더링 결과를 찾지 못했습니다.`)
      }
      return readFileSync(join(dir, svgFile), 'utf8')
    })
    this.queue.setCachedSvg(cacheKey, svg)
    return { svg, pageCount, sha256 }
  }

  /**
   * Render selected document pages to PNG (falling back to SVG if PNG is unavailable) inside a temp directory.
   * Leaves zero temporary files in the workspace.
   * @param filePath - canonical readable document path.
   * @param opts - page indices (0-based), dpi, anomaly toggle, password, and abort signal.
   * @returns rendered buffers and optional layout anomalies.
   */
  async renderPages(
    filePath: string,
    opts: HwpReadOptions & {
      readonly pages?: readonly number[] | undefined
      readonly dpi?: number | undefined
      readonly checkAnomalies?: boolean | undefined
    } = {},
  ): Promise<HwpRenderedPagesResult> {
    const bin = this.binary.requireBinary()
    const infoRes = await this.queue.execRhwp(bin.path, ['info', filePath, '--json'], opts)
    const pageCount = Math.max(1, asNumber(infoRes.json?.pageCount) ?? 1)
    const targets = opts.pages !== undefined && opts.pages.length > 0
      ? [...new Set(opts.pages.filter(p => p >= 0 && p < pageCount))]
      : Array.from({ length: Math.min(pageCount, 8) }, (_, idx) => idx)

    const probed = await this.binary.probe(bin.path)
    const preferPng = probed.capabilities.exportPng
    let format: 'png' | 'svg' = preferPng ? 'png' : 'svg'
    const pages: Array<{ page: number; data: Buffer; mediaType: 'image/png' | 'image/svg+xml' }> = []

    await withTempDir('morancode-hwp-render-', async (dir) => {
      for (const page of targets) {
        const pageDir = join(dir, `p${String(page)}`)
        mkdirSync(pageDir, { recursive: true })
        if (format === 'png') {
          try {
            const args = ['export-png', filePath, '-p', String(page), '-o', pageDir, '--json']
            if (opts.dpi !== undefined) args.push('--dpi', String(opts.dpi))
            await this.queue.execRhwp(bin.path, args, opts)
            const pngFile = readdirSync(pageDir).find(f => f.endsWith('.png'))
            if (pngFile !== undefined) {
              pages.push({ page, data: readFileSync(join(pageDir, pngFile)), mediaType: 'image/png' })
              continue
            }
          } catch {
            // Fall back to SVG when native-skia PNG rendering fails at runtime.
            format = 'svg'
          }
        }
        const svgDir = join(dir, `s${String(page)}`)
        mkdirSync(svgDir, { recursive: true })
        await this.queue.execRhwp(bin.path, ['export-svg', filePath, '-p', String(page), '-o', svgDir, '--json'], opts)
        const svgFile = readdirSync(svgDir).find(f => f.endsWith('.svg'))
        if (svgFile === undefined) {
          throw new HwpKitError('command-failed', `페이지 ${String(page + 1)} 렌더링 결과를 생성하지 못했습니다.`)
        }
        pages.push({ page, data: readFileSync(join(svgDir, svgFile)), mediaType: 'image/svg+xml' })
      }
    })

    const anomalies = opts.checkAnomalies === true ? await this.checkLayoutAnomalies(filePath, opts) : []
    return { format, pageCount, pages, anomalies }
  }

  /**
   * Validate and optionally commit a declarative `rhwp run` edit plan atomically.
   * Writes to a temporary file, verifies IR integrity, checks destination CAS SHA-256,
   * optionally creates `.bak`, and replaces the target file only after every check passes.
   * @param inputPath - canonical readable source document path.
   * @param outputPath - canonical writable destination path.
   * @param opts - plan steps, CAS hash, dry-run flag, verification toggle, and backup toggle.
   * @returns structured journal and summary counts.
   */
  async planEdit(
    inputPath: string,
    outputPath: string,
    opts: HwpPlanEditOptions,
  ): Promise<HwpPlanEditResult> {
    if (opts.steps.length === 0) {
      throw new HwpKitError('plan-invalid', '적용할 편집 step이 최소 1개 필요합니다.')
    }
    const bin = this.binary.requireBinary()
    const dryRun = opts.dryRun === true
    const verify = opts.verify !== false
    const ext = formatExtensionForOutput(outputPath, detectFormat(inputPath))
    const counts = countSteps(opts.steps)

    return withTempDir('morancode-hwp-plan-', async (dir) => {
      const tempOut = join(dir, `staged.${ext}`)
      const planPath = join(dir, 'plan.json')
      const plan: Record<string, unknown> = {
        planVersion: '1.0',
        input: inputPath,
        output: tempOut,
        ...(opts.inputSha256 ? { preconditions: { inputSha256: opts.inputSha256 } } : {}),
        assertions: { verify, notFoundEmpty: true },
        steps: opts.steps,
      }
      writeFileSync(planPath, JSON.stringify(plan, null, 2), { encoding: 'utf8', mode: 0o600 })
      const args = ['run', planPath, '--json', ...(dryRun ? ['--dry-run'] : [])]
      const res = await this.queue.execRhwp(bin.path, args, {
        password: opts.password,
        signal: opts.signal,
      })
      const journal = res.json ?? { raw: res.stdout }

      if (res.exitCode === 3 && journal.preconditionFailed !== undefined) {
        throw new HwpKitError(
          'precondition-failed',
          '조회한 뒤 다른 프로그램에서 원본 파일이 변경되었습니다. 원본을 유지했으니 최신 파일을 다시 읽으세요.',
          { preconditionFailed: journal.preconditionFailed, nextCall: journal.nextCall },
        )
      }
      if (res.exitCode === 2 || asArray(journal.invalid).length > 0) {
        const invalid = asArray(journal.invalid)
        const reasons = invalid
          .map(item => asString(asRecord(item)?.reason) ?? '')
          .filter(Boolean)
          .join('; ')
        throw new HwpKitError(
          'plan-invalid',
          reasons || asString(journal.error) || '편집 계획 선검증에 실패했습니다. 원본은 변경되지 않았습니다.',
          { invalid, journal },
        )
      }
      if (res.exitCode === 3) {
        throw new HwpKitError(
          'verify-failed',
          asString(journal.error) || '구조 검증(verify)에 실패해 임시 작업본을 버리고 원본을 유지했습니다.',
          { journal },
        )
      }
      if (res.exitCode !== 0) {
        throw new HwpKitError(
          'command-failed',
          asString(journal.error) || res.stderr || '편집 계획 실행에 실패했습니다.',
          { journal },
        )
      }
      if (dryRun) {
        return { ok: true, dryRun: true, outputPath, journal, counts }
      }
      if (!existsSync(tempOut)) {
        throw new HwpKitError('verify-failed', '임시 작업본이 생성되지 않았습니다. 원본을 유지했습니다.')
      }
      const sameFile = resolve(inputPath) === resolve(outputPath)
      const committed = commitTempOutput(tempOut, outputPath, {
        ...(sameFile && opts.inputSha256 ? { expectedTargetSha256: opts.inputSha256 } : {}),
        backupOriginal: opts.backupOriginal,
      })
      return {
        ok: true,
        dryRun: false,
        outputPath,
        outputSha256: committed.sha256,
        ...(committed.backupPath === undefined ? {} : { backupPath: committed.backupPath }),
        journal,
        counts,
      }
    })
  }

  /**
   * Execute a sequence of structural or formatting `rhwp edit` operations inside an isolated
   * temporary chain (`step0 → step1 → ...`) and commit atomically only when all steps succeed.
   * Supports `replace_image` by composing `delete-picture` + `insert-picture` (or `insert-image`).
   * @param inputPath - canonical readable source path.
   * @param outputPath - canonical writable destination path.
   * @param ops - ordered edit operations.
   * @param opts - backup flag, CAS hash, password, and cancellation signal.
   * @returns commit metadata and per-operation envelopes.
   */
  async editOperations(
    inputPath: string,
    outputPath: string,
    ops: readonly HwpEditOp[],
    opts: {
      readonly backupOriginal: boolean
      readonly expectedInputSha256?: string | undefined
      readonly password?: string | undefined
      readonly signal?: AbortSignal | undefined
    },
  ): Promise<HwpStructuralEditResult> {
    if (ops.length === 0) {
      throw new HwpKitError('plan-invalid', '적용할 편집 연산이 최소 1개 필요합니다.')
    }
    const bin = this.binary.requireBinary()
    const ext = formatExtensionForOutput(outputPath, detectFormat(inputPath))
    const inputSha = sha256File(inputPath)
    if (opts.expectedInputSha256 !== undefined && inputSha.toLowerCase() !== opts.expectedInputSha256.toLowerCase()) {
      throw new HwpKitError(
        'precondition-failed',
        '조회한 뒤 다른 프로그램에서 원본 파일이 변경되었습니다. 원본을 유지했으니 최신 파일을 다시 읽으세요.',
        { expected: opts.expectedInputSha256, actual: inputSha },
      )
    }

    return withTempDir('morancode-hwp-edit-', async (dir) => {
      let current = join(dir, `step-0.${ext}`)
      if (formatExtensionForOutput(inputPath, 'hwpx') === ext) {
        copyFileSync(inputPath, current)
      } else {
        const convCmd = ext === 'hwpx' ? 'export-hwpx' : 'convert'
        const convRes = await this.queue.execRhwp(bin.path, [convCmd, inputPath, current, '--json'], {
          password: opts.password,
          signal: opts.signal,
        })
        if (convRes.exitCode !== 0 || !existsSync(current)) {
          throw new HwpKitError('command-failed', convRes.stderr || '편집용 작업본 변환에 실패했습니다.')
        }
      }

      const results: Readonly<Record<string, unknown>>[] = []
      let stepIndex = 0
      for (const item of ops) {
        const subcmd = normalizeEditSubcommand(item.op)
        if (subcmd === 'replace-image') {
          const p = item.params ?? {}
          const delOut = join(dir, `step-${String(stepIndex + 1)}a.${ext}`)
          const delArgs = ['edit', 'delete-picture', current, ...extractFlags({
            section: p.section ?? 0,
            para: p.para ?? 0,
            ctrl: p.ctrl ?? 0,
          }), '-o', delOut, '--json']
          const delRes = await this.queue.execRhwp(bin.path, delArgs, {
            password: opts.password,
            signal: opts.signal,
          })
          if (delRes.exitCode !== 0 || !existsSync(delOut)) {
            throw new HwpKitError('command-failed', delRes.stderr || asString(delRes.json?.error) || '기존 그림 삭제에 실패했습니다.')
          }
          const insOut = join(dir, `step-${String(stepIndex + 1)}b.${ext}`)
          const insCmd = p.page !== undefined ? 'insert-image' : 'insert-picture'
          const insParams = p.page !== undefined
            ? { image: p.image, page: p.page, x: p.x ?? 0, y: p.y ?? 0, width: p.width, height: p.height }
            : { image: p.image, section: p.section ?? 0, para: p.para ?? 0, offset: p.offset ?? 0, table: p.table, row: p.row, col: p.col }
          const insRes = await this.queue.execRhwp(bin.path, ['edit', insCmd, delOut, ...extractFlags(insParams), '-o', insOut, '--json'], {
            password: opts.password,
            signal: opts.signal,
          })
          if (insRes.exitCode !== 0 || !existsSync(insOut)) {
            throw new HwpKitError('command-failed', insRes.stderr || asString(insRes.json?.error) || '새 그림 삽입에 실패했습니다.')
          }
          results.push({ op: 'replace_image', deleted: delRes.json ?? {}, inserted: insRes.json ?? {} })
          current = insOut
          stepIndex += 1
          continue
        }

        const nextOut = join(dir, `step-${String(stepIndex + 1)}.${ext}`)
        const params = subcmd === 'redact' && item.params?.noRaw === undefined
          ? { ...(item.params ?? {}), noRaw: true }
          : item.params
        const args = ['edit', subcmd, current, ...extractFlags(params), '-o', nextOut, '--json']
        const res = await this.queue.execRhwp(bin.path, args, {
          password: opts.password,
          signal: opts.signal,
        })
        if (res.exitCode !== 0 || !existsSync(nextOut)) {
          throw new HwpKitError(
            res.exitCode === 3 ? 'verify-failed' : 'command-failed',
            asString(res.json?.error) || res.stderr || `편집(${subcmd}) 실행에 실패했습니다. 원본은 변경되지 않았습니다.`,
            { op: subcmd, result: res.json },
          )
        }
        results.push(res.json ?? { op: subcmd, ok: true })
        current = nextOut
        stepIndex += 1
      }

      // Final structural sanity probe before touching the destination path.
      const checkRes = await this.queue.execRhwp(bin.path, ['info', current, '--json'], { signal: opts.signal })
      if (checkRes.exitCode !== 0) {
        throw new HwpKitError('verify-failed', '편집 결과 문서 무결성 검증에 실패해 원본을 유지했습니다.')
      }

      const sameFile = resolve(inputPath) === resolve(outputPath)
      const committed = commitTempOutput(current, outputPath, {
        ...(sameFile ? { expectedTargetSha256: inputSha } : {}),
        backupOriginal: opts.backupOriginal,
      })
      return {
        outputPath,
        outputSha256: committed.sha256,
        ...(committed.backupPath === undefined ? {} : { backupPath: committed.backupPath }),
        operationCount: ops.length,
        results,
      }
    })
  }

  /**
   * Create a new HWPX/HWP5 document from a `scaffold` specification (automatically enforcing `version: "1"`).
   * @param outputPath - canonical writable destination path.
   * @param spec - scaffold specification (`title`, `blocks`, optional `font`, `page_size`, `outline_numbering`).
   * @param opts - backup flag and abort signal.
   * @returns committed output metadata and scaffold summary.
   */
  async createFromScaffold(
    outputPath: string,
    spec: Readonly<Record<string, unknown>>,
    opts: { readonly backupOriginal: boolean; readonly signal?: AbortSignal | undefined },
  ): Promise<{
    readonly outputPath: string
    readonly sha256: string
    readonly bytes: number
    readonly envelope: Readonly<Record<string, unknown>>
  }> {
    const bin = this.binary.requireBinary()
    const ext = formatExtensionForOutput(outputPath, 'hwpx')
    return withTempDir('morancode-hwp-scaffold-', async (dir) => {
      const specPath = join(dir, 'spec.json')
      const hwpxPath = join(dir, 'doc.hwpx')
      const normalizedSpec = { ...spec, version: '1' }
      writeFileSync(specPath, JSON.stringify(normalizedSpec, null, 2), 'utf8')
      const res = await this.queue.execRhwp(bin.path, ['scaffold', specPath, '-o', hwpxPath, '--json'], { signal: opts.signal })
      if (res.exitCode !== 0 || !existsSync(hwpxPath)) {
        throw new HwpKitError('command-failed', res.stderr || asString(res.json?.error) || '문서 개요(scaffold) 생성에 실패했습니다.')
      }
      let finalTemp = hwpxPath
      if (ext === 'hwp') {
        const hwpPath = join(dir, 'doc.hwp')
        const conv = await this.queue.execRhwp(bin.path, ['convert', hwpxPath, hwpPath, '--verify', '--json'], { signal: opts.signal })
        if (conv.exitCode !== 0 || !existsSync(hwpPath)) {
          throw new HwpKitError('command-failed', conv.stderr || 'HWP5 형식 변환에 실패했습니다.')
        }
        finalTemp = hwpPath
      }
      const committed = commitTempOutput(finalTemp, outputPath, { backupOriginal: opts.backupOriginal })
      return { outputPath, sha256: committed.sha256, bytes: committed.bytes, envelope: res.json ?? {} }
    })
  }

  /**
   * Import a PDF into an editable HWPX or HWP5 document via `rhwp import-pdf`.
   * @param pdfPath - canonical readable PDF path.
   * @param outputPath - canonical writable destination path.
   * @param opts - optional page range, layout mode, backup flag, and abort signal.
   * @returns committed output metadata and import envelope.
   */
  async createFromPdf(
    pdfPath: string,
    outputPath: string,
    opts: {
      readonly sourcePages?: string | undefined
      readonly layout?: string | undefined
      readonly backupOriginal: boolean
      readonly signal?: AbortSignal | undefined
    },
  ): Promise<{
    readonly outputPath: string
    readonly sha256: string
    readonly bytes: number
    readonly envelope: Readonly<Record<string, unknown>>
  }> {
    const bin = this.binary.requireBinary()
    const ext = formatExtensionForOutput(outputPath, 'hwpx')
    return withTempDir('morancode-hwp-pdf-in-', async (dir) => {
      const tempOut = join(dir, `imported.${ext}`)
      const args = ['import-pdf', pdfPath, tempOut, '--json']
      if (opts.sourcePages) args.push('--source-pages', opts.sourcePages)
      if (opts.layout) args.push('--layout', opts.layout)
      const res = await this.queue.execRhwp(bin.path, args, { signal: opts.signal })
      if (res.exitCode !== 0 || !existsSync(tempOut)) {
        throw new HwpKitError('command-failed', res.stderr || asString(res.json?.error) || 'PDF 가져오기에 실패했습니다.')
      }
      const committed = commitTempOutput(tempOut, outputPath, { backupOriginal: opts.backupOriginal })
      return { outputPath, sha256: committed.sha256, bytes: committed.bytes, envelope: res.json ?? {} }
    })
  }

  /**
   * Convert or exchange data with CSV / PDF / HWPX / HWP5 / Markdown / page extraction.
   * Honors `rhwp`'s 0-based `--table` and 1-based `--chart` / `--from` / `--to` indexing.
   * @param inputPath - canonical readable input path.
   * @param outputPath - canonical writable output path.
   * @param operation - conversion operation kind.
   * @param opts - indices, csv source path, structure toggle, backup flag, password, and signal.
   * @returns committed output path, bytes, and format label.
   */
  async convertDocument(
    inputPath: string,
    outputPath: string,
    operation: HwpExportOperation,
    opts: {
      readonly tableIndex?: number | undefined
      readonly chartIndex?: number | undefined
      readonly csvPath?: string | undefined
      readonly structure?: boolean | undefined
      readonly fromPage?: number | undefined
      readonly toPage?: number | undefined
      readonly backupOriginal: boolean
      readonly password?: string | undefined
      readonly signal?: AbortSignal | undefined
    },
  ): Promise<{
    readonly outputPath: string
    readonly bytes: number
    readonly format: string
    readonly envelope: Readonly<Record<string, unknown>>
  }> {
    const bin = this.binary.requireBinary()
    const ext = formatExtensionForOutput(outputPath, 'hwpx')
    return withTempDir('morancode-hwp-conv-', async (dir) => {
      let tempOut = join(dir, `out.${ext}`)
      let args: string[] = []
      switch (operation) {
        case 'export_pdf':
          args = ['export-pdf', inputPath, '-o', tempOut, '--json']
          break
        case 'export_hwpx':
          args = ['export-hwpx', inputPath, tempOut, '--verify', '--json']
          break
        case 'convert_hwp5':
          args = ['convert', inputPath, tempOut, '--verify', '--json']
          break
        case 'export_markdown': {
          const mdDir = join(dir, 'md')
          mkdirSync(mdDir, { recursive: true })
          const res = await this.queue.execRhwp(bin.path, ['export-markdown', inputPath, '-o', mdDir, '--json'], {
            password: opts.password,
            signal: opts.signal,
          })
          const mdFiles = readdirSync(mdDir).filter(f => f.endsWith('.md')).sort()
          if (res.exitCode !== 0 || mdFiles.length === 0) {
            throw new HwpKitError('command-failed', res.stderr || 'Markdown 내보내기에 실패했습니다.')
          }
          const combined = mdFiles.map(f => readFileSync(join(mdDir, f), 'utf8')).join('\n\n---\n\n')
          tempOut = join(dir, 'out.md')
          writeFileSync(tempOut, combined, 'utf8')
          const committed = commitTempOutput(tempOut, outputPath, { backupOriginal: opts.backupOriginal })
          return { outputPath, bytes: committed.bytes, format: 'md', envelope: res.json ?? {} }
        }
        case 'table_to_csv':
          args = ['table-to-csv', inputPath, '--table', String(opts.tableIndex ?? 0), '-o', tempOut, '--bom', '--json']
          break
        case 'csv_to_table':
          if (!opts.csvPath) throw new HwpKitError('plan-invalid', 'csv_to_table에는 csvPath가 필요합니다.')
          args = ['csv-to-table', inputPath, '--csv', opts.csvPath, '--table', String(opts.tableIndex ?? 0), '-o', tempOut, '--verify', '--json']
          break
        case 'chart_to_csv':
          args = ['chart-to-csv', inputPath, '--chart', String(opts.chartIndex ?? 1), '-o', tempOut, '--bom', '--json']
          break
        case 'csv_to_chart':
          if (!opts.csvPath) throw new HwpKitError('plan-invalid', 'csv_to_chart에는 csvPath가 필요합니다.')
          args = [
            'csv-to-chart', inputPath, '--csv', opts.csvPath, '--chart', String(opts.chartIndex ?? 1),
            ...(opts.structure === true ? ['--structure'] : []),
            '-o', tempOut, '--verify', '--json',
          ]
          break
        case 'extract_pages':
          args = [
            'extract-pages', inputPath, tempOut,
            '--from', String(opts.fromPage ?? 1),
            '--to', String(opts.toPage ?? opts.fromPage ?? 1),
            '--json',
          ]
          break
      }
      const res = await this.queue.execRhwp(bin.path, args, {
        password: opts.password,
        signal: opts.signal,
      })
      if (res.exitCode !== 0 || !existsSync(tempOut)) {
        const msg = asString(res.json?.error) || res.stderr || `${operation} 변환에 실패했습니다.`
        throw new HwpKitError(res.exitCode === 3 ? 'verify-failed' : 'command-failed', msg, { envelope: res.json })
      }
      const committed = commitTempOutput(tempOut, outputPath, { backupOriginal: opts.backupOriginal })
      return {
        outputPath,
        bytes: committed.bytes,
        format: ext,
        envelope: res.json ?? {},
      }
    })
  }

  /**
   * Run integrated verification (`verify`, `ir-diff`, `layout-anomaly`, `render-diff`, security).
   * Treats `ir-diff` exit code 3 as a normal comparison result (`identical: false`).
   * @param filePath - canonical readable target file path.
   * @param opts - expectation flags and comparison target.
   * @returns structured pass/warn/fail report.
   */
  async verifyDocument(filePath: string, opts: HwpVerifyOptions = {}): Promise<HwpVerifyResult> {
    const bin = this.binary.requireBinary()
    const readOpts: HwpReadOptions = { password: opts.password, signal: opts.signal }

    let verifyEnv: Readonly<Record<string, unknown>> | undefined
    let verifyFailed = false
    const vArgs = ['verify', filePath]
    if (opts.expectPages !== undefined) vArgs.push('--expect-pages', String(opts.expectPages))
    if (opts.minPages !== undefined) vArgs.push('--expect-min-pages', String(opts.minPages))
    if (opts.maxPages !== undefined) vArgs.push('--expect-max-pages', String(opts.maxPages))
    if (opts.minChars !== undefined) vArgs.push('--expect-min-chars', String(opts.minChars))
    if (opts.minTables !== undefined) vArgs.push('--expect-min-tables', String(opts.minTables))
    if (opts.tableCount !== undefined) vArgs.push('--expect-table-count', String(opts.tableCount))
    for (const s of opts.contains ?? []) vArgs.push('--expect-contains', s)
    for (const s of opts.notContains ?? []) vArgs.push('--expect-not-contains', s)
    for (const f of opts.fields ?? []) vArgs.push('--expect-field', f)
    if (opts.format !== undefined) vArgs.push('--expect-format', opts.format)
    if (vArgs.length > 2) {
      vArgs.push('--json')
      const vRes = await this.queue.execRhwp(bin.path, vArgs, readOpts)
      verifyEnv = vRes.json ?? {}
      if (vRes.exitCode !== 0 || verifyEnv.verdict === 'fail') verifyFailed = true
    }

    let irDiff: Readonly<Record<string, unknown>> | undefined
    let irDiffCount = 0
    if (opts.compareTo !== undefined) {
      const diffRes = await this.queue.execRhwp(bin.path, ['ir-diff', opts.compareTo, filePath, '--json'], readOpts)
      irDiff = diffRes.json ?? {}
      irDiffCount = asNumber(irDiff.diffCount) ?? 0
    }

    let renderDiff: Readonly<Record<string, unknown>> | undefined
    let renderWarn = false
    if (opts.compareTo !== undefined && opts.checkRenderDiff === true) {
      const rRes = await this.queue.execRhwp(bin.path, ['render-diff', opts.compareTo, filePath, '--json'], readOpts)
      renderDiff = rRes.json ?? {}
      if (rRes.exitCode === 3) renderWarn = true
    }

    const anomalies = opts.checkLayout !== false ? await this.checkLayoutAnomalies(filePath, readOpts) : []
    const security = opts.checkSecurity === true ? await this.scanSecurity(filePath, readOpts) : undefined
    const hasWarn = anomalies.length > 0
      || renderWarn
      || (security !== undefined && (security.injectionCount > 0 || security.hiddenTextCount > 0))
    const verdict: HwpVerifyResult['verdict'] = verifyFailed ? 'fail' : hasWarn ? 'warn' : 'pass'

    return {
      verdict,
      ...(verifyEnv === undefined ? {} : { verify: verifyEnv }),
      ...(irDiff === undefined ? {} : { irDiff }),
      irDiffCount,
      ...(renderDiff === undefined ? {} : { renderDiff }),
      anomalies,
      ...(security === undefined ? {} : { security }),
    }
  }

  /**
   * Extract editable fields, tables, checkboxes, and paragraphs for the direct-edit sidebar viewer.
   * @param filePath - canonical readable document path.
   * @param opts - version token, readOnly flag, password, and signal.
   * @returns direct-edit view model with CAS SHA-256 fingerprint.
   */
  async getDirectEditModel(
    filePath: string,
    opts: HwpReadOptions & { readonly version: string; readonly readOnly: boolean },
  ): Promise<HwpDirectEditModel> {
    const bin = this.binary.requireBinary()
    const sha256 = sha256File(filePath)
    const [fieldsRes, tablesRes, textRes, structRes] = await Promise.all([
      this.queue.execRhwp(bin.path, ['fields', filePath, '--json'], opts),
      this.queue.execRhwp(bin.path, ['export-tables', filePath, '--json'], opts),
      this.queue.execRhwp(bin.path, ['export-text', filePath, '--json'], opts),
      this.queue.execRhwp(bin.path, ['export-structure', filePath, '--json'], opts).catch(() => undefined),
    ])
    const fields = parseFields(fieldsRes.json)
    const tables = parseTables(tablesRes.json)
    const allText = asArray(textRes.json?.pages)
      .map(p => asString(asRecord(p)?.text) ?? '')
      .join('\n')

    const checkboxes: HwpEditableCheckbox[] = []
    let uncheckedIdx = 0
    for (const match of allText.matchAll(/[□☑]/gu)) {
      const idx = match.index
      const ch = match[0]
      const ctxSnippet = allText.slice(Math.max(0, idx - 8), Math.min(allText.length, idx + 20)).replace(/\s+/gu, ' ').trim()
      if (ch === '□') {
        checkboxes.push({ occurrence: uncheckedIdx, checked: false, context: ctxSnippet })
        uncheckedIdx += 1
      } else {
        checkboxes.push({ occurrence: -1, checked: true, context: ctxSnippet })
      }
    }

    const headings = new Set<string>()
    const roots = asArray(asRecord(structRes?.json?.structure)?.roots)
    for (const node of roots) {
      const h = asString(asRecord(node)?.heading)
      if (h !== undefined && h.trim() !== '') headings.add(h.trim())
    }
    const paragraphs: HwpEditableParagraph[] = []
    const lines = allText.split(/\r?\n/u).map(l => l.trim()).filter(Boolean)
    const cellTextSet = new Set(tables.flatMap(t => t.cells.map(c => c.text.trim())).filter(Boolean))
    for (const line of lines) {
      if (paragraphs.length >= 24) break
      if (cellTextSet.has(line)) continue
      paragraphs.push({
        index: paragraphs.length,
        text: line,
        kind: headings.has(line) || paragraphs.length === 0 ? 'heading' : 'paragraph',
      })
    }

    return {
      absolutePath: filePath,
      sha256,
      version: opts.version,
      format: detectFormat(filePath),
      readOnly: opts.readOnly,
      fields,
      tables,
      checkboxes,
      paragraphs,
    }
  }

  /**
   * Commit edits from the direct-edit sidebar mode via an atomic `planEdit` transaction,
   * then re-run `layout-anomaly` when `autoLayoutCheck` is enabled.
   * @param filePath - canonical readable/writable document path.
   * @param opts - expected SHA-256, updates, backup/autoLayout policies, password, and signal.
   * @returns commit summary and updated SHA-256.
   */
  async applyDirectEdit(
    filePath: string,
    opts: {
      readonly expectedSha256: string
      readonly fieldValues?: Readonly<Record<string, string>> | undefined
      readonly cellUpdates?: readonly {
        readonly table: number
        readonly row: number
        readonly col: number
        readonly text: string
      }[] | undefined
      readonly textReplacements?: readonly {
        readonly find: string
        readonly replace: string
        readonly occurrence?: number | undefined
      }[] | undefined
      readonly checkBoxes?: readonly number[] | undefined
      readonly backupOriginal: boolean
      readonly autoLayoutCheck: boolean
      readonly password?: string | undefined
      readonly signal?: AbortSignal | undefined
    },
  ): Promise<HwpDirectEditResult> {
    const steps: Record<string, unknown>[] = []
    if (opts.fieldValues !== undefined && Object.keys(opts.fieldValues).length > 0) {
      steps.push({ action: 'fill_fields', data: opts.fieldValues })
    }
    for (const cell of opts.cellUpdates ?? []) {
      steps.push({ action: 'set_cell', table: cell.table, row: cell.row, col: cell.col, text: cell.text })
    }
    for (const rep of opts.textReplacements ?? []) {
      if (rep.find !== '' && rep.find !== rep.replace) {
        steps.push({
          action: 'replace_text',
          find: rep.find,
          replace: rep.replace,
          ...(rep.occurrence === undefined ? {} : { occurrence: rep.occurrence }),
        })
      }
    }
    for (const boxIdx of [...(opts.checkBoxes ?? [])].sort((a, b) => b - a)) {
      if (boxIdx >= 0) steps.push({ action: 'set_checkbox', occurrence: boxIdx })
    }
    if (steps.length === 0) {
      return { ok: true, sha256: sha256File(filePath), changedCount: 0, anomalies: [] }
    }
    const result = await this.planEdit(filePath, filePath, {
      inputSha256: opts.expectedSha256,
      steps,
      verify: true,
      backupOriginal: opts.backupOriginal,
      password: opts.password,
      signal: opts.signal,
    })
    const anomalies = opts.autoLayoutCheck
      ? await this.checkLayoutAnomalies(filePath, { password: opts.password, signal: opts.signal })
      : []
    return {
      ok: true,
      sha256: result.outputSha256 ?? sha256File(filePath),
      ...(result.backupPath === undefined ? {} : { backupPath: result.backupPath }),
      changedCount: steps.length,
      anomalies,
    }
  }

  /**
   * Preview headers and up to 5 sample rows from a CSV, JSONL, or Excel (`.xlsx`) data source.
   * @param fileName - source filename (extension selects parser).
   * @param bytes - raw file bytes.
   * @param sheetName - optional Excel worksheet name.
   * @returns preview metadata for UI mapping.
   */
  previewBatchData(fileName: string, bytes: Uint8Array, sheetName?: string): HwpBatchPreviewResult {
    const parsed = parseTabularBytes(fileName, bytes, sheetName)
    return {
      fileName: basename(fileName),
      sheets: parsed.sheets,
      ...(parsed.activeSheet === undefined ? {} : { activeSheet: parsed.activeSheet }),
      columns: parsed.columns,
      rowCount: parsed.rows.length,
      sampleRows: parsed.rows.slice(0, 5),
    }
  }

  /**
   * Run CSV / JSONL / Excel mail-merge batch document generation via `rhwp batch fill --verify`.
   * @param formPath - canonical path to the form document (`.hwp` or `.hwpx`).
   * @param dataSource - either disk path or in-memory bytes + filename.
   * @param outputDir - canonical writable output directory inside the workspace.
   * @param opts - optional columnMap, sheet, nameField, dryRun, password, and signal.
   * @returns aggregate counts and per-row journal.
   */
  async runBatchFill(
    formPath: string,
    dataSource: { readonly filePath: string } | { readonly fileName: string; readonly bytes: Uint8Array },
    outputDir: string,
    opts: {
      readonly sheet?: string | undefined
      readonly columnMap?: Readonly<Record<string, string>> | undefined
      readonly nameField?: string | undefined
      readonly dryRun?: boolean | undefined
      readonly password?: string | undefined
      readonly signal?: AbortSignal | undefined
    } = {},
  ): Promise<HwpBatchFillResult> {
    const bin = this.binary.requireBinary()
    const parsed = 'filePath' in dataSource
      ? parseTabularFile(dataSource.filePath, opts.sheet)
      : parseTabularBytes(dataSource.fileName, dataSource.bytes, opts.sheet)
    if (parsed.rows.length === 0) {
      throw new HwpKitError('plan-invalid', '일괄 생성 데이터에 처리할 행이 없습니다.')
    }
    const dryRun = opts.dryRun === true
    if (!dryRun) mkdirSync(outputDir, { recursive: true })

    return withTempDir('morancode-hwp-batch-', async (dir) => {
      const jsonlPath = join(dir, 'rows.jsonl')
      const stageOutDir = dryRun ? join(dir, 'dry') : outputDir
      mkdirSync(stageOutDir, { recursive: true })
      writeFileSync(jsonlPath, serializeBatchJsonl(parsed.rows, opts.columnMap), 'utf8')
      const args = [
        'batch', 'fill',
        '--form', formPath,
        '--data', jsonlPath,
        '--out-dir', stageOutDir,
        ...(opts.nameField ? ['--name-field', opts.nameField] : []),
        ...(dryRun ? ['--dry-run'] : ['--verify']),
        '--json',
      ]
      const res = await this.queue.execRhwp(bin.path, args, {
        password: opts.password,
        signal: opts.signal,
        acceptedExitCodes: [0, 2, 3],
      })
      const rows: HwpBatchRowResult[] = []
      let succeeded = 0
      let failed = 0
      for (const line of res.stdout.split(/\r?\n/u)) {
        const trimmed = line.trim()
        if (!trimmed.startsWith('{')) continue
        try {
          const rec = JSON.parse(trimmed) as Readonly<Record<string, unknown>>
          const rowIndex = asNumber(rec.row) ?? rows.length
          const notFound = asArray(rec.notFound).filter((item): item is string => typeof item === 'string')
          const errText = asString(rec.error)
          const verify = asRecord(rec.verify)
          const ok = errText === undefined && (verify === undefined || verify.identical !== false)
          if (ok) succeeded += 1
          else failed += 1
          const outPath = asString(rec.output)
          rows.push({
            row: rowIndex,
            ok,
            ...(!dryRun && outPath !== undefined ? { output: outPath } : {}),
            filledCount: asNumber(rec.filledCount) ?? 0,
            notFound,
            ...(errText === undefined ? {} : { error: errText }),
          })
        } catch {
          // Ignore non-JSON progress lines emitted by batch stdout.
        }
      }
      if (rows.length === 0 && res.exitCode !== 0) {
        throw new HwpKitError('command-failed', res.stderr || '일괄 생성 실행에 실패했습니다.')
      }
      const statOk = !dryRun ? statSync(outputDir).isDirectory() : true
      void statOk
      return {
        dryRun,
        outputDir,
        totalRows: parsed.rows.length,
        succeeded,
        failed,
        rows: rows.slice(0, 100),
      }
    })
  }
}
