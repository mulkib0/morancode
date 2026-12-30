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
  CoachProps, TutorialDialogKind, TutorialDialogProps, TutorialGuideProps,
} from '../src/client/tutorial/contract.ts'
import { Book, observations } from '../src/client/tutorial/Book.tsx'
import { STEPS, stepIndexOf } from '../src/client/tutorial/course.ts'
import { InterviewLivePractice, type InterviewLivePracticeProps } from '../src/client/tutorial/InterviewLivePractice.tsx'
import { InterviewSimPractice, type InterviewSimPracticeProps } from '../src/client/tutorial/InterviewSimPractice.tsx'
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
  'start', 'pause', 'skip', 'reset', 'setMode', 'setTrack', 'goToSite', 'enterStudio', 'foldTalk', 'openDialog', 'jump',
  'openChapter', 'focusInput', 'practice', 'verifyLiveStep', 'showChat', 'retry', 'saveDraft', 'noteSubmitted', 'openApp',
  'openInBrowser', 'confirmStep', 'exhibit', 'clearTrouble', 'nextChapter', 'openGallery', 'closeDialog',
  'refreshPreview', 'refreshEnv', 'gitInspect', 'gitPrepare', 'gitCommit', 'gitCompare', 'vercelDeploy', 'vercelVerify',
  'supabaseProvision', 'supabaseAudit', 'sendCoachPrompt', 'recordPreviewEvent', 'updateLive',
  'completeIntroSkill', 'updateSimInterview', 'refreshInterview', 'toggleInterviewPlugin',
  'startLiveInterview', 'openLiveInterviewReview', 'approveLivePrd', 'finishLiveDesignOnly',
  'handoffLivePrdToCh6', 'sendApprovedPrdImplementation', 'dismissV2Notice',
] as const
const actions = () => Object.fromEntries(ACTIONS.map(name => [name, vi.fn()])) as Record<typeof ACTIONS[number], ReturnType<typeof vi.fn>>

const button = (name: string): HTMLElement => screen.getByRole('button', { name })

function coach(state: Partial<TutorialState> = {}, live: Partial<TutorialLive> = {}) {
  const fn = actions()
  const inputActions = { setDraft: vi.fn(), submit: vi.fn() }
  const element = (patch: Partial<TutorialState>) => <Coach {...partial<CoachProps>({
    sessionId: SESSION, t, useTutorial: hook({ ...active, ...state, ...patch }), useLive: hook({ ...INITIAL_LIVE, ...live }),
    useBlock: hook(undefined), useInput: hook({ draft: '', attachmentIds: [], phase: 'plain' }), inputActions, ...fn,
  })}>transcript</Coach>
  const view = render(element({}))
  return { fn, inputActions, update: (patch: Partial<TutorialState>) => { view.rerender(element(patch)) } }
}

