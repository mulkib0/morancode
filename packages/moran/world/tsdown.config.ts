import { clientBundle } from '../../client/tsdown.client.ts'
import { galmuriFontFacePlugin } from './font-face-plugin.ts'

const base = clientBundle(import.meta.dirname, ['lib/types/index.js'], { hostPhase: true })

/** The shared preset plus the Galmuri face generator on the browser bundle. */
export default ((inline) => base(inline).map(config => config.platform === 'browser'
  ? { ...config, plugins: [galmuriFontFacePlugin(import.meta.dirname), ...[config.plugins ?? []].flat()] }
  : config)) satisfies typeof base
