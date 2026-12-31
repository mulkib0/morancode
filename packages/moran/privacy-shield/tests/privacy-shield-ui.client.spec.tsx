// @vitest-environment jsdom

import { createHash } from 'node:crypto'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Context } from '@deepseek-ai/cordis'
import type { InputState } from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { DraftBanner } from '../src/client/DraftBanner.tsx'
import { highlightDraft } from '../src/client/highlight.ts'
import { apply } from '../src/client/index.ts'
import { PendingPrivacyReview, projectReview, sha256Hex } from '../src/client/pending-review.ts'
import type { PrivacyShieldClientApi } from '../src/client/remote-face.ts'
import { ReviewComposer } from '../src/client/ReviewComposer.tsx'
import { ShieldStatusPill } from '../src/client/ShieldStatusPill.tsx'
import type { ShieldStore } from '../src/client/store.ts'
import type {
  PrivacyDraftPreviewResult, PrivacyPendingReviewSummary, PrivacyShieldSnapshot, PrivacyWireFinding,
} from '../src/types.ts'

const sessionId = 'session-a' as SessionId
const draft = '🪷 Ara 123'
const masked = '🪷 [ALIAS_PERSON_ABC] [REDACTED_PHONE]'

function makeTestT(): PropsLocale<'moranPrivacyShield'>['t'] {
  return (key, params) => [key, ...Object.values(params ?? {})].join(' ')
}

const t = makeTestT()

function finding(entity_type: string, start: number, end: number, action = 'redact'): PrivacyWireFinding {
  return { segment_id: 'p.b0', entity_type, start, end, action, confidence: 1, detector_id: 'test' }
}

function review(overrides: Partial<PrivacyPendingReviewSummary> = {}): PrivacyPendingReviewSummary {
  return {
    sessionId, reviewId: 'r1', findingsSummary: { PHONE: 1, PERSON: 1 }, warnTypes: [],
    rawSendBlocked: false, allowRawSend: true, sanitizedPreview: masked,
    findings: [finding('PHONE', 7, 10), finding('PERSON', 3, 6, 'pseudonymize')],
    createdAt: Date.now(), expiresAt: Date.now() + 60_000, ...overrides,
  }
}

function status(): PrivacyShieldSnapshot {
  return {
    settings: { enabled: true, preset: 'standard', threads: 2, allowRawSendLowRisk: true },
    model: {
      phase: 'ready', modelName: 'test', repo: '', revision: '', license: '', source: 'bundled',
      coreBytes: 1, completedBytes: 1, totalBytes: 1, percent: 100, bundledAvailable: true,
    },
    engine: { state: 'ready', available: true, source: 'bundled', modelLoaded: true, activeScopes: 0, queueDepth: 0, restartCount: 0 },
    phase1Notice: { protectedAreas: [], unprotectedAreas: [] },
    updatedAt: 1,
  }
}

function preview(): PrivacyDraftPreviewResult {
  return {
    status: 'ok', nerReady: true, active: true, warnTypes: [], rawSendBlocked: true, elapsedMs: 1,
    findings: [finding('PERSON', 3, 6), finding('SECRET', 7, 10)], findingsSummary: { PERSON: 1, SECRET: 1 },
    maskedDraft: masked,
  }
}

function fixture() {
  let value = status()
  const listeners = new Set<() => void>()
  const api = {
    getStatus: vi.fn<PrivacyShieldClientApi['getStatus']>(),
    follow: vi.fn<PrivacyShieldClientApi['follow']>(),
    followInteractive: vi.fn<PrivacyShieldClientApi['followInteractive']>(),
    scanHwpDocument: vi.fn<PrivacyShieldClientApi['scanHwpDocument']>(),
    applyHwpCopyMask: vi.fn<PrivacyShieldClientApi['applyHwpCopyMask']>(),
    cancelHwpReview: vi.fn<PrivacyShieldClientApi['cancelHwpReview']>(),
    previewDraft: vi.fn<PrivacyShieldClientApi['previewDraft']>().mockResolvedValue({ ok: true, value: preview() }),
    resolveReview: vi.fn<PrivacyShieldClientApi['resolveReview']>().mockImplementation(async ({ reviewId, decision }) =>
      ({ ok: true, value: { reviewId, decision: decision.kind, resolved: true } })),
    updateSettings: vi.fn<PrivacyShieldClientApi['updateSettings']>().mockResolvedValue({ ok: true, value }),
    startModelDownload: vi.fn<PrivacyShieldClientApi['startModelDownload']>().mockResolvedValue({ ok: true, value }),
    cancelModelDownload: vi.fn<PrivacyShieldClientApi['cancelModelDownload']>().mockResolvedValue({ ok: true, value }),
    removeModel: vi.fn<PrivacyShieldClientApi['removeModel']>(),
    importOfflineModel: vi.fn<PrivacyShieldClientApi['importOfflineModel']>(),
    runDiagnostics: vi.fn<PrivacyShieldClientApi['runDiagnostics']>(),
  }
  const store: ShieldStore = {
    getApi: () => api,
    getSnapshot: () => value,
    subscribe(fn) {
      listeners.add(fn)
      return () => { listeners.delete(fn) }
    },
  }
  function update(patch: Partial<PrivacyShieldSnapshot>) {
    act(() => {
      value = { ...value, ...patch }
      for (const notify of listeners) notify()
    })
  }
  return { api, store, update }
}

