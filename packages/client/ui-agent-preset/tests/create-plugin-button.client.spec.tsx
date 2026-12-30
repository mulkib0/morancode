// @vitest-environment jsdom
import { contextMenuHook } from '@deepseek-ai/dsh-client-test-runtime'
import type { ComponentProps } from 'react'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { allowAllAccess, bindSnapshotSelector } from '@deepseek-ai/dsh-client-test-runtime'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import { CreatePluginButton } from '../src/client/CreatePluginButton.tsx'
import type { AgentPresetSettingsState } from '../src/client/settings-store.ts'
import { en } from '../src/client/locales.ts'

afterEach(cleanup)
const translations: ReadonlyMap<string, string> = new Map(Object.entries(en))

function unusedHook(): never {
  throw new Error('Create plugin does not read this slot source')
}

function view(roster: Partial<AgentPresetSettingsState> = {}) {
  const agentPresets = createSnapshotStore<AgentPresetSettingsState>({
    status: 'ready', error: null, options: [{ id: 'standard' }, { id: 'cordis' }], ...roster,
  })
  const startCreatorDraft = vi.fn()
  const load = vi.fn(async () => {})
  const props: ComponentProps<typeof CreatePluginButton> = {
    t: key => translations.get(key) ?? key,
    useAgentPresets: bindSnapshotSelector(agentPresets),
    usePanelInfo: unusedHook, useSessions: unusedHook, useSessionStatus: unusedHook,
    useSessionRetainInfo: unusedHook, useWorkspaces: unusedHook, useResource: unusedHook,
    ...allowAllAccess,
    useContextMenu: contextMenuHook(),
    load, startCreatorDraft, buttonClassName: 'toolbar-button', labelClassName: 'toolbar-label',
  }
  render(<CreatePluginButton {...props} />)
  return { agentPresets, load, startCreatorDraft }
}

function button(): HTMLElement | null {
  return screen.queryByRole('button', { name: en.createPluginShort })
}

describe('Create plugin toolbar button', () => {
  it('wears the toolbar classes and starts Creator exactly once per click', () => {
    const actions = view()
    expect(actions.load).toHaveBeenCalledOnce()
    const create = button()!
    expect(create.classList.contains('toolbar-button')).toBe(true)
    expect(create.querySelector('.toolbar-label')?.textContent).toBe(en.createPluginShort)
    expect(create).toHaveProperty('disabled', false)
    expect(actions.startCreatorDraft).not.toHaveBeenCalled()
    fireEvent.click(create)
    expect(actions.startCreatorDraft).toHaveBeenCalledOnce()
  })

  it.each(['idle', 'loading', 'error'] as const)('stays disabled while the roster is %s', (status) => {
    const actions = view({ status })
    expect(button()).toHaveProperty('disabled', true)
    fireEvent.click(button()!)
    expect(actions.startCreatorDraft).not.toHaveBeenCalled()
  })

  it('renders nothing for a roster without Creator and returns when Creator does', () => {
    const actions = view({ status: 'unavailable', options: [] })
    expect(button()).toBeNull()
    act(() => { actions.agentPresets.set({ status: 'ready', error: null, options: [{ id: 'standard' }] }) })
    expect(button()).toBeNull()
    act(() => { actions.agentPresets.set({ status: 'ready', error: null, options: [{ id: 'cordis' }] }) })
    expect(button()).toHaveProperty('disabled', false)
  })
})
