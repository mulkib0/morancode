// @vitest-environment jsdom
import { createElement } from 'react'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { apply as applyClient } from '../src/client/index.ts'
import { HwpBundleConfig } from '../src/client/config/HwpBundleConfig.tsx'
import { ko } from '../src/client/locales/ko.ts'
import { HwpDirectEditBody } from '../src/client/preview/HwpDirectEditBody.tsx'
import { HwpDocumentAction } from '../src/client/preview/HwpDocumentAction.tsx'
import { HwpPreviewBody } from '../src/client/preview/HwpPreviewBody.tsx'
import { createHwpPreviewStore } from '../src/client/preview/store.ts'
import { resolveDocumentTarget, type HwpClientBridge, type HwpKitClientApi, type HwpPresetsClientApi } from '../src/client/remote-face.ts'
import { HwpToolRow } from '../src/client/toolview/HwpToolRow.tsx'

function makeT() {
  return (key: string, params?: Readonly<Record<string, string | number>>): string => {
    const raw = (ko as Readonly<Record<string, string>>)[key] ?? key
    if (params === undefined) return raw
    return raw.replace(/\{([^}]+)\}/gu, (_, name: string) => String(params[name] ?? `{${name}}`))
  }
}

function makeUseStore(store: ReturnType<ReturnType<typeof createHwpPreviewStore>['create']>) {
  return <R,>(selector: (state: ReturnType<typeof store.getSnapshot>) => R): R => selector(store.getSnapshot())
}

const origCreate = URL.createObjectURL.bind(URL)
const origRevoke = URL.revokeObjectURL.bind(URL)

afterEach(() => {
  URL.createObjectURL = origCreate
  URL.revokeObjectURL = origRevoke
})