function inputFor(content: string) {
  const state: InputState = { draft: content, draftRev: 1, attachmentIds: [], phase: 'plain', occurrences: [], queue: [] }
  return <T,>(select: (input: InputState) => T): T => select(state)
}

function editorFor(content: string) {
  const editor = document.createElement('div')
  editor.dataset.composerInput = ''
  editor.textContent = content
  document.body.append(editor)
  return editor
}

function layersForTest() {
  class Layer extends Set<Range> {
    priority = 0
  }
  const layers = new Map<string, Layer>()
  vi.stubGlobal('CSS', { highlights: layers })
  vi.stubGlobal('Highlight', Layer)
  return layers
}

afterEach(() => {
  cleanup()
  document.body.replaceChildren()
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

describe('ShieldStatusPill', () => {
  it('follows policy and per-session review changes and routes portal actions', async () => {
    const { store, api, update } = fixture()
    const { container } = render(<ShieldStatusPill {...{ t, store, sessionId }} />)
    expect(screen.getByText('pill.activeStandard')).toBeTruthy()
    const { settings, model, engine } = status()
    update({ settings: { ...settings, preset: 'strict' } })
    expect(screen.getByText('pill.activeStrict')).toBeTruthy()
    update({ pendingReviews: [review()] })
    expect(screen.getByText('pill.reviewing')).toBeTruthy()
    update({ pendingReviews: [review({ sessionId: 'other' })], settings: { ...settings, enabled: false } })
    expect(screen.getByText('pill.off')).toBeTruthy()
    fireEvent.click(screen.getByLabelText('pill.ariaLabel'))
    expect(container.contains(screen.getByRole('dialog'))).toBe(false)
    expect(screen.getByRole('dialog').parentElement).toBe(document.body)
    expect(screen.getByText('pill.phase1Hint')).toBeTruthy()
    await act(async () => { fireEvent.click(screen.getByText('pill.toggleEnable')) })
    expect(api.updateSettings).toHaveBeenCalledWith({ enabled: true })
    update({ settings, model: { ...model, phase: 'not_installed' } })
    expect(screen.getByText('pill.setupNeeded')).toBeTruthy()
    await act(async () => { fireEvent.change(screen.getByRole('combobox'), { target: { value: 'strict' } }) })
    expect(api.updateSettings).toHaveBeenCalledWith({ preset: 'strict' })
    await act(async () => { fireEvent.click(screen.getByText('pill.downloadModel')) })
    expect(api.startModelDownload).toHaveBeenCalledOnce()
    update({ model: { ...model, phase: 'downloading', percent: 35 } })
    expect(screen.getByText('pill.downloading 35')).toBeTruthy()
    await act(async () => { fireEvent.click(screen.getByText('pill.cancelDownload')) })
    expect(api.cancelModelDownload).toHaveBeenCalledOnce()
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(screen.queryByRole('dialog')).toBeNull()
    update({ model, engine: { ...engine, state: 'failed' } })
    fireEvent.click(screen.getByText('pill.unavailable'))
    fireEvent.click(document.body)
    expect(screen.queryByRole('dialog')).toBeNull()
  })
})

describe('DraftBanner', () => {
  it('debounces, suppresses IME work, highlights without editor writes and masks on demand', async () => {
    vi.useFakeTimers()
    const layers = layersForTest()
    const editor = editorFor(draft)
    const original = editor.firstChild
    const { api, store, update } = fixture()
    const inputActions = { setDraft: vi.fn() }
    const props = { t, store, sessionId, useInput: inputFor(draft), inputActions }
    const { unmount, rerender } = render(<DraftBanner {...props} />)
    const tick = async (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms) })
    await tick(399)
    expect(api.previewDraft).not.toHaveBeenCalled()
    fireEvent.compositionStart(editor)
    await tick(500)
    expect(api.previewDraft).not.toHaveBeenCalled()
    fireEvent.compositionEnd(editor)
    await tick(400)
    expect(api.previewDraft).toHaveBeenCalledWith({ sessionId, text: draft }, expect.any(AbortSignal))
    const pii = layers.get('moran-privacy-shield-pii')
    const high = layers.get('moran-privacy-shield-high')
    expect(pii?.priority).toBe(1)
    expect(high?.priority).toBe(2)
    expect(Array.from(pii ?? [], range => range.toString())).toEqual(['Ara'])
    expect(Array.from(high ?? [], range => range.toString())).toEqual(['123'])
    expect(editor.firstChild).toBe(original)
    expect(editor.textContent).toBe(draft)
    expect(screen.getByText('draft.categoryCount entity.secret 1')).toBeTruthy()
    fireEvent.compositionStart(editor)
    expect(layers.size).toBe(0)
    expect(api.previewDraft.mock.calls[0]?.[1]?.aborted).toBe(true)
    fireEvent.compositionEnd(editor)
    await tick(400)
    fireEvent.click(screen.getByText('draft.maskNow'))
    expect(inputActions.setDraft).toHaveBeenCalledWith(masked)
    rerender(<DraftBanner {...props} useInput={inputFor(masked)} />)
    expect(screen.getByText('draft.maskedApplied')).toBeTruthy()
    rerender(<DraftBanner {...props} />)
    await tick(400)
    expect(layers.size).toBe(2)
    update({ settings: { ...status().settings, enabled: false } })
    expect(layers.size).toBe(0)
    update({ settings: status().settings })
    await tick(400)
    rerender(<DraftBanner {...props} useInput={inputFor('')} />)
    expect(layers.size).toBe(0)
    rerender(<DraftBanner {...props} />)
    await tick(400)
    expect(layers.size).toBe(2)
    unmount()
    expect(layers.size).toBe(0)
  })

  it('aborts in-flight requests on session change and unmount and ignores stale delivery', async () => {
    vi.useFakeTimers()
    const layers = layersForTest()
    editorFor(draft)
    const { store, api } = fixture()
    const late = Promise.withResolvers<Awaited<ReturnType<PrivacyShieldClientApi['previewDraft']>>>()
    api.previewDraft.mockReturnValueOnce(late.promise)
    const props = { t, store, sessionId, useInput: inputFor(draft), inputActions: { setDraft: vi.fn() } }
    const view = render(<DraftBanner {...props} />)
    await act(async () => { await vi.advanceTimersByTimeAsync(400) })
    view.rerender(<DraftBanner {...props} sessionId={'other' as SessionId} />)
    expect(api.previewDraft.mock.calls[0]?.[1]?.aborted).toBe(true)
    await act(async () => { late.resolve({ ok: true, value: preview() }) })
    expect(layers.size).toBe(0)
    expect(screen.queryByText('draft.maskNow')).toBeNull()
    api.previewDraft.mockReturnValueOnce(new Promise(() => {}))
    await act(async () => { await vi.advanceTimersByTimeAsync(400) })
    view.unmount()
    expect(api.previewDraft.mock.calls[1]?.[1]?.aborted).toBe(true)
  })

  it('handles a missing model, progress, engine failure and the code point limit locally', async () => {
    const { store, api, update } = fixture()
    const { model, engine } = status()
    update({ model: { ...model, phase: 'not_installed' } })
    render(<DraftBanner {...{ t, store, sessionId, useInput: inputFor('A'.repeat(20001)), inputActions: { setDraft: vi.fn() } }} />)
    expect(screen.getByText('draft.modelMissing')).toBeTruthy()
    await act(async () => { fireEvent.click(screen.getByText('pill.downloadModel')) })
    expect(api.startModelDownload).toHaveBeenCalledOnce()
    update({ model: { ...model, phase: 'downloading', percent: 30 } })
    expect(screen.getByText('draft.modelDownloading 30')).toBeTruthy()
    update({ model, engine: { ...engine, state: 'failed' } })
    expect(screen.getByText('draft.engineUnavailable')).toBeTruthy()
    update({ engine })
    expect(screen.getByText('draft.tooLarge')).toBeTruthy()
    expect(api.previewDraft).not.toHaveBeenCalled()
  })

  it('respects chip clipboard lengths, scoped editors, mismatches and unsupported browsers', () => {
    const other = editorFor('unrelated')
    const owner = document.createElement('section')
    owner.dataset.conversationSession = sessionId
    document.body.append(owner)
    const editor = editorFor('')
    owner.append(editor)
    const chip = document.createElement('span')
    chip.dataset.composerChip = 'ref'
    chip.textContent = 'A'
    editor.append(chip, ' Ar', 'a')
    const content = '/long Ara'
    const occurrences = [{ offset: 0, length: 5, clipboardText: '/long', label: 'A', source: 'ref', ref: 'a', occurrenceId: 1 }]
    const findings = [finding('PERSON', 6, 9)]
    expect(() => { highlightDraft(sessionId, content, findings, occurrences) }).not.toThrow()
    const layers = layersForTest()
    highlightDraft(sessionId, content, findings, occurrences)
    expect([...layers.get('moran-privacy-shield-pii') ?? []].map(range => range.toString())).toEqual(['Ara'])
    expect(other.textContent).toBe('unrelated')
    highlightDraft(sessionId, '/long ZZZ', findings, occurrences)
    expect(layers.size).toBe(0)

    // Non-editable command/quote decorator spans are skipped without misaligning subsequent text ranges.
    editor.textContent = ''
    const quote = document.createElement('span')
    quote.dataset.composerQuote = ''
    quote.textContent = 'Quoted UI'
    editor.append(quote, ' Ara')
    highlightDraft(sessionId, '> quoted source\n Ara', [finding('PERSON', 17, 20)], [])
    expect([...layers.get('moran-privacy-shield-pii') ?? []].map(range => range.toString())).toEqual(['Ara'])
  })

  it('disables the mask button while the composer banner is locked', async () => {
    vi.useFakeTimers()
    const { store } = fixture()
    const inputActions = { setDraft: vi.fn() }
    render(<DraftBanner {...{ t, store, sessionId, locked: true, useInput: inputFor(draft), inputActions }} />)
    await act(async () => { await vi.advanceTimersByTimeAsync(400) })
    const btn = screen.getByText<HTMLButtonElement>('draft.maskNow')
    expect(btn.disabled).toBe(true)
    fireEvent.click(btn)
    expect(inputActions.setDraft).not.toHaveBeenCalled()
  })
})

