import type { CommandContribution } from '@deepseek-ai/dsh-client-ui-commands/client'
import { Context } from '@deepseek-ai/cordis'
import { describe, expect, it, onTestFinished, vi } from 'vitest'
import { SessionId } from '@deepseek-ai/dsh-session/types'
import { RemoteError, TestRemote } from '@deepseek-ai/dsh-client-test-runtime'
import { TeamModeToggle, type TeamModeToggleInjected } from '../src/client/TeamModeToggle.tsx'
import { LocaleRuntime } from '@deepseek-ai/dsh-client-locale/client'
import { SlotRegistry } from '@deepseek-ai/dsh-client-ui-renderer/client'
import { TeamBoard } from '../src/client/TeamBoard.tsx'
import { TeamCommandRow } from '../src/client/TeamCommandRow.tsx'
import { TeamDisableConfirmation, type TeamDisableConfirmationInjected } from '../src/client/TeamDisableConfirmation.tsx'
import type { WorkspaceActions } from '../src/client/Workspace.tsx'
import { apply, inject } from '../src/client/index.ts'
import { apply as nodeApply } from '../src/index.ts'

async function bench() {
  const ctx = new Context()
  onTestFinished(() => ctx.fiber.dispose())
  ctx.provide('locale', new LocaleRuntime(ctx))
  await ctx.plugin(SlotRegistry).await()
  const collapseHeader = ctx.slots.register({
    name: 'root',
    children: {
      'conversation.session.header.actions.subagent.footer': { kind: 'list', scope: 'session' },
      'conversation.input.model': { kind: 'single', scope: 'session' },
      'shell.overlay': { kind: 'list', scope: 'root' },
    },
  } as never, () => null)
  const fiber = ctx.plugin({ inject: [...inject], apply })
  await fiber.await()
  const entry = () => ctx.slots.entries('conversation.session.header.actions.subagent.footer')
    .find(candidate => candidate.component === TeamBoard)
  return { ctx, fiber, entry, collapseHeader }
}

describe('task-board browser plugin', () => {
  it('registers a disposable root task-board section without navigation or Team Remote services', async () => {
    const b = await bench()
    expect(inject).toEqual(['slots', 'locale'])
    expect(b.entry()).toMatchObject({
      options: { id: 'agent-team' },
      locale: 'agent-team',
    })
    expect(b.entry()!.inject).toBeUndefined()
    expect(b.ctx.slots.entries('conversation.session.header.actions')).toHaveLength(0)
    const t = b.ctx.locale.bind('agent-team')
    expect(t('trigger')).toBe('Task board')
    await b.fiber.dispose()
    expect(b.entry()).toBeUndefined()
    expect(t('empty')).toBe('empty')
  })

  it('re-registers when the conversation header slot is declared again', async () => {
    const b = await bench()
    expect(b.entry()).toBeDefined()
    b.collapseHeader()
    expect(b.entry()).toBeUndefined()
    b.ctx.slots.register({
      name: 'root',
      children: { 'conversation.session.header.actions.subagent.footer': { kind: 'list', scope: 'session' } },
    } as never, () => null)
    await Promise.resolve()
    expect(b.entry()).toBeDefined()
    await b.fiber.dispose()
  })

  it('registers the mode switch when Agent Teams arrives and reports each execution outcome', async () => {
    const b = await bench()
    b.ctx.slots.register({
      name: 'conversation.input.model',
      children: { 'conversation.input.model.options': { kind: 'list', scope: 'session' } },
    } as never, () => null)
    const entry = () => b.ctx.slots.entries('conversation.input.model.options')
      .find(candidate => candidate.component === TeamModeToggle)
    expect(entry()).toBeUndefined()
    const setEnabled = vi.fn<Context['remote']['agentTeams']['setEnabled']>()
    new TestRemote(b.ctx, { agentTeams: { setEnabled } })
    await vi.waitFor(() => { expect(entry()).toBeDefined() })
    const injected = entry()!.inject as (sessionId: SessionId) => Record<string, unknown>
    const value: object = injected(SessionId('chosen-session'))
    const mode = value as TeamModeToggleInjected
    setEnabled.mockResolvedValueOnce({ ok: true, value: undefined })
    await expect(mode.selectTeamMode(true)).resolves.toBeNull()
    expect(setEnabled).toHaveBeenLastCalledWith('chosen-session', true)
    setEnabled.mockResolvedValueOnce({ ok: true, value: undefined })
    await expect(mode.selectTeamMode(false)).resolves.toBeNull()
    expect(setEnabled).toHaveBeenLastCalledWith('chosen-session', false)
    setEnabled.mockResolvedValueOnce({ ok: false, error: new RemoteError('gateway/internal', 'connection failed', {}) })
    await expect(mode.selectTeamMode(true)).resolves.toBe('connection failed')
    const overlayEntry = () => b.ctx.slots.entries('shell.overlay').find(candidate => candidate.component === TeamDisableConfirmation)
    const overlayValue: object = overlayEntry()!.inject!()
    const overlay = overlayValue as TeamDisableConfirmationInjected
    const request = overlay.hooks.disableRequest
    expect(request.getSnapshot()).toBeNull()
    const beforeConfirmation = setEnabled.mock.calls.length
    mode.requestDisableConfirmation()
    expect(request.getSnapshot()).toEqual({ sessionId: 'chosen-session' })
    expect(setEnabled).toHaveBeenCalledTimes(beforeConfirmation)
    overlay.cancelDisable(SessionId('other-session'))
    expect(request.getSnapshot()).toEqual({ sessionId: 'chosen-session' })
    setEnabled.mockResolvedValueOnce({ ok: true, value: undefined })
    await expect(overlay.disableTeam(SessionId('chosen-session'))).resolves.toBeNull()
    expect(setEnabled).toHaveBeenLastCalledWith('chosen-session', false)
    overlay.cancelDisable(SessionId('chosen-session'))
    expect(request.getSnapshot()).toBeNull()
    mode.requestDisableConfirmation()
    await b.fiber.dispose()
    expect(entry()).toBeUndefined()
    expect(overlayEntry()).toBeUndefined()
    expect(request.getSnapshot()).toBeNull()
  })

  it('binds Team command receipts to the command slot lifetime without Remote services', async () => {
    const b = await bench()
    const entry = () => b.ctx.slots.entries('conversation.chat.commandview').find(value => value.component === TeamCommandRow)
    expect(entry()).toBeUndefined()
    b.collapseHeader()
    const registerParent = () => b.ctx.slots.register({
      name: 'root',
      children: { 'conversation.chat.commandview': { kind: 'keyed', scope: 'session' } },
    } as never, () => null)
    const collapse = registerParent()
    await vi.waitFor(() => { expect(entry()).toBeDefined() })
    expect(entry()).toMatchObject({ options: { key: 'team' }, locale: 'agent-team' })
    expect(entry()!.inject).toBeUndefined()
    collapse()
    expect(entry()).toBeUndefined()
    registerParent()
    await vi.waitFor(() => { expect(entry()).toBeDefined() })
    await b.fiber.dispose()
    expect(entry()).toBeUndefined()
  })

  it('keeps the node half inert', () => {
    expect(() => { nodeApply() }).not.toThrow()
  })
})

