/**
 * Lazy activation tracking for standard-mode HWP tool injection and eager preset registration.
 * Keeps `standard` sessions at zero HWP token overhead until `/hwp` or an `hwp*` skill loads.
 * @module @morancode/hwp/tools/activation
 */

import type { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import type { ToolActivationContext } from '@deepseek-ai/dsh-tools'
import { HWP_TOOL_NAMES } from '../types.ts'

/** Bundled skill names whose activation unlocks all eight HWP tools. */
export const HWP_SKILL_NAMES: ReadonlySet<string> = new Set([
  'hwp',
  'hwp-form',
  'hwp-author',
  'hwp-report',
  'hwp-qa',
])

const TOOL_NAME_SET: ReadonlySet<string> = new Set(HWP_TOOL_NAMES)

/**
 * Tracks which live standard-mode Agents have activated the HWP toolset.
 */
export class HwpToolActivation {
  private readonly marked = new WeakSet<Agent>()

  /**
   * Explicitly mark an Agent so all eight HWP tools appear on its next step.
   * @param agent - target Agent instance.
   */
  activate(agent: Agent): void {
    this.marked.add(agent)
  }

  /**
   * Check whether an Agent should see the eight HWP tools in its tool schema.
   * Restores activation after resume/fork when the session header already recorded any HWP tool.
   * @param context - activation predicate context.
   * @returns `true` when HWP tools should be exposed.
   */
  isActive(context: ToolActivationContext): boolean {
    if (this.marked.has(context.agent)) return true
    return context.agent.session.requestHeader()?.tools?.some(tool => TOOL_NAME_SET.has(tool.name)) === true
  }

  /**
   * Wire skill-load, skill-invocation, and disposal listeners onto `ctx`.
   * @param ctx - Host plugin context.
   */
  attachListeners(ctx: Context): void {
    ctx.effect(() => ctx.on('tools/result', (exec, result) => {
      if (exec.agent === undefined || exec.name !== 'skill' || result.isError) return
      const args = exec.arguments
      if (typeof args === 'object' && args !== null && 'name' in args && typeof args.name === 'string' && HWP_SKILL_NAMES.has(args.name)) {
        this.marked.add(exec.agent)
      }
    }), 'hwp: activate on skill tool result')

    ctx.effect(() => ctx.on('session/event', (session, event) => {
      if (event.type !== 'user/message' || event.data.source.kind !== 'skill-invocation') return
      if (!HWP_SKILL_NAMES.has(event.data.source.name)) return
      const agent = ctx.get('agents')?.get(session.id)
      if (agent?.session === session) this.marked.add(agent)
    }), 'hwp: activate on skill-invocation event')

    ctx.effect(() => ctx.on('agent/disposed', ({ agent }) => {
      this.marked.delete(agent)
    }), 'hwp: clear activation on dispose')
  }
}
