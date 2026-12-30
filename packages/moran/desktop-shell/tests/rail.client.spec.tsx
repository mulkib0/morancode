// @vitest-environment jsdom
/** Rail, More menu, status row, and account behaviour of the 10번 sidebar occupant. */
import { useRef, type ReactNode } from 'react'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { useModalLayer } from '@deepseek-ai/dsh-client-ui-primitives'
import type { MainPanelId } from '@deepseek-ai/dsh-client-ui-layout/client'
import type { SidebarPanelActionsOwnerProps } from '@deepseek-ai/dsh-client-ui-sidebar/client'
import type { MoranAccountInfo, MoranAccountState } from '../src/client/account.ts'
import type { MoranSettingsLauncherProps, MoranSidebarProps } from '../src/client/contract.ts'
import { ko, type MoranShellKey } from '../src/client/locales.ts'
import { MoranSidebar } from '../src/client/MoranSidebar.tsx'
import { SettingsLauncher } from '../src/client/SettingsLauncher.tsx'

afterEach(() => {
  cleanup()
  document.documentElement.removeAttribute('data-windows-titlebar')
})

function t(key: MoranShellKey, params?: Record<string, string>): string {
  return ko[key].replace(/\{(\w+)\}/g, (_m, name: string) => params?.[name] ?? '')
}

const ACCOUNT: MoranAccountInfo = { name: '모란 선생님', role: 'teacher', username: 'moran', organization: null, classroom: null }

interface Options {
  collapsed?: boolean
  drawer?: boolean
  activePanelId?: MainPanelId | null
  panels?: { id: MainPanelId; order: number; label: string }[]
  connection?: 'connected' | 'connecting' | 'disconnected' | undefined
  /** Sign-in state; a signed-in teacher when omitted. */
  account?: MoranAccountState
  withActions?: boolean
  canStart?: boolean
  shortcuts?: { id: string; keys: string[]; aria: string }[]
  /** Whether a plugin registered More menu rows. */
  entryActions?: boolean
  unpinned?: string[]
}

const SCHEDULES = { id: 'schedules' as MainPanelId, order: 0, label: '예약 작업' }
const PLUGINS = { id: 'plugins' as MainPanelId, order: 10, label: '플러그인' }

function setup(options: Options = {}) {
  const actions = {
    startSession: vi.fn(), toggleSidebar: vi.fn(), selectPanel: vi.fn(), reconnect: vi.fn(),
    setPinned: vi.fn(), openAccountSettings: vi.fn(),
    signIn: vi.fn(async () => 'cancelled' as const),
    signOut: vi.fn(async () => 'cancelled' as const), switchAccount: vi.fn(async () => 'cancelled' as const),
  }
  const rendered: string[] = []
  const owners = new Map<string, object>()
  const extras = new Map<string, object | undefined>()
  const renderSlot = (name: string, owner: object, extra?: { children?: ReactNode }): ReactNode => {
    rendered.push(name)
    owners.set(name, owner)
    extras.set(name, extra)
    return extra?.children ?? <span data-slot={name} />
  }
  const props = {
    collapsed: options.collapsed ?? false,
    width: 284,
    drawer: options.drawer ?? false,
    startSession: actions.startSession,
    toggleSidebar: actions.toggleSidebar,
    selectPanel: actions.selectPanel,
    setPinned: actions.setPinned,
    openAccountSettings: actions.openAccountSettings,
    reconnect: actions.reconnect,
    accountActions: options.withActions === false
      ? undefined
      : { signIn: actions.signIn, signOut: actions.signOut, switchAccount: actions.switchAccount },
    usePanels: <R,>(select: (value: Options['panels'] & object) => R) => select(options.panels ?? []),
    useEntryPins: <R,>(select: (ids: readonly string[]) => R) => select(options.unpinned ?? []),
    useEntryActions: <R,>(select: (registered: boolean) => R) => select(options.entryActions ?? false),
    useShortcuts: <R,>(select: (rows: NonNullable<Options['shortcuts']>) => R) => select(options.shortcuts ?? []),
    useConnectionState: <R,>(select: (value: Options['connection']) => R) => select('connection' in options ? options.connection : 'connected'),
    useAccount: <R,>(select: (value: MoranAccountState) => R) => select(options.account ?? { kind: 'account', account: ACCOUNT }),
    useAppVersion: <R,>(select: (value: string) => R) => select('R0147'),
    usePanelInfo: <R,>(select: (info: { activePanelId: MainPanelId | null }) => R) =>
      select({ activePanelId: options.activePanelId ?? null }),
    useRemoteAccess: () => options.canStart ?? true,
    t,
    renderSlot,
    renderFactorySlot: () => <span data-factory="" />,
  }
  const view = render(<MoranSidebar {...(props as never as MoranSidebarProps)} />)
  /** Owner props the More menu handed to the registered rows; throws while the menu is closed. */
  const moreOwner = (): SidebarPanelActionsOwnerProps => {
    const owner = owners.get('sidebar.panellist.actions')
    if (owner === undefined) throw new Error('the More menu rows did not render')
    return owner as SidebarPanelActionsOwnerProps
  }
  /** Re-render the same sidebar with some layout owner props changed. */
  const rerender = (changed: Partial<Pick<MoranSidebarProps, 'collapsed' | 'drawer'>>): void => {
    view.rerender(<MoranSidebar {...({ ...props, ...changed } as never as MoranSidebarProps)} />)
  }
  return { actions, rendered, view, moreOwner, owners, extras, rerender }
}

