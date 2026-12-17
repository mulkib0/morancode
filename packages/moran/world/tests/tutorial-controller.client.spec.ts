// @vitest-environment jsdom
/**
 * 튜토리얼 컨트롤러: 실습 대화 준비, 보낸 요청의 결과로 걸음을 끝내거나 막힌 까닭을 남기기, 목적지 도착, 앱 열기, 전시,
 * 장 넘기기, Host에 걸음 알리기. 앱 서비스는 필요한 얼굴만 가진 가짜로 댄다.
 */
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import type { TypertRemoteContribution } from '@deepseek-ai/dsh-typert-protocol'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createPlazaLink } from '../src/client/link.ts'
import { ko as base } from '../src/client/locales.ts'
import type { TurnResult } from '../src/client/results.ts'
import { DEFAULT_WORLD_STATE, type WorldState } from '../src/client/state.ts'
import { EMPTY_TOWN, type Town } from '../src/client/town.ts'
import { EXAMPLE_TAB_KIND, mountTutorial } from '../src/client/tutorial/controller.ts'
import { TUTORIAL_DICTS } from '../src/client/tutorial/locales/index.ts'
import type { QuestTranslate } from '../src/client/tutorial/quest.ts'

afterEach(() => {
  localStorage.clear()
  vi.unstubAllGlobals()
})

const dict: Record<string, string> = { ...base, ...TUTORIAL_DICTS.ko }
const t: QuestTranslate = (key, params = {}) => (dict[key] ?? key).replace(/\{(\w+)\}/g, (_, name: string) => String(params[name] ?? ''))
const SESSION = 'session-1'
const APP = '/work/bubble-counter.html'
const flush = async (): Promise<void> => { for (let i = 0; i < 6; i++) await Promise.resolve() }

function setup(options: { panel?: string | null; turn?: Partial<TurnResult> | null; files?: readonly string[]; services?: boolean } = {}) {
  vi.stubGlobal('requestAnimationFrame', (run: () => void) => { run(); return 0 })
  vi.stubGlobal('matchMedia', () => ({ matches: false }))
  vi.stubGlobal('innerWidth', 1440)
  const sessions = createSnapshotStore<{ ids: string[]; byId: Record<string, { id: string; running: boolean }>; phase: string }>(
    { ids: [SESSION], byId: { [SESSION]: { id: SESSION, running: false } }, phase: 'ready' },
  )
  const workspaces = createSnapshotStore({ items: [], archivedSessionIds: [] as string[], phase: 'ready' })
  const startPanel = options.panel === undefined ? 'world' : options.panel
  const panel = createSnapshotStore<{ activePanelId: string | null }>({ activePanelId: startPanel })
  const placeholders = new Map<string, ReturnType<typeof createSnapshotStore<string | undefined>>>()
  const release = vi.fn()
  const conversation = {
    starts: { claim: vi.fn(() => release) },
    placeholders: {
      set: vi.fn((id: string, text: string | undefined) => { conversation.placeholders.storeFor(id).set(text) }),
      storeFor: (id: string) => {
        const store = placeholders.get(id) ?? createSnapshotStore<string | undefined>(undefined)
        placeholders.set(id, store)
        return store
      },
    },
  }
  const setStep = vi.fn(async () => ({ ok: true, value: true }))
  const sidebarRight = { mounted: createSnapshotStore<string | undefined>(SESSION), openTabIn: vi.fn() }
  const coding = createSnapshotStore(true)
  const services: Record<string, unknown> = options.services === false
    ? {}
    : { conversation, sidebarRight, configForms: { developerTools: { enabled: coding } } }
  const ctx = {
    sessions: { list: sessions },
    workspaces: { list: workspaces, initializeDefault: vi.fn(async () => ({ workspaceId: 'w-default' })) },
    layout: { panelInfo: panel },
    uiWorkspace: { connectWorkspace: vi.fn(async () => SESSION), openSession: vi.fn(() => { panel.set({ activePanelId: null }) }) },
    effect: (run: () => unknown) => { run() },
    get: (name: string) => services[name],
    inject: (names: readonly string[], run: (scope: unknown) => void) => {
      if (options.services === false && names.some(name => name !== 'remote' && !name.startsWith('remote.'))) return
      run({ ...ctx, ...services, remote: { $mount: vi.fn(async () => async () => {}), worldTutorial: { setStep } } })
    },
  }
  const world = createSnapshotStore<WorldState>({ ...DEFAULT_WORLD_STATE, hero: { x: 726, y: 428, dir: 0 } })
  const town = createSnapshotStore<Town>({ ...EMPTY_TOWN, ready: true, defaultWorkspaceId: 'w-default' })
  const link = createPlazaLink()
  const engine = { focus: vi.fn(), stop: vi.fn(), walkTo: vi.fn(), warpTo: vi.fn() }
  link.attach(engine as never)
  const onDisk = options.files ?? [APP]
  let turn: Partial<TurnResult> | null = options.turn === undefined ? { end: 'completed' } : options.turn
  const deps = {
    remote: {} as TypertRemoteContribution, username: 'teacher', t, link, world, town, standing: createSnapshotStore([]),
    say: vi.fn(), closeSpeech: vi.fn(),
    chooseView: vi.fn((view: string) => { panel.set({ activePanelId: view === 'world' ? 'world' : null }) }),
    inWorld: () => panel.getSnapshot().activePanelId === 'world',
    mainSessionId: () => SESSION, workspaceOf: () => 'w-default', focusComposer: vi.fn(),
    readTurns: vi.fn(async () => (turn === null ? [] : [{ turn: 1, end: null, files: [], shellFiles: [], ...turn }])),
    existingFiles: vi.fn(async (_session: string, paths: readonly string[]) => paths.filter(path => onDisk.includes(path))),
    candidatePaths: vi.fn(() => onDisk),
    showFile: vi.fn(), openWithSystem: vi.fn(async () => {}), openGallery: vi.fn(), burstAt: vi.fn(), saveNow: vi.fn(),
    exhibitId: () => 'exhibit-1',
  }
  const bridge = mountTutorial(ctx as never, deps as never)
  const run = (running: boolean): void => {
    sessions.set({ ...sessions.getSnapshot(), byId: { [SESSION]: { id: SESSION, running } } })
  }
  const dialog = (): string | null => bridge.dialogs.hooks.tutorialDialog.getSnapshot()
  return {
    bridge, deps, ctx, world, panel, engine, setStep, conversation, release, sidebarRight, coding, run, dialog,
    state: () => bridge.store.getSnapshot(), live: () => bridge.live.getSnapshot(), act: bridge.injected,
    setTurn: (next: Partial<TurnResult> | null) => { turn = next },
    /** 캐릭터가 멈춘 자리: 마을이 자리를 남긴 뒤 튜토리얼에 알리는 순서 그대로. */
    rest: (x: number, y: number): void => {
      world.set({ ...world.getSnapshot(), hero: { x, y, dir: 0 } })
      bridge.onRest({ x, y, dir: 0 })
    },
  }
}

