// @vitest-environment jsdom
/** 튜토리얼 화면 조각: 입력창 위 안내 카드(첫 프롬프트 세 단계, 초안 남기기와 되살리기), 예시 판, 장 머리줄, 사이드바, 대화상자, 전환 줄. */
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { WorldAboveProps } from '../src/client/contract.ts'
import type { PlazaFrame } from '../src/client/engine/engine.ts'
import { ko as base, type WorldKey } from '../src/client/locales.ts'
import { WORLD_PANEL_ID } from '../src/client/panels.ts'
import { DEFAULT_WORLD_STATE } from '../src/client/state.ts'
import { EMPTY_TOWN } from '../src/client/town.ts'
import { Coach } from '../src/client/tutorial/Coach.tsx'
import type {
  CoachProps, ExamplePaneProps, LessonHeadProps, LessonStartProps, TutorialDialogKind, TutorialDialogProps, TutorialGuideProps,
} from '../src/client/tutorial/contract.ts'
import { ExamplePane } from '../src/client/tutorial/ExamplePane.tsx'
import { LessonHead, LessonStart } from '../src/client/tutorial/LessonHead.tsx'
import { TUTORIAL_DICTS, type TutorialKey } from '../src/client/tutorial/locales/index.ts'
import { DEFAULT_TUTORIAL_STATE, type TutorialState } from '../src/client/tutorial/state.ts'
import { INITIAL_LIVE, type TutorialLive } from '../src/client/tutorial/talk.ts'
import { TutorialDialog } from '../src/client/tutorial/TutorialDialog.tsx'
import type { PlazaQuest } from '../src/client/tutorial/quest.ts'
import { QuestHud, QuestMe, QuestPin, QuestRoute, type QuestEngine } from '../src/client/tutorial/TownGuide.tsx'
import { TutorialGuide } from '../src/client/tutorial/TutorialGuide.tsx'
import { WorldAbove } from '../src/client/WorldAbove.tsx'

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

const ko: Record<string, string> = { ...base, ...TUTORIAL_DICTS.ko }
const t = (key: WorldKey | TutorialKey, params: Record<string, string | number> = {}): string =>
  (ko[key] ?? key).replace(/\{(\w+)\}/g, (_, name: string) => String(params[name] ?? ''))
const hook = <T,>(value: T) => <R,>(select: (value: T) => R): R => select(value)
const label = (key: string): string => ko[key] ?? key
/** 시험에 필요한 칸만 채운 props. 나머지 칸은 그 장면에서 쓰이지 않는다. */
// oxlint-disable-next-line typescript/no-unnecessary-type-parameters -- 부르는 쪽이 어느 컴포넌트의 props인지 적는다.
function partial<P>(value: object): P {
  return value as P
}
const SESSION = 'session-tutorial'
const active: TutorialState = { ...DEFAULT_TUTORIAL_STATE, status: 'active', sessionId: SESSION }

const ACTIONS = [
  'start', 'pause', 'skip', 'reset', 'setMode', 'goToSite', 'enterStudio', 'foldTalk', 'openDialog', 'jump', 'openChapter', 'focusInput',
  'setAskPhase', 'saveDraft', 'noteSubmitted', 'openApp', 'openInBrowser', 'confirmStep', 'exhibit', 'clearTrouble', 'nextChapter',
  'openGallery', 'closeDialog',
] as const
const actions = () => Object.fromEntries(ACTIONS.map(name => [name, vi.fn()])) as Record<typeof ACTIONS[number], ReturnType<typeof vi.fn>>

/** 안내 카드를 가짜 입력창 상태로 그린다. 돌려준 `set`으로 입력창·튜토리얼 상태를 바꿔 다시 그린다. */
interface CoachStart {
  state?: Partial<TutorialState>
  live?: Partial<TutorialLive>
  draft?: string
  phase?: string
  caret?: number
}

function coach(start: CoachStart = {}) {
  const fn = actions()
  const input = {
    captureInsertion: vi.fn(() => ({ start: now.caret, end: now.caret, draftRev: 1 })),
    insertText: vi.fn(() => true), setDraft: vi.fn(), submit: vi.fn(),
  }
  let now = {
    state: { ...active, ...start.state }, live: { ...INITIAL_LIVE, ...start.live },
    draft: start.draft ?? '', phase: start.phase ?? 'plain', caret: start.caret ?? 0,
  }
  const element = () => <Coach {...partial<CoachProps>({
    sessionId: SESSION, t, useTutorial: hook(now.state), useLive: hook(now.live), useInput: hook({ draft: now.draft, phase: now.phase }),
    inputActions: input, ...fn,
  })} />
  const view = render(element())
  const set = (next: Partial<typeof now>): void => { now = { ...now, ...next }; view.rerender(element()) }
  return { fn, input, set, view }
}
const button = (name: string): HTMLElement => screen.getByRole('button', { name })

