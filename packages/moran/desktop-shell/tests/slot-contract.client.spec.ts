// @vitest-environment jsdom
/** The shell replaces ui-sidebar's `sidebar` row: it must declare the same child seats and register its seats through slot injection. */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { Context, type Fiber } from '@deepseek-ai/cordis'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import type { PropsRenderSlots } from '@deepseek-ai/dsh-client-ui-slots'
import { SlotRegistry } from '@deepseek-ai/dsh-client-ui-renderer/client'
import { LocaleRuntime } from '@deepseek-ai/dsh-client-locale/client'
import type { UseSectionScroller } from '@deepseek-ai/dsh-client-ui-sidebar/client'
import { apply, inject, SIDEBAR_CHILDREN } from '../src/client/index.ts'
import { apply as applyHost } from '../src/index.ts'
import { AccountSection } from '../src/client/AccountSection.tsx'
import type {
  MoranAccountSectionInjected, MoranLauncherInjected, MoranPresetMapInjected, MoranShellInjected,
} from '../src/client/contract.ts'
import { MoranSidebar } from '../src/client/MoranSidebar.tsx'
import { SettingsLauncher } from '../src/client/SettingsLauncher.tsx'
import { PresetMap } from '../src/client/PresetMap.tsx'
import { MORAN_APP_VERSION } from '../src/client/app-version.ts'
import { TOKEN_REJECTED_CODE } from '../src/client/reauth.ts'

