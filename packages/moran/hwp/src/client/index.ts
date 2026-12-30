/**
 * Browser plugin entry for `@morancode/hwp`.
 * Registers the generated Remote contribution, 9-language dictionaries,
 * right-sidebar SVG preview & direct-edit modes, document header actions,
 * Plugins › HWP configuration page, and all eight conversation toolview cards.
 * @module @morancode/hwp/client
 */

import type { Context as ClientContext } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-api-remotes/client'
import type {} from '@deepseek-ai/dsh-api-session-controller/client'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-ui-plugin-manager/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar-documentpreview/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar-right/client'
import type {} from '@deepseek-ai/dsh-client-ui-slots'
import type {} from '@deepseek-ai/dsh-client-ui-tool/client'
import { sessionFileAddress } from '@deepseek-ai/dsh-util-workspace-path'
import remote from '@morancode/hwp/remote'
import { HWP_TOOL_NAMES } from '../types.ts'
import { HwpBundleConfig } from './config/HwpBundleConfig.tsx'
import { de, en, es, fr, ja, ko, NS, pt, ru, zh, type HwpLocaleKey } from './locales/index.ts'
import { HwpDirectEditBody } from './preview/HwpDirectEditBody.tsx'
import { HwpDocumentAction } from './preview/HwpDocumentAction.tsx'
import { HwpPreviewBody } from './preview/HwpPreviewBody.tsx'
import { createHwpPreviewStore } from './preview/store.ts'
import type { HwpClientBridge, HwpKitClientApi, HwpPresetsClientApi } from './remote-face.ts'
import { HwpToolRow } from './toolview/HwpToolRow.tsx'

declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface LocaleNamespaceMap {
    /** HWP document preview, presets, configuration, and tool card dictionary. */
    moranHwp: HwpLocaleKey
  }
}

const PREVIEW_ID = '@morancode/hwp/preview'
const DIRECT_EDIT_ID = '@morancode/hwp/direct-edit'
const BUNDLE_ID = '@morancode/hwp'

/** Required browser services for `@morancode/hwp/client`. */
export const inject = ['slots', 'locale', 'remote', 'documentPreviews'] as const

/**
 * Mount the `@morancode/hwp` browser plugin onto the Cordis client context.
 * @param ctx - Client plugin context.
 */
