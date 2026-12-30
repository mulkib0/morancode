// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import type { ExploreGuideProps, WorldDialogProps } from '../src/client/contract.ts'
import { ExploreGuide } from '../src/client/ExploreGuide.tsx'
import { createPlazaLink } from '../src/client/link.ts'
import { ko, type WorldKey } from '../src/client/locales.ts'
import { Plaza, type PlazaProps } from '../src/client/Plaza.tsx'
import { DEFAULT_WORLD_STATE } from '../src/client/state.ts'
import { EMPTY_TOWN } from '../src/client/town.ts'
import { WorldDialog } from '../src/client/WorldDialog.tsx'

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

const hook = <T,>(value: T) => <R,>(select: (value: T) => R): R => select(value)

function mountPier(extra: Partial<PlazaProps> = {}) {
  vi.stubGlobal('ResizeObserver', class {
    observe(): void {}
    disconnect(): void {}
  })
  const link = createPlazaLink()
  const onUse = vi.fn()
  const props: PlazaProps = {
    t: ((key: WorldKey) => ko[key]) as PlazaProps['t'],
    link, onUse, hero: DEFAULT_WORLD_STATE.hero, zoom: DEFAULT_WORLD_STATE.zoom,
    mode: 'world', height: 887, heroName: '모란', met: false, buildings: [], shops: [],
    benchRunning: false, exhibitCount: 0, notice: null, speech: null,
    onRest: vi.fn(), onZoom: vi.fn(), onCloseSpeech: vi.fn(), onConfirm: () => false,
    onNothingNear: vi.fn(), onEscape: vi.fn(), onTab: vi.fn(),
    ...extra,
  }
  const view = render(<Plaza {...props} />)
  const field = screen.getByRole('region')
  Object.defineProperties(field, { clientWidth: { value: 1774 }, clientHeight: { value: 887 } })
  act(() => { link.engine?.camera(true) })
  return { ...view, link, props, onUse, field }
}

it('uses the pier at 100% and scales both the teacher and residents to 69%', () => {
  const { container, field, onUse } = mountPier()
  expect(field.firstElementChild?.getAttribute('style')).toContain('scale(1)')
  expect(parseFloat(container.querySelector<HTMLElement>('[data-world-hero] > div')!.style.width)).toBeCloseTo(104 * 0.69)
  expect(parseFloat(container.querySelector<HTMLElement>('[data-resident="cat"]')!.style.width)).toBeCloseTo(88 * 0.69)
  expect(parseFloat(container.querySelector<HTMLElement>('[data-resident="guide"]')!.style.width)).toBeCloseTo(76 * 0.69)
  expect(screen.getByText('물가 장터')).toBeTruthy()
  expect(screen.getByText('호수 정자')).toBeTruthy()
  fireEvent.keyDown(field, { code: 'Space' })
  expect(onUse).toHaveBeenCalledWith('cat')
})

it('toggles the festival locally, notifies onUse, and routes the cottage to the active greenhouse', () => {
  const { field, link, onUse, props, rerender } = mountPier()
  act(() => { link.engine?.warpTo('fountain') })
  fireEvent.keyDown(field, { code: 'Space' })
  expect(screen.getByRole('button', { name: ko['lake.festival'], pressed: true })).toBeTruthy()
  expect(onUse).toHaveBeenCalledWith('fountain')
  act(() => { link.engine?.warpTo('closed-greenhouse') })
  fireEvent.keyDown(field, { code: 'Space' })
  expect(onUse).toHaveBeenLastCalledWith('closed-greenhouse')
  rerender(<Plaza {...props} buildings={[{
    id: 'greenhouse', label: () => ko['greenhouse.name'], image: 'green.webp', icon: 'leaf',
    lot: 'east-lawn', quest: 'greenhouse', enter: vi.fn(),
  }]} />)
  expect(screen.getAllByText(ko['greenhouse.name'])).toHaveLength(1)
  fireEvent.keyDown(field, { code: 'Space' })
  expect(onUse).toHaveBeenLastCalledWith('greenhouse')
})

it('opens the village map when pressing M', () => {
  const onOpenMap = vi.fn()
  const { field } = mountPier({ onOpenMap })
  fireEvent.keyDown(field, { code: 'KeyM' })
  expect(onOpenMap).toHaveBeenCalledTimes(1)
})

it('renders ExploreGuide with visited tally and triggers area navigation or map', () => {
  const goToArea = vi.fn()
  const openMap = vi.fn()
  const props = {
    t: ((key: WorldKey, params?: Record<string, unknown>) =>
      params === undefined
        ? ko[key]
        : Object.entries(params).reduce<string>((s, [k, v]) => s.replaceAll(`{${k}}`, String(v)), ko[key])) as ExploreGuideProps['t'],
    useWorld: hook({ ...DEFAULT_WORLD_STATE, hero: { ...DEFAULT_WORLD_STATE.hero, area: 'west' }, visited: ['center', 'west'] }),
    goToArea,
    openMap,
  } as never
  render(<ExploreGuide {...(props as ExploreGuideProps)} />)
  expect(screen.getByText('2 / 5곳')).toBeTruthy()
  expect(screen.getByText(ko['explore.here'])).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: new RegExp(ko['area.north.name']) }))
  expect(goToArea).toHaveBeenCalledWith('north')
  fireEvent.click(screen.getByRole('button', { name: ko['map.openLabel'] }))
  expect(openMap).toHaveBeenCalledTimes(1)
})