it('opens a team page and reads the exact root and child deliveries through session history', async () => {
  const { ctx, collapseHeader } = await bench()
  collapseHeader()
  ctx.slots.register({
    name: 'root', children: {
      'conversation.session.header.actions': { kind: 'list', scope: 'session' },
      'sidebar.right.pane.tab': { kind: 'keyed', scope: 'session' },
    },
  } as never, () => null)
  const openTab = vi.fn()
  const register = vi.fn((_definition: { title: () => string }) => () => {})
  const refreshProjections = vi.fn()
  const retain = vi.fn()
  ctx.provide('sessions', { refreshProjections, retain } as never)
  ctx.provide('sidebarRight', { openTab } as never)
  ctx.provide('sidebarRightTabs', { register } as never)
  const events = vi.fn()
  new TestRemote(ctx, { session: { events } })
  await vi.waitFor(() => { expect(register).toHaveBeenCalledOnce() })
  expect(register.mock.calls[0]![0].title()).toBe('Team')
  const lead = SessionId('lead')
  const id = SessionId('worker')
  const header = ctx.slots.entries('conversation.session.header.actions')[0]!
  const bindHeader = header.inject as (id: SessionId) => object
  const shortcut = bindHeader(lead) as { openTeam: () => void }
  shortcut.openTeam()
  expect(openTab).toHaveBeenCalledWith('team-workspace')
  const entry = ctx.slots.entries('sidebar.right.pane.tab')[0]!
  const bindTab = entry.inject as (id: SessionId) => object
  const actions = bindTab(lead) as WorkspaceActions
  const address = { parentSessionId: lead, childSessionId: id, mode: 'continuable' as const }
  actions.retainChild(address)
  expect(retain).toHaveBeenCalledWith(address, { source: 'teamWorkspace' })
  await actions.refresh(id)
  expect(refreshProjections).toHaveBeenCalledWith(id)
  const to = { address, id, name: 'Worker', label: 'Verify', running: false }
  const from = { id: lead, name: 'Lead', label: '', running: true }
  const post = { key: 'worker:12', seq: 12, time: 100, from, to, sender: lead, delegation: true }
  const event = {
    seq: 12, type: 'user/message',
    data: { source: { kind: 'user' }, content: [{ type: 'text', text: 'first task' }] },
  }
  const signal = new AbortController().signal
  events.mockResolvedValueOnce({ ok: true, value: { records: [{ event }] } })
  expect(await actions.readPost(post, signal)).toBe('first task')
  expect(events).toHaveBeenCalledWith({ address: { kind: 'subagent', ...address }, throughSeq: 12, maxMessages: 1 }, signal)
  events.mockResolvedValueOnce({ ok: false })
  expect(await actions.readPost({ ...post, from: to, to: from }, signal)).toBeNull()
  expect(events).toHaveBeenLastCalledWith({ address: { kind: 'session', sessionId: lead }, throughSeq: 12, maxMessages: 1 }, signal)
})

