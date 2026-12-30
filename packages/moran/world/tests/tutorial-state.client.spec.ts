// @vitest-environment jsdom
/** 튜토리얼 수업 데이터와 진행 상태: 6장 28걸음, 저장값 고르기, 걸음 끝내기와 장 넘기기, 쓰던 문장 남기기. */
import { afterEach, describe, expect, it } from 'vitest'
import {
  chapterCleared, chapterOf, CHAPTERS, doneCountOf, firstStepOf, firstUndoneOf, stepAt, STEPS,
} from '../src/client/tutorial/course.ts'
import {
  createTutorialStore, DEFAULT_TUTORIAL_STATE, doneTotal, normalizeTutorialState, tutorialStorageKey, withDraft, withNextChapter,
  withStep, withStepDone, withTrack, withTutorialReset, withTutorialStarted, withTutorialStopped, type TutorialState,
} from '../src/client/tutorial/state.ts'

afterEach(() => { localStorage.clear() })

const active: TutorialState = { ...DEFAULT_TUTORIAL_STATE, status: 'active' }

describe('course', () => {
  it('keeps the seven chapters and thirty-four steps of the curriculum', () => {
    expect(CHAPTERS.map(chapter => chapter.steps.length)).toEqual([4, 4, 5, 4, 6, 6, 5])
    expect(STEPS).toHaveLength(34)
    expect(CHAPTERS.map(chapter => chapter.site)).toEqual(['bench', 'greenhouse', 'library', 'exhibit', 'fountain', 'market', 'school'])
    expect(new Set(STEPS.map(step => step.key)).size).toBe(34)
    expect(STEPS.map(step => step.index)).toEqual(STEPS.map((_, index) => index))
  })

  it('clamps a step index and finds chapter boundaries', () => {
    expect(stepAt(-3).key).toBe('ask')
    expect(stepAt(999).key).toBe('save')
    expect(stepAt(Number.NaN).key).toBe('ask')
    expect(stepAt(2.9).key).toBe('edit')
    expect(chapterOf(stepAt(5)).id).toBe('catalog')
    expect(firstStepOf(1)).toBe(4)
    expect(firstStepOf(99)).toBe(0)
    expect(firstUndoneOf(0, { ask: 1, open: 2 })).toBe(2)
    expect(firstUndoneOf(1, { feature: 1, bug: 2, test: 3, verify: 4 })).toBe(4)
    expect(doneCountOf(0, { ask: 1, feature: 2 })).toBe(1)
    expect(chapterCleared(1, { feature: 1, bug: 2, test: 3, verify: 4 })).toBe(true)
    expect(chapterCleared(1, { feature: 1 })).toBe(false)
    expect(chapterCleared(99, {})).toBe(true)
  })

  it('asks for a created file only where the step makes or changes the app', () => {
    expect(STEPS.filter(step => step.kind === 'write').map(step => step.index + 1)).toEqual([1, 3, 5, 7, 11, 30])
    expect(STEPS.filter(step => step.kind === 'exhibit').map(step => step.index + 1)).toEqual([4, 34])
  })
})