describe('Coach', () => {
  it('draws nothing outside the tutorial chat', () => {
    const other = render(<Coach {...partial<CoachProps>({ sessionId: 'other', t, useTutorial: hook(active) })} />)
    expect(other.container.innerHTML).toBe('')
    other.unmount()
    const paused = render(<Coach {...partial<CoachProps>({ sessionId: SESSION, t, useTutorial: hook({ ...active, status: 'paused' }) })} />)
    expect(paused.container.innerHTML).toBe('')
  })

  it('leads the first prompt through goal, features, and review without forcing a sentence', () => {
    const { fn, input, set } = coach()
    expect(screen.getByRole('heading').textContent).toBe(ko['tutorial.ask.0.title'])
    // 빈 입력창에서는 넘어가지 않고 한 줄 알려 준다.
    fireEvent.click(button(ko['tutorial.ask.next.1'] ?? ''))
    expect(fn.setAskPhase).not.toHaveBeenCalled()
    expect(screen.getByRole('alert').textContent).toBe(ko['tutorial.ask.empty'])
    // 예시는 넣기만 하고 보내지 않는다.
    fireEvent.click(button(ko['tutorial.ask.insertLabel'] ?? ''))
    expect(input.insertText).toHaveBeenCalledWith(ko['tutorial.ask.sample'], { start: 0, end: 0, draftRev: 1 })
    expect(input.submit).not.toHaveBeenCalled()
    const goal = '수초의 기포를 세는 앱을 만들어 줘.'
    set({ draft: goal })
    fireEvent.click(button(ko['tutorial.ask.next.1'] ?? ''))
    expect(fn.setAskPhase).toHaveBeenLastCalledWith(1)
    // 쓴 문장은 그대로 두고 다음 줄에 커서를 둔다.
    expect(input.insertText).toHaveBeenLastCalledWith('\n', { start: goal.length, end: goal.length, draftRev: 1 })

    set({ state: { ...active, askPhase: 1 }, draft: `${goal}\n` })
    expect(screen.getByRole('heading').textContent).toBe(ko['tutorial.ask.1.title'])
    fireEvent.click(button(ko['tutorial.chip.timer.label'] ?? ''))
    const next = goal.length + 1
    expect(input.insertText).toHaveBeenLastCalledWith(ko['tutorial.chip.timer.text'], { start: next, end: next, draftRev: 1 })
    const timed = `${goal}\n60초 동안 셀 거야.`
    set({ draft: timed })
    expect((button(ko['tutorial.chip.timer.label'] ?? '') as HTMLButtonElement).disabled).toBe(true)
    fireEvent.click(button(ko['tutorial.chip.plus.label'] ?? ''))
    const plus = `\n${ko['tutorial.chip.plus.text']}`
    expect(input.insertText).toHaveBeenLastCalledWith(plus, { start: timed.length, end: timed.length, draftRev: 1 })
    fireEvent.click(button(ko['tutorial.ask.back'] ?? ''))
    expect(fn.setAskPhase).toHaveBeenLastCalledWith(0)
    fireEvent.click(button(ko['tutorial.ask.next.2'] ?? ''))
    expect(fn.setAskPhase).toHaveBeenLastCalledWith(2)

    // 못 찾은 항목은 알려 주기만 하고, 보내기는 막지 않는다.
    set({ state: { ...active, askPhase: 2 } })
    expect(screen.getByText(ko['tutorial.ask.unsure.count'] ?? '')).toBeTruthy()
    fireEvent.click(button(ko['tutorial.write.send'] ?? ''))
    expect(input.submit).toHaveBeenCalledTimes(1)
    set({ draft: '기포 세는 앱. 1분 타이머. 버튼을 누르면 하나씩 늘어나게.' })
    expect(screen.getByText(ko['tutorial.ask.ready'] ?? '')).toBeTruthy()
    fireEvent.click(button(ko['tutorial.ask.back'] ?? ''))
    expect(fn.setAskPhase).toHaveBeenLastCalledWith(1)
  })

  it('turns Enter into the next phase during the first two phases and leaves IME and shifted Enter alone', () => {
    const { fn, set } = coach({ draft: '기포를 세는 앱' })
    const editor = document.createElement('div')
    editor.setAttribute('data-composer-input', '')
    document.body.append(editor)
    const press = (init: KeyboardEventInit): boolean =>
      !editor.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init }))
    expect(press({ key: 'Enter', isComposing: true })).toBe(false)
    expect(press({ key: 'Enter', shiftKey: true })).toBe(false)
    expect(press({ key: 'a' })).toBe(false)
    expect(fn.setAskPhase).not.toHaveBeenCalled()
    expect(press({ key: 'Enter' })).toBe(true)
    expect(fn.setAskPhase).toHaveBeenLastCalledWith(1)
    // 입력창 밖의 Enter와, 고르기 목록이 열린 동안의 Enter는 건드리지 않는다.
    expect(!document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))).toBe(false)
    const menu = document.createElement('div')
    menu.setAttribute('data-composer-overlay', '')
    menu.innerHTML = '<ul role="listbox"></ul>'
    document.body.append(menu)
    expect(press({ key: 'Enter' })).toBe(false)
    menu.remove()
    // 보내기 전 확인 단계에서는 Enter가 제품의 보내기 그대로다.
    set({ state: { ...active, askPhase: 2 } })
    expect(press({ key: 'Enter' })).toBe(false)
    editor.remove()
  })

  it('keeps the draft and caret in the tutorial store and notices an accepted send', () => {
    vi.useFakeTimers()
    const { fn, set } = coach({ caret: 4 })
    set({ draft: '기포 앱', caret: 4 })
    expect(fn.saveDraft).toHaveBeenLastCalledWith('ask', '기포 앱', [4, 4])
    // 커서만 옮겨도 조금 뒤에 남긴다.
    const editor = document.createElement('div')
    editor.setAttribute('data-composer-input', '')
    editor.tabIndex = 0
    document.body.append(editor)
    editor.focus()
    set({ state: { ...active, drafts: { ask: '기포 앱' } }, caret: 2 })
    act(() => { document.dispatchEvent(new Event('selectionchange')); vi.advanceTimersByTime(400) })
    expect(fn.saveDraft).toHaveBeenLastCalledWith('ask', '기포 앱', [2, 2])
    editor.remove()
    // 보내는 중에는 남기지 않고, 입력창이 비면 Host가 받은 것으로 알린다.
    fn.saveDraft.mockClear()
    set({ phase: 'sending' })
    set({ draft: '', phase: 'sending' })
    expect(fn.saveDraft).not.toHaveBeenCalled()
    set({ phase: 'plain' })
    expect(fn.noteSubmitted).toHaveBeenCalledWith('ask', '기포 앱')
    // 기다리는 동안 비워진 입력창이 남겨 둔 문장을 지우지 않는다.
    set({ state: { ...active, drafts: { ask: '기포 앱' }, pending: { step: 'ask', sessionId: SESSION, text: '기포 앱', since: 1 } } })
    expect(fn.saveDraft).not.toHaveBeenCalled()
    expect(screen.getByRole('heading').textContent).toBe(ko['tutorial.run.title'])
  })

  it('does not report a send the Host refused, and saves an emptied draft', () => {
    const { fn, set } = coach({ draft: '기포 앱', state: { drafts: { ask: '기포 앱' } } })
    set({ phase: 'sending' })
    set({ phase: 'plain' })
    expect(fn.noteSubmitted).not.toHaveBeenCalled()
    set({ draft: '기포 앱을 고쳐 씀' })
    set({ draft: '' })
    expect(fn.noteSubmitted).not.toHaveBeenCalled()
    expect(fn.saveDraft).toHaveBeenLastCalledWith('ask', '', [0, 0])
  })

  it('restores a saved sentence and its caret into an empty composer', () => {
    const { input } = coach({ state: { drafts: { ask: '기포를 세는 앱을 만들어 줘.' }, carets: { ask: [3, 6] } }, caret: 16 })
    expect(input.setDraft).toHaveBeenCalledWith('기포를 세는 앱을 만들어 줘.')
    expect(input.insertText).toHaveBeenCalledWith('', { start: 6, end: 6, draftRev: 1 })
    cleanup()
    // 입력창이 이미 같은 글과 같은 커서를 쥐고 있으면(마을에 다녀온 직후) 건드리지 않는다.
    const same = coach({ state: { drafts: { ask: '기포' }, carets: { ask: [1, 1] } }, draft: '기포', caret: 1 })
    expect(same.input.setDraft).not.toHaveBeenCalled()
    expect(same.input.insertText).not.toHaveBeenCalled()
    cleanup()
    const typed = coach({ state: { drafts: { ask: '기포' }, carets: { ask: [1, 1] } }, draft: '다른 글' })
    expect(typed.input.insertText).not.toHaveBeenCalled()
  })

  it('offers the right action for writing, trouble, opening, trying, confirming, exhibiting, and the end', () => {
    const { fn, input, set } = coach({ state: { step: 3 } })
    fireEvent.click(button(ko['tutorial.write.send'] ?? ''))
    expect(screen.getByRole('alert').textContent).toBe(ko['tutorial.write.empty'])
    fireEvent.click(button(ko['tutorial.write.example'] ?? ''))
    expect(input.insertText).toHaveBeenLastCalledWith(ko['tutorial.step.edit.sample'], expect.anything())
    set({ draft: '버튼을 더 크게 해 줘.' })
    fireEvent.click(button(ko['tutorial.write.send'] ?? ''))
    expect(input.submit).toHaveBeenCalledTimes(1)
    fireEvent.click(button(ko['tutorial.help.prev'] ?? ''))
    expect(fn.jump).toHaveBeenLastCalledWith(2)

    set({ draft: '', state: { ...active, step: 3, trouble: 'failed', drafts: { edit: '버튼을 더 크게 해 줘.' } } })
    expect(screen.getByRole('heading').textContent).toBe(ko['tutorial.trouble.failed.title'])
    fireEvent.click(button(ko['tutorial.trouble.retry'] ?? ''))
    expect(input.setDraft).toHaveBeenLastCalledWith('버튼을 더 크게 해 줘.')
    expect(fn.clearTrouble).toHaveBeenCalledTimes(1)
    set({ state: { ...active, trouble: 'nofile', drafts: { ask: '기포' } } })
    expect(screen.queryByRole('button', { name: label('tutorial.trouble.retry') })).toBeNull()

    set({ state: { ...active, step: 1 } })
    fireEvent.click(button(ko['tutorial.open.cta'] ?? ''))
    expect(fn.openApp).toHaveBeenCalledTimes(1)

    set({ state: { ...active, step: 2 } })
    expect((button(ko['tutorial.step.count.confirm'] ?? '') as HTMLButtonElement).disabled).toBe(true)
    expect(screen.getByText(ko['tutorial.try.first'] ?? '')).toBeTruthy()
    set({ state: { ...active, step: 2, opened: true }, live: { ...INITIAL_LIVE, interactive: false } })
    fireEvent.click(button(ko['tutorial.open.browser'] ?? ''))
    expect(fn.openInBrowser).toHaveBeenCalledTimes(1)
    fireEvent.click(button(ko['tutorial.open.again'] ?? ''))
    expect(fn.openApp).toHaveBeenCalledTimes(2)
    fireEvent.click(button(ko['tutorial.step.count.confirm'] ?? ''))
    expect(fn.confirmStep).toHaveBeenCalledTimes(1)
    fireEvent.click(button(ko['tutorial.confirm.ask'] ?? ''))
    expect(input.setDraft).toHaveBeenLastCalledWith(ko['tutorial.step.count.ask'])

    set({ state: { ...active, step: 4, opened: true }, live: INITIAL_LIVE })
    fireEvent.click(button(ko['tutorial.exhibit.cta'] ?? ''))
    expect(fn.exhibit).toHaveBeenCalledTimes(1)

    set({ state: { ...active, step: 9 } })
    fireEvent.click(button(ko['tutorial.step.github.confirm'] ?? ''))
    expect(fn.confirmStep).toHaveBeenCalledTimes(2)
    fireEvent.click(button(ko['tutorial.confirm.ask'] ?? ''))
    expect(input.setDraft).toHaveBeenLastCalledWith(ko['tutorial.step.github.ask'])

    set({ state: { ...active, step: 4, chapterEnd: true } })
    fireEvent.click(button(ko['tutorial.cta.result'] ?? ''))
    expect(fn.openDialog).toHaveBeenLastCalledWith('end')
    fireEvent.click(button(ko['tutorial.help.prev'] ?? ''))
    expect(fn.jump).toHaveBeenLastCalledWith(4)
    fireEvent.click(button(ko['tutorial.help.hint'] ?? ''))
    fireEvent.click(button(ko['tutorial.help.check'] ?? ''))
    expect(fn.openDialog.mock.calls.slice(-2)).toEqual([['hint'], ['check']])
    fireEvent.click(button(ko['tutorial.help.town'] ?? ''))
    expect(fn.setMode).toHaveBeenCalledWith('town')
  })

  it('falls back to replacing the draft when the editor refuses an insertion', () => {
    const { input, set } = coach({ state: { askPhase: 1 }, draft: '기포 앱' })
    input.insertText.mockReturnValue(false)
    fireEvent.click(button(ko['tutorial.chip.timer.label'] ?? ''))
    expect(input.setDraft).toHaveBeenLastCalledWith(`기포 앱\n${ko['tutorial.chip.timer.text']}`)
    set({ draft: `기포 앱\n${ko['tutorial.chip.plus.text']}` })
    input.setDraft.mockClear()
    // 이미 들어 있는 예시 문장은 다시 넣지 않는다.
    set({ state: { ...active, step: 3 }, draft: ko['tutorial.step.edit.sample'] ?? '' })
    fireEvent.click(button(ko['tutorial.write.example'] ?? ''))
    expect(input.setDraft).not.toHaveBeenCalled()
  })
})

