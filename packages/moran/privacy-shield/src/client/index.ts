/**
 * Browser plugin entry for `@morancode/privacy-shield`.
 * Registers 9-language locale dictionaries, mounts the generated `privacyShield` Remote,
 * and shares one interactive subscription across settings and conversation slots.
 * @module @morancode/privacy-shield/client
 */

import type { Context as ClientContext } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-api-remotes/client'
import type {} from '@deepseek-ai/dsh-api-session-controller/client'
import type { ComposerChainProps } from '@deepseek-ai/dsh-client-ui-conversation/client'
import type {} from '@deepseek-ai/dsh-client-ui-session/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar-documentpreview/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar-right'
import { sessionFileAddress } from '@deepseek-ai/dsh-util-workspace-path'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-ui-plugin-manager/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-slots'
import remote from '@morancode/privacy-shield/remote'
import { de, en, es, fr, ja, ko, NS, pt, ru, zh, type PrivacyShieldLocaleKey } from './locales/index.ts'
import type { PrivacyShieldClientApi } from './remote-face.ts'
import { DraftBanner } from './DraftBanner.tsx'
import { HwpShieldAction } from './HwpShieldAction.tsx'
import { PendingPrivacyReview } from './pending-review.ts'
import { ReviewComposer } from './ReviewComposer.tsx'
import { ShieldStatusPill } from './ShieldStatusPill.tsx'
import { createPrivacyShieldClientStore } from './store.ts'
import { ShieldBundleConfig } from './ShieldBundleConfig.tsx'

declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface LocaleNamespaceMap {
    /** Privacy Shield configuration and status dictionary. */
    moranPrivacyShield: PrivacyShieldLocaleKey
  }
}

const BUNDLE_ID = '@morancode/privacy-shield'

// An older Host can still serve draft protection while document review is unavailable.
function hwpMethods(raw: Partial<PrivacyShieldClientApi>): Pick<PrivacyShieldClientApi,
  'scanHwpDocument' | 'applyHwpCopyMask' | 'cancelHwpReview'> {
  const unavailable = { ok: false, error: { code: 'hwp-unavailable', message: '' } } as const
  return {
    scanHwpDocument: async (request, signal) => await raw.scanHwpDocument?.(request, signal) ?? unavailable,
    applyHwpCopyMask: async (request, signal) => await raw.applyHwpCopyMask?.(request, signal) ?? unavailable,
    cancelHwpReview: async reviewId => await raw.cancelHwpReview?.(reviewId) ?? unavailable,
  }
}

/** Required browser services for `@morancode/privacy-shield/client`. */
export const inject = ['slots', 'locale', 'remote', 'uiSession'] as const

/**
 * Mount the `@morancode/privacy-shield` browser plugin onto the Cordis client context.
 * @param ctx - Client plugin context.
 */
export function apply(ctx: ClientContext): void {
  ctx.effect(() => ctx.locale.register(NS, { zh, en, ko, ja, es, fr, de, ru, pt }), 'moran-privacy-shield: dictionaries')

  ctx.inject(['remote'], (scope) => {
    let unmount: (() => Promise<void>) | undefined
    let gone = false
    scope.remote.$mount(remote).then(
      (off) => {
        if (gone) void off()
        else unmount = off
      },
      (error: unknown) => {
        console.error('moran-privacy-shield: mounting remote failed', error)
      },
    )
    scope.effect(() => () => {
      gone = true
      unmount?.().catch((error: unknown) => {
        console.error('moran-privacy-shield: withdrawing remote failed', error)
      })
    }, 'moran-privacy-shield: remote')
  })

  const publish = ctx.uiSession.registerPendingInteraction<PendingPrivacyReview>(() => 3)
  const store = createPrivacyShieldClientStore(publish)
  ctx.inject(['conversation'], (scope) => {
    scope.effect(() => scope.conversation.refusals.claim('privacy-shield/edit-requested'), 'privacy-shield: draft edit')
  })
  ctx.inject(['remote', 'remote.privacyShield'], (scope) => {
    const raw = scope.remote.privacyShield
    const api: PrivacyShieldClientApi = {
      getStatus: async () => await raw.getStatus(),
      follow: signal => raw.follow(signal),
      followInteractive: signal => typeof raw.followInteractive === 'function' ? raw.followInteractive(signal) : raw.follow(signal),
      previewDraft: async (request, signal) => await raw.previewDraft(request, signal),
      resolveReview: async request => await raw.resolveReview(request),
      ...hwpMethods(raw),
      updateSettings: async patch => await raw.updateSettings(patch),
      startModelDownload: async () => await raw.startModelDownload(),
      cancelModelDownload: async () => await raw.cancelModelDownload(),
      removeModel: async () => await raw.removeModel(),
      importOfflineModel: async (folderPath, signal) => await raw.importOfflineModel(folderPath, signal),
      runDiagnostics: async signal => await raw.runDiagnostics(signal),
    }
    scope.effect(() => store.connect(api), 'moran-privacy-shield: interactive status')
  })

  const bindings = { store }
  const openDocumentFile = (sessionId: string, path: string): void => {
    ctx.get('sidebarRight')?.openResource(sessionFileAddress(sessionId, path))
  }
  ctx.slots.inject('sidebar.right.tab.document.actions', () => ctx.slots.register({
    name: 'sidebar.right.tab.document.actions',
    id: 'moran-privacy-shield-hwp',
    order: 40,
    locale: NS,
    inject: () => ({ store, openDocumentFile }),
  }, HwpShieldAction))
  ctx.slots.inject('plugins.bundle.config', () => ctx.slots.register({
    name: 'plugins.bundle.config',
    key: BUNDLE_ID,
    locale: NS,
    inject: () => ({ bridge: store, store }),
  }, ShieldBundleConfig))
  ctx.slots.inject('conversation.input.right', () => ctx.slots.register({
    name: 'conversation.input.right',
    id: 'moran-privacy-shield-status',
    order: 220,
    locale: NS,
    inject: () => bindings,
  }, ShieldStatusPill))
  ctx.slots.inject('conversation.input.banner', () => ctx.slots.register({
    name: 'conversation.input.banner',
    id: 'moran-privacy-shield-draft',
    order: 80,
    locale: NS,
    inject: () => bindings,
  }, DraftBanner))
  ctx.slots.inject('conversation.composer', () => ctx.slots.register({
    name: 'conversation.composer',
    priority: -2,
    select: ({ pendingInteraction }: ComposerChainProps): PendingPrivacyReview | null =>
      pendingInteraction instanceof PendingPrivacyReview ? pendingInteraction : null,
    locale: NS,
    inject: () => bindings,
  }, ReviewComposer))
}