function renderReview(item = review(), content = draft, strict = false) {
  const { store, api, update } = fixture()
  if (strict) update({ settings: { ...status().settings, preset: 'strict', allowRawSendLowRisk: false } })
  const matched = new PendingPrivacyReview(item)
  render(<ReviewComposer {...{ t, matched, store, useInput: inputFor(content) }} />)
  return api.resolveReview
}

describe('ReviewComposer and FindingsText', () => {
  it('previews selective masking in UTF-16 order while submitting the original indices', async () => {
    const resolve = renderReview(review({ warnTypes: ['SENSITIVE'] }))
    expect(screen.getByText('review.sensitiveNotice')).toBeTruthy()
    expect(screen.getByText(/review.ttlRemaining/)).toBeTruthy()
    expect(screen.getByText(masked)).toBeTruthy()
    expect([...document.querySelectorAll('mark')].map(node => node.textContent)).toEqual(['Ara', '123'])
    fireEvent.click(screen.getByLabelText('review.optionalIncludeLabel entity.person'))
    expect(screen.getByText('🪷 Ara [REDACTED_PHONE]')).toBeTruthy()
    await act(async () => { fireEvent.click(screen.getByText('review.btnMaskSend')) })
    expect(resolve).toHaveBeenCalledWith({ reviewId: 'r1', decision: { kind: 'mask', excludeFindingIndices: [1] } })
  })

  it('supports generalized Rust tokens ([지역 주소], [년생]) and keeps exact Host tokens during selective preview', () => {
    const sample = '서울시 강남구 거주 2010년생 김하린'
    const item = review({
      findings: [
        finding('ADDRESS', 0, 7, 'generalize'),
        finding('DATE_OF_BIRTH', 11, 17, 'generalize'),
        finding('PERSON', 18, 21, 'pseudonymize'),
      ],
      findingsSummary: { ADDRESS: 1, DATE_OF_BIRTH: 1, PERSON: 1 },
      sanitizedPreview: '[서울 지역 주소] 거주 [2010년생] [ALIAS_PERSON_99AA]',
    })
    const allMasked = projectReview(sample, item, new Set())
    expect(allMasked.hasSpanMismatch).toBe(false)
    expect(allMasked.masked).toBe('[서울 지역 주소] 거주 [2010년생] [ALIAS_PERSON_99AA]')
    const personExcluded = projectReview(sample, item, new Set([2]))
    expect(personExcluded.hasSpanMismatch).toBe(false)
    expect(personExcluded.masked).toBe('[서울 지역 주소] 거주 [2010년생] 김하린')
  })

  it('ignores composing Enter (including keyCode 229), then defaults to mask', async () => {
    const resolve = renderReview()
    fireEvent.keyDown(document, { key: 'Enter', isComposing: true })
    fireEvent.keyDown(document, { key: 'Enter', isComposing: false, keyCode: 229 })
    expect(resolve).not.toHaveBeenCalled()
    await act(async () => { fireEvent.keyDown(document, { key: 'Enter' }) })
    expect(resolve).toHaveBeenCalledWith({ reviewId: 'r1', decision: { kind: 'mask' } })
  })

  it.each(['button', 'escape', 'close'])('leaves the draft and attachments to the input machine on edit via %s', async (via) => {
    const resolve = renderReview()
    await act(async () => {
      if (via === 'escape') fireEvent.keyDown(document, { key: 'Escape' })
      else if (via === 'close') fireEvent.click(screen.getByLabelText('review.closeAriaLabel'))
      else fireEvent.click(screen.getByText('review.btnEdit'))
    })
    expect(resolve).toHaveBeenCalledWith({ reviewId: 'r1', decision: { kind: 'edit' } })
  })

  it('requires two explicit clicks for a low-risk exception', async () => {
    const resolve = renderReview()
    fireEvent.click(screen.getByText('review.btnAllowRaw'))
    expect(resolve).not.toHaveBeenCalled()
    await act(async () => { fireEvent.click(screen.getByText('review.btnAllowRawConfirm')) })
    expect(resolve).toHaveBeenCalledWith({ reviewId: 'r1', decision: { kind: 'send-raw' } })
  })

  it.each(['SECRET', 'RRN', 'ACCOUNT', 'CONFIDENTIAL', 'PERSON'])('folds and locks %s even with permissive Host flags', async (code) => {
    const original = '<synthetic-value>'
    const item = review({
      findings: [finding(code, 0, original.length, code === 'PERSON' ? 'block' : 'redact')],
      findingsSummary: { [code]: 1 }, sanitizedPreview: `[REDACTED_${code}]`,
    })
    const resolve = renderReview(item, original)
    const raw = screen.getByText<HTMLButtonElement>('review.btnAllowRaw')
    const check = screen.getByRole<HTMLInputElement>('checkbox')
    expect(raw.disabled).toBe(true)
    expect(check.disabled).toBe(true)
    expect(check.checked).toBe(true)
    fireEvent.click(raw)
    expect(resolve).not.toHaveBeenCalled()
    expect(screen.getByText(/review.foldedSecret/)).toBeTruthy()
    expect(document.body.textContent).not.toContain(original)
    expect(projectReview(original, item, new Set([0])).masked).not.toContain(original)
    await act(async () => { fireEvent.click(screen.getByText('review.btnMaskSend')) })
    expect(resolve).toHaveBeenCalledWith({ reviewId: 'r1', decision: { kind: 'mask' } })
  })

  it.each([{ allowRawSend: false }, { rawSendBlocked: true }, { findingsSummary: { RRN: 1 } }])('honors Host veto %j', (patch) => {
    renderReview(review(patch))
    expect(screen.getByText<HTMLButtonElement>('review.btnAllowRaw').disabled).toBe(true)
  })

  it('locks strict mode exclusions and raw sends', () => {
    renderReview(review({ allowRawSend: false }), draft, true)
    expect(screen.getByText('review.strictNotice')).toBeTruthy()
    expect(screen.getByText<HTMLButtonElement>('review.btnAllowRaw').disabled).toBe(true)
    expect(screen.getAllByRole<HTMLInputElement>('checkbox').every(control => control.disabled && control.checked)).toBe(true)
  })

  it('locks exclusions and raw sends in standard mode when allowRawSendLowRisk is false', () => {
    const { store, update } = fixture()
    update({ settings: { ...status().settings, preset: 'standard', allowRawSendLowRisk: false } })
    render(<ReviewComposer {...{ t, matched: new PendingPrivacyReview(review()), store, useInput: inputFor(draft) }} />)
    expect(screen.getByText<HTMLButtonElement>('review.btnAllowRaw').disabled).toBe(true)
    expect(screen.getAllByRole<HTMLInputElement>('checkbox').every(control => control.disabled && control.checked)).toBe(true)
  })

  it('disables raw sends and exclusions when spans mismatch or draftRev mutates while open', () => {
    const { store } = fixture()
    const matched = new PendingPrivacyReview(review())
    let currentRev = 1
    let currentDraft = draft
    const useMutatingInput = (<T,>(select: (state: InputState) => T): T => select({
      draft: currentDraft, attachmentIds: [], draftRev: currentRev, phase: 'sending', occurrences: [], queue: [],
    })) as PropsRuntime<'conversation.composer'>['useInput']
    const view = render(<ReviewComposer {...{ t, matched, store, useInput: useMutatingInput }} />)
    expect(screen.getByText<HTMLButtonElement>('review.btnAllowRaw').disabled).toBe(false)

    // Same-length interior edit bumps draftRev and must lock raw send + exclusions immediately.
    currentRev = 2
    currentDraft = '🪷 Bob 123'
    view.rerender(<ReviewComposer {...{ t, matched, store, useInput: useMutatingInput }} />)
    expect(screen.getByText('review.spanMismatchNotice')).toBeTruthy()
    expect(screen.getByText<HTMLButtonElement>('review.btnAllowRaw').disabled).toBe(true)
    expect(screen.getAllByRole<HTMLInputElement>('checkbox').every(control => control.disabled && control.checked)).toBe(true)
  })

  it.each([[0, 5], [2, 200], [-1, 1], [1, 3]])('only renders the sanitized fallback for invalid span %i..%i', (start, end) => {
    renderReview(review({ findings: [finding('SECRET', start, end), finding('PHONE', 3, 6)] }))
    expect(screen.getByText('review.spanMismatchNotice')).toBeTruthy()
    expect(screen.getByText(masked)).toBeTruthy()
    expect(document.body.textContent).not.toContain('Ara')
    expect(document.querySelector('mark')).toBeNull()
  })

  it('renders markup as plain text and rejects stale or mixed projections', () => {
    const value = '<img src=x>'
    const item = review({ findings: [finding('PERSON', 0, value.length)], sanitizedPreview: '[REDACTED_PERSON]' })
    renderReview(item, value)
    expect(screen.getByText(value).tagName).toBe('MARK')
    expect(document.querySelector('img')).toBeNull()
    expect(projectReview('changed ' + draft, review(), new Set()).hasSpanMismatch).toBe(true)
    const mixed = review({ findings: [finding('PERSON', 3, 6), { ...finding('PHONE', 7, 10), segment_id: 'p.b1' }] })
    expect(projectReview(draft, mixed, new Set()).hasSpanMismatch).toBe(true)
  })

  it('does not commit mask when Enter is pressed on a finding checkbox', async () => {
    const resolve = renderReview()
    const checkbox = screen.getByLabelText('review.optionalIncludeLabel entity.person')
    checkbox.focus()
    await act(async () => { fireEvent.keyDown(checkbox, { key: 'Enter' }) })
    expect(resolve).not.toHaveBeenCalled()
  })

  it('matches trimmed draft commitments matching serializeDraftPrompt output', () => {
    const padded = `  ${draft}\n`
    const nonce = 'nonce-trim'
    const item = review({
      draftCheckNonce: nonce,
      draftCheckHash: sha256Hex(`${nonce}\0${draft}`),
    })
    const projected = projectReview(padded, item, new Set())
    expect(projected.hasSpanMismatch).toBe(false)
    expect(projected.source).toBe(draft)

    renderReview(item, padded)
    expect(screen.queryByText('review.spanMismatchNotice')).toBeNull()
    expect([...document.querySelectorAll('mark')].map(node => node.textContent)).toEqual(['Ara', '123'])
    expect(screen.getByText<HTMLButtonElement>('review.btnAllowRaw').disabled).toBe(false)
    expect(screen.getAllByRole<HTMLInputElement>('checkbox').every(control => !control.disabled)).toBe(true)
  })

  it('disables expired submissions and stays editable after a rejected decision', async () => {
    vi.useFakeTimers()
    const resolve = renderReview()
    resolve.mockResolvedValueOnce({ ok: false, error: { code: 'test', message: 'hidden' } })
    await act(async () => { fireEvent.click(screen.getByText('review.btnMaskSend')) })
    expect(screen.getByText('review.errorFallback')).toBeTruthy()
    await act(async () => { await vi.advanceTimersByTimeAsync(60_000) })
    expect(screen.getByText<HTMLButtonElement>('review.btnMaskSend').disabled).toBe(true)
    expect(screen.getByText<HTMLButtonElement>('review.btnEdit').disabled).toBe(false)
  })

  it('locks exclusions and raw send when allowRawSendLowRisk is false in standard mode, on span mismatch, and on draftRev mutation', () => {
    const { store, update } = fixture()
    update({ settings: { ...status().settings, preset: 'standard', allowRawSendLowRisk: false } })
    const matched = new PendingPrivacyReview(review())
    const { unmount } = render(<ReviewComposer {...{ t, matched, store, useInput: inputFor(draft) }} />)
    expect(screen.getByText<HTMLButtonElement>('review.btnAllowRaw').disabled).toBe(true)
    expect(screen.getAllByRole<HTMLInputElement>('checkbox').every(control => control.disabled && control.checked)).toBe(true)
    unmount()

    // Span mismatch must also disable send-raw (not only checkboxes).
    renderReview(review({ findings: [finding('PERSON', 0, 5), finding('PHONE', 3, 6)] }))
    expect(screen.getByText<HTMLButtonElement>('review.btnAllowRaw').disabled).toBe(true)
    cleanup()

    // Mutating draftRev (even same-length interior edit) locks send-raw and switches to safe fallback.
    const live = fixture()
    let rev = 1
    let currentDraft = draft
    const useDynamicInput: PropsRuntime<'conversation.composer'>['useInput'] = selector => selector({
      draft: currentDraft, attachmentIds: [], draftRev: rev, phase: 'sending', occurrences: [], queue: [],
    })
    const props = {
      t,
      matched: new PendingPrivacyReview(review()),
      store: live.store,
      useInput: useDynamicInput,
    }
    const { rerender } = render(<ReviewComposer {...props} />)
    expect(screen.getByText<HTMLButtonElement>('review.btnAllowRaw').disabled).toBe(false)
    rev = 2
    currentDraft = '🪷 Bob 123'
    rerender(<ReviewComposer {...props} matched={new PendingPrivacyReview(review())} />)
    expect(screen.getByText('review.spanMismatchNotice')).toBeTruthy()
    expect(screen.getByText<HTMLButtonElement>('review.btnAllowRaw').disabled).toBe(true)
  })

  it('ignores legacy IME composition-confirming Enter (keyCode 229) and preserves engine alias tokens in selective preview', async () => {
    const item = review({
      sanitizedPreview: '🪷 [ALIAS_PERSON_7F3A1C] [REDACTED_PHONE]',
    })
    const resolve = renderReview(item)
    const imeEvent = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })
    Object.defineProperty(imeEvent, 'keyCode', { value: 229 })
    await act(async () => { document.dispatchEvent(imeEvent) })
    expect(resolve).not.toHaveBeenCalled()

    // Index 0 in review() is PHONE (7..10); excluding it preserves the engine's exact PERSON alias token.
    const projected = projectReview(draft, item, new Set([0]))
    expect(projected.hasSpanMismatch).toBe(false)
    expect(projected.masked).toBe('🪷 [ALIAS_PERSON_7F3A1C] 123')
  })

  it('detects same-length interior draft changes even across ReviewComposer remounts via salted SHA-256 commitment', () => {
    const nonce = '0123456789abcdef0123456789abcdef'
    const expectedHash = createHash('sha256').update(nonce).update('\0').update(draft).digest('hex')
    expect(sha256Hex(`${nonce}\0${draft}`)).toBe(expectedHash)

    const committed = review({ draftCheckNonce: nonce, draftCheckHash: expectedHash })
    // Fresh mount with exact matching draft allows low-risk actions.
    renderReview(committed, draft)
    expect(screen.getByText<HTMLButtonElement>('review.btnAllowRaw').disabled).toBe(false)
    cleanup()

    // Remount with same-length interior edit ('Ara' -> 'Bob') locks send-raw and checkboxes immediately.
    renderReview(committed, '🪷 Bob 123')
    expect(screen.getByText('review.spanMismatchNotice')).toBeTruthy()
    expect(screen.getByText<HTMLButtonElement>('review.btnAllowRaw').disabled).toBe(true)
    expect(screen.getAllByRole<HTMLInputElement>('checkbox').every(box => box.disabled && box.checked)).toBe(true)
  })
})

