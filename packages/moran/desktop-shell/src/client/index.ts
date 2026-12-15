/**
 * MoRan sidebar shell (배치 10번). Replaces the disabled ui-sidebar row:
 * declares the `sidebar` occupant with every child seat ui-sidebar declared,
 * and the `sidebar.panel.icon` factory, so the workspace browser, settings, and brand fillers attach to this shell
 * instead. It also occupies `settings.launcher` with the rail's gear tile, claims the `QUOTA` quota notice
 * (`shell.quota-notice`) with the budget exhausted card, and on Desktop registers the account settings section
 * (`settings.section`, id `account`) in place of the disabled ui-settings-account row. While ui-agent-preset's
 * settings section (id `agent-presets`) is registered and the Remote preset namespace is up, it shadows that section with
 * the mode map, which renders the same injected actions.
 */
import type { Context as ClientContext } from '@deepseek-ai/cordis'
import type { AgentPresetSectionInjected } from '@deepseek-ai/dsh-client-ui-agent-preset/client'
// Type-only: pulls the ctx.remote merge (the preset composition read).
import type {} from '@deepseek-ai/dsh-api-remotes/client'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import type { StoredEntry } from '@deepseek-ai/dsh-client-ui-slots'
import { resolveSlotLabel } from '@deepseek-ai/dsh-client-ui-slots'
import type { ConnectionHandle } from '@deepseek-ai/dsh-client-connection/client'
import type { MainPanelId } from '@deepseek-ai/dsh-client-ui-layout/client'
import type { SidebarPanelMetadata, SidebarSectionInjected } from '@deepseek-ai/dsh-client-ui-sidebar/client'
// Type-only: pulls the locale plugin's Context merge (ctx.locale).
import type {} from '@deepseek-ai/dsh-client-locale/client'
// Type-only: pulls the SlotRegistry service merge (ctx.slots).
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
// Type-only: pulls the Session root standard-props merge.
import type {} from '@deepseek-ai/dsh-client-ui-session/client'
// Type-only: pulls the shortcuts (ctx.shortcuts) and Workspace UI (ctx.uiWorkspace) Context merges.
import type {} from '@deepseek-ai/dsh-client-shortcuts/client'
import type {} from '@deepseek-ai/dsh-client-ui-workspace/client'
// Type-only: pulls the `settings.launcher` SlotMap entry.
import type {} from '@deepseek-ai/dsh-client-ui-settings/client'
// Type-only: pulls the `shell.quota-notice` SlotMap entry.
import type {} from '@deepseek-ai/dsh-client-ui-chat/client'
import { AccountSection } from './AccountSection.tsx'
import { BudgetCard } from './BudgetCard.tsx'
import { ACCOUNT_UNKNOWN, loadAccount, type MoranAccountActions, type MoranAccountState } from './account.ts'
import { MORAN_APP_VERSION } from './app-version.ts'
import { watchTokenRejection } from './reauth.ts'
import type {
  MoranAccountSectionInjected, MoranLauncherInjected, MoranPresetMapInjected, MoranShellInjected, OpenSettings,
} from './contract.ts'
import { MoranSidebar } from './MoranSidebar.tsx'
import { PanelPins } from './panel-pins.ts'
import { PanelIcon } from './PanelIcon.tsx'
import { PresetMap } from './PresetMap.tsx'
import { SettingsLauncher } from './SettingsLauncher.tsx'
import { de, en, es, fr, ja, ko, pt, ru, zh } from './locales.ts'

// Types for plugins that fill this shell's seats: the re-export keeps contract.ts (the `sidebar.extra` SlotMap entry)
// and account.ts (the `window.moran` bridge) in the declaration output.
export type { MoranShellChildSlot } from './contract.ts'
export type { MoranAccountInfo, MoranDesktopApi } from './account.ts'

/** Dictionary namespace owned by this plugin. */
const NS = 'moran-shell'

/** The section occupant receives the scroller hook from each render's hookContext. */
const SIDEBAR_SECTION_INJECT: SidebarSectionInjected = {
  hooks: { sectionScroller: (_standard, { useSectionScroller }) => useSectionScroller },
}

/**
 * Child seats of `sidebar`, in ui-sidebar's declaration order
 * (packages/client/ui-sidebar/src/client/index.ts), then the one seat MoRan adds
 * (`sidebar.extra`, sections under the workspace tree). tests/slot-contract.spec.ts
 * fails when upstream declares a seat this list lacks.
 */
