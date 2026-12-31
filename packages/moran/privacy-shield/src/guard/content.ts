/**
 * Content block extraction, cross-block concatenation (matching `toWireRequest()`),
 * attachment digesting, and selective UTF-16 offset masking utilities.
 * @module @morancode/privacy-shield/guard/content
 */

import type { ContentBlock, GenerateOptions, ImageBlock } from '@deepseek-ai/dsh-llm'
import type { PrivacySegment, PrivacyWireFinding } from '../types.ts'
import { HIGH_RISK_RAW_BLOCK_TYPES, hmacDigest } from './ledger.ts'

const SUPPORTED_BLOCK_TYPES: ReadonlySet<string> = new Set([
  'text',
  'reasoning',
  'image',
  'file',
  'tool-call',
  'tool-addition',
  'tool-removal',
])

const MAX_SCHEMA_DEPTH = 32

/** One outbound segment tagged with whether it originates from system/runtime-context slots. */
export interface OutboundInspectSegment extends PrivacySegment {
  readonly isSystemOrContext: boolean
  /** Candidate single-message approval scope ids (`source.rpcId`, `message.id`) when backed by one message. */
  readonly approvalScopeIds?: readonly string[]
}

/** Complete outbound extraction report for `llm/stream` and `registerDispatchGuard`. */
export interface OutboundExtraction {
  readonly segments: readonly OutboundInspectSegment[]
  readonly unsupportedBlockTypes: readonly string[]
  readonly rawImageBlocks: readonly ImageBlock[]
}

/**
 * Extract inspection segments from a block array, including a concatenated text segment
 * whenever multiple text blocks are present (prevents cross-block split PII bypasses).
 * @param blocks - ordered content blocks.
 * @param idPrefix - unique segment identifier prefix.
 * @param role - role label forwarded to the sidecar.
 * @returns segments covering individual text blocks, adjacent joined text, and file names.
 */
export function extractInspectSegmentsFromBlocks(
  blocks: readonly ContentBlock[],
  idPrefix: string,
  role: string,
): PrivacySegment[] {
  const segments: PrivacySegment[] = []
  const textParts: string[] = []
  for (let i = 0; i < blocks.length; i++) {
    const block = blocks[i]
    if (block === undefined) continue
    switch (block.type) {
      case 'text':
        if (block.text !== '') {
          segments.push({ id: `${idPrefix}.b${String(i)}`, role, text: block.text })
          textParts.push(block.text)
        }
        break
      case 'file':
        if (block.attachment.name !== '') {
          segments.push({ id: `${idPrefix}.f${String(i)}`, role, text: block.attachment.name })
        }
        break
      default:
        break
    }
  }
  if (textParts.length > 1) {
    segments.push({ id: `${idPrefix}.joined`, role, text: textParts.join('') })
  }
  return segments
}

function collectJsonStrings(
  value: unknown,
  prefix: string,
  role: string,
  out: OutboundInspectSegment[],
  seen: Set<object>,
  depth: number,
): void {
  if (depth > MAX_SCHEMA_DEPTH || value === null || value === undefined) return
  if (typeof value === 'string') {
    if (value !== '') {
      out.push({ id: prefix, role, text: value, isSystemOrContext: false })
    }
    return
  }
  if (typeof value !== 'object') return
  if (seen.has(value)) return
  seen.add(value)
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i++) {
      collectJsonStrings(value[i], `${prefix}[${String(i)}]`, role, out, seen, depth + 1)
    }
    return
  }
  for (const [key, nested] of Object.entries(value as Record<string, unknown>)) {
    collectJsonStrings(nested, `${prefix}.${key}`, role, out, seen, depth + 1)
  }
}

/**
 * Extract every inspectable string, unsupported block type, and non-offloaded image
 * from a fully assembled or projected `GenerateOptions` payload.
 * Mirrors `@morancode/desktop-models` `toWireRequest()` text concatenation rules.
 * @param options - outbound LLM request options.
 * @returns structured {@link OutboundExtraction}.
 */