export function apply(ctx: ClientContext): void {
  ctx.effect(() => ctx.locale.register(NS, { zh, en, ko, ja, es, fr, de, ru, pt }), 'moran-hwp: dictionaries')
  const t = ctx.locale.bind(NS)

  ctx.inject(['remote'], (scope) => {
    let unmount: (() => Promise<void>) | undefined
    let gone = false
    scope.remote.$mount(remote).then(
      (off) => {
        if (gone) void off()
        else unmount = off
      },
      (error: unknown) => {
        console.error('moran-hwp: mounting remote failed', error)
      },
    )
    scope.effect(() => () => {
      gone = true
      unmount?.().catch((error: unknown) => {
        console.error('moran-hwp: withdrawing remote failed', error)
      })
    }, 'moran-hwp: remote')
  })

  let kitApi: HwpKitClientApi | undefined
  let presetsApi: HwpPresetsClientApi | undefined
  ctx.inject(['remote', 'remote.hwpKit'], (scope) => {
    const raw = scope.remote.hwpKit
    kitApi = {
      getEngineStatus: async () => await raw.getEngineStatus(),
      diagnoseEngine: async () => await raw.diagnoseEngine(),
      installEngine: async signal => await raw.installEngine(signal),
      updateSettings: async patch => await raw.updateSettings(patch),
      inspectDocument: async (sessionId, path, password, signal) => await raw.inspectDocument(sessionId, path, password, signal),
      renderPageSvg: async (sessionId, path, pageIndex, password, signal) =>
        await raw.renderPageSvg(sessionId, path, pageIndex, password, signal),
      getDirectEditModel: async (sessionId, path, password, signal) => await raw.getDirectEditModel(sessionId, path, password, signal),
      applyDirectEdit: async (request, signal) => await raw.applyDirectEdit(request, signal),
      exportDocument: async (request, signal) => await raw.exportDocument(request, signal),
      previewBatchData: async (fileName, base64Data, sheetName) => await raw.previewBatchData(fileName, base64Data, sheetName),
      runBatchFill: async (request, signal) => await raw.runBatchFill(request, signal),
    }
    scope.effect(() => () => { kitApi = undefined }, 'moran-hwp: clear kit handle')
  })
  ctx.inject(['remote', 'remote.hwpPresets'], (scope) => {
    const raw = scope.remote.hwpPresets
    presetsApi = {
      list: async (sessionId, scopeFilter) => await raw.list(sessionId, scopeFilter),
      get: async (idOrName, sessionId) => await raw.get(idOrName, sessionId),
      analyzeFile: async (sessionId, path, signal) => await raw.analyzeFile(sessionId, path, signal),
      analyzeUpload: async (fileName, base64Data, signal) => await raw.analyzeUpload(fileName, base64Data, signal),
      registerPreset: async (request, signal) => await raw.registerPreset(request, signal),
      renamePreset: async (id, presetScope, name, sessionId) => await raw.renamePreset(id, presetScope, name, sessionId),
      deletePreset: async (id, presetScope, sessionId) => await raw.deletePreset(id, presetScope, sessionId),
    }
    scope.effect(() => () => { presetsApi = undefined }, 'moran-hwp: clear presets handle')
  })

  const bridge: HwpClientBridge = {
    getKit: () => kitApi,
    getPresets: () => presetsApi,
    getActiveSessionId: () => {
      const list = ctx.get('sessions')?.list.getSnapshot()
      if (list === undefined) return undefined
      const candidates = list.ids
        .map(id => list.byId[id])
        .filter((row): row is NonNullable<typeof row> => row !== undefined && row.origin !== 'subagent')
      const hasRetainer = (row: NonNullable<typeof candidates[number]>): boolean =>
        Object.values(row.retainedBy).some(count => typeof count === 'number' && count > 0)
      const retainedWithCwd = candidates.find(row => hasRetainer(row) && row.cwd !== undefined)
      if (retainedWithCwd !== undefined) return retainedWithCwd.id
      const retainedAny = candidates.find(hasRetainer)
      if (retainedAny !== undefined) return retainedAny.id
      const latestWithCwd = candidates
        .filter(row => row.cwd !== undefined)
        .sort((a, b) => b.updatedAt - a.updatedAt)[0]
      if (latestWithCwd !== undefined) return latestWithCwd.id
      return candidates.sort((a, b) => b.updatedAt - a.updatedAt)[0]?.id
    },
    openPluginSettings: () => { ctx.get('pluginNavigation')?.openBundle(BUNDLE_ID) },
    openDocumentFile: (sessionId, path) => {
      const address = sessionFileAddress(sessionId, path)
      ctx.get('sidebarRight')?.openResource(address)
    },
  }

  const store = createHwpPreviewStore()

  // Register lazy SVG preview (default) and Direct Edit alternative in `documentPreviews`.
  // Note: `hml` stays outside `binaryExtensions` so TextPreview keeps plain-text source switching.
  ctx.effect(() => ctx.documentPreviews.register({
    id: PREVIEW_ID,
    extensions: ['hwp', 'hwpx', 'hml'],
    binaryExtensions: ['hwp', 'hwpx'],
    priority: 'extension',
    title: () => t('preview.modePreview'),
    loading: 'renderer',
    wrap: false,
  }), 'moran-hwp: register preview')

  ctx.effect(() => ctx.documentPreviews.register({
    id: DIRECT_EDIT_ID,
    extensions: ['hwp', 'hwpx', 'hml'],
    binaryExtensions: ['hwp', 'hwpx'],
    priority: 'extension',
    title: () => t('preview.modeDirectEdit'),
    loading: 'renderer',
    wrap: false,
  }), 'moran-hwp: register direct edit')

  ctx.slots.inject('sidebar.right.tab.document', function* () {
    yield ctx.slots.register({
      name: 'sidebar.right.tab.document',
      key: PREVIEW_ID,
      locale: NS,
      store,
      inject: () => ({ bridge }),
    }, HwpPreviewBody)
    yield ctx.slots.register({
      name: 'sidebar.right.tab.document',
      key: DIRECT_EDIT_ID,
      locale: NS,
      store,
      inject: () => ({ bridge }),
    }, HwpDirectEditBody)
  })

  ctx.slots.inject('sidebar.right.tab.document.action', function* () {
    yield ctx.slots.register({
      name: 'sidebar.right.tab.document.action',
      key: PREVIEW_ID,
      locale: NS,
      store,
      inject: () => ({ bridge }),
    }, HwpDocumentAction)
    yield ctx.slots.register({
      name: 'sidebar.right.tab.document.action',
      key: DIRECT_EDIT_ID,
      locale: NS,
      store,
      inject: () => ({ bridge }),
    }, HwpDocumentAction)
  })

  ctx.slots.inject('plugins.bundle.config', () => ctx.slots.register({
    name: 'plugins.bundle.config',
    key: BUNDLE_ID,
    locale: NS,
    inject: () => ({ bridge }),
  }, HwpBundleConfig))

  ctx.slots.inject('tool.call.toolview', function* () {
    for (const toolName of HWP_TOOL_NAMES) {
      yield ctx.slots.register({
        name: 'tool.call.toolview',
        key: toolName,
        locale: NS,
      }, HwpToolRow)
    }
  })
}
