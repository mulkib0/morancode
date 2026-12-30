/**
 * Host loader entry for `@morancode/hwp`.
 * Exports the {@link HwpKitService} plugin class along with its companion {@link HwpPresetsRemote}
 * service and {@link HwpKitError} type.
 * @module @morancode/hwp
 */

import { HwpKitService } from './service.ts'

export { HwpKitError } from './errors.ts'
export { HwpKitService, HwpPresetsRemote } from './service.ts'
export type { HwpKitConfig } from './service.ts'
export type * from './types.ts'

/** Cordis Loader entry service class. */
export default HwpKitService
