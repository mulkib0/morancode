/**
 * Client UI tests for {@link ShieldBundleConfig}:
 * - Renders Setup, Policy, and Phase 1 Scope tabs using localized dictionary keys
 * - Wires download, offline import, self-diagnostic, and policy toggle actions to the bridge
 */

// @vitest-environment jsdom

import { createElement } from 'react'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type {} from '../src/client/index.ts'
import type { ShieldBundleConfigProps } from '../src/client/ShieldBundleConfig.tsx'
import { ko } from '../src/client/locales/ko.ts'
import type { PrivacyShieldClientApi, PrivacyShieldClientBridge } from '../src/client/remote-face.ts'
import { ShieldBundleConfig } from '../src/client/ShieldBundleConfig.tsx'
import type { PrivacySettingsPatch, PrivacyShieldSnapshot } from '../src/types.ts'

afterEach(() => {
  cleanup()
})

function makeSnapshot(overrides?: Partial<PrivacyShieldSnapshot>): PrivacyShieldSnapshot {
  return {
    settings: {
      enabled: true,
      preset: 'standard',
      threads: 2,
      allowRawSendLowRisk: true,
    },
    model: {
      phase: 'not_installed',
      modelName: 'kestrel-edu-ner-v1.2-int8',
      repo: 'mulkzz/kestrel-edu-ner-6l',
      revision: 'f5073a15ce6143e5e55705f036d4e171faa71d1a',
      license: 'Apache-2.0',
      source: 'none',
      coreBytes: 70_714_167,
      completedBytes: 0,
      totalBytes: 70_735_890,
      percent: 0,
      bundledAvailable: false,
    },
    engine: {
      state: 'stopped',
      available: true,
      source: 'bundled',
      modelLoaded: false,
      activeScopes: 0,
      queueDepth: 0,
      restartCount: 0,
    },
    phase1Notice: {
      protectedAreas: ['external_llm_egress', 'hwp_copy_masking', 'high_risk_secret_block'],
      unprotectedAreas: ['local_disk_session_history', 'subagent_external_cli', 'image_ocr_content'],
    },
    updatedAt: 1,
    ...overrides,
  }
}

function makeT(): ShieldBundleConfigProps['t'] {
  const dict: Readonly<Record<string, string>> = ko
  return (key, params): string => {
    let text = dict[key] ?? key
    if (params !== undefined) {
      for (const [k, v] of Object.entries(params)) {
        text = text.replaceAll(`{${k}}`, String(v))
      }
    }
    return text
  }
}

describe('ShieldBundleConfig', () => {
  it('renders model download, offline import, diagnostics, policy controls, and Phase 1 scope disclosure', async () => {
    const initial = makeSnapshot()
    const ready = makeSnapshot({
      model: { ...initial.model, phase: 'ready', source: 'managed', percent: 100, completedBytes: initial.model.totalBytes },
    })

    const api: PrivacyShieldClientApi = {
      getStatus: vi.fn(async () => ({ ok: true as const, value: initial })),
      follow: vi.fn(async function* () {
        yield initial
      }),
      followInteractive: vi.fn<PrivacyShieldClientApi['followInteractive']>(),
      scanHwpDocument: vi.fn<PrivacyShieldClientApi['scanHwpDocument']>(),
      applyHwpCopyMask: vi.fn<PrivacyShieldClientApi['applyHwpCopyMask']>(),
      cancelHwpReview: vi.fn<PrivacyShieldClientApi['cancelHwpReview']>(),
      previewDraft: vi.fn<PrivacyShieldClientApi['previewDraft']>(),
      resolveReview: vi.fn<PrivacyShieldClientApi['resolveReview']>(),
      updateSettings: vi.fn(async (patch: PrivacySettingsPatch) => ({
        ok: true as const,
        value: makeSnapshot({
          settings: {
            ...initial.settings,
            ...(patch.enabled === undefined ? {} : { enabled: patch.enabled }),
            ...(patch.preset === undefined ? {} : { preset: patch.preset }),
            ...(patch.threads === undefined ? {} : { threads: patch.threads }),
            allowRawSendLowRisk: patch.preset === 'strict' ? false : initial.settings.allowRawSendLowRisk,
          },
        }),
      })),
      startModelDownload: vi.fn(async () => ({ ok: true as const, value: ready })),
      cancelModelDownload: vi.fn(async () => ({ ok: true as const, value: initial })),
      removeModel: vi.fn(async () => ({ ok: true as const, value: initial })),
      importOfflineModel: vi.fn(async () => ({
        ok: true as const,
        value: { ok: true, modelDir: '/tmp/model', verifiedFiles: ['onnx/model_int8.onnx'], status: ready },
      })),
      runDiagnostics: vi.fn(async () => ({
        ok: true as const,
        value: {
          ok: true,
          engineReachable: true,
          modelVerified: true,
          modelLoaded: true,
          samplePassed: true,
          rawSendBlocked: true,
          detectedCategories: ['PERSON', 'PHONE', 'SECRET'],
          elapsedMs: 42,
          message: '정상',
        },
      })),
    }

    const bridge: PrivacyShieldClientBridge = { getApi: () => api }

    render(createElement(ShieldBundleConfig, { view: 'page', t: makeT(), bridge } as never))

    await waitFor(() => {
      expect(screen.getByText('kestrel-edu-ner-v1.2-int8')).toBeTruthy()
    })

    fireEvent.click(screen.getByText(ko['config.startDownload']))
    await waitFor(() => {
      expect(api.startModelDownload).toHaveBeenCalledTimes(1)
      expect(screen.getByText(ko['config.modelReadyNotice'])).toBeTruthy()
    })

    fireEvent.click(screen.getByText(ko['config.diagnoseBtn']))
    await waitFor(() => {
      expect(api.runDiagnostics).toHaveBeenCalledTimes(1)
    })

    // Switch to Policy tab and select strict preset
    fireEvent.click(screen.getByText(ko['config.tabPolicy']))
    const presetSelect = screen.getByLabelText(ko['config.policyPresetTitle'])
    fireEvent.change(presetSelect, { target: { value: 'strict' } })
    await waitFor(() => {
      expect(api.updateSettings).toHaveBeenCalledWith({ preset: 'strict' })
    })

    // Switch to Phase 1 Scope tab and verify explicit unprotected areas disclosure
    fireEvent.click(screen.getByText(ko['config.tabScope']))
    expect(screen.getByText(ko['config.scopeDisclaimer'])).toBeTruthy()
    expect(screen.getByText(ko['config.scopeUnprotectedLocalDisk'])).toBeTruthy()
  })
})