describe('ExamplePane', () => {
  const pane = (state: Partial<TutorialState>, draft: string) => render(<ExamplePane {...partial<ExamplePaneProps>({
    t, useInput: hook({ draft }), useTutorial: hook({ ...active, ...state }),
  })} />)
  const met = (): string[] => [...document.querySelectorAll('[data-part]')].map(row =>
    `${row.getAttribute('data-part')}:${row.hasAttribute('data-met') ? 'met' : row.hasAttribute('data-expected') ? 'next' : 'later'}`)

  it('checks the parts found in the prompt and marks the ones to write next', () => {
    pane({}, '')
    expect(met()).toEqual(['topic:next', 'timer:later', 'count:later'])
    cleanup()
    pane({ askPhase: 1 }, '기포를 세는 앱을 만들어 줘.')
    expect(met()).toEqual(['topic:met', 'timer:next', 'count:next'])
    cleanup()
    // 보낸 뒤 입력창이 비면 보낸 글로, 걸음을 끝냈으면 모두 담긴 것으로 본다.
    pane({ pending: { step: 'ask', sessionId: SESSION, text: '기포 앱. 1분 타이머.', since: 1 } }, '')
    expect(met()).toEqual(['topic:met', 'timer:met', 'count:later'])
    cleanup()
    pane({ drafts: { ask: '기포 앱' } }, '')
    expect(met()[0]).toBe('topic:met')
    cleanup()
    pane({ done: { ask: 1 } }, '')
    expect(met()).toEqual(['topic:met', 'timer:met', 'count:met'])
  })
})