export const SIDEBAR_CHILDREN = {
  'sidebar.brand.mark': { kind: 'single', scope: 'root' },
  'sidebar.brand.name': { kind: 'single', scope: 'root' },
  'sidebar.toggle.badge': { kind: 'single', scope: 'root' },
  'sidebar.panellist.actions': { kind: 'list', scope: 'root' },
  'sidebar.workspaces': { kind: 'single', scope: 'root', inject: SIDEBAR_SECTION_INJECT },
  'sidebar.settings': { kind: 'single', scope: 'root' },
  'sidebar.footer.action': { kind: 'list', scope: 'root' },
  'sidebar.session.action': { kind: 'hoc', scope: 'root' },
  'sidebar.extra': { kind: 'list', scope: 'root' },
} as const

/**
 * Priority of the rail settings tile in `settings.launcher`: below the
 * default so it also shadows ui-settings-account's launcher if that row is
 * ever re-enabled (lowest renders).
 */
const SETTINGS_LAUNCHER_PRIORITY = -10

/** Settings section id of the account section; ui-settings-account used the same id for the same place. */
const ACCOUNT_SECTION_ID = 'account'

/** Navigation order of the account section: ahead of General (0), where ui-settings-account placed it. */
const ACCOUNT_SECTION_ORDER = -10

/** Settings section id and navigation order ui-agent-preset registers its section with; the mode map takes the same cell. */
const AGENT_PRESETS_SECTION_ID = 'agent-presets'
const AGENT_PRESETS_SECTION_ORDER = 20

/** Shadowing rank of the mode map below ui-agent-preset's section (lower renders), as desktop-brand shadows its rows. */
const SHADOW = -10

/** Required services. */
export const inject = ['slots', 'layout', 'locale', 'shortcuts', 'uiWorkspace', 'connection', 'uiSession']

/**
 * Register the sidebar occupant, its panel-icon factory, the rail settings tile, the budget card, and on Desktop the
 * account settings section.
 * @param ctx - Client root context.
 */
export function apply(ctx: ClientContext): void {
  ctx.effect(() => ctx.locale.register(NS, { zh, en, ko, ja, es, fr, de, ru, pt }), 'moran-shell: dictionaries')
  const connection = ctx.get('connection') as ConnectionHandle
  const panels = createSnapshotStore<readonly SidebarPanelMetadata[]>([])
  const syncPanels = (): void => {
    panels.set(ctx.slots.entriesOfSlot('sidebar.panellist').map(({ options }) => {
      // The list registration requires an id; StoredEntry erases the slot kind.
      const id = options.id as MainPanelId
      return { id, order: options.order ?? 0, label: resolveSlotLabel(options.label) ?? id }
    }).sort((a, b) => a.order - b.order))
  }
  ctx.effect(() => ctx.slots.subscribe('sidebar.panellist', syncPanels), 'moran-shell: panel entries')
  ctx.effect(() => ctx.locale.subscribe(syncPanels), 'moran-shell: panel labels')
  const panelPins = new PanelPins()
  const entryActions = {
    getSnapshot: () => ctx.slots.entriesOfSlot('sidebar.panellist.actions').length > 0,
    subscribe: (listener: () => void) => ctx.slots.subscribe('sidebar.panellist.actions', listener),
  }

  const bridge = window.moran
  const account = createSnapshotStore<MoranAccountState>(ACCOUNT_UNKNOWN)
  if (bridge !== undefined) loadAccount(bridge, (value) => { account.set(value) })
  ctx.effect(() => {
    const unsubscribe = bridge?.onAccountChanged?.((value) => { account.set({ kind: 'account', account: value }) })
    return () => { unsubscribe?.() }
  }, 'moran-shell: profile')
  const accountActions: MoranAccountActions | undefined = bridge === undefined ? undefined : {
    signIn: () => bridge.signIn(),
    signOut: () => bridge.signOut(),
    switchAccount: () => bridge.switchAccount(),
    ...(bridge.updateProfile === undefined ? {} : { updateProfile: bridge.updateProfile.bind(bridge) }),
  }
  // The settings shell hands its opener only to the launcher seat; the mounted launcher lends it here.
  let openSettings: OpenSettings | null = null
  const bindOpenSettings: MoranLauncherInjected['bindOpenSettings'] = (open) => { openSettings = open }
  const appVersion = createSnapshotStore<string>(MORAN_APP_VERSION)
  bridge?.appVersion().then((value) => { appVersion.set(value) }, (error: unknown) => {
    // Keep the build-time copy: both come from apps/desktop/scripts/moran-app.mjs.
    console.error('moran-shell: app version bridge failed', error)
  })
  if (bridge !== undefined) watchTokenRejection(ctx, bridge, () => account.getSnapshot().kind === 'local')

  const injectProps = (): MoranShellInjected => ({
    startSession: () => { ctx.uiWorkspace.startSession() },
    toggleSidebar: () => { ctx.layout.toggleSidebar() },
    selectPanel: (id) => { ctx.layout.selectPanel(id) },
    setPinned: panelPins.setPinned,
    openAccountSettings: () => { openSettings?.(ACCOUNT_SECTION_ID) },
    reconnect: () => { connection.reconnect() },
    accountActions,
    hooks: {
      panels, entryPins: panelPins.unpinned, entryActions, shortcuts: ctx.shortcuts.catalog, connectionState: connection.state,
      account, appVersion,
    },
  })
  ctx.slots.inject('sidebar', function* () {
    yield ctx.slots.registerFactory({
      name: 'sidebar.panel.icon', scope: 'root',
      children: { 'sidebar.panellist': { kind: 'list', scope: 'root' } },
    }, PanelIcon)
    yield ctx.slots.register({
      name: 'sidebar',
      locale: NS,
      children: SIDEBAR_CHILDREN,
      inject: injectProps,
    }, MoranSidebar)
  })
  ctx.slots.inject('settings.launcher', () => ctx.slots.register({
    name: 'settings.launcher',
    locale: NS,
    priority: SETTINGS_LAUNCHER_PRIORITY,
    inject: (): MoranLauncherInjected => ({ bindOpenSettings }),
  }, SettingsLauncher))
  if (accountActions !== undefined) {
    const t = ctx.locale.bind(NS)
    // The section joins the navigation once the bridge answered; a refused bridge leaves it out.
    ctx.slots.inject('settings.section', () => {
      let unregister: (() => void) | undefined
      const update = (): void => {
        if (account.getSnapshot().kind === 'unknown') return
        unregister ??= ctx.slots.register({
          name: 'settings.section',
          id: ACCOUNT_SECTION_ID,
          order: ACCOUNT_SECTION_ORDER,
          label: () => t('account.nav'),
          locale: NS,
          inject: (): MoranAccountSectionInjected => ({ accountActions, hooks: { account } }),
        }, AccountSection)
      }
      const unsubscribe = account.subscribe(update)
      update()
      return () => { unsubscribe(); unregister?.() }
    })
  }
  // 게이트웨이 402는 desktop-models가 `QUOTA`로 알린다. ui-chat이 새로 붙은 실패만 알림으로 내놓으므로 기록을 다시 읽어도 뜨지 않는다.
  ctx.slots.inject('shell.quota-notice', () => ctx.slots.register({
    name: 'shell.quota-notice',
    locale: NS,
    select: owner => owner.code === 'QUOTA' ? owner : null,
  }, BudgetCard))
  ctx.inject(['remote', 'remote.agentPresets'], (scope: ClientContext) => { shadowAgentPresets(scope, ctx.locale.bind(NS)) })
  syncPanels()
}