describe('mountTutorial', () => {
  it('starts in the village, walks to the workshop, and enters the tutorial chat', async () => {
    const { bridge, act, state, live, engine, deps, ctx, conversation, setStep, sidebarRight, world } = setup({ panel: null })
    expect(bridge.target()).toBeNull()
    expect(bridge.intercept('bench')).toBe(false)
    act.start()
    expect(state()).toMatchObject({ status: 'active', mode: 'town' })
    expect(deps.chooseView).toHaveBeenLastCalledWith('world')
    expect(bridge.target()).toMatchObject({ id: 'bench' })
    act.goToSite()
    expect(engine.walkTo).toHaveBeenCalledWith('bench')
    bridge.onWalk('bench')
    expect(live().moving).toBe(true)
    bridge.onWalk('')
    expect(live().moving).toBe(false)
    bridge.onWalk('bench')
    // 걸어가던 길이 문 앞에서 끝나면 엔진이 대상에 닿았다고 알린다.
    world.set({ ...world.getSnapshot(), hero: { x: 904, y: 242, dir: 0 } })
    expect(bridge.intercept('library')).toBe(false)
    expect(bridge.intercept('bench')).toBe(true)
    expect(live()).toMatchObject({ moving: false, atDoor: true })
    expect(state().arrived).toEqual({ first: true })
    expect(deps.burstAt).toHaveBeenCalledTimes(1)
    bridge.intercept('bench')
    expect(deps.burstAt).toHaveBeenCalledTimes(1)

    act.enterStudio()
    await flush()
    expect(state()).toMatchObject({ mode: 'studio', sessionId: SESSION, workspaceId: 'w-default' })
    expect(ctx.uiWorkspace.openSession).toHaveBeenCalledWith(SESSION)
    expect(deps.focusComposer).toHaveBeenCalledWith(SESSION)
    // 실습 대화에만: 시작 화면, 입력창 자리 표시, Host의 걸음 지침, 오른쪽 예시 판.
    expect(conversation.starts.claim).toHaveBeenCalledWith(SESSION)
    expect(conversation.placeholders.storeFor(SESSION).getSnapshot()).toBe(dict['tutorial.step.ask.placeholder'])
    expect(setStep).toHaveBeenLastCalledWith({ sessionId: SESSION, step: 'ask', appPath: null })
    expect(sidebarRight.openTabIn).toHaveBeenCalledWith(SESSION, EXAMPLE_TAB_KIND)
    expect(live().sessionOpen).toBe(true)
  })

  it('finishes a writing step only when the turn completed and left an app file', async () => {
    const { act, state, run, deps, setStep, dialog } = setup({ panel: null })
    act.start()
    act.enterStudio()
    await flush()
    act.saveDraft('ask', '기포를 세는 앱', [3, 3])
    act.setAskPhase(2)
    act.noteSubmitted('ask', '기포를 세는 앱')
    expect(state().pending).toMatchObject({ step: 'ask', text: '기포를 세는 앱' })
    run(true)
    run(false)
    await flush()
    expect(state()).toMatchObject({ step: 1, pending: null, trouble: null, appPath: APP })
    expect(typeof state().done.ask).toBe('number')
    expect(deps.say).toHaveBeenLastCalledWith(t('tutorial.notice.stepDone', { short: dict['tutorial.step.ask.short'] ?? '' }))
    expect(setStep).toHaveBeenLastCalledWith({ sessionId: SESSION, step: 'open', appPath: APP })

    // 열어 보기 → 눌러 보기 → 고치기 → 전시하기.
    act.openApp()
    await flush()
    expect(deps.showFile).toHaveBeenCalledWith(SESSION, APP)
    expect(state()).toMatchObject({ step: 2, opened: true })
    act.confirmStep()
    expect(state().step).toBe(3)
    expect(deps.focusComposer).toHaveBeenLastCalledWith(SESSION)
    // 안내 카드가 알리기 전에 턴이 시작돼도(다른 길로 보냈다) 남겨 둔 문장으로 기다린다.
    act.saveDraft('edit', '버튼을 크게')
    run(true)
    expect(state().pending).toMatchObject({ step: 'edit', text: '버튼을 크게' })
    run(false)
    await flush()
    expect(state()).toMatchObject({ step: 4, opened: false })
    act.exhibit()
    expect(state().step).toBe(4)
    act.openInBrowser()
    await flush()
    expect(deps.openWithSystem).toHaveBeenCalledWith(APP)
    act.exhibit()
    expect(state().chapterEnd).toBe(true)
    expect(typeof state().done.exhibit).toBe('number')
    expect(dialog()).toBe('end')
  })

  it('keeps the step and says why when the request failed, was stopped, or made no file', async () => {
    const failed = setup({ panel: null, turn: { end: 'error' } })
    failed.act.start()
    failed.act.enterStudio()
    await flush()
    failed.act.noteSubmitted('ask', '기포 앱')
    failed.run(true)
    failed.run(false)
    await flush()
    expect(failed.state()).toMatchObject({ step: 0, pending: null, trouble: 'failed', drafts: { ask: '기포 앱' } })
    failed.act.clearTrouble()
    expect(failed.state().trouble).toBeNull()
    failed.setTurn({ end: 'aborted' })
    failed.act.noteSubmitted('ask', '기포 앱')
    failed.run(true)
    failed.run(false)
    await flush()
    expect(failed.state().trouble).toBe('cancelled')
    failed.setTurn(null)
    failed.act.noteSubmitted('ask', '기포 앱')
    failed.run(true)
    failed.run(false)
    await flush()
    expect(failed.state().trouble).toBe('failed')
    failed.deps.readTurns.mockRejectedValueOnce(new Error('gone'))
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {})
    failed.act.noteSubmitted('ask', '기포 앱')
    failed.run(true)
    failed.run(false)
    await flush()
    expect(failed.state()).toMatchObject({ trouble: 'failed', pending: null })
    quiet.mockRestore()

    const empty = setup({ panel: null, files: [] })
    empty.act.start()
    empty.act.enterStudio()
    await flush()
    empty.act.noteSubmitted('ask', '무슨 앱을 만들까?')
    empty.run(true)
    empty.run(false)
    await flush()
    expect(empty.state()).toMatchObject({ step: 0, trouble: 'nofile', appPath: null })
  })

  it('accepts a finished reply for steps that only ask, and a confirmation for steps done outside the app', async () => {
    const { act, state, run } = setup({ panel: null, files: [] })
    act.start()
    act.jump(8)
    act.enterStudio()
    await flush()
    act.noteSubmitted('prep', 'GitHub에 보관하고 싶어.')
    run(true)
    run(false)
    await flush()
    expect(state().step).toBe(9)
    expect(typeof state().done.prep).toBe('number')
    act.exhibit()
    act.confirmStep()
    expect(state().step).toBe(10)
    // 쓰는 걸음에서는 확인만으로 넘어가지 않는다.
    act.confirmStep()
    expect(state().step).toBe(10)
  })

  it('arrives by keyboard, folds the guide, and answers the plaza keys', () => {
    const { bridge, act, state, live, world, dialog, engine, rest } = setup()
    expect(bridge.confirmKey()).toBe(true)
    expect(state().status).toBe('active')
    rest(100, 400)
    expect(live().atDoor).toBe(false)
    rest(904, 244)
    expect(live().atDoor).toBe(true)
    expect(state().arrived.first).toBe(true)
    rest(700, 400)
    expect(live().atDoor).toBe(false)
    expect(bridge.confirmKey()).toBe(true)
    expect(engine.walkTo).toHaveBeenCalledWith('bench')
    expect(bridge.escapeKey()).toBe(true)
    expect(state().talkFolded).toBe(true)
    expect(bridge.escapeKey()).toBe(false)
    expect(bridge.confirmKey()).toBe(false)
    act.foldTalk(false)
    world.set({ ...world.getSnapshot(), hero: { x: 904, y: 242, dir: 0 } })
    act.jump(4)
    bridge.store.set({ ...state(), chapterEnd: true })
    expect(bridge.confirmKey()).toBe(true)
    expect(dialog()).toBe('end')
    act.openDialog('hint')
    expect(dialog()).toBe('hint')
    bridge.dialogs.closeDialog()
    expect(dialog()).toBeNull()
  })

  it('moves on to the next chapter, pauses, skips, resets, and tells the Host each time', async () => {
    const { act, state, setStep, release, conversation, deps, dialog } = setup({ panel: null })
    act.start()
    act.enterStudio()
    await flush()
    act.jump(4)
    bridge_end(state, act)
    act.nextChapter()
    expect(state()).toMatchObject({ step: 5, mode: 'town', chapterEnd: false })
    expect(deps.chooseView).toHaveBeenLastCalledWith('world')
    expect(setStep).toHaveBeenLastCalledWith({ sessionId: SESSION, step: 'feature', appPath: null })
    act.openChapter(5)
    expect(state().step).toBe(25)
    act.openChapter(5)
    await flush()
    expect(state().mode).toBe('studio')
    act.setMode('town')
    expect(state().mode).toBe('town')
    act.setMode('studio')
    await flush()
    expect(state().mode).toBe('studio')

    act.pause()
    expect(state().status).toBe('paused')
    expect(setStep).toHaveBeenLastCalledWith({ sessionId: SESSION, step: null, appPath: null })
    expect(release).toHaveBeenCalledTimes(1)
    expect(conversation.placeholders.storeFor(SESSION).getSnapshot()).toBeUndefined()
    act.setMode('town')
    expect(state().mode).toBe('studio')
    act.openChapter(0)
    expect(state().status).toBe('active')
    act.skip()
    expect(state().status).toBe('skipped')
    expect(deps.say).toHaveBeenLastCalledWith(dict['tutorial.notice.skipped'])
    act.reset()
    expect(state()).toMatchObject({ status: 'active', step: 0, sessionId: null, done: {} })
    act.openGallery()
    expect(deps.openGallery).toHaveBeenCalledTimes(1)

    bridge_finish(state, act)
    expect(state().status).toBe('finished')
    expect(dialog()).toBe('journey')
  })

  it('opens a new chat when the tutorial chat is gone, and reports a missing app file', async () => {
    const { act, state, deps, ctx, coding, live } = setup({ panel: null, files: [] })
    act.start()
    act.openApp()
    await flush()
    expect(deps.say).toHaveBeenLastCalledWith(dict['tutorial.open.missing'])
    expect(state().sessionId).toBe(SESSION)
    ctx.sessions.list.set({ ids: [], byId: {}, phase: 'ready' })
    act.enterStudio()
    await flush()
    expect(deps.say).toHaveBeenLastCalledWith(dict['tutorial.notice.newChat'])
    ctx.uiWorkspace.connectWorkspace.mockRejectedValueOnce(new Error('offline'))
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {})
    act.enterStudio()
    await flush()
    expect(deps.say).toHaveBeenLastCalledWith(dict['tutorial.notice.noFolder'])
    quiet.mockRestore()
    coding.set(false)
    expect(live().interactive).toBe(false)
    act.focusInput()
    expect(deps.focusComposer).toHaveBeenLastCalledWith(SESSION)
  })

  it('runs without the optional services', async () => {
    const { act, state, setStep } = setup({ panel: null, services: false })
    act.start()
    act.enterStudio()
    await flush()
    expect(state().mode).toBe('studio')
    expect(setStep).toHaveBeenCalled()
  })
})

/** 장의 마지막 걸음을 끝낸 상태로 만든다(전시하기까지 한 것으로). */
function bridge_end(state: () => { step: number }, act: { jump: (index: number) => void; exhibit: () => void; openApp: () => void }): void {
  if (state().step !== 4) act.jump(4)
  act.exhibit()
}

/** 마지막 장의 돌아보기에서 다음으로 넘어가 튜토리얼을 마친다. */
function bridge_finish(state: () => unknown, act: { jump: (index: number) => void; nextChapter: () => void }): void {
  act.jump(27)
  void state()
  act.nextChapter()
}