describe('school guide studio', () => {
  it('leaves regular sessions and paused lessons alone', () => {
    const { update } = coach({ sessionId: 'other' })
    expect(screen.getByText('transcript')).toBeTruthy()
    expect(document.querySelector('[data-tutorial-step]')).toBeNull()
    update({ sessionId: SESSION, status: 'paused' })
    expect(document.querySelector('[data-tutorial-step]')).toBeNull()
  })

  it('renders every step, with the same insertion controls immediately before each composer', () => {
    const { update, fn, inputActions } = coach()
    for (const step of STEPS) {
      update({ step: step.index })
      expect(document.querySelector('[data-tutorial-coach] h2')?.textContent).toBe(t(`tutorial.step.${step.key}.title`))
      const words = document.querySelectorAll('[data-key]')
      if (step.kind !== 'write') { expect(words).toHaveLength(0); continue }
      const box = screen.getByRole('textbox', { name: t('tutorial.atlas.ask') })
      expect(words).toHaveLength((step.chips?.length ?? 0) + 1)
      expect(box.parentElement?.previousElementSibling).toBe(words[0]?.parentElement)
      const example = words[words.length - 1] as HTMLButtonElement
      fireEvent.click(example)
      const completed = fn.saveDraft.mock.calls.at(-1)?.[1] as string
      update({ step: step.index, drafts: { [step.key]: completed } })
      const calls = fn.saveDraft.mock.calls.length
      expect(example.getAttribute('aria-disabled')).toBe('true')
      fireEvent.click(example)
      expect(fn.saveDraft).toHaveBeenCalledTimes(calls)
      fireEvent.click(button(t('tutorial.write.send')))
      expect(inputActions.setDraft).toHaveBeenLastCalledWith(completed)
      update({ step: step.index, drafts: { [step.key]: '' } })
      expect(example.getAttribute('aria-disabled')).toBe('false')
    }
    expect(inputActions.submit).toHaveBeenCalledTimes(6)
  })

  it('preserves edits, keeps IME input local and leaves the next step locked until the file exists', () => {
    const { update, inputActions, fn } = coach({ drafts: { ask: '내 수업에서 쓸 카드' } })
    fireEvent.click(button('사진 넣기'))
    expect(fn.saveDraft.mock.calls.at(-1)?.[1]).toBe('내 수업에서 쓸 카드 생물 사진을 넣어 줘.')
    const box = screen.getByRole('textbox')
    fireEvent.change(box, { target: { value: '도감의 사진과 이름을 보여줘' } })
    update({ drafts: { ask: '도감의 사진과 이름을 보여줘' } })
    fireEvent.keyDown(box, { key: 'Enter', ctrlKey: true, isComposing: true })
    expect(inputActions.submit).not.toHaveBeenCalled()
    fireEvent.keyDown(box, { key: 'Enter', ctrlKey: true })
    expect(inputActions.submit).toHaveBeenCalledTimes(1)
    expect((button('다음 걸음') as HTMLButtonElement).disabled).toBe(true)
    update({ passed: { ask: true }, appPath: '/work/index.html' })
    fireEvent.click(button('AI가 만든 파일 열기'))
    expect(fn.openApp).toHaveBeenCalled()
    fireEvent.click(button('다음 걸음'))
    expect(fn.confirmStep).toHaveBeenCalled()
  })

  it('counts duplicate sightings separately and carries the original card through to the map', () => {
    const data = { ...active.atlas, photo: 'bird' as const, place: 2, memo: '검은 점' }
    const { rows, own } = observations(t, data)
    expect(own).toMatchObject({ name: '참새', place: 2, note: '검은 점', group: 0 })
    const bed = rows.filter(r => r.season === 0 && r.place === 0)
    expect(bed).toHaveLength(2)
    expect(new Set(bed.map(r => r.name)).size).toBe(1)
    expect(new Set(bed.map(r => r.group)).size).toBe(2)
    render(<Book t={t} data={data} full />)
    fireEvent.click(button('관찰 등록'))
    fireEvent.click(button('검토함에 제출'))
    expect(screen.getByText('승인하고 도감에 싣기')).toBeTruthy()
    fireEvent.click(button('승인하고 도감에 싣기'))
    expect(screen.getByText('관찰 8건')).toBeTruthy()
  })

  it('checks permissions, rejects an early publication, and requires both filters', () => {
    const { fn, update } = coach({ track: 'sim', step: stepIndexOf('permission') })
    fireEvent.click(button('누구나'))
    fireEvent.click(button('설정하고 다시 배포하기'))
    expect(fn.practice).not.toHaveBeenCalled()
    fireEvent.click(button('선생님만'))
    fireEvent.click(button('설정하고 다시 배포하기'))
    expect(fn.practice).toHaveBeenLastCalledWith({}, true)
    update({ step: stepIndexOf('approve') })
    fireEvent.click(button('연못 기록 승인'))
    expect(fn.practice).toHaveBeenCalledTimes(1)
    fireEvent.click(button('화단 기록 승인'))
    expect(fn.practice).toHaveBeenLastCalledWith({ approved: 1 }, true)
    update({ step: stepIndexOf('explore') })
    fireEvent.click(button('봄'))
    expect(fn.practice).toHaveBeenLastCalledWith({ zone: -1, season: 0 }, false)
    update({ step: stepIndexOf('explore'), atlas: { ...active.atlas, season: 0 } })
    fireEvent.click(screen.getByRole('button', { name: /^화단/ }))
    expect(fn.practice).toHaveBeenLastCalledWith({ zone: 0, season: 0 }, true)
  })

  it('switches between live and simulation tracks and renders RealAppFrame & permission deploy gate', () => {
    const { fn, update } = coach(
      { step: 1, appPath: '/work/school-bio-atlas/index.html', track: 'live' },
      {
        previewHtml: '<!doctype html><html><body>atlas</body></html>',
        previewChecks: [{ id: 'photo', ok: true, detail: 'photo' }],
        secretIssues: ['leak.js: sb_secret_'],
      },
    )
    expect(document.querySelector('[data-real-iframe]')).toBeTruthy()
    expect(screen.getByText(t('tutorial.live.check.photo'))).toBeTruthy()
    expect(screen.getByText(t('tutorial.trouble.secret.title'))).toBeTruthy()
    fireEvent.click(button(t('tutorial.live.trackSim')))
    expect(fn.setTrack).toHaveBeenLastCalledWith('sim')

    update({
      step: stepIndexOf('permission'),
      live: {
        ...active.live,
        classId: '11111111-1111-4111-8111-111111111111',
        supabaseDeployed: false,
      },
    })
    expect((button(t('tutorial.live.confirmSupabaseReady')) as HTMLButtonElement).disabled).toBe(true)
  })

  it('renders Ch5 simulated and live interview flows, memo guidance above input, and v2 completer notice', () => {
    const updateSimInterview = vi.fn()
    const practice = vi.fn()
    const view = render(
      <InterviewSimPractice
        {...partial<InterviewSimPracticeProps>({
          t,
          state: { ...active, track: 'sim', step: stepIndexOf('interview') },
          stepKey: 'interview',
          practice,
          updateSimInterview,
        })}
      />,
    )
    fireEvent.click(screen.getByRole('button', { name: new RegExp(t('tutorial.interview.visOptTeacherOnly')) }))
    expect(updateSimInterview).toHaveBeenLastCalledWith(
      expect.objectContaining({ visibilityAnswer: t('tutorial.interview.visOptTeacherOnly'), currentQuestion: 2 }),
    )

    view.rerender(
      <InterviewSimPractice
        {...partial<InterviewSimPracticeProps>({
          t,
          state: {
            ...active,
            track: 'sim',
            step: stepIndexOf('interview'),
            simInterview: { ...active.simInterview, currentQuestion: 2, visibilityAnswer: '교사 승인 전 비공개' },
          },
          stepKey: 'interview',
          practice,
          updateSimInterview,
        })}
      />,
    )
    fireEvent.click(screen.getByRole('button', { name: new RegExp(t('tutorial.interview.memoOptAction')) }))
    expect(updateSimInterview).toHaveBeenLastCalledWith(
      expect.objectContaining({ memoChoice: 'action', memoText: '무엇을 하고 있었나요?', currentQuestion: 3 }),
    )
    cleanup()

    const { fn, update } = coach({ v2CompleterNeedsCh5: true, v2MigratedNotice: true, step: stepIndexOf('introSkill') })
    expect(screen.getByText(t('tutorial.v2.completerNotice'))).toBeTruthy()
    fireEvent.click(button(t('dialog.close')))
    expect(fn.dismissV2Notice).toHaveBeenCalledTimes(1)
    update({ v2CompleterNeedsCh5: true, v2MigratedNotice: false, step: stepIndexOf('introSkill') })
    expect(screen.queryByText(t('tutorial.v2.completerNotice'))).toBeNull()
    cleanup()

    coach({ track: 'sim', step: stepIndexOf('second') })
    expect(screen.queryByTestId('sim-memo-guidance')).toBeNull()
    cleanup()
    coach({ track: 'sim', step: stepIndexOf('permission') })
    expect(screen.queryByTestId('sim-perm-guidance')).toBeNull()
    expect(screen.queryByText(t('tutorial.interview.approvedSummaryBadge', { v: 1 }))).toBeNull()
    cleanup()
    coach({
      track: 'sim',
      step: stepIndexOf('permission'),
      simInterview: { ...active.simInterview, approvedVersion: 1, memoText: '무엇을 하고 있었나요?' },
    })
    expect(screen.getByTestId('sim-perm-guidance').textContent).toBe('무엇을 하고 있었나요?')
    expect(screen.getByText(t('tutorial.interview.approvedSummaryBadge', { v: 1 }))).toBeTruthy()
    cleanup()

    const data = { ...active.atlas, photo: 'bird' as const, place: 0, memo: '' }
    render(<Book t={t} data={data} full memoGuidance="어떤 색과 무늬가 보이나요?" showDistinctCounts />)
    fireEvent.click(button('봄'))
    fireEvent.click(screen.getByRole('button', { name: /^화단/ }))
    expect(screen.getByText('관찰 2건 · 서로 다른 생물 이름 1개')).toBeTruthy()
    expect(screen.getByText(t('tutorial.interview.c8Caution'))).toBeTruthy()
    fireEvent.click(button('관찰 등록'))
    expect(screen.getByText('어떤 색과 무늬가 보이나요?')).toBeTruthy()
    cleanup()

    const liveFns = actions()
    render(
      <InterviewLivePractice
        {...partial<InterviewLivePracticeProps>({
          t,
          state: {
            ...active,
            track: 'live',
            step: stepIndexOf('approvePrd'),
            liveInterview: {
              ...active.liveInterview,
              pluginEnabled: true,
              prdExists: true,
              approvedVersion: 1,
              externalModified: true,
              memoGuidanceCopy: '무엇을 하고 있었나요?',
            },
          },
          live: { ...INITIAL_LIVE },
          stepKey: 'approvePrd',
          completeIntroSkill: liveFns.completeIntroSkill,
          toggleInterviewPlugin: liveFns.toggleInterviewPlugin,
          refreshInterview: liveFns.refreshInterview,
          startLiveInterview: liveFns.startLiveInterview,
          openLiveInterviewReview: liveFns.openLiveInterviewReview,
          approveLivePrd: liveFns.approveLivePrd,
          finishLiveDesignOnly: liveFns.finishLiveDesignOnly,
          handoffLivePrdToCh6: liveFns.handoffLivePrdToCh6,
          sendCoachPrompt: liveFns.sendCoachPrompt,
        })}
      />,
    )
    expect(screen.getByRole('alert').textContent).toBe(t('tutorial.interview.externalModifiedAlert'))
    fireEvent.click(button(t('tutorial.interview.approveLiveBtn', { v: 2 })))
    expect(liveFns.approveLivePrd).toHaveBeenCalledTimes(1)
    cleanup()

    // 기본 활성화된 @morancode/interview 상태에서는 enableInterview 단계 버튼이 비활성화되어 실수로 끌 수 없다.
    const toggleSpy = vi.fn()
    render(
      <InterviewLivePractice
        {...partial<InterviewLivePracticeProps>({
          t,
          state: {
            ...active,
            track: 'live',
            step: stepIndexOf('enableInterview'),
            liveInterview: {
              ...active.liveInterview,
              pluginEnabled: true,
            },
          },
          live: { ...INITIAL_LIVE },
          stepKey: 'enableInterview',
          completeIntroSkill: liveFns.completeIntroSkill,
          toggleInterviewPlugin: toggleSpy,
          refreshInterview: liveFns.refreshInterview,
          startLiveInterview: liveFns.startLiveInterview,
          openLiveInterviewReview: liveFns.openLiveInterviewReview,
          approveLivePrd: liveFns.approveLivePrd,
          finishLiveDesignOnly: liveFns.finishLiveDesignOnly,
          handoffLivePrdToCh6: liveFns.handoffLivePrdToCh6,
          sendCoachPrompt: liveFns.sendCoachPrompt,
        })}
      />,
    )
    const enabledBtn = button('켜짐') as HTMLButtonElement
    expect(enabledBtn.disabled).toBe(true)
    fireEvent.click(enabledBtn)
    expect(toggleSpy).not.toHaveBeenCalled()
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

  it('lists seven chapters with the current step and the cleared ones', () => {
    const fn = guide({ step: 6, done: { ask: 1, open: 1, edit: 1, exhibit: 1, feature: 1 } })
    const rows = [...document.querySelectorAll('li button')]
    expect(rows).toHaveLength(7)
    expect(rows.map(row => `${row.hasAttribute('data-done')}:${row.getAttribute('aria-current')}`).slice(0, 3))
      .toEqual(['true:null', 'false:step', 'false:null'])
    expect(rows[1]?.textContent).toContain(t('tutorial.guide.step', { order: 3, count: 4, short: ko['tutorial.step.bug.short'] ?? '' }))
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
    expect(screen.getByRole('heading', { level: 2 }).textContent).toBe(t('tutorial.journey'))
    expect(document.querySelectorAll('header + div section')).toHaveLength(7)
    fireEvent.click(button(ko['tutorial.journey.pause'] ?? ''))
    fireEvent.click(button(ko['tutorial.journey.skip'] ?? ''))
    fireEvent.click(button(ko['tutorial.journey.reset'] ?? ''))
    expect([fn.pause.mock.calls.length, fn.skip.mock.calls.length, fn.openDialog.mock.calls.at(-1)?.[0]]).toEqual([1, 1, 'reset'])
    fireEvent.click(screen.getByTitle(ko['tutorial.step.edit.title'] ?? ''))
    expect(fn.jump).toHaveBeenCalledWith(2)
    expect(fn.start).not.toHaveBeenCalled()
    cleanup()
    // 멈춘 동안 걸음을 고르면 이어서 시작한다.
    const paused = dialog('journey', { status: 'paused' })
    fireEvent.click(screen.getByTitle(ko['tutorial.step.open.title'] ?? ''))
    expect([paused.start.mock.calls.length, paused.jump.mock.calls[0]?.[0]]).toEqual([1, 1])
    fireEvent.click(button(ko['tutorial.guide.continue'] ?? ''))
    expect(paused.start).toHaveBeenCalledTimes(2)
    cleanup()
    dialog('journey', { status: 'finished' })
    expect(screen.getByText(ko['tutorial.finished.text'] ?? '')).toBeTruthy()
  })

  it('shows the hint with a sample, the finish criterion, and the reset confirmation', () => {
    const hint = dialog('hint', { step: 2, mode: 'studio' })
    expect(screen.getByText(ko['tutorial.step.edit.hint'] ?? '')).toBeTruthy()
    expect(screen.getByText(ko['tutorial.step.edit.sample'] ?? '')).toBeTruthy()
    fireEvent.click(button(ko['tutorial.dialog.back'] ?? ''))
    expect(hint.closeDialog).toHaveBeenCalledTimes(1)
    cleanup()
    dialog('check', { step: 1 })
    expect(screen.getByText(ko['tutorial.step.open.check'] ?? '')).toBeTruthy()
    expect(screen.queryByText(ko['tutorial.step.open.hint'] ?? '')).toBeNull()
    expect(button(ko['tutorial.dialog.back'] ?? '')).toBeTruthy()
    cleanup()
    dialog('hint', { step: 1 })
    expect(screen.getByText(t('tutorial.step.open.hint'))).toBeTruthy()
    cleanup()
    const reset = dialog('reset')
    fireEvent.click(button(ko['tutorial.reset.cancel'] ?? ''))
    fireEvent.click(button(ko['tutorial.reset.confirm'] ?? ''))
    expect([reset.closeDialog.mock.calls.length, reset.reset.mock.calls.length]).toEqual([1, 1])
  })

  it('looks back on a chapter: what was done, what was learned, and why the next feature is needed', () => {
    const end = dialog('end', { step: 3, chapterEnd: true, done: { ask: 1, open: 1, edit: 1, exhibit: 1 } })
    expect(screen.getByRole('heading', { level: 2 }).textContent)
      .toBe(t('tutorial.end.title', { product: label('tutorial.chapter.first.product') }))
    for (const key of ['summary', 'bridge']) expect(screen.getByText(ko[`tutorial.chapter.first.${key}`] ?? '')).toBeTruthy()
    fireEvent.click(button(t('tutorial.end.advance', { place: ko['greenhouse.name'] ?? '', n: 2 })))
    fireEvent.click(button(ko['tutorial.end.gallery'] ?? ''))
    expect([end.nextChapter.mock.calls.length, end.openGallery.mock.calls.length]).toEqual([1, 1])
    cleanup()
    dialog('end', { step: 33, chapterEnd: true })
    expect(button(ko['tutorial.end.finish'] ?? '')).toBeTruthy()
    cleanup()
    dialog('design')
    expect(screen.getAllByRole('button', { name: t('tutorial.dialog.open') })).toHaveLength(3)
    cleanup()
    dialog('help')
    expect(document.querySelectorAll('a[href*="commons.wikimedia.org"]')).toHaveLength(6)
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
    fireEvent.click(button(t('tutorial.journey.label', { total: 34 })))
    expect(fn.openDialog).toHaveBeenLastCalledWith('journey')
    // 목적지 간판과 모모의 안내창, 현재 위치 표시.
    expect(document.querySelector('[data-quest-target="go"]')?.textContent).toContain(ko['place.bench'])
    expect(document.querySelector('[data-world-hero]')?.textContent).toBe(ko['tutorial.me'])
    fireEvent.click(button(t('tutorial.atlas.startChapter', { n: 1 })))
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
        const now: PlazaFrame = {
          hero: { x, y }, camX: 0, camY: 0, scale: 1, width: 1440, height: 720, walking: false, layer: 'shore', area: 'center', ...more,
        }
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
