// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ComponentProps, ReactNode } from 'react'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import type { SessionBinding, SessionListState, SessionReference } from '@deepseek-ai/dsh-api-session-controller/client'
import type { TeamProjection, TeamTaskId, TeamTaskView } from '@deepseek-ai/dsh-agent-team/client'
import { SessionId } from '@deepseek-ai/dsh-session/types'
import { makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import { en } from '../src/client/locales.ts'
import { TeamShortcut, TeamWorkspace, type WorkspaceActions } from '../src/client/Workspace.tsx'
import { postText, taskStages, workspaceModel, type Post } from '../src/client/workspace-model.ts'

const t = makeTranslate(en)
const root = SessionId('root')
const a = SessionId('a')
const b = SessionId('b')
const outside = SessionId('outside')
const external = SessionId('external')
const task: TeamTaskView = {
  id: 't1' as TeamTaskId, subject: 'Inspect draft', description: 'Check the page', revision: 1,
  ownerId: a, status: 'in_progress', ready: false, blockedBy: [],
  writeScopes: ['report'], writeScopeWarnings: ['Overlapping file'],
}
const tasks: TeamTaskView[] = [
  task, { ...task, id: 't2' as TeamTaskId, subject: 'Print', status: 'pending', blockedBy: [task.id] },
  { ...task, id: 't3' as TeamTaskId, subject: 'Outline', ownerId: outside, ownerName: 'old', status: 'completed' },
  { ...task, id: 't4' as TeamTaskId, subject: 'Removed', status: 'deleted' },
  { ...task, id: 't5' as TeamTaskId, subject: 'Unowned', ownerId: outside, status: 'pending', ready: true },
]
const session = (values: SessionListState['projectionsBySession'][SessionId]['values']) => ({
  values, state: 'ready' as const, error: null,
})
function snapshot(): SessionListState {
  return {
    byId: {}, ids: [], phase: 'ready',
    projectionsBySession: {
      [root]: session({
        subagentCatalog: [
          { id: a, mode: 'continuable', name: 'editor', label: 'Review text', createdAt: 2 },
          { id: external, mode: 'external', createdAt: 4 },
        ],
        teamInbox: [
          { seq: 3, time: 3200, sender: a, delegation: false },
          { seq: 8, time: 4100, sender: outside, delegation: false },
          { seq: 10, time: 4300, sender: root, delegation: false },
        ],
      }),
      [a]: session({
        subagentCatalog: [
          { id: b, mode: 'one-shot', label: 'Reader', createdAt: 3 },
          { id: root, mode: 'unknown', createdAt: 4 },
        ],
        modelSelection: { lastUsed: { provider: 'test', model: 'deep' }, next: null },
        teamInbox: [
          { seq: 1, time: 1100, sender: root, delegation: true },
          { seq: 5, time: 2100, sender: root, delegation: false },
        ],
      }),
      [b]: session({ subagentTiming: { lastTurnCompleted: false, settledMs: 20 } }),
    },
  }
}

function reference(release: () => void, failure?: string): SessionReference {
  const binding = {} as SessionBinding
  return {
    sessionId: a, binding, release, [Symbol.dispose]: release,
    ready: failure ? Promise.reject(new Error(failure)) : Promise.resolve(binding),
  }
}

function fixture() {
  const list = snapshot()
  const team: TeamProjection = { enabled: true, tasks }
  const release = vi.fn()
  const refresh = vi.fn<WorkspaceActions['refresh']>().mockResolvedValue()
  const retainChild = vi.fn<WorkspaceActions['retainChild']>(() => reference(release))
  const readPost = vi.fn<WorkspaceActions['readPost']>(async post => `Message ${post.seq}`)
  const state = {
    list, team, wide: false, visible: true, child: false, goal: '', running: true,
  }
  const props = {
    t, sessionId: root, refresh, retainChild, readPost,
    useProjection: (key: string) => key === 'agentTeam' ? state.team : state.goal ? { goal: { objective: state.goal } } : null,
    useSessions: (select: (list: SessionListState) => SessionListState) => select(state.list),
    useSessionStatus: (select: (map: Map<SessionId, { running: boolean }>) => object) => select(new Map([[a, { running: state.running }]])),
    useTabInfo: () => ({ tab: { visible: state.visible }, sidebar: { fullscreen: state.wide } }),
    useSession: (select: (value: { subagent: boolean }) => boolean) => select({ subagent: state.child }),
    SessionProvider: ({ children }: { children: ReactNode }) => <div>{children}</div>,
    renderSlot: () => <div>Real chat outlet</div>,
    openTeam: vi.fn(),
  }
  const view = () => <TeamWorkspace {...props as typeof props & ComponentProps<typeof TeamWorkspace>} />
  const shortcut = () => <TeamShortcut {...props as typeof props & ComponentProps<typeof TeamShortcut>} />
  return { state, view, shortcut, refresh, retainChild, release, readPost, open: props.openTeam }
}

function press(name: string | RegExp) {
  fireEvent.click(screen.getByRole('button', { name }))
}

function change(label: string, value: string) {
  fireEvent.change(screen.getByLabelText(label), { target: { value } })
}

beforeEach(() => {
  Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', { value: vi.fn(), configurable: true })
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('team workspace', () => {
  it('shows a root-only launcher and restores the disabled and empty states', () => {
    const f = fixture()
    const header = render(f.shortcut())
    press('Agent teamwork')
    expect(f.open).toHaveBeenCalledOnce()
    f.state.child = true
    header.rerender(f.shortcut())
    expect(header.container.textContent).toBe('')
    f.state.child = false
    f.state.team = { enabled: false, tasks: [] }
    header.rerender(f.shortcut())
    expect(header.container.textContent).toBe('')
    const view = render(f.view())
    expect(screen.getByText(en.unavailable)).toBeTruthy()
    f.state.team = { enabled: true, tasks: [], failure: 'bad record' }
    f.state.list = { ...f.state.list, projectionsBySession: {} }
    header.rerender(f.shortcut())
    view.rerender(f.view())
    expect(screen.getByRole('alert').textContent).toContain('bad record')
    expect(screen.getByText(en.empty)).toBeTruthy()
    press(/Board 0/u)
    expect(screen.getByText(en.emptyPosts)).toBeTruthy()
  })

  it('renders dependencies, a goal, scoped work and a child chat with back navigation', async () => {
    const f = fixture()
    f.state.goal = 'Publish a page'
    const { ownerId: _owner, ...unowned } = task
    f.state.team = { enabled: true, tasks: [...tasks, { ...unowned, id: 't6' as TeamTaskId, subject: 'Unresolved', blockedBy: ['missing' as TeamTaskId] }] }
    const view = render(f.view())
    expect(screen.getByText(f.state.goal)).toBeTruthy()
    expect(screen.getByRole('progressbar').getAttribute('value')).toBe('1')
    expect(screen.queryByText('Removed')).toBeNull()
    expect(screen.getByText(en.blocked)).toBeTruthy()
    expect(screen.getByText(/Prerequisites · Inspect draft/u)).toBeTruthy()
    const summary = screen.getByText('Inspect draft').closest('summary')!
    fireEvent.click(summary)
    const launch = within(summary.parentElement!).getByRole('button')
    launch.focus()
    fireEvent.click(launch)
    const chat = await screen.findByText('Real chat outlet')
    const body = chat.closest('[data-team-child]')
    expect(body).not.toBeNull()
    expect(body?.contains(screen.getByRole('button', { name: /Back/u }))).toBe(false)
    expect(body?.parentElement?.querySelector('[hidden]')).toBeTruthy()
    expect(f.retainChild).toHaveBeenCalledWith({ childSessionId: a, parentSessionId: root, mode: 'continuable' })
    press(/Back/u)
    expect(f.release).toHaveBeenCalledOnce()
    expect(document.activeElement).toBe(launch)
    press('editor')
    await screen.findByText('Real chat outlet')
    press(/Back/u)
    view.unmount()
  })

  it('loads missing descendants, reports idle and interrupted children, preserves search and handles opening failure', async () => {
    const f = fixture()
    const list = f.state.list
    f.state.list = { ...list, projectionsBySession: { [root]: list.projectionsBySession[root]! } }
    const view = render(f.view())
    expect(f.refresh).toHaveBeenCalledWith(a)
    f.state.list = list
    view.rerender(f.view())
    press(/Members 4/u)
    expect(screen.getByText(en.stopped)).toBeTruthy()
    expect(screen.getByText('deep')).toBeTruthy()
    change(en.searchMember, 'absent')
    expect(screen.getByText(en.noMatches)).toBeTruthy()
    change(en.searchMember, 'Reader')
    f.retainChild.mockImplementationOnce(() => reference(f.release, 'offline'))
    press(/editor\/Reader/u)
    await screen.findByText(en.unavailable)
    press(/Back/u)
    expect(screen.getByDisplayValue('Reader')).toBeTruthy()
    expect(f.retainChild).toHaveBeenCalledWith({ parentSessionId: a, childSessionId: b, mode: 'one-shot' })
    change(en.searchMember, '')
    f.state.running = false
    f.state.list = { ...list, projectionsBySession: {
      ...list.projectionsBySession, [a]: session({ subagentTiming: { lastTurnCompleted: true, settledMs: 20 } }),
    } }
    view.rerender(f.view())
    expect(screen.getByText(/Completed · Inspect/u)).toBeTruthy()
  })

  it('ignores late success and failure after returning to the parent', async () => {
    const f = fixture()
    render(f.view())
    press('editor')
    press(/Back/u)
    f.retainChild.mockImplementationOnce(() => reference(f.release, 'late'))
    press('editor')
    press(/Back/u)
    await act(async () => { await Promise.resolve() })
    expect(f.release).toHaveBeenCalledTimes(2)
  })

  it('filters by both endpoints and body, counts posts, retries and jumps to the same event', async () => {
    const f = fixture()
    f.readPost.mockRejectedValueOnce(new Error('offline'))
    render(f.view())
    press(/Board 3/u)
    await screen.findByText('Message 1')
    press(/Post unavailable/u)
    press(en.retry)
    await screen.findByText('Message 3')
    change(en.from, a)
    change(en.to, root)
    expect(screen.queryByText('Message 5')).toBeNull()
    change(en.searchPosts, 'unknown')
    expect(screen.getByText(en.noMatches)).toBeTruthy()
    change(en.searchPosts, 'message 3')
    press('editor 1')
    press('editor 1')
    change(en.to, '')
    change(en.searchPosts, '')
    press(/Message 3/u)
    press(/Message 3/u)
    press(/Show event/u)
    expect(screen.getByRole('slider').getAttribute('max')).toBe('3')
    press('Board ›')
    expect(screen.getByRole('button', { name: /Message 3/u }).getAttribute('aria-expanded')).toBe('true')
    const scroller = screen.getByText('Message 3').closest('article')!.parentElement!
    Object.defineProperty(scroller, 'scrollHeight', { value: 200 })
    fireEvent.click(screen.getByLabelText(en.follow))
    scroller.scrollTop = 0
    fireEvent.scroll(scroller)
    expect(screen.getByLabelText<HTMLInputElement>(en.follow).checked).toBe(false)
    scroller.scrollTop = 200
    fireEvent.scroll(scroller)
  })

  it('pauses on hiding, plays to the end, scrubs and synchronizes the fullscreen log', async () => {
    const f = fixture()
    f.state.wide = true
    const view = render(f.view())
    press(en.graph)
    await screen.findAllByText('Message 1')
    await waitFor(() =>{  expect(f.readPost).toHaveBeenCalledTimes(3) })
    press('editor')
    await screen.findByText('Real chat outlet')
    press(/Back/u)
    const slider = screen.getByRole<HTMLInputElement>('slider')
    press(en.first)
    expect(slider.value).toBe('0')
    fireEvent.click(screen.getByLabelText(en.hideInactive))
    press(en.next)
    expect(slider.value).toBe('1')
    press(en.previous)
    change(en.position, '2')
    press(/Message 1/u)
    expect(slider.value).toBe('1')
    change(en.spacing, '1')
    change(en.speed, '2')
    vi.useFakeTimers()
    press(en.play)
    act(() => { vi.advanceTimersByTime(500) })
    expect(slider.value).toBe('2')
    press(en.pause)
    press(en.live)
    press(en.play)
    expect(slider.value).toBe('0')
    f.state.visible = false
    view.rerender(f.view())
    expect(screen.getByLabelText(en.play)).toBeTruthy()
    f.state.visible = true
    view.rerender(f.view())
    press(en.play)
    for (const ms of [600, 500, 550]) act(() => { vi.advanceTimersByTime(ms) })
    expect(slider.value).toBe('3')
    expect(screen.getByLabelText(en.play)).toBeTruthy()
  })

  it('cancels pending body reads when hidden, including a late result', async () => {
    const f = fixture()
    const result = Promise.withResolvers<string>()
    f.readPost.mockImplementation(() => result.promise)
    const view = render(f.view())
    press(/Board 3/u)
    change(en.searchPosts, 'none')
    expect(screen.getByText(en.loading)).toBeTruthy()
    f.state.visible = false
    view.rerender(f.view())
    expect(f.readPost.mock.calls[0]?.[1].aborted).toBe(true)
    await act(async () => { result.resolve('late') })
  })
})

describe('team data boundaries', () => {
  it('copes with broken task references and catalog loops and excludes unknown endpoints', () => {
    const { posts, members } = workspaceModel(root, snapshot(), () => undefined, 'Lead')
    expect(posts.map(p => p.seq)).toEqual([1, 5, 3])
    expect(members).toHaveLength(4)
    expect(taskStages([{ ...task, blockedBy: [task.id] }])).toHaveLength(1)
    const tied = snapshot()
    const refs = tied.projectionsBySession[a]!.values.teamInbox!
    refs.push({ time: 3200, seq: 3, sender: root, delegation: false }, { time: 3200, seq: 7, sender: root, delegation: false })
    expect(workspaceModel(root, tied, () => true, 'Lead').posts.map(p => p.seq)).toEqual([1, 5, 3, 3, 7])
    const view = workspaceModel(root, { ...snapshot(), projectionsBySession: { [root]: session({
      subagentCatalog: [{ id: b, mode: 'one-shot', createdAt: 1 }], modelSelection: { lastUsed: null, next: { provider: 'p', model: 'm' } },
    }) } }, () => false, 'Lead')
    expect(view.members[1]?.name).toBe(b)
  })

  it('validates immutable source, address, text blocks and framing before presenting content', () => {
    const [first, peer] = workspaceModel(root, snapshot(), () => true, 'Lead').posts as [Post, Post]
    const text = { type: 'text', text: 'hello' }
    const read = (p: Post, data: unknown) => postText(p, { type: 'user/message', seq: p.seq, data })
    const source = { kind: 'agent-message', senderSessionId: root }
    const initial = { kind: 'user' }
    const content = [text]
    expect(postText(peer, { seq: 0, type: 'user/message', data: {} })).toBeNull()
    expect(postText(peer, { seq: 5, type: 'tool/result', data: {} })).toBeNull()
    for (const data of [
      null, 1, {}, { source }, { source, content: 0 }, { source: null, content }, { source: 2, content },
      { source: {}, content }, { source: initial, content }, { source: { kind: 'agent-message' }, content },
      { source: { ...source, senderSessionId: b }, content }, { source, content: [null, 2, {}, { type: 'text' }, { type: 'text', text: 1 }, { type: 'image' }] },
    ]) expect(read(peer, data)).toBeNull()
    expect(read(first, { source, content })).toBeNull()
    expect(read(first, { source: { kind: 'user', rpcId: 'id' }, content })).toBeNull()
    expect(read({ ...first, sender: b }, { source: initial, content })).toBeNull()
    expect(read(first, { source: initial, content: [text, { ...text, text: 'Your final answer is delivered automatically ...' }] })).toBe('hello')
    expect(read(first, { source: initial, content: [text, text] })).toBe('hello\nhello')
    expect(read(peer, { source, content: [{ ...text, text: 'Agent lead sent a message: ' }, text] })).toBe('hello')
    expect(read(peer, { source, content: [text, text] })).toBe('hello\nhello')
    expect(read(peer, { source, content })).toBe('hello')
  })
})