describe('normalizeTutorialState', () => {
  it('starts from the default for missing, foreign, or other-version values', () => {
    expect(normalizeTutorialState(undefined)).toBe(DEFAULT_TUTORIAL_STATE)
    expect(normalizeTutorialState('broken')).toBe(DEFAULT_TUTORIAL_STATE)
    expect(normalizeTutorialState({ ...DEFAULT_TUTORIAL_STATE, version: 0 })).toBe(DEFAULT_TUTORIAL_STATE)
  })

  it('keeps valid fields and replaces only the broken ones', () => {
    const state = normalizeTutorialState({
      version: 2, status: 'active', mode: 'studio', step: 3.7, chapterEnd: true, opened: true, talkFolded: true,
      done: { ask: 5, open: 'soon', nope: 3 },
      arrived: { first: true, graph: 'yes' },
      drafts: { ask: 'a'.repeat(5000), edit: 7 },
      carets: { ask: [3, 9], edit: [9, 3], bug: 'x' },
      pending: { step: 'ask', sessionId: 's', text: 't', since: 4 },
      trouble: 'nofile', sessionId: 's', workspaceId: '', appPath: '/w/app.html',
    })
    expect(state).toMatchObject({
      status: 'active', mode: 'studio', step: 3, chapterEnd: true, opened: true, talkFolded: true,
      done: { ask: 5 }, arrived: { first: true }, carets: { ask: [3, 9] },
      pending: { step: 'ask', sessionId: 's', text: 't', since: 4 }, trouble: 'nofile', sessionId: 's', workspaceId: null, appPath: '/w/app.html',
    })
    expect(state.drafts.ask).toHaveLength(4000)
    expect(state.drafts.edit).toBeUndefined()
    const broken = normalizeTutorialState({
      version: 2, status: 'gone', mode: 'elsewhere', step: 'x', askPhase: 7, pending: { step: 'nope' }, trouble: 'odd', sessionId: 4,
      done: null, drafts: 3, carets: [], arrived: 'x',
    })
    expect(broken).toEqual(DEFAULT_TUTORIAL_STATE)
    expect(normalizeTutorialState({ version: 2, atlas: { photo: 'bird', place: 99, season: 'summer', memo: 'notes', submitted: 3 } }).atlas)
      .toMatchObject({ photo: 'bird', place: -1, season: -1, memo: 'notes', submitted: 3 })
  })
})