type Registration = {
  name: string
  order?: number
  priority?: number
  select?: (input: { pendingInteraction?: PendingPrivacyReview }) => PendingPrivacyReview | null
  inject: () => { store: ShieldStore }
}

function mountPlugin(api: PrivacyShieldClientApi) {
  const remove = vi.fn()
  const publish = vi.fn((_item: PendingPrivacyReview, _delegate: () => Promise<void>) => remove)
  const registerPendingInteraction = vi.fn((_precedence: () => number) => publish)
  const claim = vi.fn(() => vi.fn())
  const effects: (() => void)[] = []
  const slots = new Map<string, Registration>()
  const ctx = {
    remote: { privacyShield: api, $mount: async () => async () => {} },
    conversation: { refusals: { claim } },
    uiSession: { registerPendingInteraction },
    locale: { register: () => vi.fn() },
    effect: (start: () => () => void) => { effects.push(start()) },
    inject: (_deps: string[], mount: (scope: object) => void) => { mount(ctx) },
    slots: {
      inject: (_name: string, mount: () => void) => { mount() },
      register: (registration: Registration) => { slots.set(registration.name, registration) },
    },
  }
  apply(Object.assign(Object.create(null) as Context, ctx))
  return { slots, claim, registerPendingInteraction, publish, remove, dispose: () => {
    for (const release of effects.reverse()) release()
  } }
}