describe('LessonHead and LessonStart', () => {
  it('shows the chapter steps, marks done and current, and jumps', () => {
    const jump = vi.fn()
    const head = (state: Partial<TutorialState>, sessionId = SESSION) => render(<LessonHead {...partial<LessonHeadProps>({
      sessionId, t, useTutorial: hook({ ...active, ...state }), jump,
    })} />)
    expect(head({}, 'other').container.innerHTML).toBe('')
    cleanup()
    head({ step: 2, done: { ask: 1, open: 2 } })
    const steps = screen.getAllByRole('button')
    expect(steps.map(step => step.getAttribute('aria-current'))).toEqual([null, null, 'step', null, null])
    expect(steps[0]?.getAttribute('aria-label')).toBe(t('tutorial.head.done', { short: ko['tutorial.step.ask.short'] ?? '' }))
    expect(screen.getByText(t('tutorial.head.position', { chapter: 1, order: 3, count: 5 }))).toBeTruthy()
    fireEvent.click(steps[3] as HTMLElement)
    expect(jump).toHaveBeenCalledWith(3)
    cleanup()
    head({ step: 4, chapterEnd: true })
    expect(screen.getAllByRole('button').some(step => step.hasAttribute('aria-current'))).toBe(false)
  })

  it('shows the place art only before the first message of the tutorial chat', () => {
    const start = (state: Partial<TutorialState>, blank: boolean, sessionId = SESSION) =>
      render(<LessonStart {...partial<LessonStartProps>({
        sessionId, t, useTutorial: hook({ ...active, ...state }), useSession: hook({ blank }),
      })} />)
    expect(start({}, true).getByRole('img').getAttribute('aria-label')).toBe(t('tutorial.start.art', { place: ko['place.bench'] ?? '' }))
    cleanup()
    expect(start({ step: 5 }, true).getByText(ko['greenhouse.name'] ?? '')).toBeTruthy()
    cleanup()
    expect(start({}, false).container.innerHTML).toBe('')
    cleanup()
    expect(start({}, true, 'other').container.innerHTML).toBe('')
  })
})