/** A dialog elsewhere on the page that owns the foreground. */
function ForegroundDialog() {
  const dialog = useRef<HTMLDivElement>(null)
  useModalLayer(dialog, true, () => {})
  return <div ref={dialog} tabIndex={-1} />
}

function railButtons(): (string | null)[] {
  const rail = screen.getByRole('navigation', { name: '기본 탐색' })
  return within(rail).getAllByRole('button').map(button => button.getAttribute('aria-label'))
}

describe('MoranSidebar rail', () => {
  it('orders the rail as sidebar toggle, New Session, workspaces, panels, settings, account', () => {
    const { rendered } = setup({ panels: [{ id: 'schedules' as MainPanelId, order: 0, label: '예약 작업' }] })
    const rail = screen.getByRole('navigation', { name: '기본 탐색' })
    const names = within(rail).getAllByRole('button').map(button => button.getAttribute('aria-label'))
    expect(names).toEqual(['사이드바 닫기', '새 대화', '작업 폴더', '예약 작업', '계정 메뉴'])
    expect(rendered.indexOf('sidebar.session.action')).toBeLessThan(rendered.indexOf('sidebar.settings'))
    // The brand mark leads the sidebar's name row instead of the rail.
    expect(rendered.indexOf('sidebar.brand.mark')).toBe(rendered.indexOf('sidebar.brand.name') - 1)
    expect(rendered).toEqual(expect.arrayContaining([ 'sidebar.workspaces', 'sidebar.toggle.badge', 'sidebar.footer.action',
    ]))
    // Without registered More menu rows the rail draws no More tile.
    expect(rendered).not.toContain('sidebar.panellist.actions')
  })

  it('announces the effective shortcuts of the toggle and New Session', () => {
    setup({ shortcuts: [
      { id: 'session.new', keys: ['⌘', 'N'], aria: 'Meta+N' },
      { id: 'sidebar.left.toggle', keys: ['⌘', 'B'], aria: 'Meta+B' },
    ] })
    expect(screen.getByRole('button', { name: '사이드바 닫기' }).getAttribute('aria-keyshortcuts')).toBe('Meta+B')
    expect(screen.getByRole('button', { name: '새 대화' }).getAttribute('aria-keyshortcuts')).toBe('Meta+N')
  })

  it('starts a New Session through the HOC seat', () => {
    const { actions } = setup()
    fireEvent.click(screen.getByRole('button', { name: '새 대화' }))
    expect(actions.startSession).toHaveBeenCalledOnce()
  })

  it('hides New Session when the access snapshot forbids creating Sessions', () => {
    const { rendered } = setup({ canStart: false })
    expect(screen.queryByRole('button', { name: '새 대화' })).toBeNull()
    expect(rendered).not.toContain('sidebar.session.action')
  })

  it('opens the closed sidebar from the workspaces tile', () => {
    const { actions } = setup({ collapsed: true })
    const tile = screen.getByRole('button', { name: '작업 폴더' })
    expect(tile.getAttribute('aria-expanded')).toBe('false')
    fireEvent.click(tile)
    expect(actions.toggleSidebar).toHaveBeenCalledOnce()
    expect(actions.selectPanel).not.toHaveBeenCalled()
  })

  it('returns to the Conversation from a global panel before folding the sidebar', () => {
    const { actions } = setup({ activePanelId: 'schedules' as MainPanelId })
    fireEvent.click(screen.getByRole('button', { name: '작업 폴더' }))
    expect(actions.selectPanel).toHaveBeenCalledWith(null)
    expect(actions.toggleSidebar).not.toHaveBeenCalled()
  })

  it('folds the open sidebar from the workspaces tile when the Conversation shows', () => {
    const { actions } = setup()
    const tile = screen.getByRole('button', { name: '작업 폴더' })
    expect(tile.hasAttribute('data-on')).toBe(true)
    fireEvent.click(tile)
    expect(actions.toggleSidebar).toHaveBeenCalledOnce()
  })

  it('selects a global panel from its tile and marks the active one', () => {
    const { actions } = setup({ panels: [{ id: 'schedules' as MainPanelId, order: 0, label: '예약 작업' }], activePanelId: 'schedules' as MainPanelId })
    const tile = screen.getByRole('button', { name: '예약 작업' })
    expect(tile.getAttribute('aria-current')).toBe('page')
    fireEvent.click(tile)
    expect(actions.selectPanel).toHaveBeenCalledWith('schedules')
  })

  it('toggles the sidebar from the top of the rail in both states', () => {
    const open = setup()
    const closer = screen.getByRole('button', { name: '사이드바 닫기' })
    expect(closer.closest('nav')?.firstElementChild?.contains(closer)).toBe(true)
    fireEvent.click(closer)
    expect(open.actions.toggleSidebar).toHaveBeenCalledOnce()
    cleanup()
    const closed = setup({ collapsed: true })
    const opener = screen.getByRole('button', { name: '사이드바 열기' })
    expect(opener.closest('nav')?.firstElementChild?.contains(opener)).toBe(true)
    fireEvent.click(opener)
    expect(closed.actions.toggleSidebar).toHaveBeenCalledOnce()
  })

  it('unfolds the closed sidebar when the workspace browser asks for room', () => {
    const closed = setup({ collapsed: true })
    const expand = (closed.owners.get('sidebar.workspaces') as { expandSidebar: () => void }).expandSidebar
    expand()
    expect(closed.actions.toggleSidebar).toHaveBeenCalledOnce()
    cleanup()
    const open = setup()
    ;(open.owners.get('sidebar.workspaces') as { expandSidebar: () => void }).expandSidebar()
    expect(open.actions.toggleSidebar).not.toHaveBeenCalled()
  })

  it('hands the workspace browser a scroller hook that binds nothing', () => {
    const { extras } = setup()
    const extra = extras.get('sidebar.workspaces') as { hookContext: { useSectionScroller: () => { bindScrollerRef: (node: null) => void } } }
    const scroller = extra.hookContext.useSectionScroller()
    expect(() => { scroller.bindScrollerRef(null) }).not.toThrow()
  })

  it('returns focus from the toggle to the workspaces tile when the sidebar folds', () => {
    const { rerender } = setup()
    const toggle = screen.getByRole('button', { name: '사이드바 닫기' })
    act(() => { toggle.focus() })
    rerender({ collapsed: true })
    expect(document.activeElement).toBe(screen.getByRole('button', { name: '작업 폴더' }))
  })

  it('leaves focus alone when the sidebar folds behind another dialog', () => {
    render(<ForegroundDialog />)
    const { rerender } = setup()
    const toggle = screen.getByRole('button', { name: '사이드바 닫기' })
    act(() => { toggle.focus() })
    rerender({ collapsed: true })
    expect(document.activeElement).toBe(screen.getByRole('button', { name: '사이드바 열기' }))
  })

  it('leaves focus alone when the sidebar folds with focus on another rail tile', () => {
    const { rerender } = setup()
    const tile = screen.getByRole('button', { name: '새 대화' })
    act(() => { tile.focus() })
    rerender({ collapsed: true })
    expect(document.activeElement).toBe(tile)
  })

  it('makes the folded sidebar inert', () => {
    setup({ collapsed: true })
    expect(screen.getByRole('complementary', { hidden: true }).hasAttribute('inert')).toBe(true)
  })

  it('becomes a modal dialog while the drawer is open', () => {
    setup({ drawer: true })
    expect(screen.getByRole('dialog', { name: '작업 폴더 사이드바' }).getAttribute('aria-modal')).toBe('true')
  })
})