/** Child seats ui-sidebar declares for `sidebar`, read from its source so an upstream addition fails here. */
function upstreamSidebarChildren(): Record<string, string> {
  const source = readFileSync(join(import.meta.dirname, '../../../client/ui-sidebar/src/client/index.ts'), 'utf8')
  const start = source.indexOf("name: 'sidebar',")
  const block = source.slice(source.indexOf('children: {', start), source.indexOf('inject: injectProps', start))
  return Object.fromEntries([...block.matchAll(/'([\w.]+)': \{ kind: '(\w+)'/g)].map(([, name, kind]) => [name as string, kind as string]))
}

/** Declaring stubs: the registry requires a component that consumes the seats it declares; these never render. */
function RootStub({ renderSlot }: PropsRenderSlots<'sidebar' | 'shell.leading'>): null {
  void renderSlot
  return null
}

function SettingsStub({ renderSlot }: PropsRenderSlots<'settings.launcher' | 'settings.section'>): null {
  void renderSlot
  return null
}

/**
 * Declare the settings seats the way ui-settings-general's shell does, without that shell's injected face.
 * Its SlotMap entry for `sidebar.settings` requires the shell's `inject`; this test only needs the child declarations,
 * so the registration goes through `Reflect.apply`, which takes untyped arguments.
 * @param slots - the test registry.
 * @param child - the seat this test waits on.
 */
function declareSettingsSeats(slots: SlotRegistry, child: 'settings.launcher' | 'settings.section'): void {
  const children = child === 'settings.launcher'
    ? { 'settings.launcher': { kind: 'single', scope: 'root' } }
    : { 'settings.section': { kind: 'list', scope: 'root' } }
  Reflect.apply(slots.register, slots, [{ name: 'sidebar.settings', children }, SettingsStub])
}

function RowStub(): null {
  return null
}

/** `window.moran` double; `account` decides the sign-in state the bridge reports. */
function bridge(account: () => Promise<{ name: string | null; role: 'teacher' | 'student'; username: string; organization: string | null; classroom: string | null } | null>) {
  return {
    account: vi.fn(account),
    signIn: vi.fn(async () => 'restarting' as const),
    signOut: vi.fn(async () => 'cancelled' as const),
    switchAccount: vi.fn(async () => 'restarting' as const),
    reauthenticate: vi.fn(async () => 'cancelled' as const),
    appVersion: vi.fn(async () => '9.9.9'),
  }
}

const TEACHER = { name: '모란 선생님', role: 'teacher' as const, username: 'moran', organization: null, classroom: null }

const owners = new Set<Fiber>()
afterEach(async () => {
  try {
    for (const owner of owners) await owner.dispose()
  } finally {
    owners.clear()
    delete window.moran
  }
})

async function bench() {
  const root = new Context()
  let ctx: Context | undefined
  const owner = root.plugin((owned: Context) => { ctx = owned })
  owners.add(owner)
  await owner.await()
  if (ctx === undefined) throw new Error('the shell fixture owner did not activate')
  await ctx.plugin(SlotRegistry).await()
  const layout = { toggleSidebar: vi.fn(), selectPanel: vi.fn() }
  const uiWorkspace = { startSession: vi.fn() }
  const connection = { state: createSnapshotStore<'connected' | 'disconnected' | 'connecting' | undefined>('connected'), reconnect: vi.fn() }
  ctx.provide('shortcuts', { catalog: createSnapshotStore([]) } as never)
  ctx.provide('layout', layout)
  ctx.provide('uiWorkspace', uiWorkspace as never)
  ctx.provide('connection', connection as never)
  const sessionSources: { resolve(binding: unknown): unknown }[] = []
  ctx.provide('uiSession', { provide: (descriptor: { resolve(binding: unknown): unknown }) => { sessionSources.push(descriptor); return () => {} } } as never)
  ctx.provide('locale', new LocaleRuntime(ctx))
  const slots = ctx.get('slots') as SlotRegistry
  slots.register({ name: 'root', children: {
    'sidebar': { kind: 'single', scope: 'root' },
    'shell.leading': { kind: 'single', scope: 'root' },
  } }, RootStub)
  return { ctx, slots, layout, uiWorkspace, connection, sessionSources }
}

describe('desktop-shell slot contract', () => {
  it('declares every child seat ui-sidebar declares, with the same kinds, plus the one seat MoRan adds', () => {
    const upstream = upstreamSidebarChildren()
    expect(Object.keys(upstream).length).toBeGreaterThan(0)
    expect(Object.fromEntries(Object.entries(SIDEBAR_CHILDREN).map(([name, spec]) => [name, spec.kind])))
      .toEqual({ ...upstream, 'sidebar.extra': 'list', 'sidebar.frame': 'hoc' })
  })

  it('declares the services it uses', () => {
    expect(inject).toEqual(['slots', 'layout', 'locale', 'shortcuts', 'uiWorkspace', 'connection', 'uiSession'])
  })

  it('registers the sidebar, its seats, the leading opener, and the rail settings launcher', async () => {
    const b = await bench()
    const fiber = b.ctx.plugin({ inject: [...inject], apply })
    await fiber.await()
    expect(b.slots.entries('sidebar')).toHaveLength(1)
    expect(b.slots.entries('sidebar')[0]!.component).toBe(MoranSidebar)
    expect(b.slots.entries('sidebar')[0]!.locale).toBe('moran-shell')
    for (const name of Object.keys(SIDEBAR_CHILDREN) as (keyof typeof SIDEBAR_CHILDREN)[]) {
      expect(b.slots.spec(name)).toMatchObject({ kind: SIDEBAR_CHILDREN[name].kind, scope: 'root' })
    }
    expect(b.slots.spec('sidebar.panellist')).toEqual({ kind: 'list', scope: 'root' })
    const section = b.slots.spec('sidebar.workspaces') as { inject: { hooks: { sectionScroller: (s: never, c: { useSectionScroller: UseSectionScroller }) => UseSectionScroller } } }
    const useSectionScroller: UseSectionScroller = () => ({ bindScrollerRef: () => {} })
    expect(section.inject.hooks.sectionScroller({} as never, { useSectionScroller })).toBe(useSectionScroller)
    // The rail's own toggle serves both states, so the frame's shell.leading seat stays empty.
    expect(b.slots.entries('shell.leading')).toEqual([])

    // settings.launcher is declared by ui-settings-general's settings shell; the tile waits for it.
    expect(b.slots.entries('settings.launcher')).toEqual([])
    declareSettingsSeats(b.slots, 'settings.launcher')
    await vi.waitFor(() => { expect(b.slots.entries('settings.launcher')).toHaveLength(1) })
    expect(b.slots.entries('settings.launcher')[0]!.component).toBe(SettingsLauncher)
    expect(b.slots.entries('settings.launcher')[0]!.options.priority).toBe(-10)

    await fiber.dispose()
    expect(b.slots.entries('sidebar')).toEqual([])
    expect(b.slots.entries('shell.leading')).toEqual([])
    expect(b.slots.entries('settings.launcher')).toEqual([])
  })

  it('routes the injected actions to layout, Workspace UI, and connection services', async () => {
    const b = await bench()
    await b.ctx.plugin({ inject: [...inject], apply }).await()
    const injected = (b.slots.entries('sidebar')[0]!.inject as () => MoranShellInjected)()
    injected.startSession()
    injected.toggleSidebar()
    injected.selectPanel(null)
    injected.reconnect()
    expect(b.uiWorkspace.startSession).toHaveBeenCalledWith()
    expect(b.layout.toggleSidebar).toHaveBeenCalledOnce()
    expect(b.layout.selectPanel).toHaveBeenCalledWith(null)
    expect(b.connection.reconnect).toHaveBeenCalledOnce()
    expect(injected.hooks.connectionState).toBe(b.connection.state)
  })

  it('has no account and no account actions without window.moran', async () => {
    const b = await bench()
    await b.ctx.plugin({ inject: [...inject], apply }).await()
    const injected = (b.slots.entries('sidebar')[0]!.inject as () => MoranShellInjected)()
    expect(injected.accountActions).toBeUndefined()
    expect(injected.hooks.account.getSnapshot()).toEqual({ kind: 'unknown' })
    expect(injected.hooks.appVersion.getSnapshot()).toBe(MORAN_APP_VERSION)
    expect(b.sessionSources).toEqual([])
    declareSettingsSeats(b.slots, 'settings.section')
    expect(b.slots.entries('settings.section')).toEqual([])
  })

  it('contributes nothing on the Host side', () => {
    expect(() => { applyHost() }).not.toThrow()
  })

  it('lists registered global panels by order, naming an unlabelled one by its id', async () => {
    const b = await bench()
    await b.ctx.plugin({ inject: [...inject], apply }).await()
    const injected = (b.slots.entries('sidebar')[0]!.inject as () => MoranShellInjected)()
    b.slots.register({ name: 'sidebar.panellist', id: 'plugins', order: 10, label: () => '플러그인' }, RowStub)
    b.slots.register({ name: 'sidebar.panellist', id: 'schedules' }, RowStub)
    await vi.waitFor(() => {
      expect(injected.hooks.panels.getSnapshot()).toEqual([
        { id: 'schedules', order: 0, label: 'schedules' },
        { id: 'plugins', order: 10, label: '플러그인' },
      ])
    })
  })

  it('pins every panel until told otherwise and reports whether More menu rows are registered', async () => {
    const b = await bench()
    await b.ctx.plugin({ inject: [...inject], apply }).await()
    const injected = (b.slots.entries('sidebar')[0]!.inject as () => MoranShellInjected)()
    expect(injected.hooks.entryPins.getSnapshot()).toEqual([])
    injected.setPinned('schedules', false)
    expect(injected.hooks.entryPins.getSnapshot()).toEqual(['schedules'])
    const heard = vi.fn()
    const unsubscribe = injected.hooks.entryActions.subscribe(heard)
    expect(injected.hooks.entryActions.getSnapshot()).toBe(false)
    const unregister = b.slots.register({ name: 'sidebar.panellist.actions', id: 'rows' }, RowStub)
    expect(injected.hooks.entryActions.getSnapshot()).toBe(true)
    await vi.waitFor(() => { expect(heard).toHaveBeenCalled() })
    unsubscribe()
    unregister()
  })

  it('opens the account settings through the opener the mounted launcher lends', async () => {
    const b = await bench()
    await b.ctx.plugin({ inject: [...inject], apply }).await()
    const injected = (b.slots.entries('sidebar')[0]!.inject as () => MoranShellInjected)()
    // Without a mounted launcher there is nothing to open.
    injected.openAccountSettings()
    declareSettingsSeats(b.slots, 'settings.launcher')
    await vi.waitFor(() => { expect(b.slots.entries('settings.launcher')).toHaveLength(1) })
    const launcher = (b.slots.entries('settings.launcher')[0]!.inject as () => MoranLauncherInjected)()
    const openSettings = vi.fn()
    launcher.bindOpenSettings(openSettings)
    injected.openAccountSettings()
    expect(openSettings).toHaveBeenCalledWith('account')
    launcher.bindOpenSettings(null)
    injected.openAccountSettings()
    expect(openSettings).toHaveBeenCalledOnce()
  })

  it('reads the account once from window.moran and forwards the restart actions', async () => {
    const api = bridge(async () => TEACHER)
    window.moran = api
    const b = await bench()
    await b.ctx.plugin({ inject: [...inject], apply }).await()
    const injected = (b.slots.entries('sidebar')[0]!.inject as () => MoranShellInjected)()
    await vi.waitFor(() => { expect(injected.hooks.account.getSnapshot()).toEqual({ kind: 'account', account: TEACHER }) })
    expect(api.account).toHaveBeenCalledOnce()
    await expect(injected.accountActions?.signIn()).resolves.toBe('restarting')
    await expect(injected.accountActions?.signOut()).resolves.toBe('cancelled')
    await expect(injected.accountActions?.switchAccount()).resolves.toBe('restarting')
    await vi.waitFor(() => { expect(injected.hooks.appVersion.getSnapshot()).toBe('9.9.9') })
  })

  it('keeps the build-time app version when the bridge refuses the caller', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const api = bridge(async () => TEACHER)
    api.appVersion.mockRejectedValueOnce(new Error('untrusted sender'))
    window.moran = api
    const b = await bench()
    await b.ctx.plugin({ inject: [...inject], apply }).await()
    const injected = (b.slots.entries('sidebar')[0]!.inject as () => MoranShellInjected)()
    await vi.waitFor(() => { expect(error).toHaveBeenCalledWith('moran-shell: app version bridge failed', expect.any(Error)) })
    expect(injected.hooks.appVersion.getSnapshot()).toBe(MORAN_APP_VERSION)
    error.mockRestore()
  })

  it('registers the account settings section once the bridge reports the sign-in state', async () => {
    let answer: (account: typeof TEACHER | null) => void = () => {}
    const api = bridge(() => new Promise((resolve) => { answer = resolve }))
    window.moran = api
    const b = await bench()
    const fiber = b.ctx.plugin({ inject: [...inject], apply })
    await fiber.await()
    declareSettingsSeats(b.slots, 'settings.section')
    // Until the bridge answers the navigation has no account row.
    expect(b.slots.entries('settings.section')).toEqual([])
    answer(null)
    await vi.waitFor(() => { expect(b.slots.entries('settings.section')).toHaveLength(1) })
    const entry = b.slots.entries('settings.section')[0]!
    expect(entry.component).toBe(AccountSection)
    expect(entry.options).toMatchObject({ id: 'account', order: -10 })
    expect(entry.locale).toBe('moran-shell')
    expect((entry.options.label as () => string)()).toBe('Account')
    const injected = (entry.inject as () => MoranAccountSectionInjected)()
    expect(injected.hooks.account.getSnapshot()).toEqual({ kind: 'local' })
    await expect(injected.accountActions.signIn()).resolves.toBe('restarting')
    expect(api.signIn).toHaveBeenCalledOnce()
    await fiber.dispose()
    expect(b.slots.entries('settings.section')).toEqual([])
  })

  it('registers the account settings section at once when the state is already known', async () => {
    window.moran = bridge(async () => TEACHER)
    const b = await bench()
    await b.ctx.plugin({ inject: [...inject], apply }).await()
    const injected = (b.slots.entries('sidebar')[0]!.inject as () => MoranShellInjected)()
    await vi.waitFor(() => { expect(injected.hooks.account.getSnapshot().kind).toBe('account') })
    declareSettingsSeats(b.slots, 'settings.section')
    await vi.waitFor(() => { expect(b.slots.entries('settings.section')).toHaveLength(1) })
  })

  it('leaves the account settings section out when the bridge refuses the caller', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    window.moran = bridge(async () => { throw new Error('untrusted sender') })
    const b = await bench()
    await b.ctx.plugin({ inject: [...inject], apply }).await()
    declareSettingsSeats(b.slots, 'settings.section')
    await vi.waitFor(() => { expect(error).toHaveBeenCalledWith('moran-shell: account bridge failed', expect.any(Error)) })
    expect(b.slots.entries('settings.section')).toEqual([])
    error.mockRestore()
  })

  type Change = { kind: string; entries: { event: unknown }[] }
  const turnEnd = (code: string) => ({ event: { type: 'turn/end', data: { turn: 1, reason: { kind: 'error', error: { message: 'x', code } } } } })

  it('asks the shell to sign in again only for a live token-rejected turn', async () => {
    const api = bridge(async () => TEACHER)
    window.moran = api
    const b = await bench()
    await b.ctx.plugin({ inject: [...inject], apply }).await()
    expect(b.sessionSources).toHaveLength(1)
    const events = createSnapshotStore<{ change: Change }>({ change: { kind: 'replace', entries: [] } })
    const binding = { ctx: b.ctx, eventSource: events }
    expect(b.sessionSources[0]!.resolve(binding)).toEqual({})
    b.sessionSources[0]!.resolve(binding)
    events.set({ change: { kind: 'replace', entries: [turnEnd(TOKEN_REJECTED_CODE)] } })
    events.set({ change: { kind: 'append', entries: [turnEnd('QUOTA')] } })
    expect(api.reauthenticate).not.toHaveBeenCalled()
    events.set({ change: { kind: 'append', entries: [turnEnd(TOKEN_REJECTED_CODE)] } })
    expect(api.reauthenticate).toHaveBeenCalledOnce()
  })

  it('logs a refused sign-in-again request and asks again on the next rejection', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const api = bridge(async () => TEACHER)
    api.reauthenticate.mockRejectedValueOnce(new Error('untrusted sender'))
    window.moran = api
    const b = await bench()
    await b.ctx.plugin({ inject: [...inject], apply }).await()
    const events = createSnapshotStore<{ change: Change }>({ change: { kind: 'replace', entries: [] } })
    b.sessionSources[0]!.resolve({ ctx: b.ctx, eventSource: events })
    events.set({ change: { kind: 'append', entries: [turnEnd(TOKEN_REJECTED_CODE)] } })
    await vi.waitFor(() => { expect(error).toHaveBeenCalledWith('moran-shell: reauthenticate bridge failed', expect.any(Error)) })
    events.set({ change: { kind: 'append', entries: [turnEnd(TOKEN_REJECTED_CODE)] } })
    await vi.waitFor(() => { expect(api.reauthenticate).toHaveBeenCalledTimes(2) })
    error.mockRestore()
  })

  it('does not ask to sign in again in a run that started without signing in', async () => {
    const api = bridge(async () => null)
    window.moran = api
    const b = await bench()
    await b.ctx.plugin({ inject: [...inject], apply }).await()
    const injected = (b.slots.entries('sidebar')[0]!.inject as () => MoranShellInjected)()
    await vi.waitFor(() => { expect(injected.hooks.account.getSnapshot()).toEqual({ kind: 'local' }) })
    const events = createSnapshotStore<{ change: Change }>({ change: { kind: 'replace', entries: [] } })
    b.sessionSources[0]!.resolve({ ctx: b.ctx, eventSource: events })
    events.set({ change: { kind: 'append', entries: [turnEnd(TOKEN_REJECTED_CODE)] } })
    expect(api.reauthenticate).not.toHaveBeenCalled()
  })
})