describe('TutorialGuide', () => {
  const guide = (state: Partial<TutorialState>) => {
    const fn = actions()
    render(<TutorialGuide {...partial<TutorialGuideProps>({ t, useTutorial: hook({ ...active, ...state }), ...fn })} />)
    return fn
  }
  it('offers to start, continue, or review while the tutorial is not running', () => {
    fireEvent.click(guide({ status: 'new' }).start.mock.calls.length === 0 ? button(ko['tutorial.guide.start'] ?? '') : document.body)
    cleanup()
    const paused = guide({ status: 'paused' })
    fireEvent.click(button(ko['tutorial.guide.continue'] ?? ''))
    expect(paused.start).toHaveBeenCalledTimes(1)
    cleanup()
    const finished = guide({ status: 'finished' })
    fireEvent.click(button(ko['tutorial.guide.review'] ?? ''))
    expect(finished.openDialog).toHaveBeenCalledWith('journey')
  })

  it('lists six chapters with the current step and the cleared ones', () => {
    const fn = guide({ step: 6, done: { ask: 1, open: 1, count: 1, edit: 1, exhibit: 1, feature: 1 } })
    const rows = [...document.querySelectorAll('li button')]
    expect(rows).toHaveLength(6)
    expect(rows.map(row => `${row.hasAttribute('data-done')}:${row.getAttribute('aria-current')}`).slice(0, 3))
      .toEqual(['true:null', 'false:step', 'false:null'])
    expect(rows[1]?.textContent).toContain(t('tutorial.guide.step', { order: 2, count: 3, short: ko['tutorial.step.bug.short'] ?? '' }))
    fireEvent.click(rows[4] as HTMLElement)
    expect(fn.openChapter).toHaveBeenCalledWith(4)
    fireEvent.click(screen.getByRole('button', { name: new RegExp(ko['tutorial.guide.title'] ?? '') }))
    expect(fn.openDialog).toHaveBeenCalledWith('journey')
    cleanup()
    guide({ step: 4, chapterEnd: true })
    expect(document.querySelector('li button[aria-current]')?.textContent).toContain(ko['tutorial.info.review'])
  })
})