describe('@morancode/hwp client UI', () => {
  it('renders lazy SVG preview with page navigation, zoom, and untrusted/anomaly banners', async () => {
    URL.createObjectURL = vi.fn(() => 'blob:mock-svg')
    URL.revokeObjectURL = vi.fn()
    const store = createHwpPreviewStore().create()
    const kit: HwpKitClientApi = {
      getEngineStatus: vi.fn(),
      diagnoseEngine: vi.fn(),
      installEngine: vi.fn(),
      updateSettings: vi.fn(),
      inspectDocument: vi.fn(async () => ({
        ok: true as const,
        value: {
          absolutePath: '/ws/notice.hwpx',
          format: 'hwpx' as const,
          sha256: 'abc123',
          version: 'v1',
          sizeBytes: 1200,
          pageCount: 3,
          paraCount: 12,
          fonts: ['HCR Batang'],
          fieldCount: 8,
          tableCount: 2,
          chartCount: 0,
          checkboxCount: 2,
          readOnly: false,
          passwordProtected: false,
          anomalies: [{ kind: 'overflow', page: 1, message: '여백 초과' }],
          security: { untrustedContent: true, injectionCount: 1, injectionSignals: ['ignore'], hiddenTextCount: 1, unicodeCount: 0 },
          generation: 'g1',
        },
      })),
      renderPageSvg: vi.fn(async (_s: string, _p: string, pageIndex: number) => ({
        ok: true as const,
        value: {
          pageIndex,
          pageCount: 3,
          svg: '<svg xmlns="http://www.w3.org/2000/svg"></svg>',
          sha256: 'abc123',
          version: 'v1',
        },
      })),
      getDirectEditModel: vi.fn(),
      applyDirectEdit: vi.fn(),
      exportDocument: vi.fn(),
      previewBatchData: vi.fn(),
      runBatchFill: vi.fn(),
    }
    const bridge: HwpClientBridge = {
      getKit: () => kit,
      getPresets: () => undefined,
      openPluginSettings: vi.fn(),
      openDocumentFile: vi.fn(),
    }
    const t = makeT()
    const tab = { id: 'tab-1', contentId: 'dsh-resource://file/session/s1/notice.hwpx', signal: new AbortController().signal }
    const { rerender } = render(
      createElement(HwpPreviewBody, {
        sessionId: 's1',
        resourceAddress: 'dsh-resource://file/session/s1/notice.hwpx',
        content: { kind: 'renderer', revision: 1, loaded: vi.fn(), failed: vi.fn(), reload: vi.fn() },
        wrap: false,
        scrollportRef: vi.fn(),
        addResource: vi.fn(),
        setResources: vi.fn(),
        useTabInfo: () => ({ tab }),
        useStore: makeUseStore(store),
        actions: {
          setPage: (id: string, p: number) => { store.actions.setPage(id, p) },
          setZoom: (id: string, z: number) => { store.actions.setZoom(id, z) },
          setInspect: (id: string, r: number, v: Parameters<typeof store.actions.setInspect>[2], f: boolean) => {
            store.actions.setInspect(id, r, v, f)
          },
          setError: (id: string, r: number, c: string, m: string) => { store.actions.setError(id, r, c, m) },
          setPassword: (id: string, pw: string | undefined) => { store.actions.setPassword(id, pw) },
        },
        bridge,
        t,
      } as never),
    )
    await waitFor(() => { expect(kit.inspectDocument).toHaveBeenCalledTimes(1) })
    rerender(
      createElement(HwpPreviewBody, {
        sessionId: 's1',
        resourceAddress: 'dsh-resource://file/session/s1/notice.hwpx',
        content: { kind: 'renderer', revision: 1, loaded: vi.fn(), failed: vi.fn(), reload: vi.fn() },
        wrap: false,
        scrollportRef: vi.fn(),
        addResource: vi.fn(),
        setResources: vi.fn(),
        useTabInfo: () => ({ tab }),
        useStore: makeUseStore(store),
        actions: {
          setPage: (id: string, p: number) => { store.actions.setPage(id, p) },
          setZoom: (id: string, z: number) => { store.actions.setZoom(id, z) },
          setInspect: (id: string, r: number, v: Parameters<typeof store.actions.setInspect>[2], f: boolean) => {
            store.actions.setInspect(id, r, v, f)
          },
          setError: (id: string, r: number, c: string, m: string) => { store.actions.setError(id, r, c, m) },
          setPassword: (id: string, pw: string | undefined) => { store.actions.setPassword(id, pw) },
        },
        bridge,
        t,
      } as never),
    )
    expect(screen.getByText(/주입 1건 · 은닉 1건/)).toBeTruthy()
    expect(screen.getByText(/2쪽으로 이동/)).toBeTruthy()
    expect(screen.getByText('1 / 3')).toBeTruthy()
  })

  it('renders HwpDirectEditBody and commits field edits with expected SHA-256', async () => {
    URL.createObjectURL = vi.fn(() => 'blob:mock-direct')
    URL.revokeObjectURL = vi.fn()
    const store = createHwpPreviewStore().create()
    const applyDirectEdit = vi.fn(async () => ({ ok: true as const, value: { ok: true, sha256: 'newsha', changedCount: 1, anomalies: [] } }))
    const kit: HwpKitClientApi = {
      getEngineStatus: vi.fn(),
      diagnoseEngine: vi.fn(),
      installEngine: vi.fn(),
      updateSettings: vi.fn(),
      inspectDocument: vi.fn(),
      renderPageSvg: vi.fn(async () => ({
        ok: true as const,
        value: { pageIndex: 0, pageCount: 1, svg: '<svg/>', sha256: 'sha0', version: 'v1' },
      })),
      getDirectEditModel: vi.fn(async () => ({
        ok: true as const,
        value: {
          absolutePath: '/ws/a.hwpx',
          sha256: 'sha0',
          version: 'v1',
          format: 'hwpx' as const,
          readOnly: false,
          fields: [{ name: '장소', occurrence: 0, selector: '장소', value: '과학실' }],
          tables: [],
          checkboxes: [],
          paragraphs: [],
        },
      })),
      applyDirectEdit,
      exportDocument: vi.fn(),
      previewBatchData: vi.fn(),
      runBatchFill: vi.fn(),
    }
    const bridge: HwpClientBridge = {
      getKit: () => kit,
      getPresets: () => undefined,
      openPluginSettings: vi.fn(),
      openDocumentFile: vi.fn(),
    }
    const tab = { id: 'tab-d', contentId: 'dsh-resource://file/session/s1/a.hwpx', signal: new AbortController().signal }
    render(
      createElement(HwpDirectEditBody, {
        sessionId: 's1',
        resourceAddress: 'dsh-resource://file/session/s1/a.hwpx',
        content: { kind: 'renderer', revision: 1, loaded: vi.fn(), failed: vi.fn(), reload: vi.fn() },
        wrap: false,
        scrollportRef: vi.fn(),
        addResource: vi.fn(),
        setResources: vi.fn(),
        useTabInfo: () => ({ tab }),
        useStore: makeUseStore(store),
        bridge,
        t: makeT(),
      } as never),
    )
    const input = await screen.findByDisplayValue('과학실')
    fireEvent.change(input, { target: { value: '강당' } })
    fireEvent.click(screen.getByText('검증 후 저장'))
    await waitFor(() => {
      expect(applyDirectEdit).toHaveBeenCalledWith(expect.objectContaining({
        expectedSha256: 'sha0',
        fieldValues: { '장소': '강당' },
      }), expect.any(AbortSignal))
    })
  })

  it('renders HwpBundleConfig tabs, runs diagnose, toggles policies, and lists presets', async () => {
    URL.createObjectURL = vi.fn(() => 'blob:mock-thumb')
    URL.revokeObjectURL = vi.fn()
    const updateSettings = vi.fn(async (patch: { backupOriginal?: boolean }) => ({
      ok: true as const,
      value: {
        available: true,
        source: 'path' as const,
        path: '/usr/local/bin/rhwp',
        version: '0.9.1',
        targetVersion: '0.9.3',
        updateAvailable: true,
        capabilities: { exportPng: true, importPdf: true, batchFill: true, securityInspect: true },
        install: { state: 'idle' as const, percent: 0 },
        settings: { backupOriginal: patch.backupOriginal ?? true, autoLayoutCheck: true, defaultFormat: 'hwpx' as const },
      },
    }))
    const diagnoseEngine = vi.fn(async () => ({
      ok: true as const,
      value: { ok: true, version: '0.9.1', source: 'path' as const, svgOk: true, pngOk: true, durationMs: 42, message: '정상 동작 확인' },
    }))
    const kit: HwpKitClientApi = {
      getEngineStatus: vi.fn(async () => ({
        ok: true as const,
        value: {
          available: true,
          source: 'path' as const,
          path: '/usr/local/bin/rhwp',
          version: '0.9.1',
          targetVersion: '0.9.3',
          updateAvailable: true,
          capabilities: { exportPng: true, importPdf: true, batchFill: true, securityInspect: true },
          install: { state: 'idle' as const, percent: 0 },
          settings: { backupOriginal: true, autoLayoutCheck: true, defaultFormat: 'hwpx' as const },
        },
      })),
      diagnoseEngine,
      installEngine: vi.fn(),
      updateSettings,
      inspectDocument: vi.fn(),
      renderPageSvg: vi.fn(),
      getDirectEditModel: vi.fn(),
      applyDirectEdit: vi.fn(),
      exportDocument: vi.fn(),
      previewBatchData: vi.fn(),
      runBatchFill: vi.fn(),
    }
    const presets: HwpPresetsClientApi = {
      list: vi.fn(async () => ({
        ok: true as const,
        value: [{
          id: 'school-newsletter',
          name: '가정통신문',
          category: '학교·교육',
          description: '학교 가정통신문 서식',
          scope: 'builtin' as const,
          shadowedScopes: [],
          kind: 'hwpx' as const,
          pageCount: 3,
          tableCount: 3,
          checkboxCount: 2,
          fields: [{ name: '학교명', occurrence: 0, defaultValue: '새봄초' }],
          fonts: ['HCR Batang'],
          thumbnailSvg: '<svg/>',
          createdAt: '2026-12-29T00:00:00.000Z',
        }],
      })),
      get: vi.fn(),
      analyzeFile: vi.fn(),
      analyzeUpload: vi.fn(),
      registerPreset: vi.fn(),
      renamePreset: vi.fn(),
      deletePreset: vi.fn(),
    }
    const bridge: HwpClientBridge = { getKit: () => kit, getPresets: () => presets, openPluginSettings: vi.fn(), openDocumentFile: vi.fn() }
    render(createElement(HwpBundleConfig, { view: 'page', bridge, t: makeT() } as never))
    await screen.findByText(/rhwp 로컬 엔진 v0.9.1/)
    fireEvent.click(screen.getByText('정상 동작 진단'))
    await waitFor(() => { expect(diagnoseEngine).toHaveBeenCalledTimes(1) })
    fireEvent.click(screen.getByText('문서 양식 프리셋'))
    await screen.findByText('가정통신문')
    fireEvent.click(screen.getByText('편집·검증 정책'))
    const backupSwitch = await screen.findByRole('switch', { name: '원본 자동 백업 (.bak)' })
    fireEvent.click(backupSwitch)
    await waitFor(() => { expect(updateSettings).toHaveBeenCalledWith({ backupOriginal: false }) })
  }, 15_000)

  it('renders HwpToolRow cards and opens output files in preview on click', () => {
    const openFile = vi.fn()
    render(
      createElement(HwpToolRow, {
        toolName: 'hwp_plan_edit',
        phase: 'result',
        callId: 'c1',
        openFile,
        t: makeT(),
        block: {
          kind: 'tool-result',
          isError: false,
          content: [{ type: 'text', text: '{}' }],
          meta: {
            toolName: 'hwp_plan_edit',
            status: 'ok',
            path: '/ws/notice.hwpx',
            backupPath: '/ws/notice.hwpx.bak',
            counts: { fields: 3, cells: 1 },
            details: ['원자적 교체 완료'],
          },
        },
      } as never),
    )
    expect(screen.getByText('한글 일괄 편집')).toBeTruthy()
    expect(screen.getByText('누름틀 3건')).toBeTruthy()
    expect(screen.getByText('표 셀 1건')).toBeTruthy()
    expect(screen.getByText('백업: /ws/notice.hwpx.bak')).toBeTruthy()
    fireEvent.click(screen.getByText('notice.hwpx'))
    expect(openFile).toHaveBeenCalledWith('/ws/notice.hwpx')
  })

  it('decodes dsh-resource://file addresses across sessions and absolute paths', () => {
    expect(resolveDocumentTarget('dsh-resource://file/session/other-session/docs/a%20b.hwpx', 'fallback')).toEqual({
      sessionId: 'other-session',
      path: 'docs/a b.hwpx',
    })
    expect(resolveDocumentTarget('dsh-resource://file/absolute/tmp/file.hml', 'fallback')).toEqual({
      sessionId: 'fallback',
      path: '/tmp/file.hml',
    })
  })

  it('handles password-required prompt and clears draft password on submit', async () => {
    const store = createHwpPreviewStore().create()
    const reload = vi.fn()
    const kit: HwpKitClientApi = {
      getEngineStatus: vi.fn(),
      diagnoseEngine: vi.fn(),
      installEngine: vi.fn(),
      updateSettings: vi.fn(),
      inspectDocument: vi.fn(async () => ({
        ok: false as const,
        error: { code: 'hwp/failed', message: '암호가 필요합니다.', details: { code: 'password-required' } },
      })),
      renderPageSvg: vi.fn(),
      getDirectEditModel: vi.fn(),
      applyDirectEdit: vi.fn(),
      exportDocument: vi.fn(),
      previewBatchData: vi.fn(),
      runBatchFill: vi.fn(),
    }
    const bridge: HwpClientBridge = {
      getKit: () => kit,
      getPresets: () => undefined,
      openPluginSettings: vi.fn(),
      openDocumentFile: vi.fn(),
    }
    const tab = { id: 'tab-pw', contentId: 'dsh-resource://file/session/s1/secret.hwp', signal: new AbortController().signal }
    const renderBody = () => createElement(HwpPreviewBody, {
      sessionId: 's1',
      resourceAddress: 'dsh-resource://file/session/s1/secret.hwp',
      content: { kind: 'renderer', revision: 1, loaded: vi.fn(), failed: vi.fn(), reload },
      wrap: false,
      scrollportRef: vi.fn(),
      addResource: vi.fn(),
      setResources: vi.fn(),
      useTabInfo: () => ({ tab }),
      useStore: makeUseStore(store),
      actions: {
        setPage: (id: string, p: number) => { store.actions.setPage(id, p) },
        setZoom: (id: string, z: number) => { store.actions.setZoom(id, z) },
        setInspect: (id: string, r: number, v: Parameters<typeof store.actions.setInspect>[2], f: boolean) => {
          store.actions.setInspect(id, r, v, f)
        },
        setError: (id: string, r: number, c: string, m: string) => { store.actions.setError(id, r, c, m) },
        setPassword: (id: string, pw: string | undefined) => { store.actions.setPassword(id, pw) },
      },
      bridge,
      t: makeT(),
    } as never)
    const { rerender } = render(renderBody())
    await waitFor(() => { expect(kit.inspectDocument).toHaveBeenCalledTimes(1) })
    rerender(renderBody())
    const pwInput = screen.getByPlaceholderText('문서 암호 입력') as HTMLInputElement
    fireEvent.change(pwInput, { target: { value: 's3cr3t!' } })
    fireEvent.click(screen.getByText('열기'))
    expect(store.getSnapshot().byTab['tab-pw']?.password).toBe('s3cr3t!')
    expect(pwInput.value).toBe('')
    expect(reload).toHaveBeenCalledTimes(1)
  })

  it('supports HwpDocumentAction warning jump, export, save-preset, and batch modals', async () => {
    const store = createHwpPreviewStore().create()
    store.actions.setInspect('tab-a', 1, {
      absolutePath: '/ws/notice.hwpx',
      format: 'hwpx',
      sha256: 'abc',
      version: 'v1',
      sizeBytes: 1000,
      pageCount: 3,
      paraCount: 10,
      fonts: ['HCR Batang'],
      fieldCount: 4,
      tableCount: 1,
      chartCount: 0,
      checkboxCount: 1,
      readOnly: false,
      passwordProtected: false,
      anomalies: [{ kind: 'overflow', page: 2, message: '여백 초과' }],
      security: { untrustedContent: false, injectionCount: 0, injectionSignals: [], hiddenTextCount: 0, unicodeCount: 0 },
      generation: 'g1',
    }, false)

    const exportDocument = vi.fn(async () => ({ ok: true as const, value: { outputPath: 'notice.pdf', bytes: 2048, format: 'pdf' } }))
    const analyzeFile = vi.fn(async () => ({
      ok: true as const,
      value: {
        stagingToken: 'tok-1',
        sourceName: 'notice.hwpx',
        suggestedName: '우리학교 안내문',
        suggestedId: 'notice',
        pageCount: 3,
        tableCount: 1,
        checkboxCount: 1,
        fonts: ['HCR Batang'],
        fields: [{ name: '학교명', occurrence: 0, defaultValue: '' }],
      },
    }))
    const registerPreset = vi.fn(async () => ({
      ok: true as const,
      value: {
        id: 'notice',
        name: '우리학교 안내문',
        category: '사용자',
        description: '',
        scope: 'profile' as const,
        shadowedScopes: [],
        kind: 'hwpx' as const,
        pageCount: 3,
        tableCount: 1,
        checkboxCount: 1,
        fields: [],
        fonts: [],
        createdAt: '2026-12-29T00:00:00.000Z',
      },
    }))
    const previewBatchData = vi.fn(async () => ({
      ok: true as const,
      value: { fileName: 'roster.csv', sheets: [], columns: ['성명'], rowCount: 2, sampleRows: [{ 성명: '가람' }] },
    }))
    const runBatchFill = vi.fn(async () => ({
      ok: true as const,
      value: { dryRun: true, outputDir: 'batch-output', totalRows: 2, succeeded: 2, failed: 0, rows: [] },
    }))
    const kit: HwpKitClientApi = {
      getEngineStatus: vi.fn(),
      diagnoseEngine: vi.fn(),
      installEngine: vi.fn(),
      updateSettings: vi.fn(),
      inspectDocument: vi.fn(),
      renderPageSvg: vi.fn(),
      getDirectEditModel: vi.fn(),
      applyDirectEdit: vi.fn(),
      exportDocument,
      previewBatchData,
      runBatchFill,
    }
    const presets: HwpPresetsClientApi = {
      list: vi.fn(),
      get: vi.fn(),
      analyzeFile,
      analyzeUpload: vi.fn(),
      registerPreset,
      renamePreset: vi.fn(),
      deletePreset: vi.fn(),
    }
    const openDocumentFile = vi.fn()
    const bridge: HwpClientBridge = { getKit: () => kit, getPresets: () => presets, openPluginSettings: vi.fn(), openDocumentFile }
    const tab = { id: 'tab-a', contentId: 'dsh-resource://file/session/s-real/notice.hwpx', signal: new AbortController().signal }
    render(
      createElement(HwpDocumentAction, {
        sessionId: 's-fallback',
        content: { kind: 'renderer', revision: 1, loaded: vi.fn(), failed: vi.fn(), reload: vi.fn() },
        useTabInfo: () => ({ tab }),
        useStore: makeUseStore(store),
        actions: {
          setPage: (id: string, p: number) => { store.actions.setPage(id, p) },
        },
        bridge,
        t: makeT(),
      } as never),
    )

    expect(screen.getByText('HWPX · 3쪽 · 누름틀 4')).toBeTruthy()
    fireEvent.click(screen.getByLabelText('레이아웃 경고 1건'))
    fireEvent.click(screen.getByText('3쪽 · overflow'))
    expect(store.getSnapshot().byTab['tab-a']?.pageIndex).toBe(2)

    fireEvent.click(screen.getByText('다른 형식으로 저장'))
    fireEvent.click(screen.getByText('실행'))
    await waitFor(() => {
      expect(exportDocument).toHaveBeenCalledWith(expect.objectContaining({
        sessionId: 's-real',
        path: 'notice.hwpx',
        operation: 'export_pdf',
      }), expect.any(AbortSignal))
    })
    expect(openDocumentFile).toHaveBeenCalledWith('s-real', 'notice.pdf')

    fireEvent.click(screen.getByText('서식 저장'))
    await screen.findByDisplayValue('우리학교 안내문')
    fireEvent.click(screen.getByText('서식함에 저장'))
    await waitFor(() => {
      expect(registerPreset).toHaveBeenCalledWith(expect.objectContaining({
        stagingToken: 'tok-1',
        name: '우리학교 안내문',
        sessionId: 's-real',
      }), expect.any(AbortSignal))
    })

    fireEvent.click(screen.getByText('일괄 생성'))
    const fileInput = document.querySelector('input[type="file"][accept=".csv,.jsonl,.xlsx"]') as HTMLInputElement
    const csvFile = new File(['성명\n가람\n나래\n'], 'roster.csv', { type: 'text/csv' })
    Object.defineProperty(csvFile, 'arrayBuffer', { value: async () => new TextEncoder().encode('성명\n가람\n나래\n').buffer })
    fireEvent.change(fileInput, { target: { files: [csvFile] } })
    await screen.findByText('총 2행 · 열 1개')
    fireEvent.click(screen.getByText('예행 검사'))
    await waitFor(() => {
      expect(runBatchFill).toHaveBeenCalledWith(expect.objectContaining({
        sessionId: 's-real',
        formPath: 'notice.hwpx',
        dryRun: true,
      }), expect.any(AbortSignal))
    })
  })

  it('registers preview and direct-edit modes with hml outside binaryExtensions for plain-text fallback', () => {
    const registrations: Array<{ id: string; extensions: readonly string[]; binaryExtensions?: readonly string[] }> = []
    const clientCtx = {
      effect: (fn: () => (() => void) | undefined) => { fn() },
      locale: {
        register: () => () => {},
        bind: () => (key: string) => key,
      },
      inject: () => {},
      get: () => undefined,
      documentPreviews: {
        register: (entry: { id: string; extensions: readonly string[]; binaryExtensions?: readonly string[] }) => {
          registrations.push(entry)
          return () => {}
        },
      },
      slots: {
        inject: () => {},
        register: () => () => {},
      },
    } as never
    applyClient(clientCtx)
    expect(registrations).toHaveLength(2)
    for (const reg of registrations) {
      expect(reg.extensions).toContain('hml')
      expect(reg.binaryExtensions).toContain('hwp')
      expect(reg.binaryExtensions).toContain('hwpx')
      expect(reg.binaryExtensions).not.toContain('hml')
    }
  })
})