describe('progress', () => {
  it('starts, pauses, skips, and resumes without losing progress', () => {
    const started = withTutorialStarted({ ...DEFAULT_TUTORIAL_STATE, talkFolded: true })
    expect(started).toMatchObject({ status: 'active', mode: 'town', talkFolded: false })
    expect(withTutorialStarted(started)).toBe(started)
    const working = { ...started, step: 3, done: { ask: 1 }, drafts: { edit: '버튼을' } }
    const paused = withTutorialStopped(working, 'paused')
    expect(paused).toMatchObject({ status: 'paused', step: 3, done: { ask: 1 }, drafts: { edit: '버튼을' } })
    expect(withTutorialStopped(paused, 'paused')).toBe(paused)
    expect(withTutorialStopped(paused, 'skipped').status).toBe('skipped')
    expect(withTutorialStarted(paused)).toMatchObject({ status: 'active', step: 3 })
    const finished: TutorialState = { ...working, status: 'finished' }
    expect(withTutorialStopped(finished, 'skipped')).toBe(finished)
  })

  it('resets to the first step and keeps running only if it was started', () => {
    expect(withTutorialReset({ ...active, step: 9, done: { ask: 1 }, sessionId: 's', appPath: '/a.html' }))
      .toEqual({ ...DEFAULT_TUTORIAL_STATE, status: 'active' })
    expect(withTutorialReset(DEFAULT_TUTORIAL_STATE).status).toBe('new')
  })

  it('finishes a step once, moves on, and opens the review at the end of a chapter', () => {
    const sent: TutorialState = {
      ...active, drafts: { ask: '생물도감', edit: '남김' }, carets: { ask: [2, 2] }, trouble: 'failed', opened: true,
      pending: { step: 'ask', sessionId: 's', text: '생물도감', since: 1 },
    }
    const next = withStepDone(sent, 'ask', 100)
    expect(next).toMatchObject({ step: 1, done: { ask: 100 }, pending: null, trouble: null, opened: false, chapterEnd: false })
    expect(next.drafts).toEqual({ edit: '남김' })
    expect(next.carets).toEqual({})
    expect(withStepDone(next, 'ask', 200).done.ask).toBe(100)
    // 지금 걸음이 아닌 걸음은 표시만 남는다.
    const other = withStepDone({ ...next, pending: { step: 'edit', sessionId: 's', text: 'x', since: 1 } }, 'test', 300)
    expect(other).toMatchObject({ step: 1, done: { ask: 100, test: 300 } })
    expect(other.pending?.step).toBe('edit')
    const last = withStepDone({ ...active, step: 3 }, 'exhibit', 400)
    expect(last).toMatchObject({ step: 3, chapterEnd: true, done: { exhibit: 400 } })
  })

  it('goes to the next chapter in the village and finishes after the last one', () => {
    const ended: TutorialState = { ...active, step: 3, chapterEnd: true, mode: 'studio', opened: true, trouble: 'nofile', talkFolded: true }
    expect(withNextChapter(ended)).toMatchObject({ step: 4, chapterEnd: false, mode: 'town', opened: false, trouble: null, talkFolded: false })
    expect(withNextChapter({ ...active, step: 33, chapterEnd: true }).step).toBe(0)
    const done = Object.fromEntries(STEPS.map(item => [item.key, 1]))
    expect(withNextChapter({ ...active, step: 33, chapterEnd: true, done })).toMatchObject({ status: 'finished', chapterEnd: false, mode: 'town' })
  })

  it('starts in work after closing a review and keeps drafts, completed steps and the practice session', () => {
    const key = tutorialStorageKey('reviewer')
    const finished: TutorialState = { ...active, status: 'finished', done: { ask: 1 }, sessionId: 's', drafts: { edit: '버튼' } }
    createTutorialStore(key).set(withTutorialStarted(finished))
    expect(createTutorialStore(key).getSnapshot()).toMatchObject({
      status: 'finished', reviewing: false, done: finished.done, drafts: finished.drafts, sessionId: 's',
    })
    expect(withTutorialReset(finished).reviewing).toBe(false)
  })

  it('keeps the added chapter ready without automatically starting a lesson for returning v2 graduates', () => {
    const key = tutorialStorageKey('graduate')
    const done = Object.fromEntries(STEPS.filter(s => s.chapter !== 4).map(s => [s.key, 1]))
    localStorage.setItem(key, JSON.stringify({ version: 2, status: 'finished', step: 27, done }))
    const restored = createTutorialStore(key).getSnapshot()
    expect(restored).toMatchObject({ status: 'finished', step: 17, done, v2CompleterNeedsCh5: true })
    expect(withTutorialStarted(restored)).toMatchObject({ status: 'active', step: 17 })
  })

  it('does not graduate the live course after completing the simulated course', () => {
    const simDone = Object.fromEntries(STEPS.map(({ key }) => [key, 1]))
    const result = withNextChapter({ ...active, step: STEPS.length - 1, chapterEnd: true, track: 'sim', simDone })
    expect(result.status).toBe('active')
    expect(result.done).toEqual({})
  })

  it('jumps to a step and keeps the drafts of every step', () => {
    const state: TutorialState = { ...active, step: 3, opened: true, trouble: 'failed', drafts: { edit: '버튼' } }
    expect(withStep(state, 3)).toBe(state)
    expect(withStep(state, 1)).toMatchObject({ step: 1, opened: false, trouble: null, drafts: { edit: '버튼' } })
    expect(withStep({ ...state, chapterEnd: true }, 3)).toMatchObject({ step: 3, chapterEnd: false })
    expect(withStep(state, 99).step).toBe(33)
  })

  it('saves a draft with its caret and leaves an equal value alone', () => {
    const saved = withDraft(active, 'ask', '사진과 이름으로 도감 만들기', [3, 3])
    expect(saved).toMatchObject({ drafts: { ask: '사진과 이름으로 도감 만들기' }, carets: { ask: [3, 3] } })
    expect(withDraft(saved, 'ask', '사진과 이름으로 도감 만들기', [3, 3])).toBe(saved)
    expect(withDraft(saved, 'ask', '사진과 이름으로 도감 만들기')).toBe(saved)
    expect(withDraft(saved, 'ask', '사진과 이름으로 도감 만들기', [5, 5]).carets.ask).toEqual([5, 5])
    expect(withDraft(saved, 'ask', '다른 글').carets.ask).toEqual([3, 3])
    expect(withDraft(active, 'ask', 'x'.repeat(4100)).drafts.ask).toHaveLength(4000)
    expect(doneTotal({ ...active, done: { ask: 1, edit: 2 } })).toBe(2)
  })

  it('keeps live and offline simulation progress strictly isolated across track switches', () => {
    const withLive = withStepDone(active, 'ask', 100)
    expect(withLive.done).toEqual({ ask: 100 })
    expect(withLive.simDone).toEqual({})

    const simMode = withTrack(withLive, 'sim')
    expect(simMode.track).toBe('sim')
    expect(doneTotal(simMode)).toBe(0)
    const withSim = withStepDone(simMode, 'ask', 200)
    expect(withSim.simDone).toEqual({ ask: 200 })
    expect(withSim.done).toEqual({ ask: 100 })
    expect(doneTotal(withSim)).toBe(1)

    const backToLive = withTrack(withSim, 'live')
    expect(backToLive.done).toEqual({ ask: 100 })
    expect(doneTotal(backToLive)).toBe(1)
  })
})

