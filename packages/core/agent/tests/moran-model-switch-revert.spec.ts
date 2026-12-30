import { describe, expect, it, onTestFinished } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import { AgentModel, modelSelectionProjectionDefinition } from '../src/model-selection.ts'
import SessionStore, { SessionId } from '@deepseek-ai/dsh-session'
import SessionProjectionRegistry from '@deepseek-ai/dsh-session-projection'

describe('modelSelection revert on MODEL_SWITCH_COMPACTION_FAILED', () => {
  it('clears pending selection and reverts to lastUsed when model switch fails compaction', async () => {
    const ctx = new Context()
    onTestFinished(() => ctx.fiber.dispose())
    await ctx.plugin(SessionStore)
    await ctx.plugin(SessionProjectionRegistry)
    const projection = await ctx.sessionProjections.register(modelSelectionProjectionDefinition)
    const session = ctx.sessions.create(SessionId('switch-revert'))
    const model = new AgentModel(() => projection.stateOf(session), session, { provider: 'moran', model: 'deep' })

    const previous = { provider: 'moran', model: 'deep' }
    const requested = { provider: 'moran', model: 'superfast' }
    session.append('request/header', { header: { config: previous }, reason: 'initial' })
    model.select(requested)

    expect(projection.stateOf(session)).toEqual({ lastUsed: previous, pending: requested, locked: null })
    expect(ctx.sessionProjections.snapshot(session).values.modelSelection).toEqual({
      lastUsed: previous,
      next: requested,
    })

    // Non-switch errors preserve the pending model choice.
    session.append('turn/end', {
      turn: 1,
      reason: { kind: 'error', error: { code: 'RATE_LIMIT', message: 'slow down' } },
    })
    expect(projection.stateOf(session).pending).toEqual(requested)

    // MODEL_SWITCH_COMPACTION_FAILED reverts pending selection back to the preserved previous model.
    session.append('turn/end', {
      turn: 2,
      reason: { kind: 'error', error: { code: 'MODEL_SWITCH_COMPACTION_FAILED', message: 'cannot switch' } },
    })
    expect(projection.stateOf(session)).toEqual({ lastUsed: previous, pending: null, locked: null })
    expect(model.current()).toEqual(previous)
    expect(ctx.sessionProjections.snapshot(session).values.modelSelection).toEqual({
      lastUsed: previous,
      next: previous,
    })

    // A subsequent choice of a larger model still works normally.
    const larger = { provider: 'moran', model: 'superdeep' }
    model.select(larger)
    expect(model.current()).toEqual(larger)
  })
})
