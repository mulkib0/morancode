/**
 * Fixed-density heuristic token pricing shared by the meter service and the
 * pure context-breakdown projection, so both surfaces price identical content
 * to identical numbers.
 *
 * @module @deepseek-ai/dsh-token-meter/estimate
 */

import type { ContentBlock, Message } from '@deepseek-ai/dsh-llm'
import type { EpochHeader } from '@deepseek-ai/dsh-session'

/** Fixed ASCII text-density baseline used until exact tokenization is needed. */
const CHARS_PER_TOKEN = 4

/** Quarter-token weights per character class (`Math.ceil(units / 4)` tokens). */
const ASCII_QUARTER_TOKENS = 1
const NON_ASCII_QUARTER_TOKENS = 3
const CJK_QUARTER_TOKENS = 4
const HANGUL_QUARTER_TOKENS = 6
const SURROGATE_PAIR_QUARTER_TOKENS = 6

/** Per-block structural overhead for JSON framing and type tags. */
const BLOCK_OVERHEAD = 4

/** Role-field framing overhead added to every priced message. */
export const ROLE_OVERHEAD = 4

function isHangulCode(code: number): boolean {
  return (code >= 0xac00 && code <= 0xd7af)
    || (code >= 0x1100 && code <= 0x11ff)
    || (code >= 0x3130 && code <= 0x318f)
    || (code >= 0xa960 && code <= 0xa97f)
    || (code >= 0xd7b0 && code <= 0xd7ff)
}

function isCjkCode(code: number): boolean {
  return (code >= 0x4e00 && code <= 0x9fff)
    || (code >= 0x3400 && code <= 0x4dbf)
    || (code >= 0xf900 && code <= 0xfaff)
    || (code >= 0x3000 && code <= 0x30ff)
    || (code >= 0xff00 && code <= 0xffef)
}

function textQuarterTokens(text: string): number {
  let quarterTokens = 0
  for (let index = 0; index < text.length; index += 1) {
    const code = text.charCodeAt(index)
    if (code <= 0x7f) {
      quarterTokens += ASCII_QUARTER_TOKENS
    } else if (code >= 0xd800 && code <= 0xdbff
      && index + 1 < text.length
      && text.charCodeAt(index + 1) >= 0xdc00
      && text.charCodeAt(index + 1) <= 0xdfff) {
      quarterTokens += SURROGATE_PAIR_QUARTER_TOKENS
      index += 1
    } else if (isHangulCode(code)) {
      quarterTokens += HANGUL_QUARTER_TOKENS
    } else if (isCjkCode(code)) {
      quarterTokens += CJK_QUARTER_TOKENS
    } else {
      quarterTokens += NON_ASCII_QUARTER_TOKENS
    }
  }
  return quarterTokens
}

/**
 * Heuristically price one string using script-aware token density.
 * ASCII retains the 4-char/token baseline (`Math.ceil(length / 4)`), while
 * Hangul (~1.5 tokens/char), CJK (~1.0 token/char), astral code points
 * (~1.5 tokens), and other non-ASCII scripts (~0.75 tokens/char) avoid
 * severe underestimation on Korean and multilingual conversations.
 * @param text - UTF-16 string to price without mutation.
 * @returns conservative heuristic token count.
 */
export function estimateTextTokens(text: string): number {
  return Math.ceil(textQuarterTokens(text) / CHARS_PER_TOKEN)
}

/**
 * Structural JSON price of one block outside the typed pricing arms: the
 * fixed heuristic for merge-extended blocks and for image references, whose
 * request price is route-owned rather than fixed. Image offload marks do not
 * change this reference-only heuristic; route pricing owns their placeholders.
 * @param block - block to price without mutation.
 * @returns heuristic tokens for the block's JSON structure.
 */
export function estimateStructuralBlock(block: ContentBlock): number {
  if (block.type === 'image') {
    const { offloaded: _offloaded, ...reference } = block
    return BLOCK_OVERHEAD + estimateTextTokens(JSON.stringify(reference))
  }
  return BLOCK_OVERHEAD + estimateTextTokens(JSON.stringify(block))
}

/**
 * Price content blocks recursively under the script-aware density heuristic.
 * @param blocks - content blocks to price without mutation.
 * @returns heuristic tokens including per-block structural overhead.
 */
export function estimateContent(blocks: readonly ContentBlock[]): number {
  let tokens = 0
  for (const block of blocks) {
    switch (block.type) {
      case 'text':
      case 'reasoning':
        tokens += estimateTextTokens(block.text) + BLOCK_OVERHEAD
        break
      case 'tool-call':
        tokens += estimateTextTokens(block.name)
          + estimateTextTokens(block.arguments)
          + BLOCK_OVERHEAD
        break
      default:
        // ContentBlockMap is merge-extensible; unknown blocks (and image
        // references, whose request price is route-owned) retain a
        // conservative structural JSON price under the fixed heuristic.
        tokens += estimateStructuralBlock(block)
    }
  }
  return tokens
}

/**
 * Price the rendered system prompt: the `system/message` surface node's text.
 * Adapters serialize the prompt as a plain string — a system-role message or
 * the request's system field — not as a typed content block, so the price is
 * text density plus role framing with no per-block overhead.
 * @param message - system-role message to price without mutation.
 * @returns heuristic system-prompt tokens; 0 for empty content ("no system prompt").
 */
export function estimateSystemMessage(message: Message): number {
  if (message.content.length === 0) return 0
  let quarterTokens = 0
  for (const block of message.content) {
    quarterTokens += textQuarterTokens(block.type === 'text' ? block.text : JSON.stringify(block))
  }
  return Math.ceil(quarterTokens / CHARS_PER_TOKEN) + ROLE_OVERHEAD
}

/**
 * Heuristically price one model-visible message.
 * @param message - message to price without mutation.
 * @returns content and role-framing tokens under the fixed heuristic; a
 *   system-role message prices as {@link estimateSystemMessage}.
 */
export function estimateMessage(message: Message): number {
  if (message.role === 'system') return estimateSystemMessage(message)
  return estimateContent(message.content) + ROLE_OVERHEAD
}

/**
 * Price the tool-schema part of a canonical request envelope — the envelope's
 * only priced field, since the system prompt is a surface node.
 * @param header - canonical envelope, or undefined before any request.
 * @returns heuristic tool-schema tokens; 0 when absent or empty.
 */
export function estimateToolsTokens(header: EpochHeader | undefined): number {
  if (header?.tools === undefined || header.tools.length === 0) return 0
  return estimateTextTokens(JSON.stringify(header.tools)) + BLOCK_OVERHEAD
}