describe('MoranSidebar More menu', () => {
  it('ends the panel tiles with the More tile once a plugin registers menu rows', () => {
    setup({ panels: [SCHEDULES, PLUGINS], entryActions: true })
    expect(railButtons()).toEqual(['사이드바 닫기', '새 대화', '작업 폴더', '예약 작업', '플러그인', '더 보기', '계정 메뉴'])
    expect(screen.getByRole('button', { name: '더 보기' }).getAttribute('aria-expanded')).toBe('false')
  })

  it('draws no More tile while no global panel is registered', () => {
    setup({ entryActions: true })
    expect(screen.queryByRole('button', { name: '더 보기' })).toBeNull()
  })

  it('keeps an unpinned panel off the rail and the Plugins panel on it', () => {
    setup({ panels: [SCHEDULES, PLUGINS], entryActions: true, unpinned: ['schedules', 'plugins'] })
    expect(railButtons()).toEqual(['사이드바 닫기', '새 대화', '작업 폴더', '플러그인', '더 보기', '계정 메뉴'])
  })

  it('keeps every panel on the rail while no menu rows are registered', () => {
    setup({ panels: [SCHEDULES], unpinned: ['schedules'] })
    expect(screen.getByRole('button', { name: '예약 작업' })).toBeTruthy()
  })

  it('lists pinned panels with an unpin button above the registered rows', async () => {
    const { actions, moreOwner } = setup({ panels: [SCHEDULES, PLUGINS], entryActions: true, activePanelId: 'schedules' as MainPanelId })
    fireEvent.click(screen.getByRole('button', { name: '더 보기' }))
    const row = await screen.findByRole('menuitem', { name: '예약 작업' })
    expect(screen.queryByRole('menuitem', { name: '플러그인' })).toBeNull()
    expect(screen.getByRole('separator')).toBeTruthy()
    expect(moreOwner().entries).toEqual([{ id: 'schedules', label: '예약 작업', pinned: true, active: true }])
    expect(moreOwner().onPinnedChange).toBe(actions.setPinned)
    fireEvent.click(row)
    expect(actions.selectPanel).toHaveBeenCalledWith('schedules')
    expect(screen.getByRole('button', { name: '더 보기' }).getAttribute('aria-expanded')).toBe('false')
  })

  it('unpins a panel from its menu row and closes the menu', async () => {
    const { actions } = setup({ panels: [SCHEDULES, PLUGINS], entryActions: true })
    fireEvent.click(screen.getByRole('button', { name: '더 보기' }))
    fireEvent.click(await screen.findByRole('menuitem', { name: '왼쪽 사이드바에서 예약 작업 고정 해제' }))
    expect(actions.setPinned).toHaveBeenCalledWith('schedules', false)
    expect(screen.getByRole('button', { name: '더 보기' }).getAttribute('aria-expanded')).toBe('false')
  })

  it('leaves unpinned panels to the registered rows and draws no separator without pinned ones', async () => {
    const { actions, moreOwner } = setup({ panels: [SCHEDULES, PLUGINS], entryActions: true, unpinned: ['schedules'] })
    const more = screen.getByRole('button', { name: '더 보기' })
    fireEvent.click(more)
    await vi.waitFor(() => { expect(moreOwner().entries).toEqual([{ id: 'schedules', label: '예약 작업', pinned: false, active: false }]) })
    expect(screen.queryByRole('menuitem', { name: '예약 작업' })).toBeNull()
    expect(screen.queryByRole('separator')).toBeNull()
    act(() => { moreOwner().onOpen('schedules') })
    expect(actions.selectPanel).toHaveBeenCalledWith('schedules')
    act(() => { moreOwner().onOpen('removed-panel') })
    expect(actions.selectPanel).toHaveBeenCalledOnce()
    act(() => { moreOwner().onDismiss() })
    expect(more.getAttribute('aria-expanded')).toBe('false')
  })

  it('opens the More tile under the Windows caption like the other tiles', () => {
    document.documentElement.setAttribute('data-windows-titlebar', '')
    setup({ panels: [SCHEDULES], entryActions: true })
    expect(screen.getByRole('button', { name: '더 보기' })).toBeTruthy()
  })
})