it('renders WorldDialog 5-zone village map and 3-pier boat modal', () => {
  const close = vi.fn()
  const walkToArea = vi.fn()
  const walkToSite = vi.fn()
  const sailTo = vi.fn()
  const makeProps = (kind: 'places' | 'pier') => ({
    t: ((key: WorldKey, params?: Record<string, unknown>) =>
      params === undefined
        ? ko[key]
        : Object.entries(params).reduce<string>((s, [k, v]) => s.replaceAll(`{${k}}`, String(v)), ko[key])) as WorldDialogProps['t'],
    useDialog: hook(kind),
    useWorld: hook(DEFAULT_WORLD_STATE),
    useBuildings: hook([]),
    useTown: hook(EMPTY_TOWN),
    useLibrary: hook([]),
    useHangable: hook([]),
    close,
    goTo: vi.fn(),
    walkToArea,
    walkToSite,
    sailTo,
    openSession: vi.fn(),
    newSession: vi.fn(),
    openQuest: vi.fn(),
    startWorksheet: vi.fn(),
    openExhibit: vi.fn(),
    takeDown: vi.fn(),
    hang: vi.fn(),
    formatTime: () => '',
    folderName: () => '',
  } as never)

  const mapView = render(<WorldDialog {...(makeProps('places') as WorldDialogProps)} />)
  expect(screen.getByText(ko['map.title'])).toBeTruthy()
  fireEvent.click(document.querySelector('[data-area="north"]')!)
  expect(close).toHaveBeenCalledTimes(1)
  expect(walkToArea).toHaveBeenCalledWith('north')
  fireEvent.click(screen.getByRole('button', { name: ko['site.beacon.name'] }))
  expect(walkToSite).toHaveBeenCalledWith('beacon')
  mapView.unmount()

  render(<WorldDialog {...(makeProps('pier') as WorldDialogProps)} />)
  expect(screen.getByText(ko['boat.title'])).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: new RegExp(ko['area.east.name']) }))
  expect(sailTo).toHaveBeenCalledWith('east')
})

it('shows Momo beside the workshop message and confirms the same action by button or keyboard', () => {
  const { field, link, onUse, props, rerender } = mountPier()
  const onConfirm = vi.fn(() => true)
  act(() => { link.engine?.warpTo('bench') })
  rerender(<Plaza {...props} onConfirm={onConfirm} speech={{
    seq: 1, speaker: 'cat', text: ko['say.cat.bench'], action: { label: ko['cta.writeTogether'], run: vi.fn() },
  }} />)
  const balloon = field.querySelector('[data-world-balloon]')!
  const button = screen.getByRole('button', { name: ko['cta.writeTogether'] })
  expect(balloon.getAttribute('aria-live')).toBe('polite')
  expect(balloon.textContent).toContain(ko['speech.atBench'])
  expect(balloon.textContent).toContain(ko['say.cat.bench'])
  expect(balloon.firstElementChild?.querySelector('[data-resident="cat"]')).toBeTruthy()
  expect(balloon.firstElementChild?.contains(button)).toBe(false)
  fireEvent.click(button)
  fireEvent.keyDown(field, { code: 'Space' })
  fireEvent.keyDown(field, { code: 'Enter', key: 'Enter' })
  expect(onConfirm).toHaveBeenCalledTimes(3)
  expect(onUse).not.toHaveBeenCalled()
})

it('retains a scene, accepts speech without an action and returns focus to the village when closed', () => {
  const { field, props, rerender } = mountPier()
  const onCloseSpeech = vi.fn()
  rerender(<Plaza {...props} onCloseSpeech={onCloseSpeech} speech={{
    seq: 2, speaker: 'friend', text: ko['say.friend'], scene: 'conservatory.webp',
  }} />)
  const balloon = field.querySelector('[data-world-balloon]')!
  expect(balloon.querySelector('img')?.getAttribute('src')).toBe('conservatory.webp')
  expect(balloon.textContent).toContain(ko['resident.friend'])
  expect(balloon.textContent).not.toContain(ko['speech.atBench'])
  expect(balloon.querySelectorAll('button')).toHaveLength(1)
  fireEvent.click(screen.getByRole('button', { name: ko['speech.close'] }))
  expect(onCloseSpeech).toHaveBeenCalledTimes(1)
  expect(document.activeElement).toBe(field)
})