async function swarmBench() {
  const { ctx, fiber } = await bench()
  const sessionId = SessionId('lead')
  const original = { ctx }
  const binding = vi.fn((): typeof original | undefined => original)
  const mounted = vi.fn(() => sessionId)
  const notify = vi.fn()
  const openTab = vi.fn()
  const unregister = vi.fn()
  const register = vi.fn((_command: CommandContribution) => unregister)
  const setEnabled = vi.fn<Context['remote']['agentTeams']['setEnabled']>()
  const subagentAddress = vi.fn((): object | undefined => undefined)
  const values = { agentTeam: { enabled: false }, modelSelection: {} }
  const list = {
    byId: { [sessionId]: { origin: '' } },
    projectionsBySession: { [sessionId]: { values } },
  }
  ctx.provide('sessions', { binding, subagentAddress, list: { getSnapshot: () => list } } as never)
  ctx.provide('sidebarRight', { openTab, mounted: { getSnapshot: mounted } } as never)
  ctx.provide('sidebarRightTabs', { register: () => () => {} } as never)
  ctx.provide('conversation', { input: { for: () => ({ notify }) } } as never)
  ctx.provide('commandUi', { register } as never)
  new TestRemote(ctx, { session: {}, agentTeams: { setEnabled } })
  await vi.waitFor(() => { expect(register).toHaveBeenCalledOnce() })
  const command = register.mock.calls[0]![0]
  const run = () => {
    if (command.ui.kind !== 'action') throw new Error('expected a client action')
    command.ui.run({ sessionId })
  }
  return { command, run, sessionId, list, values, binding, mounted, setEnabled, openTab, notify, subagentAddress, unregister, fiber }
}

describe('/swarm', () => {
  it('offers a localized action only on a root with team and model projections', async () => {
    const { command, sessionId, list, values, subagentAddress } = await swarmBench()
    expect(command.name).toBe('swarm')
    expect(command.label?.()).toBe('Agent teamwork')
    expect(command.description?.()).toContain('open the team panel')
    expect(command.available({ sessionId })).toBe(true)
    expect(command.available({ sessionId: SessionId('absent') })).toBe(false)
    subagentAddress.mockReturnValueOnce({})
    expect(command.available({ sessionId })).toBe(false)
    list.byId[sessionId]!.origin = 'subagent'
    expect(command.available({ sessionId })).toBe(false)
    list.byId[sessionId]!.origin = ''
    Reflect.deleteProperty(values, 'modelSelection')
    expect(command.available({ sessionId })).toBe(false)
  })

  it('enables once, opens after saving and reopens without disabling or creating another request', async () => {
    const f = await swarmBench()
    f.setEnabled.mockResolvedValue({ ok: true, value: undefined })
    f.run()
    f.run()
    expect(f.setEnabled).toHaveBeenCalledExactlyOnceWith(f.sessionId, true)
    expect(f.openTab).not.toHaveBeenCalled()
    await vi.waitFor(() => { expect(f.openTab).toHaveBeenCalledExactlyOnceWith('team-workspace') })
    f.values.agentTeam.enabled = true
    f.run()
    expect(f.openTab).toHaveBeenCalledTimes(2)
    expect(f.setEnabled).toHaveBeenCalledOnce()
  })

  it('reports a rejected save, accepts a retry and never opens a different conversation', async () => {
    const f = await swarmBench()
    f.setEnabled.mockResolvedValueOnce({ ok: false, error: new RemoteError('gateway/internal', 'offline', {}) })
    f.run()
    await vi.waitFor(() => { expect(f.notify).toHaveBeenCalledWith('error', expect.stringContaining('offline')) })
    f.setEnabled.mockRejectedValueOnce('transport closed')
    f.run()
    await vi.waitFor(() => { expect(f.notify).toHaveBeenCalledWith('error', expect.stringContaining('transport closed')) })
    f.setEnabled.mockResolvedValueOnce({ ok: true, value: undefined })
    f.run()
    f.mounted.mockReturnValue(SessionId('another'))
    await vi.waitFor(() => { expect(f.mounted).toHaveBeenCalled() })
    expect(f.openTab).not.toHaveBeenCalled()
  })

  it('drops a late response after disposal and releases the slash registration', async () => {
    const f = await swarmBench()
    f.binding.mockReturnValueOnce(undefined)
    f.run()
    expect(f.setEnabled).not.toHaveBeenCalled()
    const pending = Promise.withResolvers<Awaited<ReturnType<typeof f.setEnabled>>>()
    f.setEnabled.mockReturnValueOnce(pending.promise)
    f.run()
    await f.fiber.dispose()
    pending.resolve({ ok: true, value: undefined })
    await pending.promise
    expect(f.unregister).toHaveBeenCalledOnce()
    expect(f.openTab).not.toHaveBeenCalled()
  })

  it('ignores a late failure if the original session generation has been released', async () => {
    const f = await swarmBench()
    f.setEnabled.mockRejectedValueOnce(new Error('closed'))
    f.run()
    f.binding.mockReturnValue(undefined)
    await vi.waitFor(() => { expect(f.binding).toHaveBeenCalledTimes(2) })
    expect(f.notify).not.toHaveBeenCalled()
  })
})