/** ui-agent-preset's section as the registry stores it; the map only reads its id and injected face. */
function UpstreamPresetSection(): null {
  return null
}

describe('agent-preset mode map', () => {
  const face = {
    load: vi.fn(), view: vi.fn(), closeView: vi.fn(), makeDefault: vi.fn(), resolveText: vi.fn(),
    hooks: { agentPresetSection: {}, developerTools: {} },
  }

  async function presetBench(remote: boolean) {
    const b = await bench()
    const read = vi.fn(async (id: string) => id === 'refused'
      ? { ok: false as const, error: { message: 'no such preset' } }
      : { ok: true as const, value: { agentPreset: id, content: `- id: ${id}` } })
    if (remote) {
      b.ctx.provide('remote.agentPresets', { read } as never)
      b.ctx.provide('remote', { agentPresets: { read } } as never)
    }
    const fiber = b.ctx.plugin({ inject: [...inject], apply })
    await fiber.await()
    // Declared outside the shell's own seats, as ui-settings-general declares it, so it outlives the shell's fiber.
    const children = { 'settings.section': { kind: 'list', scope: 'root' } }
    Reflect.apply(b.slots.register, b.slots, [{ name: 'shell.leading', children }, SettingsStub])
    const registerUpstream = (): (() => void) => Reflect.apply(b.slots.register, b.slots, [{
      name: 'settings.section', id: 'agent-presets', order: 20, locale: 'settings.agentPreset', inject: () => face,
    }, UpstreamPresetSection]) as () => void
    return { ...b, fiber, read, registerUpstream }
  }

  it('shadows ui-agent-preset\'s section in place with the same injected actions while that section is registered', async () => {
    const b = await presetBench(true)
    const unregisterUpstream = b.registerUpstream()
    await vi.waitFor(() => { expect(b.slots.entries('settings.section')).toHaveLength(2) })
    const [winner] = b.slots.entriesOfSlot('settings.section')
    expect(winner!.component).toBe(PresetMap)
    expect(winner!.options).toMatchObject({ id: 'agent-presets', order: 20, priority: -10 })
    expect(winner!.locale).toBe('settings.agentPreset')
    const injected = (winner!.inject as (() => MoranPresetMapInjected) | undefined)!()
    expect(injected).toMatchObject(face)
    expect(injected.mapText('presetMap.axMore')).toBe('More tools')
    await expect(injected.readComposition('standard')).resolves.toBe('- id: standard')
    expect(b.read).toHaveBeenCalledWith('standard')

    unregisterUpstream()
    await vi.waitFor(() => { expect(b.slots.entries('settings.section')).toEqual([]) })
    b.registerUpstream()
    await vi.waitFor(() => { expect(b.slots.entriesOfSlot('settings.section')[0]?.component).toBe(PresetMap) })
    await b.fiber.dispose()
    expect(b.slots.entries('settings.section').map(entry => entry.component)).toEqual([UpstreamPresetSection])
  })

  it('answers a refused composition read with nothing and logs it', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const b = await presetBench(true)
    b.registerUpstream()
    await vi.waitFor(() => { expect(b.slots.entries('settings.section')).toHaveLength(2) })
    const injected = (b.slots.entriesOfSlot('settings.section')[0]!.inject as (() => MoranPresetMapInjected) | undefined)!()
    await expect(injected.readComposition('refused')).resolves.toBeUndefined()
    expect(error).toHaveBeenCalledWith('moran-shell: preset composition read refused', 'refused', 'no such preset')
    error.mockRestore()
  })

  it('leaves ui-agent-preset\'s section alone without the Remote preset namespace', async () => {
    const b = await presetBench(false)
    b.registerUpstream()
    await vi.waitFor(() => { expect(b.slots.entries('settings.section')).toHaveLength(1) })
    expect(b.slots.entriesOfSlot('settings.section')[0]!.component).toBe(UpstreamPresetSection)
  })
})
