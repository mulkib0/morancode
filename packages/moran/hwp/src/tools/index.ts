/**
 * Builds and registers the eight curated HWP tools on a Cordis context.
 * @module @morancode/hwp/tools
 */

import type { Context } from '@deepseek-ai/cordis'
import type { ToolDefinition } from '@deepseek-ai/dsh-tools'
import type { HwpToolActivation } from './activation.ts'
import { createHwpConvertTool } from './convert.ts'
import { createHwpCreateTool } from './create.ts'
import { createHwpEditTool } from './edit.ts'
import { createHwpInspectTool } from './inspect.ts'
import { createHwpPlanEditTool } from './plan-edit.ts'
import { createHwpPresetTool } from './preset-tool.ts'
import { createHwpRenderTool } from './render.ts'
import { createHwpVerifyTool } from './verify.ts'

/**
 * Instantiate all eight curated HWP tool definitions bound to `ctx`.
 * @param ctx - Host plugin context.
 * @returns ordered array of eight tool definitions.
 */
export function buildHwpTools(ctx: Context): readonly ToolDefinition[] {
  return [
    createHwpInspectTool(ctx),
    createHwpRenderTool(ctx),
    createHwpPlanEditTool(ctx),
    createHwpEditTool(ctx),
    createHwpCreateTool(ctx),
    createHwpConvertTool(ctx),
    createHwpVerifyTool(ctx),
    createHwpPresetTool(ctx),
  ]
}

/**
 * Register all eight curated HWP tools on `ctx.tools`.
 * When `activation` is supplied (standard mode), tools remain hidden until activated.
 * @param ctx - Host plugin context with `tools`.
 * @param activation - optional lazy activation tracker (omit for eager preset mode).
 */
export function registerHwpTools(ctx: Context, activation?: HwpToolActivation): void {
  const tools = buildHwpTools(ctx)
  for (const tool of tools) {
    ctx.effect(() => ctx.tools.register(
      tool,
      activation === undefined ? undefined : { when: context => activation.isActive(context) },
    ), `hwp: register ${tool.name}`)
  }
}