describe('TutorialDialog', () => {
  const dialog = (kind: TutorialDialogKind | null, state: Partial<TutorialState> = {}) => {
    const fn = actions()
    const props = { t, useTutorialDialog: hook(kind), useTutorial: hook({ ...active, ...state }), ...fn }
    render(<TutorialDialog {...partial<TutorialDialogProps>(props)} />)
    return fn
  }
  it('is closed by default and lists the whole journey with pause, skip, and reset', () => {
    dialog(null)
    expect(document.querySelector('[data-tutorial-dialog]')).toBeNull()
    cleanup()
    const fn = dialog('journey', { step: 2, done: { ask: 1, open: 2 } })
    expect(screen.getByRole('heading', { level: 2 }).textContent).toBe(t('tutorial.journey.title', { done: 2, total: 28 }))
    expect(document.querySelectorAll('[data-tutorial-dialog] ~ div section')).toHaveLength(6)
    fireEvent.click(button(ko['tutorial.journey.pause'] ?? ''))
    fireEvent.click(button(ko['tutorial.journey.skip'] ?? ''))
    fireEvent.click(button(ko['tutorial.journey.reset'] ?? ''))
    expect([fn.pause.mock.calls.length, fn.skip.mock.calls.length, fn.openDialog.mock.calls.at(-1)?.[0]]).toEqual([1, 1, 'reset'])
    fireEvent.click(screen.getByText(ko['tutorial.step.edit.title'] ?? ''))
    expect(fn.jump).toHaveBeenCalledWith(3)
    expect(fn.start).not.toHaveBeenCalled()
    cleanup()
    // 멈춘 동안 걸음을 고르면 이어서 시작한다.
    const paused = dialog('journey', { status: 'paused' })
    fireEvent.click(screen.getByText(ko['tutorial.step.open.title'] ?? ''))
    expect([paused.start.mock.calls.length, paused.jump.mock.calls[0]?.[0]]).toEqual([1, 1])
    fireEvent.click(button(ko['tutorial.guide.continue'] ?? ''))
    expect(paused.start).toHaveBeenCalledTimes(2)
    cleanup()
    dialog('journey', { status: 'finished' })
    expect(screen.getByText(ko['tutorial.finished.text'] ?? '')).toBeTruthy()
  })

  it('shows the hint with a sample, the finish criterion, and the reset confirmation', () => {
    const hint = dialog('hint', { step: 3, mode: 'studio' })
    expect(screen.getByText(ko['tutorial.step.edit.hint'] ?? '')).toBeTruthy()
    expect(screen.getByText(ko['tutorial.step.edit.sample'] ?? '')).toBeTruthy()
    fireEvent.click(button(ko['tutorial.dialog.back'] ?? ''))
    expect([hint.closeDialog.mock.calls.length, hint.enterStudio.mock.calls.length]).toEqual([1, 1])
    cleanup()
    dialog('check', { step: 1 })
    expect(screen.getByText(ko['tutorial.step.open.check'] ?? '')).toBeTruthy()
    expect(screen.queryByText(ko['tutorial.step.open.hint'] ?? '')).toBeNull()
    expect(button(ko['tutorial.dialog.open'] ?? '')).toBeTruthy()
    cleanup()
    dialog('hint', { step: 1 })
    expect(screen.queryByText(ko['tutorial.hint.sample'] ?? '')).toBeNull()
    cleanup()
    const reset = dialog('reset')
    fireEvent.click(button(ko['tutorial.reset.cancel'] ?? ''))
    fireEvent.click(button(ko['tutorial.reset.confirm'] ?? ''))
    expect([reset.closeDialog.mock.calls.length, reset.reset.mock.calls.length]).toEqual([1, 1])
  })

  it('looks back on a chapter: what was done, what was learned, and why the next feature is needed', () => {
    const end = dialog('end', { step: 4, chapterEnd: true, done: { ask: 1, open: 1, count: 1, edit: 1, exhibit: 1 } })
    expect(screen.getByRole('heading', { level: 2 }).textContent)
      .toBe(t('tutorial.end.title', { product: label('tutorial.chapter.first.product') }))
    for (const key of ['summary', 'skill', 'bridge']) expect(screen.getByText(ko[`tutorial.chapter.first.${key}`] ?? '')).toBeTruthy()
    fireEvent.click(button(t('tutorial.end.advance', { place: ko['greenhouse.name'] ?? '', n: 2 })))
    fireEvent.click(button(ko['tutorial.end.gallery'] ?? ''))
    expect([end.nextChapter.mock.calls.length, end.openGallery.mock.calls.length]).toEqual([1, 1])
    cleanup()
    dialog('end', { step: 27, chapterEnd: true })
    expect(button(ko['tutorial.end.finish'] ?? '')).toBeTruthy()
    cleanup()
    dialog('end', { step: 27, status: 'finished' })
    expect(screen.getByRole('heading', { level: 2 }).textContent).toBe(ko['tutorial.finished.title'])
    expect(screen.queryByRole('button', { name: label('tutorial.end.finish') })).toBeNull()
  })
})

