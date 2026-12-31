/** Browser-only policy and UTF-16 projection for one interactive review. */
import type {} from '@deepseek-ai/dsh-client-ui-session/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { PrivacyPendingReviewSummary, PrivacyWireFinding } from '../types.ts'
import type { PrivacyShieldLocaleKey } from './locales/index.ts'

declare module '@deepseek-ai/dsh-client-ui-session/client' {
  interface SessionPendingInteractionMap {
    /** Review awaited by the local prompt guard. */
    'privacy-shield': PendingPrivacyReview
  }
}

/** Session interaction that retains only the Host's public review summary. */
export class PendingPrivacyReview {
  /** Discriminator for the composer chain. */
  readonly kind = 'privacy-shield'
  /** Stable identity across progress updates. */
  readonly key: string
  /** Session identity supplied by the Host. */
  readonly sessionId: SessionId

  /**
   * Bind the wire summary to the Session interaction domain.
   * @param review - Pending review from the interactive stream.
   */
  constructor(readonly review: PrivacyPendingReviewSummary) {
    this.key = `privacy-shield:${review.reviewId}`
    this.sessionId = review.sessionId as SessionId
  }
}

const entities = new Map<string, PrivacyShieldLocaleKey>([
  ['PERSON', 'entity.person'], ['PHONE', 'entity.phone'], ['EMAIL', 'entity.email'],
  ['SCHOOL', 'entity.school'], ['ORG', 'entity.org'], ['ADDRESS', 'entity.address'],
  ['RRN', 'entity.rrn'], ['ACCOUNT', 'entity.account'], ['SECRET', 'entity.secret'],
  ['STUDENT_ID', 'entity.studentId'], ['DATE_OF_BIRTH', 'entity.dateOfBirth'], ['DOB', 'entity.dateOfBirth'],
  ['URL_ID', 'entity.urlId'], ['CODE', 'entity.code'], ['SENSITIVE', 'entity.sensitive'],
  ['CONFIDENTIAL', 'entity.confidential'],
])

/**
 * Look up a localized category without exposing arbitrary wire keys.
 * @param code - Entity code from the detector.
 * @returns Category translation key.
 */
export function entityKey(code: string): PrivacyShieldLocaleKey {
  return entities.get(code) ?? 'entity.unknown'
}

const highRisk = new Set(['SECRET', 'RRN', 'ACCOUNT', 'CONFIDENTIAL'])

/**
 * Identify a finding that must remain masked even under explicit approval.
 * @param finding - Wire finding.
 * @returns Whether the item must stay folded and selected.
 */
export function mandatory(finding: PrivacyWireFinding): boolean {
  return highRisk.has(finding.entity_type) || finding.action === 'block'
}

/**
 * Account for summary-only detections as well as individual spans.
 * @param review - Public review summary.
 * @returns Whether a high-risk category or blocking action is present.
 */
export function hasHighRisk(review: PrivacyPendingReviewSummary): boolean {
  return review.findings.some(mandatory)
    || Object.entries(review.findingsSummary).some(([code, count]) => count > 0 && highRisk.has(code))
}

function splitsPair(draft: string, at: number): boolean {
  return /[\uD800-\uDBFF]/.test(draft.charAt(at - 1)) && /[\uDC00-\uDFFF]/.test(draft.charAt(at))
}

interface ReviewProjection {
  readonly hasSpanMismatch: boolean
  readonly spans: readonly { finding: PrivacyWireFinding; index: number }[]
  readonly masked: string
  readonly source: string
}

const SHA256_K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
])

function rotr(value: number, bits: number): number {
  return (value >>> bits) | (value << (32 - bits))
}

/**
 * Compute synchronous FIPS 180-4 SHA-256 hex digest over UTF-8 bytes in the browser.
 * Used only to compare the visible draft against the Host's per-review salted commitment.
 * @param text - Input string encoded as UTF-8.
 * @returns 64-character lowercase hexadecimal digest.
 */