export function extractOutboundSegments(options: Readonly<GenerateOptions>): OutboundExtraction {
  const segments: OutboundInspectSegment[] = []
  const unsupportedBlockTypes: string[] = []
  const rawImageBlocks: ImageBlock[] = []

  if (options.system !== undefined && options.system !== '') {
    segments.push({
      id: 'system',
      role: 'system',
      text: options.system,
      isSystemOrContext: true,
    })
  }

  for (let m = 0; m < options.messages.length; m++) {
    const message = options.messages[m]
    if (message === undefined) continue
    const sourceKind: string | undefined = 'source' in message ? message.source.kind : undefined
    const isSystemOrContext = message.role === 'system' || sourceKind === 'runtime-context'
    const role = message.role
    const scopeIds: string[] = []
    if ('source' in message && 'rpcId' in message.source && typeof message.source.rpcId === 'string') {
      scopeIds.push(`req:${message.source.rpcId}`)
    }
    if ('id' in message && typeof message.id === 'string') {
      scopeIds.push(`msg:${message.id}`)
    }
    const approvalMeta = scopeIds.length > 0 ? { approvalScopeIds: scopeIds } : {}
    const joinedTextParts: string[] = []
    const joinedReasoningParts: string[] = []

    for (let b = 0; b < message.content.length; b++) {
      const block = message.content[b]
      if (block === undefined) continue
      if (!SUPPORTED_BLOCK_TYPES.has(block.type)) {
        unsupportedBlockTypes.push(block.type)
        continue
      }
      switch (block.type) {
        case 'text':
          if (block.text !== '') {
            segments.push({
              id: `m${String(m)}.b${String(b)}`,
              role,
              text: block.text,
              isSystemOrContext,
              ...approvalMeta,
            })
            joinedTextParts.push(block.text)
          }
          break
        case 'reasoning':
          if (block.text !== '') {
            segments.push({
              id: `m${String(m)}.r${String(b)}`,
              role,
              text: block.text,
              isSystemOrContext,
              ...approvalMeta,
            })
            joinedReasoningParts.push(block.text)
          }
          break
        case 'tool-call':
          if (block.arguments !== '') {
            segments.push({
              id: `m${String(m)}.tc${String(b)}`,
              role,
              text: block.arguments,
              isSystemOrContext: false,
              ...approvalMeta,
            })
          }
          break
        case 'file':
          if (block.attachment.name !== '') {
            segments.push({
              id: `m${String(m)}.f${String(b)}`,
              role,
              text: block.attachment.name,
              isSystemOrContext,
              ...approvalMeta,
            })
          }
          break
        case 'image':
          if (block.offloaded !== true) {
            rawImageBlocks.push(block)
          }
          break
        case 'tool-addition':
        case 'tool-removal':
          break
      }
    }
    if (joinedTextParts.length > 1) {
      segments.push({
        id: `m${String(m)}.joined`,
        role,
        text: joinedTextParts.join(''),
        isSystemOrContext,
        ...approvalMeta,
      })
    }
    if (joinedReasoningParts.length > 1) {
      segments.push({
        id: `m${String(m)}.rjoined`,
        role,
        text: joinedReasoningParts.join(''),
        isSystemOrContext,
        ...approvalMeta,
      })
    }
  }

  if (options.tools !== undefined) {
    const seen = new Set<object>()
    for (let t = 0; t < options.tools.length; t++) {
      const tool = options.tools[t]
      if (tool === undefined) continue
      if (tool.description !== '') {
        segments.push({
          id: `tool${String(t)}.desc`,
          role: 'developer',
          text: tool.description,
          isSystemOrContext: true,
        })
      }
      collectJsonStrings(tool.parameters, `tool${String(t)}.params`, 'developer', segments, seen, 0)
    }
  }

  if (options.stop !== undefined) {
    for (let s = 0; s < options.stop.length; s++) {
      const stop = options.stop[s]
      if (stop !== undefined && stop !== '') {
        segments.push({
          id: `stop${String(s)}`,
          role: 'developer',
          text: stop,
          isSystemOrContext: false,
        })
      }
    }
  }

  return { segments, unsupportedBlockTypes, rawImageBlocks }
}