describe('MoranSidebar status and account', () => {
  it('shows a connected dot beside the product name and the app version', () => {
    setup()
    const status = screen.getByRole('status')
    expect(status.textContent).toBe('MoRanCode')
    expect(within(status).getByRole('img', { name: '연결됨' })).toBeTruthy()
    expect(screen.getByText('R0147')).toBeTruthy()
  })

  it('offers a reconnect while disconnected', () => {
    const { actions } = setup({ connection: 'disconnected' })
    const button = screen.getByRole('button', { name: '연결 끊김' })
    fireEvent.click(button)
    expect(actions.reconnect).toHaveBeenCalledOnce()
    expect(screen.queryByText('MoRanCode')).toBeNull()
  })

  it('reads as reconnecting while the loop retries', () => {
    setup({ connection: 'connecting' })
    expect(screen.getByRole('status').textContent).toBe('다시 연결 중')
  })

  it('draws the avatar initial and neither the name nor the role in the sidebar', () => {
    setup()
    expect(screen.getByRole('button', { name: '계정 메뉴' }).textContent).toBe('모')
    expect(screen.queryByText('모란 선생님')).toBeNull()
    expect(screen.queryByText('교사')).toBeNull()
    expect(screen.getByRole('status').parentElement?.hasAttribute('data-beside-avatar')).toBe(true)
  })

  it('falls back to the user id for the avatar initial', () => {
    setup({ account: { kind: 'account', account: { name: null, role: 'student', username: 'kim', organization: null, classroom: null } } })
    expect(screen.getByRole('button', { name: '계정 메뉴' }).textContent).toBe('k')
  })

  it('draws no avatar without window.moran and keeps the status row at its own height', () => {
    setup({ account: { kind: 'unknown' }, withActions: false })
    expect(screen.queryByRole('button', { name: '계정 메뉴' })).toBeNull()
    expect(screen.getByRole('status').parentElement?.hasAttribute('data-beside-avatar')).toBe(false)
  })

  it('draws no account tile until the bridge answers', () => {
    setup({ account: { kind: 'unknown' } })
    expect(screen.queryByRole('button', { name: '계정 메뉴' })).toBeNull()
  })

  it('opens the account settings from the avatar menu', async () => {
    const { actions } = setup()
    fireEvent.click(screen.getByRole('button', { name: '계정 메뉴' }))
    const items = (await screen.findAllByRole('menuitem')).map(item => item.textContent)
    expect(items).toEqual(['계정', '계정 전환', '로그아웃'])
    fireEvent.click(screen.getByRole('menuitem', { name: '계정' }))
    expect(actions.openAccountSettings).toHaveBeenCalledOnce()
    expect(actions.switchAccount).not.toHaveBeenCalled()
  })

  it('closes the account menu on Escape without starting an action', async () => {
    const { actions } = setup()
    const tile = screen.getByRole('button', { name: '계정 메뉴' })
    fireEvent.click(tile)
    const item = await screen.findByRole('menuitem', { name: '계정' })
    fireEvent.keyDown(item, { key: 'Escape' })
    await vi.waitFor(() => { expect(tile.getAttribute('aria-expanded')).toBe('false') })
    expect(actions.openAccountSettings).not.toHaveBeenCalled()
  })

  it('offers sign-in and the account settings in a run that started without signing in', async () => {
    const { actions } = setup({ account: { kind: 'local' } })
    const tile = screen.getByRole('button', { name: '계정 메뉴' })
    expect(tile.textContent).toBe('')
    expect(tile.querySelector('svg')).not.toBeNull()
    expect(screen.getByRole('status').parentElement?.hasAttribute('data-beside-avatar')).toBe(true)
    fireEvent.click(tile)
    const items = (await screen.findAllByRole('menuitem')).map(item => item.textContent)
    expect(items).toEqual(['로그인', '계정'])
    fireEvent.click(screen.getByRole('menuitem', { name: '로그인' }))
    expect(actions.signIn).toHaveBeenCalledOnce()
    expect(actions.signOut).not.toHaveBeenCalled()
  })

  it('switches account and signs out from the avatar menu', async () => {
    const { actions } = setup()
    fireEvent.click(screen.getByRole('button', { name: '계정 메뉴' }))
    fireEvent.click(await screen.findByRole('menuitem', { name: '계정 전환' }))
    expect(actions.switchAccount).toHaveBeenCalledOnce()
    fireEvent.click(screen.getByRole('button', { name: '계정 메뉴' }))
    fireEvent.click(await screen.findByRole('menuitem', { name: '로그아웃' }))
    expect(actions.signOut).toHaveBeenCalledOnce()
  })

  it('logs a refused account action instead of throwing', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const { actions } = setup()
    actions.signOut.mockRejectedValueOnce(new Error('untrusted sender'))
    fireEvent.click(screen.getByRole('button', { name: '계정 메뉴' }))
    fireEvent.click(await screen.findByRole('menuitem', { name: '로그아웃' }))
    await act(async () => { await Promise.resolve() })
    expect(error).toHaveBeenCalledWith('moran-shell: account action failed', expect.any(Error))
    error.mockRestore()
  })
})

