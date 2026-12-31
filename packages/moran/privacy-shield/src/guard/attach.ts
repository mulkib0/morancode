/**
 * Wires all PR M2 Host protection hooks onto optional Cordis services via `ctx.inject()`
 * so `PrivacyShieldService` still boots cleanly in standalone/test contexts.
 * @module @morancode/privacy-shield/guard/attach
 */

import type { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import type {} from '@deepseek-ai/dsh-api-session-controller'
import type {} from '@deepseek-ai/dsh-llm'
import type {} from '@deepseek-ai/dsh-tools'
import { handlePostExecute, handlePreExecuteExternal } from './post-execute.ts'
import { handlePreStep, handlePromptTransform } from './prompt-hook.ts'
import type { PrivacyGuardRuntime } from './runtime-face.ts'
import { OutboundStreamGate, handleRequestError } from './stream-gate.ts'
import { evaluateWriteGuard } from './write-guard.ts'

/**
 * Attach prompt transform, per-agent `{ prepend: true }` pre-step / post-execute / request-error hooks,
 * monotonic `tools.guard` write protection, external web `tools/pre-execute` guard,
 * `llm/stream` gate, and `LlmRuntime.registerDispatchGuard`.
 * @param ctx - Host plugin context.
 * @param runtime - privacy-shield Host runtime facade.
 * @returns synchronous disposer removing every attached listener and guard.
 */
export function attachProtectionHooks(ctx: Context, runtime: PrivacyGuardRuntime): () => void {
  const gate = new OutboundStreamGate()
  const agentDisposers = new Map<Agent, (() => void)[]>()
  const cleanupTasks: (() => void)[] = []

  const attachToAgent = (agent: Agent): void => {
    if (agentDisposers.has(agent)) return
    const offs: (() => void)[] = [
      agent.ctx.on('agent/pre-step', (payload, next) => handlePreStep(runtime, payload, next), { prepend: true }),
      agent.ctx.on('tools/post-execute', (exec, result, next) => handlePostExecute(runtime, exec, result, next), { prepend: true }),
      agent.ctx.on('agent/request-error', (payload, next) => handleRequestError(payload, next), { prepend: true }),
    ]
    agentDisposers.set(agent, offs)
  }

  const detachAgent = (agent: Agent): void => {
    const offs = agentDisposers.get(agent)
    if (offs === undefined) return
    agentDisposers.delete(agent)
    for (const off of offs) off()
  }

  const onSessionDisposed = ctx.on('session/disposed', (session) => {
    runtime.reviews.cancelSession(session.id)
  })
  cleanupTasks.push(onSessionDisposed)

  ctx.inject(['sessionController'], (scope) => {
    const disposeTransform = scope.sessionController.registerPromptTransform(
      request => handlePromptTransform(runtime, request),
    )
    scope.effect(() => () => { void disposeTransform() }, 'privacy-shield: prompt transform')
  })

  ctx.inject(['agents'], (scope) => {
    const onCreated = scope.on('agent/created', ({ agent }) => {
      attachToAgent(agent)
      return undefined
    })
    const onDisposed = scope.on('agent/disposed', ({ agent }) => {
      detachAgent(agent)
    })
    for (const agent of scope.agents.list()) {
      attachToAgent(agent)
    }
    scope.effect(() => () => {
      onCreated()
      onDisposed()
      for (const agent of [...agentDisposers.keys()]) {
        detachAgent(agent)
      }
    }, 'privacy-shield: per-agent hooks')
  })

  ctx.inject(['tools'], (scope) => {
    const offWriteGuard = scope.tools.guard(exec => evaluateWriteGuard(exec, runtime.getSettings().enabled))
    const offPreExecute = scope.on('tools/pre-execute', (exec, next) => handlePreExecuteExternal(runtime, exec, next), { prepend: true })
    scope.effect(() => () => {
      offWriteGuard()
      offPreExecute()
    }, 'privacy-shield: tool guards')
  })

  ctx.inject(['llm'], (scope) => {
    const offStream = scope.on(
      'llm/stream',
      (options, next) => gate.wrapStream(runtime, options, next),
      { global: true, prepend: true },
    )
    const offDispatchGuard = scope.llm.registerDispatchGuard(
      ({ original, projected }) => gate.verify(runtime, projected, 'post-projection', original),
    )
    scope.effect(() => () => {
      offStream()
      offDispatchGuard()
    }, 'privacy-shield: llm egress gates')
  })

  return () => {
    for (const off of cleanupTasks.splice(0)) off()
    for (const agent of [...agentDisposers.keys()]) {
      detachAgent(agent)
    }
  }
}
