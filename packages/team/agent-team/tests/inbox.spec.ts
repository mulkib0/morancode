import { describe, expect, it } from 'vitest'
import { createUserMessage } from '@deepseek-ai/dsh-llm'
import { SESSION_FORMAT_VERSION, SessionId, SessionLogOffset, SessionSeq, type SessionEvent } from '@deepseek-ai/dsh-session'
import { teamInbox } from '../src/inbox.ts'

const lead = SessionId('lead')
const child = SessionId('child')
const header = { id: child, createdAt: 0, isSeeded: false, version: SESSION_FORMAT_VERSION } as const
const delegated = { ...header, origin: 'subagent' as const, parentSession: lead }

function message(seq: number, sender?: SessionId): SessionEvent<'user/message'> {
  return {
    type: 'user/message', seq: SessionSeq(seq), time: seq * 5, surfaceOp: 'append',
    data: createUserMessage({
      source: sender ? { kind: 'agent-message', form: 'relay', senderSessionId: sender } : { kind: 'user' },
      content: [{ type: 'text', text: 'never publish this text to the control stream' }],
    }),
  }
}

describe('team delivery references', () => {
  it('excludes inherited, replaced, browser and ordinary user input', () => {
    const start = teamInbox.init(delegated, SessionLogOffset(4))
    expect(teamInbox.apply(start, message(3))).toBe(start)
    const edited = { ...message(4), surfaceOp: { op: 'replace' as const, startSeq: SessionSeq(1), endSeq: SessionSeq(1) } }
    expect(teamInbox.apply(start, edited)).toBe(start)
    const browser = message(5)
    const prompted = teamInbox.apply(start, { ...browser, data: { ...browser.data, source: { kind: 'user', rpcId: 'web' } } } as SessionEvent<'user/message'>)
    expect(teamInbox.apply(prompted, message(6)).posts).toEqual([])
    for (const meta of [header, { ...header, origin: 'subagent' as const }]) {
      expect(teamInbox.apply(teamInbox.init(meta, SessionLogOffset(0)), message(7)).posts).toEqual([])
    }
  })

  it('indexes one opening delegation and bounded relays, preserving their original position after recovery', () => {
    let state = teamInbox.apply(teamInbox.init(delegated, SessionLogOffset(0)), message(0))
    expect(teamInbox.apply(state, message(1))).toBe(state)
    expect(state.posts).toEqual([{ seq: 0, time: 0, sender: lead, delegation: true }])
    for (let seq = 2; seq < 132; seq++) state = teamInbox.apply(state, message(seq, lead))
    const restored = teamInbox.stateSchema.parse(JSON.parse(JSON.stringify(state)))
    const visible = teamInbox.wire.viewSchema.parse(teamInbox.wire.view(restored))
    expect(visible).toHaveLength(128)
    expect(visible.at(-1)).toEqual({ seq: 131, time: 655, sender: lead, delegation: false })
    expect(JSON.stringify(restored)).not.toContain('never publish')
    expect(teamInbox.wire.summary).toBe(false)
  })
})
