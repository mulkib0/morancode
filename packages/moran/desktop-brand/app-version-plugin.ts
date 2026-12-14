/**
 * Build-time source of the MoRanCode Desktop display version. Resolves the
 * virtual module `moran:app-version` to `MORAN_DISPLAY_VERSION` of
 * `apps/desktop/scripts/moran-app.mjs` (`1.0.<change count>` with the patch
 * padded to three digits), so the settings row matches the packaged app's
 * `app.getVersion()` as the shell displays it.
 * The web client has no runtime carrier for the app version: the Desktop
 * preload exposes none, and `DSH_CLIENT_VERSION` is the runtime package version.
 */
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

/** Virtual module id imported by the client entry. */
export const APP_VERSION_MODULE = 'moran:app-version'

const RESOLVED = `\0${APP_VERSION_MODULE}`

/**
 * Create the rolldown plugin that emits the app version.
 * @param packageDir - the package directory (`packages/moran/desktop-brand`).
 * @returns a rolldown plugin answering {@link APP_VERSION_MODULE}.
 */
export function moranAppVersionPlugin(packageDir: string) {
  const source = join(packageDir, '..', '..', '..', 'apps', 'desktop', 'scripts', 'moran-app.mjs')
  return {
    name: 'moran-app-version',
    resolveId(id: string) {
      return id === APP_VERSION_MODULE ? RESOLVED : null
    },
    async load(this: { addWatchFile(id: string): void }, id: string) {
      if (id !== RESOLVED) return null
      this.addWatchFile(source)
      this.addWatchFile(join(source, '..', 'moran-changes.mjs'))
      const { MORAN_DISPLAY_VERSION } = await import(pathToFileURL(source).href) as { MORAN_DISPLAY_VERSION?: unknown }
      if (typeof MORAN_DISPLAY_VERSION !== 'string' || MORAN_DISPLAY_VERSION === '') {
        throw new Error(`moran-app-version: ${source} exports no MORAN_DISPLAY_VERSION string`)
      }
      return `export default ${JSON.stringify(MORAN_DISPLAY_VERSION)};`
    },
  }
}
