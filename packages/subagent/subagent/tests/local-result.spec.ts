/** Local result capture: the diagnostic for how the accounting turn ended. */

import { describe, expect, it } from 'vitest'
import type { Agent } from '@deepseek-ai/dsh-agent'
import { Session, SessionId, SessionLogOffset, type TurnEndReason } from '@deepseek-ai/dsh-session'
import { captureLocalResult, type LocalActivation } from '../src/activation.ts'

/** Minimal local activation backed by one Session for `captureLocalResult`. */
function activation(session: Session, failureAt?: SessionLogOffset): LocalActivation {
  const agent = { session } as Agent
  return {
    kind: 'local',
    handle: { agent, async dispose() {} },
    outputStart: SessionLogOffset(0),
    structured: undefined,
    failureAt,
  } as LocalActivation
}

/** One Session whose turn entered a model step and then ended with `reason`. */
function turnSession(reason: TurnEndReason): Session {
  const session = Session.create(SessionId('local-result-child'))
  session.append('turn/start', { turn: 1 })
  session.append('step/start', { turn: 1, step: 1 })
  session.append('step/end', { turn: 1, step: 1 })
  session.append('turn/end', { turn: 1, reason })
  return session
}

describe('local result failure diagnostic', () => {
  it('names the code and HTTP status of the failure that ended the turn, without its message', () => {
    const subject = activation(turnSession({ kind: 'error', error: { message: 'raw provider body', code: 'RATE_LIMIT', status: 429 } }))

    expect(captureLocalResult(subject)).toEqual({
      output: [], stopReason: 'error', diagnostic: 'Subagent failure (code: RATE_LIMIT; HTTP status: 429)',
    })
  })

  it('omits the HTTP status a failure did not record', () => {
    const subject = activation(turnSession({ kind: 'error', error: { message: 'disk full', code: 'UNKNOWN' } }))

    expect(captureLocalResult(subject).diagnostic).toBe('Subagent failure (code: UNKNOWN)')
  })

  it('says when the user stopped the turn', () => {
    const subject = activation(turnSession({ kind: 'aborted', reason: { kind: 'user' } }))

    expect(captureLocalResult(subject)).toEqual({
      output: [], stopReason: 'aborted', diagnostic: 'The user stopped this subagent.',
    })
  })

  it('adds no diagnostic to other endings or to a live failure without a committed turn ending', () => {
    const truncated = activation(turnSession({ kind: 'max-tokens' }))
    const stoppedByParent = activation(turnSession({ kind: 'aborted', reason: { kind: 'parent' } }))
    const live = activation(Session.create(SessionId('local-result-live')), SessionLogOffset(0))

    expect(captureLocalResult(truncated)).toEqual({ output: [], stopReason: 'max-tokens' })
    expect(captureLocalResult(stoppedByParent)).toEqual({ output: [], stopReason: 'aborted' })
    expect(captureLocalResult(live)).toEqual({ output: [], stopReason: 'error' })
  })

  it('does not name an earlier failure after a later live failure', () => {
    const subject = activation(
      turnSession({ kind: 'error', error: { message: 'busy', code: 'RATE_LIMIT', status: 429 } }),
      SessionLogOffset(4),
    )

    expect(captureLocalResult(subject)).toEqual({ output: [], stopReason: 'error' })
  })
})
