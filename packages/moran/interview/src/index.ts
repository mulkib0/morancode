/**
 * Host loader entry for `@morancode/interview`.
 * Mounts {@link InterviewService} when the optional Interview bundle is enabled.
 * @module @morancode/interview
 */

import type { Context } from '@deepseek-ai/cordis'
import { InterviewService, type InterviewServiceConfig } from './service.ts'

export { InterviewService }
export type { InterviewServiceConfig }

/**
 * Mount the Interview host service on the Cordis root context.
 * @param ctx - Host plugin context.
 * @param config - optional plugin configuration.
 */
export function apply(ctx: Context, config?: InterviewServiceConfig): void {
  ctx.plugin(InterviewService, config)
}
