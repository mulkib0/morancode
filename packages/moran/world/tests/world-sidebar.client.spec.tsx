// @vitest-environment jsdom
import type { ComponentProps } from 'react'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { ko } from '../src/client/locales.ts'
import { DEFAULT_WORLD_STATE, QUEST_IDS, type WorldState } from '../src/client/state.ts'
import { STEPS } from '../src/client/tutorial/course.ts'
import { TUTORIAL_DICTS } from '../src/client/tutorial/locales/index.ts'
import { DEFAULT_TUTORIAL_STATE, type TutorialStatus } from '../src/client/tutorial/state.ts'
import { OnboardingGuides, WorldSettings, WorldSidebar } from '../src/client/WorldSidebar.tsx'

afterEach(cleanup)
const copy = { ...ko, ...TUTORIAL_DICTS.ko }
const hook = <T,>(value: T) => <R,>(select: (value: T) => R): R => select(value)
const t = (key: keyof typeof copy) => copy[key]
const button = (name: string) => screen.getByRole('button', { name })

function setup() {
  const chooseView = vi.fn()
  const openDialog = vi.fn()
  const start = vi.fn()
  const sidebar = (status: TutorialStatus, world: Partial<WorldState> = {}, steps = STEPS) => {
    const done = status === 'finished' ? Object.fromEntries(steps.map(item => [item.key, 1])) : {}
    const props = {
      t, chooseView, openDialog, start,
      useWorld: hook({ ...DEFAULT_WORLD_STATE, view: 'work', lastWorkView: 'work', ...world }),
      useTutorial: hook({ ...DEFAULT_TUTORIAL_STATE, status, done }),
    }
    return (
      <WorldSidebar {...props as ComponentProps<typeof WorldSidebar>}>
        <div>folders</div>
        <OnboardingGuides {...props as ComponentProps<typeof OnboardingGuides>} />
      </WorldSidebar>
    )
  }
  return { chooseView, openDialog, start, sidebar }
}

it('only replaces the onboarding sections when the course finishes, independently of village quests', () => {
  const { start, sidebar } = setup()
  const quests = Object.fromEntries(QUEST_IDS.map(id => [id, 1]))
  const { container, rerender } = render(sidebar('paused', { quests }))
  expect(container.querySelector('[data-world-sidebar]')).toBeNull()
  fireEvent.click(button(copy['tutorial.guide.continue']))
  expect(start).toHaveBeenCalledOnce()
  rerender(sidebar('active', { quests }))
  expect(container.querySelector('[data-tutorial-guide="active"]')).toBeTruthy()
  rerender(sidebar('finished'))
  expect(button('작업').getAttribute('aria-pressed')).toBe('true')
  expect(screen.getByText('folders')).toBeTruthy()
  expect(container.querySelector('[data-world-guide], [data-world-explore], [data-tutorial-guide]')).toBeNull()
  expect(screen.queryByRole('button', { name: '모란월드' })).toBeNull()
  expect(screen.queryByRole('button', { name: '튜토리얼' })).toBeNull()
})

it('switches the folder and village surfaces, including a village with no tutorial entry', () => {
  const { sidebar, chooseView, openDialog } = setup()
  const { rerender, container } = render(sidebar('finished'))
  fireEvent.click(button('마을'))
  expect(chooseView).toHaveBeenCalledWith('world')
  rerender(sidebar('finished', { view: 'world' }))
  expect(screen.queryByText('folders')).toBeNull()
  expect(container.querySelector('[data-world-explore]')).toBeTruthy()
  fireEvent.click(button(copy['tutorial.guide.review']))
  expect(openDialog).toHaveBeenCalledWith('journey')
  rerender(sidebar('finished', { view: 'world', tutorialOff: true }))
  expect(screen.queryByText(copy['tutorial.guide.review'])).toBeNull()
  fireEvent.click(button('작업'))
  expect(chooseView).toHaveBeenCalledWith('work')
  rerender(sidebar('active', { tutorialOff: true }))
  expect(button('작업')).toBeTruthy()
  expect(button('마을')).toBeTruthy()
  expect(screen.getByText('folders')).toBeTruthy()
  expect(screen.queryByText('모란월드')).toBeNull()
  expect(screen.queryByText('튜토리얼')).toBeNull()
  expect(container.querySelector('[data-tutorial-guide]')).toBeNull()
})

it('keeps the chosen split layout when reselecting Work or returning from the village', () => {
  const { sidebar, chooseView } = setup()
  const { rerender } = render(sidebar('finished', { view: 'split', lastWorkView: 'split' }))
  fireEvent.click(button('작업'))
  expect(chooseView).toHaveBeenLastCalledWith('split')
  fireEvent.click(button('마을'))
  expect(chooseView).toHaveBeenLastCalledWith('world')
  rerender(sidebar('finished', { view: 'world', lastWorkView: 'split' }))
  fireEvent.click(button('작업'))
  expect(chooseView).toHaveBeenLastCalledWith('split')
})

it('disables the tutorial switch with the village off without changing the saved choice', () => {
  const setVillage = vi.fn()
  const setTutorial = vi.fn()
  const row = (off: boolean, tutorialOff: boolean) => <WorldSettings {...{
    t, setVillage, setTutorial, useWorld: hook({ ...DEFAULT_WORLD_STATE, off, tutorialOff }),
  } as ComponentProps<typeof WorldSettings>} />
  const { rerender } = render(row(false, false))
  const village = screen.getByRole('switch', { name: '모란월드' })
  const tutorial = screen.getByRole('switch', { name: '튜토리얼' })
  fireEvent.click(village)
  expect(setVillage).toHaveBeenCalledWith(false)
  rerender(row(true, false))
  expect(tutorial.hasAttribute('disabled')).toBe(true)
  expect(tutorial.getAttribute('aria-checked')).toBe('false')
  expect(setTutorial).not.toHaveBeenCalled()
  rerender(row(false, false))
  expect(tutorial.getAttribute('aria-checked')).toBe('true')
  fireEvent.click(tutorial)
  expect(setTutorial).toHaveBeenCalledWith(false)
  rerender(row(false, true))
  expect(village.getAttribute('aria-checked')).toBe('true')
  expect(tutorial.getAttribute('aria-checked')).toBe('false')
})