describe('privacy shield plugin lifecycle', () => {
  it('shares one stream, publishes only once per review and fails closed on teardown', async () => {
    const { api } = fixture()
    const first = review()
    const second = review({ reviewId: 'r2' })
    const advance = Promise.withResolvers<undefined>()
    api.followInteractive.mockImplementation(async function* (signal) {
      yield { ...status(), pendingReviews: [first] }
      yield { ...status(), pendingReviews: [first] }
      await advance.promise
      yield status()
      yield { ...status(), pendingReviews: [second] }
      await new Promise<void>((resolve) => { signal.addEventListener('abort', () => { resolve() }) })
    })
    const plugin = mountPlugin(api)
    const { slots, registerPendingInteraction, publish, remove } = plugin
    expect([...slots.keys()]).toEqual([
      'sidebar.right.tab.document.actions', 'plugins.bundle.config', 'conversation.input.right',
      'conversation.input.banner', 'conversation.composer',
    ])
    expect(slots.get('conversation.input.right')?.order).toBe(220)
    expect(slots.get('conversation.input.banner')?.order).toBe(80)
    expect(slots.get('conversation.composer')?.priority).toBe(-2)
    expect(new Set([...slots.values()].map(slot => slot.inject().store)).size).toBe(1)
    expect(plugin.claim).toHaveBeenCalledWith('privacy-shield/edit-requested')
    expect(registerPendingInteraction.mock.calls[0]?.[0]()).toBe(3)
    await vi.waitFor(() => { expect(publish).toHaveBeenCalledOnce() })
    const pending = publish.mock.calls[0]?.[0]
    expect(pending).toBeInstanceOf(PendingPrivacyReview)
    expect(pending?.sessionId).toBe(sessionId)
    const select = slots.get('conversation.composer')?.select
    expect(select?.({})).toBeNull()
    if (pending) expect(select?.({ pendingInteraction: pending })).toBe(pending)
    advance.resolve(undefined)
    await vi.waitFor(() => { expect(publish).toHaveBeenCalledTimes(2) })
    expect(remove).toHaveBeenCalledOnce()
    expect(api.resolveReview).not.toHaveBeenCalled()
    expect(api.followInteractive).toHaveBeenCalledOnce()
    expect(api.follow).not.toHaveBeenCalled()
    plugin.dispose()
    await publish.mock.calls[1]?.[1]()
    expect(remove).toHaveBeenCalledTimes(2)
    expect(api.resolveReview).toHaveBeenCalledExactlyOnceWith({ reviewId: 'r2', decision: { kind: 'edit' } })
    expect(api.followInteractive.mock.calls[0]?.[0].aborted).toBe(true)
  })

  it('backs off on repeated failures and stops retrying after disposal', async () => {
    vi.useFakeTimers()
    const { api } = fixture()
    api.followInteractive.mockImplementation(() => { throw new Error('offline') })
    const plugin = mountPlugin(api)
    await vi.advanceTimersByTimeAsync(499)
    expect(api.followInteractive).toHaveBeenCalledOnce()
    await vi.advanceTimersByTimeAsync(1000)
    expect(api.followInteractive).toHaveBeenCalledTimes(2)
    await vi.advanceTimersByTimeAsync(1)
    expect(api.followInteractive).toHaveBeenCalledTimes(3)
    plugin.dispose()
    await vi.advanceTimersByTimeAsync(10_000)
    expect(api.followInteractive).toHaveBeenCalledTimes(3)
  })

  it('uses the passive stream when an older Remote lacks interactive follow', async () => {
    const { api } = fixture()
    Reflect.deleteProperty(api, 'followInteractive')
    api.follow.mockImplementation(async function* () { yield status() })
    const plugin = mountPlugin(api)
    expect(api.follow).toHaveBeenCalledOnce()
    await vi.waitFor(() => { expect(plugin.slots.get('conversation.input.right')?.inject().store.getSnapshot()).toBeDefined() })
    plugin.dispose()
    expect(api.follow.mock.calls[0]?.[0].aborted).toBe(true)
  })
})
