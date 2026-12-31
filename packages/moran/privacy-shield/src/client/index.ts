/**
 * Browser plugin entry for `@morancode/privacy-shield`.
 * Registers 9-language locale dictionaries, mounts the generated `privacyShield` Remote,
 * and renders {@link ShieldBundleConfig} inside `plugins.bundle.config`.
 * @module @morancode/privacy-shield/client
 */

import type { Context as ClientContext } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-api-remotes/client'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-ui-plugin-manager/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-slots'
import remote from '@morancode/privacy-shield/remote'
import { de, en, es, fr, ja, ko, NS, pt, ru, zh, type PrivacyShieldLocaleKey } from './locales/index.ts'
import type { PrivacyShieldClientApi, PrivacyShieldClientBridge } from './remote-face.ts'
import { ShieldBundleConfig } from './ShieldBundleConfig.tsx'

declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface LocaleNamespaceMap {
    /** Privacy Shield configuration and status dictionary. */
    moranPrivacyShield: PrivacyShieldLocaleKey
  }
}

const BUNDLE_ID = '@morancode/privacy-shield'

/** Required browser services for `@morancode/privacy-shield/client`. */
export const inject = ['slots', 'locale', 'remote'] as const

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

  let api: PrivacyShieldClientApi | undefined
  ctx.inject(['remote', 'remote.privacyShield'], (scope) => {
    const raw = scope.remote.privacyShield
    api = {
      getStatus: async () => await raw.getStatus(),
      follow: signal => raw.follow(signal),
      updateSettings: async patch => await raw.updateSettings(patch),
      startModelDownload: async () => await raw.startModelDownload(),
      cancelModelDownload: async () => await raw.cancelModelDownload(),
      removeModel: async () => await raw.removeModel(),
      importOfflineModel: async (folderPath, signal) => await raw.importOfflineModel(folderPath, signal),
      runDiagnostics: async signal => await raw.runDiagnostics(signal),
    }
    scope.effect(() => () => { api = undefined }, 'moran-privacy-shield: clear remote handle')
  })

  const bridge: PrivacyShieldClientBridge = {
    getApi: () => api,
  }

  ctx.slots.inject('plugins.bundle.config', () => ctx.slots.register({
    name: 'plugins.bundle.config',
    key: BUNDLE_ID,
    locale: NS,
    inject: () => ({ bridge }),
  }, ShieldBundleConfig))
}
