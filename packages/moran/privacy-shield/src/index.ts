/**
 * Host loader entry for `@morancode/privacy-shield`.
 * Exports only the {@link PrivacyShieldService} Cordis plugin class,
 * {@link PrivacyShieldError} error class, and type-only contracts
 * to comply with `verify-plugin-entry-exports`.
 * @module @morancode/privacy-shield
 */

import { PrivacyShieldService } from './service.ts'

export { PrivacyShieldError } from './errors.ts'
export { PrivacyShieldService } from './service.ts'
export type { PrivacyShieldConfig } from './service.ts'
export type { PrivacyShieldErrorCode } from './errors.ts'
export type * from './types.ts'

/** Cordis Loader entry service class. */
export default PrivacyShieldService
