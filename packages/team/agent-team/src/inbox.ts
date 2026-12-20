/** An index of committed delegation and peer messages, never of conversation text. */
import { z } from 'zod'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { SessionId } from '@deepseek-ai/dsh-session'
import type { ProjectionDefinition } from '@deepseek-ai/dsh-session-projection'
import type { TeamPostRef } from './types.ts'

const refs = z.array(z.object({
  seq: z.number().int().nonnegative(),
  time: z.number().int().nonnegative(),
  sender: z.string().min(1).transform(id => brandString<SessionId>(id)),
  delegation: z.boolean(),
}).strict()).max(128)

const stateSchema = z.object({
  start: z.number().int().nonnegative(),
  parent: z.string().nullable(),
  posts: refs,
}).strict()

/**
 * Only own append events count. A child's opening delegation uses the ordinary
 * user envelope. Browser prompts have an rpcId and are never team posts.
 * Retain only positions so neither checkpoints nor control streams copy text.
 */
export const teamInbox: Required<ProjectionDefinition<'teamInbox', {
  start: number
  parent: string | null
  posts: TeamPostRef[]
}>> = {
  key: 'teamInbox',
  stateVersion: 1,
  stateSchema,
  init: (header, start) => ({
    start,
    parent: header.origin === 'subagent' ? header.parentSession ?? null : null,
    posts: [],
  }),
  apply: (state, event) => {
    if (event.seq < state.start || event.type !== 'user/message' || event.surfaceOp !== 'append') return state
    const source = event.data.source
    const delegation = source.kind === 'user' && state.parent !== null
    if (delegation && 'rpcId' in source) return { ...state, parent: null }
    const sender = source.kind === 'agent-message' ? source.senderSessionId : delegation ? state.parent : null
    if (!sender) return state
    const ref = { seq: event.seq, time: event.time, sender: brandString<SessionId>(sender), delegation }
    return { ...state, parent: null, posts: [...state.posts.slice(-127), ref] }
  },
  wire: { viewSchema: refs, view: state => state.posts, summary: false },
}