/**
 * Compute a deterministic HMAC digest binding a review or approval to exact attached files/images.
 * @param key - Host-local HMAC key.
 * @param blocks - content blocks containing zero or more `file` or `image` references.
 * @returns deterministic attachment digest.
 */
export function attachmentDigestOfBlocks(key: Buffer, blocks: readonly ContentBlock[]): string {
  const parts: string[] = []
  for (const block of blocks) {
    if (block.type === 'file') {
      parts.push(`file:${block.attachment.attachmentId}:${block.attachment.name}:${String(block.attachment.bytes)}`)
    } else if (block.type === 'image') {
      parts.push(`image:${block.attachment.attachmentId}:${block.attachment.name ?? ''}:${String(block.attachment.bytes)}:${block.offloaded === true ? 'off' : 'raw'}`)
    }
  }
  parts.sort()
  return hmacDigest(key, 'attachments', parts.join('|'))
}

/**
 * Compute a single attachment digest for one image block.
 * @param key - Host-local HMAC key.
 * @param block - image content block.
 * @returns deterministic single-image digest.
 */
export function singleImageDigest(key: Buffer, block: ImageBlock): string {
  return hmacDigest(
    key,
    'image',
    `${block.attachment.attachmentId}:${block.attachment.name ?? ''}:${String(block.attachment.bytes)}`,
  )
}

function extractEngineTokens(
  originalText: string,
  sanitizedText: string,
  orderedAsc: readonly { readonly finding: PrivacyWireFinding; readonly index: number }[],
): Map<number, string> | undefined {
  const tokenByIndex = new Map<number, string>()
  const tokenPattern = /\[(?:(?:ALIAS|REDACTED)(?:_[\w-]+)?|[^\]]+(?:지역 주소|년생))\]/y
  let cursor = 0
  let safeCursor = 0
  for (const { finding, index } of orderedAsc) {
    const start = Math.max(0, Math.min(finding.start, originalText.length))
    const end = Math.max(start, Math.min(finding.end, originalText.length))
    if (start < cursor || end <= start) return undefined
    const gap = originalText.slice(cursor, start)
    if (!sanitizedText.startsWith(gap, safeCursor)) return undefined
    safeCursor += gap.length
    if (finding.action === 'allow' && !HIGH_RISK_RAW_BLOCK_TYPES.has(finding.entity_type)) {
      const literal = originalText.slice(start, end)
      if (!sanitizedText.startsWith(literal, safeCursor)) return undefined
      safeCursor += literal.length
    } else {
      tokenPattern.lastIndex = safeCursor
      if (!tokenPattern.test(sanitizedText)) return undefined
      tokenByIndex.set(index, sanitizedText.slice(safeCursor, tokenPattern.lastIndex))
      safeCursor = tokenPattern.lastIndex
    }
    cursor = end
  }
  if (originalText.slice(cursor) !== sanitizedText.slice(safeCursor)) return undefined
  return tokenByIndex
}

/**
 * Verify that `findings` for one segment accounts for every replacement between
 * `originalText` and `sanitizedText` (rejecting partial/dropped high-risk spans).
 * @param originalText - original segment text sent to the engine.
 * @param sanitizedText - sanitized segment text returned by the engine.
 * @param findings - findings reported for this exact segment.
 * @returns true when every replaced span is covered by `findings`.
 */