describe('WorldAbove with the tutorial', () => {
  it('switches the bar to two modes and draws the village guide with its actions', () => {
    vi.stubGlobal('ResizeObserver', class {
      observe(): void {}
      disconnect(): void {}
    })
    const fn = actions()
    const above = (panel: string | null, state: Partial<TutorialState>, live: Partial<TutorialLive> = {}) =>
      <WorldAbove {...partial<WorldAboveProps>({
        t, usePanelInfo: hook({ activePanelId: panel }), useWorld: hook({ ...DEFAULT_WORLD_STATE, view: 'world' }), useBuildings: hook([]),
        useTown: hook(EMPTY_TOWN), useSpeech: hook(null), useNotice: hook(null), useAccountName: hook(null), useChatOpen: hook(false),
        useTutorial: hook({ ...active, ...state }), useLive: hook({ ...INITIAL_LIVE, ...live }), tutorial: fn, walk: vi.fn(),
        link: { engine: null, whenReady: vi.fn(), attach: () => () => {} },
        openPlaces: vi.fn(), openLibrary: vi.fn(), openHelp: vi.fn(), confirm: () => false,
      })} />
    Object.defineProperty(HTMLElement.prototype, 'clientHeight', { configurable: true, get: () => 700 })
    const view = render(above(WORLD_PANEL_ID, {}))
    const modes = screen.getByRole('group', { name: label('tutorial.modes') })
    expect([...modes.querySelectorAll('button')].map(mode => `${mode.textContent}:${mode.getAttribute('aria-pressed')}`))
      .toEqual([`${ko['tutorial.mode.town']}:true`, `${ko['tutorial.mode.studio']}:false`])
    fireEvent.click(button(ko['tutorial.mode.studio'] ?? ''))
    fireEvent.click(button(ko['tutorial.mode.town'] ?? ''))
    expect(fn.setMode.mock.calls).toEqual([['studio'], ['town']])
    fireEvent.click(button(t('tutorial.journey.label', { total: 28 })))
    expect(fn.openDialog).toHaveBeenLastCalledWith('journey')
    // 목적지 간판과 모모의 안내창, 현재 위치 표시.
    expect(document.querySelector('[data-quest-target="go"]')?.textContent).toContain(ko['place.bench'])
    expect(document.querySelector('[data-world-hero]')?.textContent).toBe(ko['tutorial.me'])
    fireEvent.click(button(t('tutorial.cta.go', { place: ko['place.bench'] ?? '' })))
    expect(fn.goToSite).toHaveBeenCalledTimes(1)
    fireEvent.click(screen.getByTitle(ko['tutorial.info.open'] ?? ''))
    expect(fn.openDialog).toHaveBeenCalledTimes(2)
    fireEvent.click(button(ko['tutorial.talk.fold'] ?? ''))
    expect(fn.foldTalk).toHaveBeenLastCalledWith(true)

    view.rerender(above(WORLD_PANEL_ID, { talkFolded: true }, { atDoor: true }))
    expect(document.querySelector('[data-quest-target="arrived"]')).toBeTruthy()
    fireEvent.click(button(ko['tutorial.talk.unfold'] ?? ''))
    expect(fn.foldTalk).toHaveBeenLastCalledWith(false)
    view.rerender(above(WORLD_PANEL_ID, {}, { atDoor: true }))
    fireEvent.click(button(ko['tutorial.cta.firstPrompt'] ?? ''))
    expect(fn.enterStudio).toHaveBeenCalledTimes(1)
    view.rerender(above(WORLD_PANEL_ID, {}, { moving: true }))
    expect((button(ko['tutorial.cta.moving'] ?? '') as HTMLButtonElement).disabled).toBe(true)
    view.rerender(above(WORLD_PANEL_ID, { step: 4, chapterEnd: true }))
    fireEvent.click(button(ko['tutorial.cta.result'] ?? ''))
    expect(fn.openDialog).toHaveBeenLastCalledWith('end')

    // 나란히 실습에서는 광장을 그리지 않는다.
    view.rerender(above(null, {}))
    expect(document.querySelector('[data-world-field]')).toBeNull()
    expect(button(ko['tutorial.mode.studio'] ?? '').getAttribute('aria-pressed')).toBe('true')

    // 시작 전에는 모모가 권하고, 나중에 하겠다고 하면 건너뛴다.
    view.rerender(above(WORLD_PANEL_ID, { status: 'new' }))
    expect(screen.queryByRole('group', { name: label('tutorial.modes') })).toBeNull()
    fireEvent.click(button(ko['tutorial.welcome.start'] ?? ''))
    fireEvent.click(button(ko['tutorial.welcome.later'] ?? ''))
    expect([fn.start.mock.calls.length, fn.skip.mock.calls.length]).toEqual([1, 1])
    Reflect.deleteProperty(HTMLElement.prototype, 'clientHeight')
  })
})

