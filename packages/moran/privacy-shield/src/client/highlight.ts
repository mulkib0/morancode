/** Read-only projection from clipboard offsets into the Lexical editor. */
import type { InputState } from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { PrivacyWireFinding } from '../types.ts'
import { mandatory } from './pending-review.ts'

const HIGH = 'moran-privacy-shield-high'
const PII = 'moran-privacy-shield-pii'

/**
 * Find the active editor without interpolating arbitrary session ids into CSS.
 * @param sessionId - Session owning the draft.
 * @returns Scoped editor or a standalone editor.
 */
export function composerInput(sessionId: string): HTMLElement | null {
  const editors = document.querySelectorAll<HTMLElement>('[data-composer-input]')
  let standalone: HTMLElement | null = null
  for (const editor of editors) {
    const owner = editor.closest('[data-conversation-session]')
    if (owner?.getAttribute('data-conversation-session') === sessionId) return editor
    if (!owner) standalone ??= editor
  }
  return standalone
}

function registry(): HighlightRegistry | undefined {
  return typeof CSS === 'undefined' ? undefined : CSS.highlights
}

/** Withdraw both highlight layers without modifying any editor nodes. */
export function clearDraftHighlights(): void {
  const layers = registry()
  layers?.delete(HIGH)
  layers?.delete(PII)
}

type Run = { node: Text; start: number; end: number }

function textRuns(editor: HTMLElement, draft: string, occurrences: InputState['occurrences']): Run[] {
  const runs: Run[] = []
  let offset = 0
  let chip = 0
  let resync = false
  function visit(node: Node): void {
    if (node instanceof Text) {
      if (!node.length) return
      while (draft[offset] === '\n' && !node.data.startsWith('\n')) offset++
      if (resync) {
        const aligned = draft.indexOf(node.data, offset)
        if (aligned !== -1) offset = aligned
        resync = false
      }
      runs.push({ node, start: offset, end: offset + node.length })
      offset += node.length
    } else if (node instanceof HTMLElement && node.hasAttribute('data-composer-chip')) {
      const item = occurrences[chip++]
      offset = item ? item.offset + item.length : offset + node.textContent.length
    } else if (node instanceof HTMLElement
      && (node.hasAttribute('data-composer-command') || node.hasAttribute('data-composer-quote'))) {
      resync = true
    } else if (node instanceof HTMLBRElement) {
      if (draft[offset] === '\n') offset++
    } else {
      node.childNodes.forEach(visit)
    }
  }
  visit(editor)
  return runs
}

/**
 * Register verified UTF-16 ranges for ordinary and mandatory findings.
 * @param sessionId - Current conversation.
 * @param draft - Inspected clipboard projection.
 * @param findings - Wire offsets for this draft.
 * @param occurrences - Ordered chip offsets and clipboard lengths.
 */
export function highlightDraft(
  sessionId: string,
  draft: string,
  findings: readonly PrivacyWireFinding[],
  occurrences: InputState['occurrences'],
): void {
  clearDraftHighlights()
  const layers = registry()
  if (!layers || typeof Highlight === 'undefined') return
  const editor = composerInput(sessionId)
  if (!editor) return
  const runs = textRuns(editor, draft, occurrences)
  const high = new Highlight()
  const pii = new Highlight()
  high.priority = 2
  pii.priority = 1
  for (const finding of findings) {
    const { start, end } = finding
    if (!Number.isInteger(start) || !Number.isInteger(end) || start < 0 || end <= start || end > draft.length) continue
    const first = runs.find(run => start >= run.start && start < run.end)
    const last = runs.find(run => end > run.start && end <= run.end)
    if (!first || !last) continue
    const range = document.createRange()
    range.setStart(first.node, start - first.start)
    range.setEnd(last.node, end - last.start)
    if (range.toString() !== draft.slice(start, end)) continue
    const layer = mandatory(finding) ? high : pii
    layer.add(range)
  }
  if (high.size) layers.set(HIGH, high)
  if (pii.size) layers.set(PII, pii)
}