export function sha256Hex(text: string): string {
  const bytes = new TextEncoder().encode(text)
  const bitLen = bytes.length * 8
  const paddedLen = Math.ceil((bytes.length + 9) / 64) * 64
  const buf = new Uint8Array(paddedLen)
  buf.set(bytes)
  buf[bytes.length] = 0x80
  const view = new DataView(buf.buffer)
  view.setUint32(paddedLen - 8, Math.floor(bitLen / 0x100000000), false)
  view.setUint32(paddedLen - 4, bitLen >>> 0, false)

  let h0 = 0x6a09e667
  let h1 = 0xbb67ae85
  let h2 = 0x3c6ef372
  let h3 = 0xa54ff53a
  let h4 = 0x510e527f
  let h5 = 0x9b05688c
  let h6 = 0x1f83d9ab
  let h7 = 0x5be0cd19

  const w = new Uint32Array(64)
  for (let offset = 0; offset < paddedLen; offset += 64) {
    for (let i = 0; i < 16; i += 1) {
      w[i] = view.getUint32(offset + i * 4, false)
    }
    for (let i = 16; i < 64; i += 1) {
      const w15 = w[i - 15] ?? 0
      const w2 = w[i - 2] ?? 0
      const s0 = rotr(w15, 7) ^ rotr(w15, 18) ^ (w15 >>> 3)
      const s1 = rotr(w2, 17) ^ rotr(w2, 19) ^ (w2 >>> 10)
      w[i] = ((w[i - 16] ?? 0) + s0 + (w[i - 7] ?? 0) + s1) >>> 0
    }
    let a = h0
    let b = h1
    let c = h2
    let d = h3
    let e = h4
    let f = h5
    let g = h6
    let h = h7
    for (let i = 0; i < 64; i += 1) {
      const s1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25)
      const ch = (e & f) ^ (~e & g)
      const temp1 = (h + s1 + ch + (SHA256_K[i] ?? 0) + (w[i] ?? 0)) >>> 0
      const s0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22)
      const maj = (a & b) ^ (a & c) ^ (b & c)
      const temp2 = (s0 + maj) >>> 0
      h = g
      g = f
      f = e
      e = (d + temp1) >>> 0
      d = c
      c = b
      b = a
      a = (temp1 + temp2) >>> 0
    }
    h0 = (h0 + a) >>> 0
    h1 = (h1 + b) >>> 0
    h2 = (h2 + c) >>> 0
    h3 = (h3 + d) >>> 0
    h4 = (h4 + e) >>> 0
    h5 = (h5 + f) >>> 0
    h6 = (h6 + g) >>> 0
    h7 = (h7 + h) >>> 0
  }
  return [h0, h1, h2, h3, h4, h5, h6, h7].map(part => part.toString(16).padStart(8, '0')).join('')
}

/**
 * Check segment-local offsets against the visible draft and Host preview.
 * Keep the original wire indices even when display order differs.
 * @param draft - Clipboard projection of the editor.
 * @param review - Sanitized preview and findings from the Host.
 * @param excluded - Original indices omitted by the user.
 * @returns Checked spans and selective preview, or only the Host fallback.
 */
export function projectReview(draft: string, review: PrivacyPendingReviewSummary, excluded: ReadonlySet<number>): ReviewProjection {
  const spans = review.findings.map((finding, index) => ({ finding, index }))
    .sort((a, b) => a.finding.start - b.finding.start)
  const fallback: ReviewProjection = { hasSpanMismatch: true, spans: [], masked: review.sanitizedPreview, source: draft }
  const tryProject = (candidate: string): ReviewProjection | undefined => {
    if (!spans.length || (hasHighRisk(review) && !spans.some(item => mandatory(item.finding)))) return undefined

    let cursor = 0
    let safeCursor = 0
    const pieces: string[] = []
    const tokenPattern = /\[(?:(?:ALIAS|REDACTED)(?:_[\w-]+)?|[^\]]+(?:지역 주소|년생))\]/y
    for (const { finding, index } of spans) {
      const { start, end, segment_id, action } = finding
      if (segment_id !== spans[0]?.finding.segment_id || !Number.isInteger(start) || !Number.isInteger(end)
        || start < cursor || end <= start || end > candidate.length || splitsPair(candidate, start) || splitsPair(candidate, end)) {
        return undefined
      }
      const gap = candidate.slice(cursor, start)
      if (!review.sanitizedPreview.startsWith(gap, safeCursor)) return undefined
      pieces.push(gap)
      safeCursor += gap.length
      const original = candidate.slice(start, end)
      const required = mandatory(finding)
      if (action === 'allow' && !required) {
        if (!review.sanitizedPreview.startsWith(original, safeCursor)) return undefined
        safeCursor += original.length
        pieces.push(original)
      } else {
        tokenPattern.lastIndex = safeCursor
        if (!tokenPattern.test(review.sanitizedPreview)) return undefined
        const matchedToken = review.sanitizedPreview.slice(safeCursor, tokenPattern.lastIndex)
        safeCursor = tokenPattern.lastIndex
        pieces.push(!required && excluded.has(index) ? original : matchedToken)
      }
      cursor = end
    }
    const tail = candidate.slice(cursor)
    if (tail !== review.sanitizedPreview.slice(safeCursor)) return undefined
    pieces.push(tail)
    return { hasSpanMismatch: false, spans, masked: excluded.size ? pieces.join('') : review.sanitizedPreview, source: candidate }
  }

  const trimmed = draft.trim()
  if (review.draftCheckNonce !== undefined && review.draftCheckHash !== undefined) {
    const exactMatch = sha256Hex(`${review.draftCheckNonce}\0${draft}`) === review.draftCheckHash
    if (exactMatch) return tryProject(draft) ?? fallback
    if (trimmed !== draft && sha256Hex(`${review.draftCheckNonce}\0${trimmed}`) === review.draftCheckHash) {
      return tryProject(trimmed) ?? fallback
    }
    return fallback
  }
  return tryProject(draft) ?? (trimmed !== draft ? tryProject(trimmed) : undefined) ?? fallback
}
