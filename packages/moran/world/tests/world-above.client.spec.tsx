// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import type { WorldAboveProps } from '../src/client/contract.ts'
import { ko, type WorldKey } from '../src/client/locales.ts'
import { WORLD_PANEL_ID } from '../src/client/panels.ts'
import { DEFAULT_WORLD_STATE, type WorldView } from '../src/client/state.ts'
import { EMPTY_TOWN } from '../src/client/town.ts'
import { WorldAbove } from '../src/client/WorldAbove.tsx'
import { DEFAULT_TUTORIAL_STATE } from '../src/client/tutorial/state.ts'
import { INITIAL_LIVE } from '../src/client/tutorial/talk.ts'

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

const hook = <T,>(value: T) => <R,>(select: (value: T) => R): R => select(value)

it('opens the chat library from work and place navigation from split and village views', () => {
  vi.stubGlobal('ResizeObserver', class {
    observe(): void {}
    disconnect(): void {}
  })
  const openLibrary = vi.fn()
  const openPlaces = vi.fn()
  const above = (view: WorldView) => <WorldAbove {...{
    t: (key: WorldKey) => ko[key],
    usePanelInfo: hook({ activePanelId: view === 'world' ? WORLD_PANEL_ID : null }),
    useWorld: hook({ ...DEFAULT_WORLD_STATE, view }),
    useBuildings: hook([]),
    useTown: hook(EMPTY_TOWN),
    useSpeech: hook(null),
    useNotice: hook(null),
    useAccountName: hook(null),
    useChatOpen: hook(false),
    useTutorial: hook({ ...DEFAULT_TUTORIAL_STATE, status: 'skipped' }),
    useLive: hook(INITIAL_LIVE),
    tutorial: { goToSite: vi.fn(), skip: vi.fn(), foldTalk: vi.fn() },
    openLibrary,
    openPlaces,
  } as WorldAboveProps} />

  const { rerender } = render(above('split'))
  const library = { name: ko['quick.library'] }
  const places = { name: ko['top.places'] }
  expect(screen.queryByRole('button', library)).toBeNull()
  fireEvent.click(screen.getByRole('button', places))
  expect(openPlaces).toHaveBeenCalledTimes(1)

  rerender(above('work'))
  expect(screen.queryByRole('button', places)).toBeNull()
  expect(screen.queryByText(ko['top.square'])).toBeNull()
  expect(screen.getByText(ko['quick.library'])).toBeTruthy()
  fireEvent.click(screen.getByRole('button', library))
  expect(openLibrary).toHaveBeenCalledTimes(1)
  expect(openPlaces).toHaveBeenCalledTimes(1)

  rerender(above('world'))
  expect(screen.queryByRole('button', library)).toBeNull()
  fireEvent.click(screen.getByRole('button', places))
  expect(openPlaces).toHaveBeenCalledTimes(2)
})