describe('store', () => {
  it('persists per account and repairs a stored value on load', () => {
    expect(tutorialStorageKey(null)).toBe('moran.world.atlas')
    expect(tutorialStorageKey('')).toBe('moran.world.atlas')
    expect(tutorialStorageKey('teacher')).toBe('moran.world.atlas.teacher')
    const first = createTutorialStore('moran.world.atlas.teacher')
    expect(first.getSnapshot()).toBe(DEFAULT_TUTORIAL_STATE)
    first.set({ ...active, step: 2, drafts: { edit: '버튼을 크게' } })
    expect(createTutorialStore('moran.world.atlas.teacher').getSnapshot()).toMatchObject({ status: 'active', step: 2, drafts: { edit: '버튼을 크게' } })
    localStorage.setItem('moran.world.atlas.other', JSON.stringify({ state: { version: 2, status: 'active', step: 400 }, version: 0 }))
    const repaired = createTutorialStore('moran.world.atlas.other').getSnapshot()
    expect(repaired.status === 'active' ? repaired.step : 33).toBe(33)
  })
})

describe('v2 -> v3 migration & interview track isolation', () => {
  it('shifts active v2 progress past Ch4 by +6 steps and lands 28/28 completers on Ch5', () => {
    const midV2 = normalizeTutorialState({
      version: 2,
      status: 'active',
      step: 17,
      done: { ask: 10, prep: 20 },
      passed: { ask: true, prep: true },
      drafts: { permission: '승인 대기', own: '지도 확장' },
      live: { projectDir: '/tmp/work/school-bio-atlas', vercelUrl: 'https://atlas.example/' },
    })
    expect(midV2).toMatchObject({
      version: 3,
      status: 'active',
      step: 23,
      v2MigratedNotice: true,
      v2CompleterNeedsCh5: false,
      done: { ask: 10, prep: 20 },
      drafts: { permission: '승인 대기', own: '지도 확장' },
      live: { projectDir: '/tmp/work/school-bio-atlas', vercelUrl: 'https://atlas.example/' },
    })

    const earlyV2 = normalizeTutorialState({ version: 2, status: 'active', step: 12, done: { ask: 1 } })
    expect(earlyV2.step).toBe(12)
    expect(earlyV2.v2MigratedNotice).toBe(true)

    const nonCh5Keys = STEPS.filter(s => s.chapter !== 4).map(s => s.key)
    const done28 = Object.fromEntries(nonCh5Keys.map((k, idx) => [k, idx + 1]))
    const completerV2 = normalizeTutorialState({
      version: 2,
      status: 'finished',
      step: 27,
      done: done28,
      passed: Object.fromEntries(nonCh5Keys.map(k => [k, true])),
    })
    expect(completerV2).toMatchObject({
      version: 3,
      status: 'active',
      step: 17,
      v2MigratedNotice: true,
      v2CompleterNeedsCh5: true,
    })
    expect(Object.keys(completerV2.done)).toHaveLength(28)

    const ch5Done = {
      ...completerV2.done,
      introSkill: 1,
      enableInterview: 2,
      interview: 3,
      draftPrd: 4,
      approvePrd: 5,
      usePrd: 6,
    }
    const finishedAgain = withNextChapter({
      ...completerV2,
      step: 22,
      chapterEnd: true,
      done: ch5Done,
    })
    expect(finishedAgain).toMatchObject({
      status: 'finished',
      v2CompleterNeedsCh5: false,
      chapterEnd: false,
    })
  })
})
