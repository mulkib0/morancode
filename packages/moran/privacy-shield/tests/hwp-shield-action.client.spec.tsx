// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Context } from '@deepseek-ai/cordis'
import type { PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import { sessionFileAddress } from '@deepseek-ai/dsh-util-workspace-path'
import { HwpShieldAction } from '../src/client/HwpShieldAction.tsx'
import { apply } from '../src/client/index.ts'
import type { PrivacyShieldClientApi, PrivacyRemoteResult } from '../src/client/remote-face.ts'
import type { ShieldStore } from '../src/client/store.ts'
import type { HwpReviewFinding, HwpScanDocumentResult, PrivacyShieldSnapshot } from '../src/types.ts'

const absolutePath = '/example/test.hwpx'
const sessionId = 'test-session'
const runtime = { sessionId, absolutePath } as PropsRuntime<'sidebar.right.tab.document.actions'>
const t: PropsLocale<'moranPrivacyShield'>['t'] = (key, params) => [key, ...Object.values(params ?? {})].join(' ')
const optional: HwpReviewFinding = {
  id: 'optional', entityType: 'PERSON', action: 'pseudonymize', replacement: '[ALIAS_PERSON]',
  contextPreview: '<i>[ALIAS_PERSON]</i>', mandatory: false, editable: true,
  location: { kind: 'cell', table: 0, row: 1, col: 2 },
}
const locked: HwpReviewFinding = {
  id: 'locked', entityType: 'SECRET', action: 'redact', replacement: '[REDACTED_SECRET]',
  contextPreview: '[hidden]', mandatory: true, editable: true, location: { kind: 'paragraph', page: 0, line: 4 },
}
const scan: HwpScanDocumentResult = {
  reviewId: 'review-1', sourceSha256: 'a'.repeat(64), pageCount: 3, preset: 'standard',
  expiresAt: Date.now() + 60_000, readOnly: false, suggestedOutputPath: '/example/copy.hwpx',
  findings: [locked, optional], warnTypes: [],
  coverage: {
    level: 'partial', inspectedAreas: ['body_paragraphs', 'fields', 'tables'],
    uninspectedAreas: ['headers_footers', 'footnotes_endnotes', 'comments', 'images', 'thumbnails',
      'metadata', 'nested_tables', 'charts', 'shapes_textboxes'],
  },
}
const copy = {
  outputPath: '/example/verified.hwpx', sourceSha256: scan.sourceSha256, outputSha256: 'b'.repeat(64),
  maskedCount: 1, bytes: 123,
}

function fixture(overrides: Partial<HwpScanDocumentResult> = {}, enabled = true) {
  const snapshot: PrivacyShieldSnapshot = {
    settings: { enabled, preset: 'standard', threads: 2, allowRawSendLowRisk: true },
    model: {
      phase: 'ready', modelName: 'test', repo: '', revision: '', license: '', source: 'bundled',
      coreBytes: 1, completedBytes: 1, totalBytes: 1, percent: 100, bundledAvailable: true,
    },
    engine: { state: 'ready', available: true, source: 'bundled', modelLoaded: true, activeScopes: 0, queueDepth: 0, restartCount: 0 },
    phase1Notice: { protectedAreas: [], unprotectedAreas: [] }, updatedAt: 1,
  }
  const api = {
    scanHwpDocument: vi.fn<PrivacyShieldClientApi['scanHwpDocument']>().mockResolvedValue({ ok: true, value: { ...scan, ...overrides } }),
    applyHwpCopyMask: vi.fn<PrivacyShieldClientApi['applyHwpCopyMask']>().mockResolvedValue({ ok: true, value: copy }),
    cancelHwpReview: vi.fn<PrivacyShieldClientApi['cancelHwpReview']>().mockResolvedValue({ ok: true, value: undefined }),
    getStatus: vi.fn<PrivacyShieldClientApi['getStatus']>(),
    follow: vi.fn<PrivacyShieldClientApi['follow']>(),
    followInteractive: vi.fn<PrivacyShieldClientApi['followInteractive']>(),
    previewDraft: vi.fn<PrivacyShieldClientApi['previewDraft']>(),
    resolveReview: vi.fn<PrivacyShieldClientApi['resolveReview']>(),
    updateSettings: vi.fn<PrivacyShieldClientApi['updateSettings']>(),
    startModelDownload: vi.fn<PrivacyShieldClientApi['startModelDownload']>(),
    cancelModelDownload: vi.fn<PrivacyShieldClientApi['cancelModelDownload']>(),
    removeModel: vi.fn<PrivacyShieldClientApi['removeModel']>(),
    importOfflineModel: vi.fn<PrivacyShieldClientApi['importOfflineModel']>(),
    runDiagnostics: vi.fn<PrivacyShieldClientApi['runDiagnostics']>(),
  }
  const store: ShieldStore = { getApi: () => api, getSnapshot: () => snapshot, subscribe: () => () => {} }
  const openDocumentFile = vi.fn()
  return { api, props: { ...runtime, store, openDocumentFile, t } }
}

async function click(key: string) {
  await act(async () => { fireEvent.click(screen.getByText(key)) })
}

function createButton() {
  return screen.getByRole<HTMLButtonElement>('button', { name: 'hwp.btnCreateCopy' })
}

afterEach(cleanup)

describe('HwpShieldAction', () => {
  it('only offers supported documents with protection enabled', () => {
    const { props } = fixture()
    const view = render(<HwpShieldAction {...props} absolutePath="test.md" />)
    for (const ext of ['txt', 'hwp.txt', 'md']) {
      view.rerender(<HwpShieldAction {...props} absolutePath={`test.${ext}`} />)
      expect(view.container.childElementCount).toBe(0)
    }
    for (const ext of ['hwpx', 'HWP', 'hml']) {
      view.rerender(<HwpShieldAction {...props} absolutePath={`test.${ext}`} />)
      expect(screen.getByRole('button', { name: 'hwp.actionAriaLabel' })).toBeTruthy()
    }
    view.unmount()
    expect(render(<HwpShieldAction {...fixture({}, false).props} />).container.childElementCount).toBe(0)
  })

  it('shows coverage and safe locations in a portal, approves only IDs and opens the verified path', async () => {
    const { api, props } = fixture()
    const { container } = render(<HwpShieldAction {...props} />)
    await click('hwp.actionButton')
    const dialog = screen.getByRole('dialog', { name: 'hwp.modalTitle' })
    expect(dialog.getAttribute('aria-modal')).toBe('true')
    expect(container.contains(dialog)).toBe(false)
    expect(dialog.parentElement?.parentElement).toBe(document.body)
    expect(api.scanHwpDocument).toHaveBeenCalledExactlyOnceWith({ sessionId, path: absolutePath }, expect.any(AbortSignal))
    for (const area of scan.coverage.uninspectedAreas) expect(screen.getByText(`hwp.area.${area}`)).toBeTruthy()
    for (const key of ['hwp.partialCoverageTitle', 'hwp.partialCoverageDesc', 'hwp.summaryFound 2 3', 'hwp.highRiskNotice 1',
      'draft.categoryCount entity.person 1', 'hwp.mandatoryBadge', 'hwp.locCell 1 2 3', 'hwp.locParagraph 1 5',
      'hwp.replacementLabel [ALIAS_PERSON]', optional.contextPreview, 'hwp.disclaimer']) {
      expect(screen.getByText(key)).toBeTruthy()
    }
    expect(dialog.querySelector('i')).toBeNull()
    const required = screen.getByLabelText<HTMLInputElement>('hwp.locParagraph 1 5 · hwp.includeItemAria entity.secret')
    expect(required.checked && required.disabled).toBe(true)
    const choice = screen.getByLabelText<HTMLInputElement>('hwp.locCell 1 2 3 · hwp.includeItemAria entity.person')
    expect(choice.disabled).toBe(false)
    fireEvent.click(choice)
    expect(choice.checked).toBe(false)
    const path = screen.getByLabelText<HTMLInputElement>('hwp.outputPathLabel')
    expect(path.value).toBe(scan.suggestedOutputPath)
    fireEvent.change(path, { target: { value: '  ' } })
    expect(createButton().disabled).toBe(true)
    fireEvent.change(path, { target: { value: '/example/new.hwpx' } })
    expect(api.applyHwpCopyMask).not.toHaveBeenCalled()
    await click('hwp.btnCreateCopy')
    expect(api.applyHwpCopyMask).toHaveBeenCalledExactlyOnceWith({
      sessionId, reviewId: scan.reviewId, expectedSourceSha256: scan.sourceSha256,
      outputPath: '/example/new.hwpx', excludeFindingIds: [optional.id],
    }, expect.any(AbortSignal))
    expect(screen.getByText('hwp.successTitle')).toBeTruthy()
    expect(screen.getByText('hwp.successDesc 1')).toBeTruthy()
    expect(screen.getByText(copy.outputPath)).toBeTruthy()
    await click('hwp.btnOpenCopy')
    expect(props.openDocumentFile).toHaveBeenCalledExactlyOnceWith(sessionId, copy.outputPath)
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(api.cancelHwpReview).not.toHaveBeenCalled()
  })

  it('blocks selected uneditable items and an empty selection', async () => {
    const field: HwpReviewFinding = {
      ...optional, id: 'field', editable: false, location: { kind: 'field', name: 'field-label', occurrence: 0 },
    }
    const { props } = fixture({ findings: [field, optional] })
    render(<HwpShieldAction {...props} />)
    await click('hwp.actionButton')
    expect(screen.getByText('hwp.locField field-label')).toBeTruthy()
    expect(screen.getByText('hwp.uneditableBadge')).toBeTruthy()
    expect(screen.getByText('hwp.uneditableNotice')).toBeTruthy()
    expect(createButton().disabled).toBe(true)
    const checks = screen.getAllByRole('checkbox')
    fireEvent.click(checks[0]!)
    expect(screen.queryByText('hwp.uneditableNotice')).toBeNull()
    expect(createButton().disabled).toBe(false)
    fireEvent.click(checks[1]!)
    expect(createButton().disabled).toBe(true)
  })

  it.each([
    { changes: { readOnly: true }, notice: 'hwp.readOnlyNotice' },
    { changes: { findings: [] }, notice: 'hwp.noFindingsTitle' },
  ])('prevents saving for $notice', async ({ changes, notice }) => {
    const { api, props } = fixture(changes)
    render(<HwpShieldAction {...props} />)
    await click('hwp.actionButton')
    expect(screen.getByText(notice)).toBeTruthy()
    expect(createButton().disabled).toBe(true)
    fireEvent.click(createButton())
    expect(api.applyHwpCopyMask).not.toHaveBeenCalled()
  })

  it('locks strict, mandatory, high-risk and blocked findings independently', async () => {
    const findings = ['SECRET', 'ACCOUNT', 'CONFIDENTIAL', 'RRN'].map(entityType => ({ ...optional, entityType, id: entityType }))
    const { props, api } = fixture({ findings: [...findings, { ...optional, action: 'block' }, { ...optional, id: 'policy', mandatory: true }] })
    render(<HwpShieldAction {...props} />)
    await click('hwp.actionButton')
    expect(screen.getAllByRole<HTMLInputElement>('checkbox').every(box => box.checked && box.disabled)).toBe(true)
    api.scanHwpDocument.mockResolvedValueOnce({ ok: true, value: { ...scan, reviewId: 'strict', preset: 'strict' } })
    await click('hwp.rescan')
    expect(api.cancelHwpReview).toHaveBeenCalledExactlyOnceWith(scan.reviewId)
    expect(screen.getByText('hwp.strictNotice')).toBeTruthy()
    expect(screen.getAllByRole<HTMLInputElement>('checkbox').every(box => box.checked && box.disabled)).toBe(true)
  })

  it('handles both password error shapes and clears temporary credentials between dialogs', async () => {
    const { api, props } = fixture()
    api.scanHwpDocument
      .mockResolvedValueOnce({ ok: false, error: { code: 'password-required', message: 'internal' } })
      .mockResolvedValueOnce({ ok: false, error: { code: 'failed', details: { code: 'invalid-password' }, message: 'internal' } })
    render(<HwpShieldAction {...props} />)
    await click('hwp.actionButton')
    for (const password of ['retry-test', 'approved-test']) {
      const input = screen.getByLabelText<HTMLInputElement>('hwp.passwordLabel')
      expect(input.type).toBe('password')
      expect(input.value).toBe('')
      expect(screen.queryByText('internal')).toBeNull()
      fireEvent.change(input, { target: { value: password } })
      await click('hwp.passwordSubmit')
      expect(api.scanHwpDocument).toHaveBeenLastCalledWith({ sessionId, path: absolutePath, password }, expect.any(AbortSignal))
    }
    await click('hwp.btnCreateCopy')
    expect(api.applyHwpCopyMask).toHaveBeenCalledExactlyOnceWith({
      sessionId, reviewId: scan.reviewId, expectedSourceSha256: scan.sourceSha256,
      outputPath: scan.suggestedOutputPath, excludeFindingIds: [], password: 'approved-test',
    }, expect.any(AbortSignal))
    await click('hwp.close')
    await click('hwp.actionButton')
    expect(api.scanHwpDocument).toHaveBeenLastCalledWith({ sessionId, path: absolutePath }, expect.any(AbortSignal))
  })

  it.each(['escape', 'cancel', 'unmount', 'file change'])('releases the review on %s', async (mode) => {
    const { api, props } = fixture()
    const view = render(<HwpShieldAction {...props} />)
    const trigger = screen.getByText('hwp.actionButton')
    trigger.focus()
    await click('hwp.actionButton')
    if (mode === 'escape') {
      const event = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
      fireEvent(document, event)
      expect(event.defaultPrevented).toBe(true)
      expect(document.activeElement).toBe(trigger)
      expect(fireEvent.keyDown(document, { key: 'Escape' })).toBe(true)
    } else if (mode === 'cancel') await click('hwp.cancel')
    else if (mode === 'unmount') view.unmount()
    else view.rerender(<HwpShieldAction {...props} absolutePath="/example/other.hml" />)
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(api.scanHwpDocument.mock.calls[0]?.[1]?.aborted).toBe(true)
    expect(api.cancelHwpReview).toHaveBeenCalledExactlyOnceWith(scan.reviewId)
  })

  it('aborts a pending scan and releases a late review without reopening the dialog', async () => {
    const { api, props } = fixture()
    const late = Promise.withResolvers<PrivacyRemoteResult<HwpScanDocumentResult>>()
    api.scanHwpDocument.mockReturnValueOnce(late.promise)
    api.cancelHwpReview.mockRejectedValueOnce(new Error('offline'))
    render(<HwpShieldAction {...props} />)
    await click('hwp.actionButton')
    expect(screen.getByText('hwp.scanning')).toBeTruthy()
    fireEvent.click(screen.getByLabelText('hwp.close'))
    expect(api.scanHwpDocument.mock.calls[0]?.[1]?.aborted).toBe(true)
    await act(async () => { late.resolve({ ok: true, value: scan }) })
    expect(api.cancelHwpReview).toHaveBeenCalledExactlyOnceWith(scan.reviewId)
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('aborts an in-flight copy and prevents repeated approval', async () => {
    const { api, props } = fixture()
    api.applyHwpCopyMask.mockReturnValueOnce(new Promise(() => {}))
    render(<HwpShieldAction {...props} />)
    await click('hwp.actionButton')
    await click('hwp.btnCreateCopy')
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'hwp.creatingCopy' }).disabled).toBe(true)
    await click('hwp.cancel')
    expect(api.applyHwpCopyMask.mock.calls[0]?.[1]?.aborted).toBe(true)
    expect(api.cancelHwpReview).toHaveBeenCalledExactlyOnceWith(scan.reviewId)
  })

  it('requires a new review after failure and never echoes transport details', async () => {
    const { api, props } = fixture()
    api.applyHwpCopyMask.mockRejectedValueOnce(new Error('internal'))
    render(<HwpShieldAction {...props} />)
    await click('hwp.actionButton')
    await click('hwp.btnCreateCopy')
    expect(screen.getByRole('alert').textContent).toBe('hwp.errorFallback')
    expect(screen.queryByText('hwp.btnCreateCopy')).toBeNull()
    await click('hwp.rescan')
    expect(api.scanHwpDocument).toHaveBeenCalledTimes(2)
    expect(api.cancelHwpReview).toHaveBeenCalledExactlyOnceWith(scan.reviewId)
    expect(createButton().disabled).toBe(false)
  })

  it('clears an unsubmitted password when leaving the document', async () => {
    const { api, props } = fixture()
    api.scanHwpDocument.mockResolvedValueOnce({ ok: false, error: { code: 'password-required', message: '' } })
    const view = render(<HwpShieldAction {...props} />)
    await click('hwp.actionButton')
    const input = screen.getByLabelText<HTMLInputElement>('hwp.passwordLabel')
    fireEvent.change(input, { target: { value: 'test-only' } })
    view.rerender(<HwpShieldAction {...props} absolutePath="/example/other.hwp" />)
    expect(input.value).toBe('')
    expect(api.scanHwpDocument).toHaveBeenCalledOnce()
  })

  it('distinguishes duplicate field labels, localizes hidden previews, and blocks expired reviews', async () => {
    vi.useFakeTimers()
    try {
      const f1: HwpReviewFinding = {
        ...optional, id: 'f1', previewHidden: true, contextPreview: '',
        location: { kind: 'field', name: '담당자', occurrence: 0 },
      }
      const f2: HwpReviewFinding = {
        ...optional, id: 'f2', previewHidden: true, contextPreview: '',
        location: { kind: 'field', name: '담당자', occurrence: 1 },
      }
      const fHidden1: HwpReviewFinding = {
        ...optional, id: 'f3', previewHidden: true, contextPreview: '',
        location: { kind: 'field', name: '', nameHidden: true, occurrence: 0 },
      }
      const fHidden2: HwpReviewFinding = {
        ...optional, id: 'f4', previewHidden: true, contextPreview: '',
        location: { kind: 'field', name: '', nameHidden: true, occurrence: 0 },
      }
      const { api, props } = fixture({ findings: [f1, f2, fHidden1, fHidden2], expiresAt: Date.now() + 500 })
      render(<HwpShieldAction {...props} />)
      await click('hwp.actionButton')
      expect(screen.getByLabelText('hwp.locField 담당자 (1) · hwp.includeItemAria entity.person')).toBeTruthy()
      expect(screen.getByLabelText('hwp.locField 담당자 (2) · hwp.includeItemAria entity.person')).toBeTruthy()
      expect(screen.getByLabelText('hwp.locField review.foldedSecret entity.unknown (1) · hwp.includeItemAria entity.person')).toBeTruthy()
      expect(screen.getByLabelText('hwp.locField review.foldedSecret entity.unknown (2) · hwp.includeItemAria entity.person')).toBeTruthy()
      expect(screen.getAllByText('review.foldedSecret entity.person').length).toBeGreaterThanOrEqual(4)
      expect(createButton().disabled).toBe(false)
      await act(async () => { await vi.advanceTimersByTimeAsync(600) })
      expect(createButton().disabled).toBe(true)
      expect(screen.getByRole('alert').textContent).toContain('review.ttlRemaining 0')
      fireEvent.click(createButton())
      expect(api.applyHwpCopyMask).not.toHaveBeenCalled()
    } finally {
      vi.useRealTimers()
    }
  })

  it('registers the document action, forwards approvals and handles a Host without document support', async () => {
    const { api, props } = fixture()
    api.followInteractive.mockImplementation(async function* () {
      const snapshot = props.store.getSnapshot()
      if (snapshot) yield snapshot
    })
    const openResource = vi.fn()
    type Registration = { name: string; inject: () => Pick<typeof props, 'store' | 'openDocumentFile'> }
    const register = vi.fn<(slot: Registration, component: typeof HwpShieldAction) => void>()
    const dispose = new Set<() => void>()
    const ctx = {
      get: (key: string) => key === 'sidebarRight' ? { openResource } : undefined,
      inject: (deps: string[], mount: (scope: object) => void) => {
        if (deps.includes('remote.privacyShield')) mount({
          remote: { privacyShield: api }, effect: (start: () => () => void) => dispose.add(start()),
        })
      },
      effect: vi.fn(), uiSession: { registerPendingInteraction: vi.fn() },
      slots: { inject: (_name: string, mount: () => void) => { mount() }, register },
    }
    apply(Object.assign(Object.create(null) as Context, ctx))
    const name = 'sidebar.right.tab.document.actions'
    expect(register).toHaveBeenCalledWith(expect.objectContaining({
      name, id: 'moran-privacy-shield-hwp', order: 40, locale: 'moranPrivacyShield',
    }), HwpShieldAction)
    const registration = register.mock.calls.find(([slot]) => slot.name === name)?.[0]
    if (!registration) throw new Error('missing document action')
    try {
      render(<HwpShieldAction {...runtime} t={t} {...registration.inject()} />)
      await click('hwp.actionButton')
      await click('hwp.rescan')
      expect(api.cancelHwpReview).toHaveBeenCalledExactlyOnceWith(scan.reviewId)
      await click('hwp.btnCreateCopy')
      expect(api.applyHwpCopyMask).toHaveBeenCalledOnce()
      await click('hwp.btnOpenCopy')
      expect(openResource).toHaveBeenCalledExactlyOnceWith(sessionFileAddress(sessionId, copy.outputPath))
      Reflect.deleteProperty(api, 'scanHwpDocument')
      await click('hwp.actionButton')
      expect(screen.getByRole('alert').textContent).toBe('hwp.errorFallback')
      expect(screen.queryByText('hwp.btnCreateCopy')).toBeNull()
    } finally {
      cleanup()
      for (const release of dispose) release()
    }
  })
})