export function validateSegmentFindingsCoverage(
  originalText: string,
  sanitizedText: string,
  findings: readonly PrivacyWireFinding[],
): boolean {
  if (sanitizedText === originalText) return true
  const orderedAsc = findings
    .map((finding, index) => ({ finding, index }))
    .filter(({ finding }) => finding.end > finding.start)
    .sort((a, b) => a.finding.start - b.finding.start || a.finding.end - b.finding.end)
  if (orderedAsc.length === 0) return false
  return extractEngineTokens(originalText, sanitizedText, orderedAsc) !== undefined
}

/**
 * Apply selective masking over one segment using UTF-16 finding offsets.
 * High-risk categories (`SECRET`, `RRN`, `ACCOUNT`, `CONFIDENTIAL`) and `block` actions
 * can never be excluded. When `sanitizedText` is supplied, preserves the engine's exact
 * deterministic alias/redaction tokens for non-excluded spans.
 * @param originalText - original segment text.
 * @param findings - findings belonging to this segment (`offset_unit: 'utf16'`).
 * @param excludeIndices - zero-based indices into `findings` requested to remain unmasked.
 * @param sanitizedText - optional engine-sanitized text for exact token preservation.
 * @returns selectively masked text.
 */
export function applySelectiveMask(
  originalText: string,
  findings: readonly PrivacyWireFinding[],
  excludeIndices: ReadonlySet<number>,
  sanitizedText?: string,
): string {
  const validAsc = findings
    .map((finding, index) => ({ finding, index }))
    .filter(({ finding }) => finding.end > finding.start)
    .sort((a, b) => a.finding.start - b.finding.start || a.finding.end - b.finding.end)
  const exactTokens = sanitizedText === undefined
    ? undefined
    : extractEngineTokens(originalText, sanitizedText, validAsc)

  const ordered = findings
    .map((finding, index) => ({ finding, index }))
    .filter(({ finding, index }) => {
      if (HIGH_RISK_RAW_BLOCK_TYPES.has(finding.entity_type) || finding.action === 'block') {
        return true
      }
      return !excludeIndices.has(index)
    })
    .filter(({ finding }) => finding.action !== 'allow' && finding.end > finding.start)
    .sort((a, b) => b.finding.start - a.finding.start || b.finding.end - a.finding.end)

  let output = originalText
  let cursor = originalText.length
  for (const { finding, index } of ordered) {
    const start = Math.max(0, Math.min(finding.start, originalText.length))
    const end = Math.max(start, Math.min(finding.end, originalText.length))
    if (end > cursor) continue
    const token = exactTokens?.get(index)
      ?? (finding.action === 'redact' || finding.action === 'block'
        ? `[REDACTED_${finding.entity_type}]`
        : `[ALIAS_${finding.entity_type}]`)
    output = `${output.slice(0, start)}${token}${output.slice(end)}`
    cursor = start
  }
  return output
}

/**
 * Replace text blocks using per-block sanitized texts, or collapse adjacent text blocks
 * when a cross-block joined scan caught split PII that individual blocks missed.
 * @param blocks - original content blocks.
 * @param perBlockText - map from block index to sanitized text.
 * @param joinedOverride - sanitized joined text when split PII required collapsing text blocks.
 * @returns new content block array preserving non-text blocks.
 */
export function rewriteContentBlocks(
  blocks: readonly ContentBlock[],
  perBlockText: ReadonlyMap<number, string>,
  joinedOverride?: string,
): ContentBlock[] {
  if (joinedOverride !== undefined) {
    const next: ContentBlock[] = []
    let inserted = false
    for (const block of blocks) {
      if (block.type === 'text') {
        if (!inserted) {
          next.push({ type: 'text', text: joinedOverride })
          inserted = true
        }
      } else {
        next.push(block)
      }
    }
    return next
  }
  return blocks.map((block, index) => {
    if (block.type !== 'text') return block
    const replaced = perBlockText.get(index)
    if (replaced === undefined || replaced === block.text) return block
    return { ...block, text: replaced }
  })
}
