/**
 * Host loader entry for `@morancode/world`. The village itself is browser-only; the Host half carries the tutorial's
 * step instructions into the model requests of the tutorial chat (`tutorial-host.ts`) and nothing else.
 */
import type { Context } from '@deepseek-ai/cordis'
import { WorldTutorial } from './tutorial-host.ts'

export { WorldTutorial }
export type { TutorialStepRequest } from './types.ts'

/**
 * Load the tutorial instruction service. It waits for `systemPrompt`, so a profile without it still starts.
 * @param ctx - Host plugin context.
 */
export function apply(ctx: Context): void {
  ctx.plugin(WorldTutorial)
}
