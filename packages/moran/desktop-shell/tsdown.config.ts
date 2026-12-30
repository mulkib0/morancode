import { clientBundle } from '../../client/tsdown.client.ts'
import { moranAppVersionPlugin } from '../desktop-brand/app-version-plugin.ts'

const base = clientBundle(import.meta.dirname, ['lib/types/index.js'])

/** The shared preset plus the app-version generator on the browser bundle. */
export default ((inline) => base(inline).map(config => config.platform === 'browser'
  ? { ...config, plugins: [moranAppVersionPlugin(import.meta.dirname), ...[config.plugins ?? []].flat()] }
  : config)) satisfies typeof base
