/**
 * Occupant of the layout-owned `sidebar` slot in the 10번 layout: one grey
 * face holding a 52px icon rail and a 232px sidebar under a strip as tall as
 * the macOS traffic lights need (0px elsewhere). The sidebar toggle tops the
 * rail in both states, so collapsing never moves it. The
 * column is the rail alone while collapsed (ui-layout keeps a 52px track), so
 * only the sidebar part folds. Child seats ui-sidebar declared upstream
 * render in their 10번 places: brand mark and name (sidebar top),
 * the New Session HOC (rail), the workspace browser (the only scroller),
 * settings (rail, through the `settings.launcher` tile this package
 * registers) with the update badge on it, and footer actions in the status
 * row. While a plugin registers `sidebar.panellist.actions` rows, the rail
 * draws only pinned panel tiles and ends them with a More tile; its menu
 * lists the pinned panels with an unpin button above those rows, because a
 * tile has no room for ui-sidebar's hover unpin control. The rail foot holds
 * the account tile: the avatar initial of a signed-in run, a person glyph in
 * a run that started without signing in, and nothing in browsers.
 */
import { useId, useLayoutEffect, useRef, useState } from 'react'
import type { CSSProperties, ReactNode } from 'react'
import type { MainPanelId } from '@deepseek-ai/dsh-client-ui-layout/client'
import {
  Button, focusWithoutRing, IconPinFillRegular, isBehindModal, Menu, MenuItemButton, Tooltip, useModalLayer,
} from '@deepseek-ai/dsh-client-ui-primitives'
import type {
  SectionScroller, SidebarPanelActionEntry, SidebarSectionHookContext,
} from '@deepseek-ai/dsh-client-ui-sidebar/client'
import type { InjectFace, PropsLocale, PropsRenderFactories, PropsRenderSlots, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import type { MoranShellInjected, MoranSidebarProps } from './contract.ts'
import { accountInitial, runAccountAction, type MoranAccountActions } from './account.ts'
import { ShellIcon } from './icons.tsx'
import { FIXED_PANEL_ID } from './panel-pins.ts'
import css from './MoranSidebar.module.css'

/** The workspace browser owns its scroller; nothing above it in the sidebar scrolls away first. */
const STATIC_SCROLLER: SectionScroller = { bindScrollerRef: () => {} }

/** Hook context handed to the `sidebar.workspaces` occupant on every render. */
const SECTION_HOOK_CONTEXT: SidebarSectionHookContext = { useSectionScroller: () => STATIC_SCROLLER }

type ShellTranslate = PropsLocale<'moran-shell'>['t']

/** Whether the page runs under the Windows Desktop caption row. */
function windowsTitlebar(): boolean {
  return document.documentElement.hasAttribute('data-windows-titlebar')
}

/**
 * One rail tile: a 36px button with a tooltip beside the rail.
 * @param props - accessible name, pressed/selected state, extra ARIA, and the glyph.
 * @returns the tile.
 */
function RailTile({ label, on, shortcutKeys, onClick, children, ...aria }: {
  label: string
  on?: boolean
  shortcutKeys?: readonly string[] | undefined
  onClick: () => void
  children: ReactNode
  'aria-expanded'?: boolean
  'aria-controls'?: string
  'aria-current'?: 'page' | undefined
  'aria-keyshortcuts'?: string | undefined
}) {
  return (
    <Tooltip label={label} shortcutKeys={shortcutKeys} delayMs={500} side={windowsTitlebar() ? 'bottom' : 'right'} portal>
      <button type="button" className={css.tile} data-on={on === true || undefined} aria-label={label} onClick={onClick} {...aria}>
        {children}
      </button>
    </Tooltip>
  )
}

/** The rail tile for one global panel; it subscribes only to its own selection state. */
function PanelTile({ id, label, usePanelInfo, selectPanel, renderFactorySlot }: {
  id: MainPanelId
  label: string
  selectPanel: MoranShellInjected['selectPanel']
} & Pick<PropsRuntime<'sidebar'>, 'usePanelInfo'> & PropsRenderFactories) {
  const active = usePanelInfo(info => info.activePanelId === id)
  return (
    <RailTile label={label} on={active} aria-current={active ? 'page' : undefined} onClick={() => { selectPanel(id) }}>
      {renderFactorySlot('sidebar.panel.icon', { id, size: 18, active })}
    </RailTile>
  )
}

/**
 * The More tile closing the rail's panel group. Its menu lists each pinned, unpinnable panel with an unpin button,
 * then the rows plugins registered into `sidebar.panellist.actions` (unpinned panels and plugin discovery).
 * @param props - customizable panels, their open and pin callbacks, the declared child renderers, and copy.
 * @returns the tile and its menu.
 */
function PanelMoreMenu({ entries, onOpen, onPinnedChange, t, renderSlot, renderFactorySlot }: {
  entries: readonly SidebarPanelActionEntry[]
  onOpen: (id: string) => void
  onPinnedChange: (id: string, pinned: boolean) => void
  t: ShellTranslate
} & PropsRenderSlots<'sidebar.panellist.actions'> & PropsRenderFactories) {
  const [open, setOpen] = useState(false)
  const onDismiss = (): void => { setOpen(false) }
  const label = t('panels.more')
  const pinned = entries.filter(entry => entry.pinned)
  return (
    <Menu
      open={open}
      onClose={onDismiss}
      side="right"
      portal
      autoFocus
      listClassName={css.moreMenu}
      anchor={(
        <Tooltip label={label} delayMs={500} side={windowsTitlebar() ? 'bottom' : 'right'} portal disabled={open}>
          <button type="button" className={css.tile} aria-label={label} aria-haspopup="menu" aria-expanded={open}
            data-on={open || undefined} onClick={() => { setOpen(value => !value) }}>
            <ShellIcon name="more" size={18} />
          </button>
        </Tooltip>
      )}
    >
      {pinned.map(entry => (
        <div key={entry.id} className={css.pinnedEntry}>
          <MenuItemButton
            current={entry.active === true}
            icon={(
              <span className={css.entryIcon} aria-hidden="true">
                {renderFactorySlot('sidebar.panel.icon', { id: entry.id, size: 16, active: entry.active === true })}
              </span>
            )}
            onSelect={() => { onDismiss(); onOpen(entry.id) }}
          >
            <span className={css.entryTitle}>{entry.label}</span>
          </MenuItemButton>
          <span className={css.pinAnchor}>
            <Tooltip label={t('panels.unpinTooltip')} side="bottom" align="end" delayMs={500} portal>
              <Button size="sm" role="menuitem" className={css.pinButton} aria-label={t('panels.unpin', { name: entry.label })}
                onClick={() => { onDismiss(); onPinnedChange(entry.id, false) }}>
                <IconPinFillRegular size={14} />
              </Button>
            </Tooltip>
          </span>
        </div>
      ))}
      {pinned.length > 0 && <div className={css.menuDivider} role="separator" />}
      {renderSlot('sidebar.panellist.actions', { entries, onOpen, onPinnedChange, onDismiss })}
    </Menu>
  )
}

/**
 * Account tile at the rail foot. A signed-in run draws the avatar initial and offers the account settings,
 * switch-account, and sign-out; a run that started without signing in draws a person glyph and offers sign-in
 * and the account settings.
 * @param props - the account initial (null without an account), Desktop actions, the account settings opener, and copy.
 * @returns the tile and its menu.
 */
function AccountTile({ initial, actions, openAccountSettings, t }: {
  initial: string | null
  actions: MoranAccountActions
  openAccountSettings: () => void
  t: ShellTranslate
}) {
  const [open, setOpen] = useState(false)
  const items = initial === null
    ? [{ id: 'signIn', label: t('account.signIn') }, { id: 'account', label: t('account.nav') }]
    : [
      { id: 'account', label: t('account.nav') },
      { id: 'switch', label: t('account.switch') },
      { id: 'signOut', label: t('account.signOut') },
    ]
  return (
    <Menu
      open={open}
      onClose={() => { setOpen(false) }}
      side="top"
      align="start"
      portal
      listClassName={css.accountMenu}
      autoFocus
      items={items}
      onSelect={(id) => {
        setOpen(false)
        if (id === 'account') openAccountSettings()
        else runAccountAction(actions, id === 'signIn' ? 'signIn' : id === 'switch' ? 'switch' : 'signOut')
      }}
      anchor={(
        <Tooltip label={t('account.menu')} delayMs={500} side="right" portal disabled={open}>
          <button type="button" className={css.tile} aria-label={t('account.menu')} aria-haspopup="menu" aria-expanded={open}
            data-on={open || undefined} onClick={() => { setOpen(value => !value) }}>
            {initial === null
              ? <ShellIcon name="user" size={18} />
              : <span className={css.avatar} aria-hidden="true">{initial}</span>}
          </button>
        </Tooltip>
      )}
    />
  )
}

type StatusRowProps =
  Pick<InjectFace<MoranShellInjected>, 'useConnectionState' | 'useAppVersion' | 'reconnect'>
  & PropsRenderSlots<'sidebar.footer.action'>
  & {
    readonly t: ShellTranslate
    /** Whether the rail draws the account avatar beside this row. */
    readonly besideAvatar: boolean
  }

/**
 * The row at the sidebar foot: a connection dot with the product name, footer actions, and the app version.
 * While connected the dot alone carries the state; the reconnecting and disconnected labels replace the name.
 */
function StatusRow({ useConnectionState, useAppVersion, reconnect, renderSlot, t, besideAvatar }: StatusRowProps) {
  const state = useConnectionState(value => value)
  const version = useAppVersion(value => value)
  const tone = state === 'disconnected' ? 'error' : state === 'connecting' ? 'warning' : 'ok'
  const status = tone === 'ok'
    ? (
      <>
        <i className={css.statusDot} data-tone={tone} role="img" aria-label={t('connection.connected')} />
        <span>{t('app.name')}</span>
      </>
    )
    : (
      <>
        <i className={css.statusDot} data-tone={tone} aria-hidden="true" />
        <span>{tone === 'error' ? t('connection.disconnected') : t('connection.connecting')}</span>
      </>
    )
  return (
    <div className={css.statusRow} data-beside-avatar={besideAvatar || undefined}>
      {state === 'disconnected'
        ? (
          <Tooltip label={t('connection.reconnect')} delayMs={300} side="top" portal>
            <button type="button" className={css.status} data-tone={tone} onClick={() => { reconnect() }}>{status}</button>
          </Tooltip>
        )
        // Before the first outcome the row reads as connected: the frame only renders after boot connected once.
        : <span className={css.status} data-tone={tone} role="status">{status}</span>}
      <span className={css.footerActions}>{renderSlot('sidebar.footer.action', { wide: true })}</span>
      <span className={css.version}>{t('version.label', { version })}</span>
    </div>
  )
}

/**
 * Render the sidebar column.
 * @param props - Layout owner state, declared child renderers, injected callbacks, and the locale seat.
 * @returns the sidebar element tree.
 */
export function MoranSidebar(props: MoranSidebarProps) {
  const {
    collapsed, width, drawer, startSession, toggleSidebar, selectPanel, setPinned, openAccountSettings, reconnect, accountActions,
    usePanels, useEntryPins, useEntryActions, useShortcuts, useConnectionState, useAccount, useAppVersion, usePanelInfo, useRemoteAccess,
    t, renderSlot, renderFactorySlot,
  } = props
  const panels = usePanels(snapshot => snapshot)
  const unpinned = useEntryPins(ids => ids)
  const hasEntryActions = useEntryActions(registered => registered)
  const account = useAccount(value => value)
  const hasAvatar = account.kind !== 'unknown' && accountActions !== undefined
  const toggleShortcut = useShortcuts(rows => rows.find(row => row.id === 'sidebar.left.toggle'))
  const newShortcut = useShortcuts(rows => rows.find(row => row.id === 'session.new'))
  const activePanelId = usePanelInfo(info => info.activePanelId)
  const canStartSession = useRemoteAccess('session/create')
  const sideId = useId()
  const windows = windowsTitlebar()
  const toggleLabel = collapsed ? t('toggle.open') : t('toggle.collapse')
  // The face keeps its expanded width while the track folds to the rail, so
  // the column clips the sidebar instead of reflowing it mid-slide.
  const expandedWidth = useRef(width)
  if (drawer || !collapsed) expandedWidth.current = width

  const column = useRef<HTMLDivElement>(null)
  useModalLayer(column, drawer && !collapsed, toggleSidebar)
  // Closing with focus inside the folding part returns focus to the control that reopens it.
  const lastFocus = useRef<Element | null>(null)
  useLayoutEffect(() => {
    const root = column.current
    if (!collapsed || root === null || lastFocus.current === null || lastFocus.current !== document.activeElement) return
    if (!root.querySelector(`[id="${sideId}"]`)?.contains(lastFocus.current)
      && !lastFocus.current.hasAttribute('data-sidebar-toggle')) return
    const opener = root.querySelector<HTMLElement>('[data-sidebar-workspaces] button')
    if (opener != null && !isBehindModal(opener)) focusWithoutRing(opener, { preventScroll: true })
  }, [collapsed, sideId])

  const toggle = (
    <Tooltip label={toggleLabel} shortcutKeys={toggleShortcut?.keys} delayMs={500} side={windows ? 'bottom' : 'right'} portal>
      <button
        type="button"
        data-sidebar-toggle=""
        data-modal-autofocus={drawer || undefined}
        className={css.stripButton}
        aria-label={toggleLabel}
        aria-keyshortcuts={toggleShortcut?.aria}
        aria-expanded={!collapsed}
        aria-controls={sideId}
        onClick={() => { toggleSidebar() }}
      >
        <ShellIcon name="panel" size={16} />
      </button>
    </Tooltip>
  )

  const openWorkspaces = (): void => {
    if (collapsed) toggleSidebar()
    else if (activePanelId !== null) selectPanel(null)
    else toggleSidebar()
  }

  return (
    <div
      ref={column}
      className={css.root}
      style={{ width: expandedWidth.current } satisfies CSSProperties}
      data-moran-shell=""
      data-collapsed={collapsed || undefined}
      data-drawer={drawer || undefined}
      role={drawer && !collapsed ? 'dialog' : undefined}
      aria-modal={drawer && !collapsed ? true : undefined}
      aria-label={drawer && !collapsed ? t('sidebar.label') : undefined}
      data-shortcut-modal={drawer && !collapsed ? 'sidebar' : undefined}
      onFocusCapture={(event) => { lastFocus.current = event.target }}
    >
      {/* Under the macOS traffic lights at (21, 21) the strip clears them; elsewhere it is empty and 0px tall. */}
      <div className={css.strip} data-window-drag="" />

      <nav className={css.rail} aria-label={t('rail.label')}>
        <span className={css.slot} data-window-drag="">{toggle}</span>
        {canStartSession && renderSlot('sidebar.session.action', { wide: false }, {
          children: (
            <RailTile label={t('session.new')} shortcutKeys={newShortcut?.keys} aria-keyshortcuts={newShortcut?.aria}
              onClick={() => { startSession() }}>
              <ShellIcon name="plus" size={18} />
            </RailTile>
          ),
        })}
        <span data-sidebar-workspaces="" className={css.tileSeat}>
          <RailTile label={t('workspaces')} on={!collapsed} aria-expanded={!collapsed} aria-controls={sideId} onClick={openWorkspaces}>
            <ShellIcon name="folder" size={18} />
          </RailTile>
        </span>
        {panels.length > 0 && (
          <div className={css.panels} role="group" aria-label={t('panels.label')}>
            {panels.filter(({ id }) => id === FIXED_PANEL_ID || !hasEntryActions || !unpinned.includes(id)).map(({ id, label }) => (
              <PanelTile key={id} id={id} label={label} usePanelInfo={usePanelInfo} selectPanel={selectPanel}
                renderFactorySlot={renderFactorySlot} />
            ))}
            {hasEntryActions && (
              <PanelMoreMenu
                entries={panels.filter(({ id }) => id !== FIXED_PANEL_ID)
                  .map(({ id, label }) => ({ id, label, pinned: !unpinned.includes(id), active: id === activePanelId }))}
                onOpen={(id) => {
                  const panel = panels.find(candidate => candidate.id === id)
                  if (panel !== undefined) selectPanel(panel.id)
                }}
                onPinnedChange={setPinned}
                t={t}
                renderSlot={renderSlot}
                renderFactorySlot={renderFactorySlot}
              />
            )}
          </div>
        )}
        <span className={css.spacer} />
        <span className={css.settingsSeat}>
          {renderSlot('sidebar.settings', { wide: false })}
          <span className={css.badgeSeat}>{renderSlot('sidebar.toggle.badge', {})}</span>
        </span>
        {hasAvatar && (
          <span className={css.slot}>
            <AccountTile initial={account.kind === 'account' ? accountInitial(account.account) : null} actions={accountActions}
              openAccountSettings={openAccountSettings} t={t} />
          </span>
        )}
      </nav>

      <aside id={sideId} className={css.side} aria-label={t('sidebar.label')} {...{ inert: collapsed ? '' : undefined }}>
        <div className={css.wordmark} data-window-drag="">
          {renderSlot('sidebar.brand.mark', { size: 24 })}
          {renderSlot('sidebar.brand.name', {})}
        </div>
        <div className={css.workspaces}>
          {renderSlot('sidebar.workspaces', {
            wide: true,
            expandSidebar: () => { if (collapsed) toggleSidebar() },
          }, { hookContext: SECTION_HOOK_CONTEXT })}
          {/* MoRan seat: sections under the tree share this size container, so the tree keeps its cqh cap (CSS). */}
          {renderSlot('sidebar.extra', {})}
        </div>
        {account.kind === 'account' && account.account.training !== undefined && (
          <button type="button" className={css.profile} onClick={openAccountSettings} title={t('profile.title')}>
            <span>{account.account.name ?? t('profile.title')}</span>
            <span>{account.account.training.affiliation ?? t('profile.edit')}</span>
          </button>
        )}
        <StatusRow
          useConnectionState={useConnectionState} useAppVersion={useAppVersion} reconnect={reconnect} renderSlot={renderSlot} t={t}
          besideAvatar={hasAvatar}
        />
      </aside>
    </div>
  )
}
