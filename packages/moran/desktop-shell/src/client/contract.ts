/**
 * Props composition of the MoRan sidebar shell, its settings launcher, its account settings section, its agent-preset
 * mode map, and its budget card.
 */
import type { ObservableSnapshot } from '@deepseek-ai/dsh-client-store'
import type {
  InjectFace, PropsLocale, PropsRenderFactories, PropsRenderSlots, PropsRuntime,
} from '@deepseek-ai/dsh-client-ui-slots'
import type { MainPanelId } from '@deepseek-ai/dsh-client-ui-layout/client'
import type { SidebarPanelMetadata } from '@deepseek-ai/dsh-client-ui-sidebar/client'
import type { ShortcutCatalogEntry } from '@deepseek-ai/dsh-client-shortcuts/client'
import type { ConnectionState } from '@deepseek-ai/dsh-client-connection/client'
import type { QuotaNoticeOwnerProps } from '@deepseek-ai/dsh-client-ui-chat/client'
import type { SettingsLauncherOwnerProps } from '@deepseek-ai/dsh-client-ui-settings/client'
import type { AgentPresetSectionInjected } from '@deepseek-ai/dsh-client-ui-agent-preset/client'
import type { MoranAccountActions, MoranAccountState } from './account.ts'
import type { MoranShellKey } from './locales.ts'

declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface LocaleNamespaceMap {
    /** MoRan sidebar shell controls. */
    'moran-shell': MoranShellKey
  }
  interface SlotMap {
    /**
     * MoRan: sections under the workspace tree, in `order`. While one is registered the tree keeps at most 36% of the
     * column and each section scrolls on its own; an entry owns its scroller (`flex: 1 1 auto; min-height: 0`).
     * Without an entry the sidebar is unchanged.
     */
    'sidebar.extra': { kind: 'list'; scope: 'root' }
    /** Wrap the scrolling workspace region with persistent navigation. */
    'sidebar.frame': { kind: 'hoc'; scope: 'root' }
  }
}

/** Opens the settings dialog on one section; the rail settings launcher receives it from the settings shell. */
export type OpenSettings = SettingsLauncherOwnerProps['openSettings']

/** Registrant-private callbacks and sources of the sidebar. */
export type MoranShellInjected = {
  /** Start a New Session through the Workspace UI's shared action (current Session Workspace, then recent Workspace). */
  startSession: () => void
  /** Toggle the sidebar column through the layout service. */
  toggleSidebar: () => void
  /** Select a global panel, or return to the Conversation with null. */
  selectPanel: (id: MainPanelId | null) => void
  /** Ask the Connection loop to reconnect now. */
  reconnect: () => void
  /**
   * Pin or unpin one panel tile; the Plugins panel is ignored.
   * @param id - panel id.
   * @param pinned - whether the tile shows on the rail.
   */
  setPinned: (id: string, pinned: boolean) => void
  /** Open the settings dialog on the account section; does nothing while the settings launcher is not mounted. */
  openAccountSettings: () => void
  /** Sign-in, sign-out, and switch-account actions of the Desktop shell; undefined in browsers. */
  accountActions: MoranAccountActions | undefined
  /** Reactive sources bound to selector hooks. */
  hooks: {
    panels: ObservableSnapshot<readonly SidebarPanelMetadata[]>
    /** Unpinned panel ids; the list lasts until the page reloads. */
    entryPins: ObservableSnapshot<readonly string[]>
    /** Whether any plugin registered More menu rows; without them the rail draws no More tile and every panel stays pinned. */
    entryActions: ObservableSnapshot<boolean>
    shortcuts: ObservableSnapshot<readonly ShortcutCatalogEntry[]>
    connectionState: ObservableSnapshot<ConnectionState | undefined>
    /** The run's sign-in state; `unknown` in browsers and until the Desktop bridge answers. */
    account: ObservableSnapshot<MoranAccountState>
    /** Display app version (`1.0.051`): the Desktop shell's answer once the bridge responds, else the build-time copy. */
    appVersion: ObservableSnapshot<string>
  }
}

/** Child seats this shell declares; the same set ui-sidebar declares upstream (tests/slot-contract.spec.ts compares them). */
export type MoranShellChildSlot =
  | 'sidebar.brand.mark'
  | 'sidebar.brand.name'
  | 'sidebar.toggle.badge'
  | 'sidebar.panellist.actions'
  | 'sidebar.workspaces'
  | 'sidebar.settings'
  | 'sidebar.footer.action'
  | 'sidebar.session.action'
  | 'sidebar.extra'
  | 'sidebar.frame'

/** Full props of the `sidebar` occupant. */
export type MoranSidebarProps =
  PropsRuntime<'sidebar'>
  & PropsRenderSlots<MoranShellChildSlot>
  & PropsRenderFactories
  & InjectFace<MoranShellInjected>
  & PropsLocale<'moran-shell'>

/** Registrant-private callback of the rail settings launcher. */
export type MoranLauncherInjected = {
  /**
   * Hand the settings shell's opener to the plugin while the launcher is mounted, and null when it unmounts.
   * @param open - the opener, or null.
   */
  bindOpenSettings: (open: OpenSettings | null) => void
}

/** Full props of the rail settings launcher (`settings.launcher`, declared by ui-settings-general). */
export type MoranSettingsLauncherProps =
  PropsRuntime<'settings.launcher'>
  & InjectFace<MoranLauncherInjected>
  & PropsLocale<'moran-shell'>

/** Registrant-private actions and sources of the account settings section. */
export type MoranAccountSectionInjected = {
  /** Sign-in, sign-out, and switch-account actions of the Desktop shell. */
  accountActions: MoranAccountActions
  /** Reactive sources bound to selector hooks. */
  hooks: {
    /** The run's sign-in state; the section registers only once it is `local` or `account`. */
    account: ObservableSnapshot<MoranAccountState>
  }
}

/** Full props of the account settings section (`settings.section`, id `account`). */
export type MoranAccountSectionProps =
  PropsRuntime<'settings.section'>
  & InjectFace<MoranAccountSectionInjected>
  & PropsLocale<'moran-shell'>

/** Props of the budget exhausted card: the claimed `QUOTA` notice and the locale seat. */
export type MoranBudgetCardProps =
  PropsRuntime<'shell.quota-notice'>
  & { matched: QuotaNoticeOwnerProps }
  & PropsLocale<'moran-shell'>

/**
 * Registrant-private face of the agent-preset mode map (`settings.section`, id `agent-presets`): every action and source
 * of the ui-agent-preset section it shadows, unchanged, plus the composition read the axes are counted from.
 */
export interface MoranPresetMapInjected extends AgentPresetSectionInjected {
  /**
   * Read one preset's declared composition.
   * @param id - the preset.
   * @returns its entry-list YAML, or undefined when the Host refused the read.
   */
  readComposition: (id: string) => Promise<string | undefined>
  /**
   * Translate a mode-map key of this plugin's `moran-shell` namespace in the active language.
   * @param key - dictionary key.
   * @returns the localized text.
   */
  mapText: (key: MoranShellKey) => string
}

/** Full props of the agent-preset mode map; the `t` seat is ui-agent-preset's `settings.agentPreset` namespace. */
export type MoranPresetMapProps =
  PropsRuntime<'settings.section'>
  & InjectFace<MoranPresetMapInjected>
  & PropsLocale<'settings.agentPreset'>
