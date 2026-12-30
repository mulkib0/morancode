/**
 * Preset-scoped function plugin mounted exclusively inside the dedicated `hwp` agent preset.
 * Exposes all eight HWP tools immediately from step 1 without polluting standard sessions.
 * @module @morancode/hwp/preset
 */

import type { Context } from '@deepseek-ai/cordis'
import { registerHwpTools } from '../tools/index.ts'

/** Cordis plugin name for Loader diagnostics. */
export const name = 'moran-hwp-preset'

/** Required tool registry service. */
export const inject = ['tools'] as const

/**
 * Mount all eight curated HWP tools eagerly inside the `hwp` agent preset scope.
 * @param ctx - preset-scoped Cordis context.
 */
export function apply(ctx: Context): void {
  registerHwpTools(ctx)
}
