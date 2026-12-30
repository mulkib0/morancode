/** Join the root's board to the existing child catalog. Never follow an owner ID as a capability. */
import type { TeamPostRef, TeamTaskView } from '@deepseek-ai/dsh-agent-team/client'
import type { SessionListState } from '@deepseek-ai/dsh-api-session-controller/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { SubagentAddress } from '@deepseek-ai/dsh-subagent/client'
import type {} from '@deepseek-ai/dsh-agent'
import type { TranslateNS } from '@deepseek-ai/dsh-client-ui-slots'
import type { NS } from './locales.ts'

/** Shared translation function for the team tab. */
export type Translate = TranslateNS<typeof NS>

/** Catalog identity, plus optional navigation for local children. */
export interface Member {
  id: SessionId
  name: string
  label: string
  address?: SubagentAddress
  model?: string
  running: boolean
  completed?: boolean
}

/** A reference into a specific recipient's log, with a stable key across live updates. */
export interface Post extends TeamPostRef {
  key: string
  from: Member
  to: Member
}

/**
 * Resolve descendants iteratively, using a child's direct creator for navigation.
 * Only include posts with both endpoints in this tree.
 * @param root - Session owning this tab.
 * @param sessions - Shared projection and summary snapshot.
 * @param running - Live Agent status, if the controller has one.
 * @param lead - Localized root role.
 * @returns The ordered roster and time-sorted recent communications.
 */
export function workspaceModel(
  root: SessionId, sessions: SessionListState, running: (id: SessionId) => boolean | undefined, lead: string,
): { members: Member[]; lookup: Map<SessionId, Member>; posts: Post[] } {
  const { byId, projectionsBySession } = sessions
  const members: Member[] = [{ id: root, name: lead, label: byId[root]?.title ?? '', running: false }]
  const known = new Set([root])
  for (const parent of members) {
    const data = projectionsBySession[parent.id]?.values
    parent.running = running(parent.id) ?? byId[parent.id]?.running ?? false
    const model = data?.modelSelection?.lastUsed ?? data?.modelSelection?.next
    if (model) parent.model = model.model
    const completed = data?.subagentTiming?.lastTurnCompleted
    if (completed !== undefined) parent.completed = completed
    for (const child of data?.subagentCatalog ?? []) {
      if (known.has(child.id)) continue
      known.add(child.id)
      const name = 'name' in child && child.name ? child.name : child.label || child.id
      members.push({
        id: child.id,
        name: parent.id === root ? name : `${parent.name}/${name}`,
        label: child.label ?? '',
        running: false,
        ...child.mode === 'external' ? {} : {
          address: { parentSessionId: parent.id, childSessionId: child.id, mode: child.mode },
        },
      })
    }
  }
  const lookup = new Map(members.map(m => [m.id, m]))
  const posts: Post[] = []
  for (const to of members) {
    for (const ref of projectionsBySession[to.id]?.values.teamInbox ?? []) {
      const from = lookup.get(ref.sender)
      if (from && from !== to) posts.push({ ...ref, from, to, key: `${to.id}:${ref.seq}` })
    }
  }
  posts.sort((a, b) => a.time - b.time || a.seq - b.seq || a.key.localeCompare(b.key))
  return { members, lookup, posts }
}

/**
 * Group by longest predecessor chain. A missing or cyclic historical dependency
 * cannot spin the renderer or cause an unfinished task to disappear.
 * @param tasks - Visible shared tasks in creation order.
 * @returns Parallel work grouped by dependency depth.
 */
export function taskStages(tasks: readonly TeamTaskView[]): TeamTaskView[][] {
  const depth = new Map<string, number>()
  let pending = tasks
  const stages: TeamTaskView[][] = []
  while (pending.length) {
    let ready = pending.filter(task => task.blockedBy.every(id => depth.has(id)))
    if (!ready.length) ready = [...pending]
    for (const task of ready) depth.set(task.id, stages.length)
    stages.push(ready)
    pending = pending.filter(task => !depth.has(task.id))
  }
  return stages
}

/**
 * Extract the exact plain-text delivery only, leaving attachments, injected
 * context and the runtime's sender prefix out of the board.
 * @param post - Requested recipient and position.
 * @param event - Event at the requested cut.
 * @returns Visible text, or null if the record isn't the requested delivery.
 */
export function postText(post: Post, event: { type: string; seq: number; data: unknown }): string | null {
  const data = event.data
  if (event.type !== 'user/message' || post.seq !== event.seq || !data || typeof data !== 'object'
    || !('source' in data) || !('content' in data) || !Array.isArray(data.content)) return null
  const source = data.source
  if (!source || typeof source !== 'object' || !('kind' in source)) return null
  if (post.delegation) {
    if (source.kind !== 'user' || 'rpcId' in source || post.to.address?.parentSessionId !== post.sender) return null
  } else if (source.kind !== 'agent-message' || !('senderSessionId' in source) || source.senderSessionId !== post.sender) {
    return null
  }
  const parts: string[] = []
  const content: unknown[] = data.content
  for (const block of content) {
    if (block && typeof block === 'object' && 'type' in block && block.type === 'text'
      && 'text' in block && typeof block.text === 'string') parts.push(block.text)
  }
  if (!post.delegation && parts.length > 1 && parts[0]?.startsWith('Agent ')) parts.shift()
  if (post.delegation && parts.length > 1 && parts.at(-1)?.startsWith('Your final answer is delivered automatically')) parts.pop()
  return parts.join('\n').trim() || null
}