describe('TownGuide', () => {
  /** 프레임을 손으로 흘려보내는 가짜 엔진 고리. */
  function fakeEngine(path: readonly (readonly [number, number])[] | null) {
    const listeners = new Set<(frame: PlazaFrame) => void>()
    const engine: QuestEngine = {
      subscribe: (listener) => { listeners.add(listener); return () => { listeners.delete(listener) } },
      refresh: vi.fn(),
      pathTo: vi.fn(() => path),
    }
    const frame = (x: number, y: number, more: Partial<PlazaFrame> = {}): void => {
      act(() => {
        const now = { hero: { x, y }, camX: 0, camY: 0, scale: 1, width: 1440, height: 720, walking: false, ...more }
        for (const listener of listeners) listener(now)
      })
    }
    return { engine, frame, count: () => listeners.size }
  }
  const target = { id: 'bench', spot: { x: 904, y: 242 }, badge: { x: 904, y: 159 }, door: [904, 165, 194, 114] as const }

  it('redraws the golden path from the current cell and clears it at the door', () => {
    const { engine, frame, count } = fakeEngine([[760, 400], [760, 300], [904, 300], [904, 242]])
    const view = render(<svg><QuestRoute target={target} arrived={false} engine={engine} /></svg>)
    const paths = (): number => document.querySelectorAll('[data-quest-route] path').length
    expect(engine.refresh).toHaveBeenCalledTimes(1)
    expect(paths()).toBe(0)
    frame(726, 428)
    expect(paths()).toBeGreaterThan(3)
    expect(document.querySelectorAll('[data-walk="bench"]')).toHaveLength(2)
    // 같은 칸 안에서는 다시 잇지 않고, 칸이 바뀌면 지금 자리에서 다시 잇는다.
    frame(730, 430)
    expect(engine.pathTo).toHaveBeenCalledTimes(1)
    frame(780, 380)
    expect(engine.pathTo).toHaveBeenCalledTimes(2)
    frame(900, 250)
    expect(paths()).toBe(0)
    view.rerender(<svg><QuestRoute target={target} arrived engine={engine} /></svg>)
    expect(document.querySelectorAll('[data-walk="bench"]')).toHaveLength(0)
    view.unmount()
    expect(count()).toBe(0)
  })

  it('waits for the engine before caching a cell', () => {
    const { engine, frame } = fakeEngine(null)
    render(<svg><QuestRoute target={target} arrived={false} engine={engine} /></svg>)
    frame(726, 428)
    frame(726, 428)
    expect(engine.pathTo).toHaveBeenCalledTimes(2)
  })

  it('shows where I am and points to an off-screen destination', () => {
    const { engine, frame } = fakeEngine([])
    const onInfo = vi.fn()
    const onGo = vi.fn()
    const quest = (more: Partial<PlazaQuest> = {}): PlazaQuest => ({
      target, place: label('place.bench'), arrived: false,
      info: { icon: 'quill', chapter: '1장 · 첫 앱 만들기', step: '1/5걸음 · 부탁하기', goal: '목적지 · 작업 공방' },
      talk: { where: '', arrived: false, text: '', label: '', action: 'go', later: false, folded: false },
      ...more,
    })
    const hud = (value: PlazaQuest) =>
      <QuestHud quest={value} engine={engine} infoLabel="info" edgeLabel="edge" onInfo={onInfo} onGo={onGo} />
    const view = render(hud(quest()))
    fireEvent.click(screen.getByTitle('info'))
    expect(onInfo).toHaveBeenCalledTimes(1)
    frame(0, 0)
    expect(screen.queryByRole('button', { name: 'edge' })).toBeNull()
    // 지도를 왼쪽으로 밀어 간판이 화면 밖으로 나가면 가장자리 안내가 뜬다.
    frame(0, 0, { camX: -1200 })
    fireEvent.click(screen.getByRole('button', { name: 'edge' }))
    expect(onGo).toHaveBeenCalledTimes(1)
    expect(screen.getByRole('button', { name: 'edge' }).hasAttribute('data-left')).toBe(true)
    view.rerender(hud(quest({ arrived: true })))
    expect(screen.queryByRole('button', { name: 'edge' })).toBeNull()
    view.rerender(hud(quest({ target: null, info: null })))
    expect(screen.queryByTitle('info')).toBeNull()
    expect(render(<QuestMe label="나" />).container.textContent).toBe('나')
    expect(render(<QuestPin />).container.querySelector('svg')).toBeTruthy()
  })
})