/**
 * Shadow ui-agent-preset's settings section with the mode map for as long as that section is registered. The map gets
 * the shadowed entry's injected actions unchanged, so selection, help, the viewer, and Creator mode stay that plugin's.
 * @param scope - the context whose Remote preset namespace answers composition reads.
 * @param mapText - this plugin's dictionary bound to the active language.
 */
function shadowAgentPresets(scope: ClientContext, mapText: MoranPresetMapInjected['mapText']): void {
  const readComposition = async (id: string): Promise<string | undefined> => {
    const result = await scope.remote.agentPresets.read(id)
    if (result.ok) return result.value.content
    console.error('moran-shell: preset composition read refused', id, result.error.message)
    return undefined
  }
  scope.slots.inject('settings.section', () => {
    let shadowed: StoredEntry | undefined
    let unregister: (() => void) | undefined
    const update = (): void => {
      const upstream = scope.slots.entries('settings.section')
        .find(entry => entry.options.id === AGENT_PRESETS_SECTION_ID && entry.component !== PresetMap)
      if (upstream === shadowed) return
      shadowed = upstream
      unregister?.()
      unregister = undefined
      // The settings.section SlotMap entry is a union of every section's face; the shadowed one is ui-agent-preset's.
      const sectionInjected = upstream?.inject as (() => AgentPresetSectionInjected) | undefined
      if (sectionInjected === undefined) return
      unregister = scope.slots.register({
        name: 'settings.section',
        id: AGENT_PRESETS_SECTION_ID,
        order: AGENT_PRESETS_SECTION_ORDER,
        priority: SHADOW,
        label: () => scope.locale.bind('settings.agentPreset')('nav'),
        locale: 'settings.agentPreset',
        inject: (): MoranPresetMapInjected => ({ ...sectionInjected(), readComposition, mapText }),
      }, PresetMap)
    }
    const unsubscribe = scope.slots.subscribe('settings.section', update)
    update()
    return () => { unsubscribe(); unregister?.() }
  })
}