describe('SettingsLauncher', () => {
  it('opens settings and reads as selected while they are open', () => {
    const openSettings = vi.fn()
    const props = {
      wide: false, settingsOpen: false, openSettings, openOnboarding: vi.fn(), bindOpenSettings: vi.fn(), t,
    } as never as MoranSettingsLauncherProps
    const view = render(<SettingsLauncher {...props} />)
    const gear = screen.getByRole('button', { name: '설정' })
    expect(gear.hasAttribute('data-on')).toBe(false)
    fireEvent.click(gear)
    expect(openSettings).toHaveBeenCalledWith()
    view.rerender(<SettingsLauncher {...{ ...props, settingsOpen: true }} />)
    expect(screen.getByRole('button', { name: '설정' }).hasAttribute('data-on')).toBe(true)
  })

  it('lends the latest settings opener to the plugin while mounted', () => {
    const first = vi.fn()
    const second = vi.fn()
    const bound: (((sectionId?: string) => void) | null)[] = []
    const props = {
      wide: false, settingsOpen: false, openSettings: first, openOnboarding: vi.fn(),
      bindOpenSettings: (open: ((sectionId?: string) => void) | null) => { bound.push(open) }, t,
    } as never as MoranSettingsLauncherProps
    const view = render(<SettingsLauncher {...props} />)
    expect(bound).toHaveLength(1)
    view.rerender(<SettingsLauncher {...{ ...props, openSettings: second }} />)
    expect(bound).toHaveLength(1)
    bound[0]?.('account')
    expect(first).not.toHaveBeenCalled()
    expect(second).toHaveBeenCalledWith('account')
    view.unmount()
    expect(bound).toEqual([expect.any(Function), null])
  })
})
