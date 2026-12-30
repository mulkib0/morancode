/** Embed the same revision in the General settings row and sidebar. */
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

/** Virtual module id imported by the client entry. */
export const APP_VERSION_MODULE = 'moran:app-version'

const RESOLVED = `\0${APP_VERSION_MODULE}`

/**
 * Create the rolldown plugin that emits the app version.
 * @param packageDir - the desktop-brand or desktop-shell package directory.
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
      this.addWatchFile(join(source, '..', '..', 'src', 'moran', 'version.ts'))
      this.addWatchFile(join(source, '..', 'moran-changes.mjs'))
      const { MORAN_DISPLAY_VERSION } = await import(pathToFileURL(source).href) as { MORAN_DISPLAY_VERSION?: unknown }
      if (typeof MORAN_DISPLAY_VERSION !== 'string' || MORAN_DISPLAY_VERSION === '') {
        throw new Error(`moran-app-version: ${source} exports no MORAN_DISPLAY_VERSION string`)
      }
      return `export default ${JSON.stringify(MORAN_DISPLAY_VERSION)};`
    },
  }
}
