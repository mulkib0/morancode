// @vitest-environment jsdom
/**
 * 튜토리얼 컨트롤러: 실습 대화 준비, 보낸 요청의 결과로 걸음을 끝내거나 막힌 까닭을 남기기, 목적지 도착, 앱 열기, 전시,
 * 장 넘기기, Host에 걸음 알리기. 앱 서비스는 필요한 얼굴만 가진 가짜로 댄다.
 */
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import type { InterviewClientService } from '@morancode/interview/client'
import type { InterviewPhase } from '@morancode/interview/types'
import type { TypertRemoteContribution } from '@deepseek-ai/dsh-typert-protocol'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { BUILDINGS, FOUNTAIN_SPOT } from '../src/client/engine/map.ts'
import { createPlazaLink } from '../src/client/link.ts'
import { ko as base } from '../src/client/locales.ts'
import type { TurnResult } from '../src/client/results.ts'
import { DEFAULT_WORLD_STATE, type WorldState } from '../src/client/state.ts'
import { EMPTY_TOWN, type Town } from '../src/client/town.ts'
import { mountTutorial } from '../src/client/tutorial/controller.ts'
import { STEPS, stepIndexOf } from '../src/client/tutorial/course.ts'
import { TUTORIAL_DICTS } from '../src/client/tutorial/locales/index.ts'
import type { QuestTranslate } from '../src/client/tutorial/quest.ts'

afterEach(() => {
  localStorage.clear()
  vi.unstubAllGlobals()
})

const dict: Record<string, string> = { ...base, ...TUTORIAL_DICTS.ko }
const t: QuestTranslate = (key, params = {}) => (dict[key] ?? key).replace(/\{(\w+)\}/g, (_, name: string) => String(params[name] ?? ''))
const SESSION = 'session-1'
const APP = '/work/index.html'
const flush = async (): Promise<void> => { for (let i = 0; i < 6; i++) await Promise.resolve() }

function setup(options: {
  panel?: string | null
  turn?: Partial<TurnResult> | null
  files?: readonly string[]
  services?: boolean
  remote?: Record<string, unknown>
  interview?: InterviewClientService
  pluginManager?: Record<string, unknown>
} = {}) {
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
  const sidebarRight = {
    mounted: createSnapshotStore<string | undefined>(SESSION), isExpanded: vi.fn(() => false), toggleExpanded: vi.fn(),
  }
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
      if (names.includes('interview') && !options.interview) return
      if (names.includes('remote.pluginManager') && !options.pluginManager) return
      run({
        ...ctx,
        ...services,
        ...(options.interview ? { interview: options.interview } : {}),
        remote: {
          $mount: vi.fn(async () => async () => {}),
          worldTutorial: { setStep, ...(options.remote ?? {}) },
          ...(options.pluginManager ? { pluginManager: options.pluginManager } : {}),
        },
      })
    },
  }
  const world = createSnapshotStore<WorldState>({ ...DEFAULT_WORLD_STATE, hero: { ...FOUNTAIN_SPOT, dir: 0, area: 'center' } })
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
    rest: (x: number, y: number, area: 'center' | 'north' | 'island' = 'center'): void => {
      world.set({ ...world.getSnapshot(), hero: { x, y, dir: 0, area } })
      bridge.onRest({ x, y, dir: 0, area })
    },
  }
}

describe('mountTutorial', () => {
  it('returns to work on live completion without opening the journey, even with no village quests', () => {
    const { act, bridge, world, panel, deps, dialog, state } = setup()
    bridge.store.set({
      ...state(), status: 'active', step: STEPS.length - 1, chapterEnd: true,
      done: Object.fromEntries(STEPS.map(({ key }) => [key, 1])),
    })
    act.openDialog('end')
    act.nextChapter()
    expect(world.getSnapshot().quests).toEqual({})
    expect(state().status).toBe('finished')
    expect(dialog()).toBeNull()
    expect(deps.chooseView).toHaveBeenCalledWith('work')
    expect(panel.getSnapshot().activePanelId).toBeNull()
    act.start()
    expect(state().reviewing).toBe(true)
    act.pause()
    expect(state().status).toBe('finished')
    expect(panel.getSnapshot().activePanelId).toBeNull()
  })

  it('releases the lesson and restores the same session when either switch changes', async () => {
    const { act, world, bridge, state, dialog, setStep, release, conversation } = setup()
    act.start()
    act.enterStudio()
    await flush()
    const before = state()
    expect(before.sessionId).toBe(SESSION)
    for (const key of ['tutorialOff', 'off'] as const) {
      act.openDialog('journey')
      world.update((draft) => { draft[key] = true })
      expect(dialog()).toBeNull()
      expect(bridge.target()).toBeNull()
      expect(release).toHaveBeenCalled()
      expect(setStep).toHaveBeenLastCalledWith({ sessionId: SESSION, step: null, appPath: null })
      expect(conversation.placeholders.storeFor(SESSION).getSnapshot()).toBeUndefined()
      world.update((draft) => { draft[key] = false })
      expect(bridge.target()).not.toBeNull()
      expect(setStep).toHaveBeenLastCalledWith(expect.objectContaining({ sessionId: SESSION, step: 'ask' }))
      expect(state()).toEqual(before)
    }
    expect(conversation.starts.claim).toHaveBeenCalledTimes(3)
  })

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
    const benchSpot = BUILDINGS.find(b => b.id === 'bench')!.spot
    world.set({ ...world.getSnapshot(), hero: { x: benchSpot.x, y: benchSpot.y, dir: 0, area: 'center' } })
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
    expect(deps.focusComposer).not.toHaveBeenCalled()
    // 실습 대화에만: 시작 화면, 입력창 자리 표시, Host의 걸음 지침, 오른쪽 예시 판.
    expect(conversation.starts.claim).toHaveBeenCalledWith(SESSION)
    expect(conversation.placeholders.storeFor(SESSION).getSnapshot()).toBe(dict['tutorial.step.ask.placeholder'])
    expect(setStep).toHaveBeenLastCalledWith({ sessionId: SESSION, step: 'ask', appPath: null, mode: 'live' })
    expect(sidebarRight.isExpanded).toHaveBeenCalled()
    expect(live().sessionOpen).toBe(true)
  })

  it('finishes a writing step only when the turn completed and left an app file', async () => {
    const { act, state, run, deps, setStep, dialog } = setup({ panel: null })
    act.start()
    act.enterStudio()
    await flush()
    act.saveDraft('ask', '사진과 이름으로 도감 만들기', [3, 3])
    run(true)
    expect(state().pending).toMatchObject({ step: 'ask', text: '사진과 이름으로 도감 만들기' })
    run(false)
    await flush()
    expect(state().passed.ask).toBe(true)
    expect(state().step).toBe(0)
    act.confirmStep()
    expect(state()).toMatchObject({ step: 1, pending: null, trouble: null, appPath: APP })
    expect(typeof state().done.ask).toBe('number')
    expect(deps.say).toHaveBeenLastCalledWith(t('tutorial.notice.stepDone', { short: dict['tutorial.step.ask.short'] ?? '' }))
    expect(setStep).toHaveBeenLastCalledWith({ sessionId: SESSION, step: 'open', appPath: APP, mode: 'live' })

    act.openApp()
    await flush()
    expect(deps.showFile).toHaveBeenCalledWith(SESSION, APP)
    expect(state()).toMatchObject({ step: 1, opened: true })
    act.showChat(false)
    act.confirmStep()
    expect(state().step).toBe(1)
    act.practice({ photo: 'frog' }, true)
    act.confirmStep()
    expect(state().step).toBe(2)
    act.saveDraft('edit', '관찰 장소를 추가해 줘')
    run(true)
    expect(state().pending).toMatchObject({ step: 'edit', text: '관찰 장소를 추가해 줘' })
    run(false)
    await flush()
    act.confirmStep()
    expect(state().step).toBe(3)
    act.exhibit()
    expect(state().passed.exhibit).toBeUndefined()
    act.openInBrowser()
    await flush()
    expect(deps.openWithSystem).toHaveBeenCalledWith(APP)
    act.practice({ place: 1 })
    expect(setStep).toHaveBeenLastCalledWith({ sessionId: SESSION, step: 'exhibit', appPath: APP, photo: 'frog', place: 1, mode: 'live' })
    act.exhibit()
    await flush()
    act.confirmStep()
    expect(state().chapterEnd).toBe(true)
    expect(typeof state().done.exhibit).toBe('number')
    expect(dialog()).toBe('end')
  })

  it('keeps the step and says why when the request failed, was stopped, or made no file', async () => {
    const failed = setup({ panel: null, turn: { end: 'error' } })
    failed.act.start()
    failed.act.enterStudio()
    await flush()
    failed.act.saveDraft('ask', '생물도감')
    failed.run(true)
    failed.run(false)
    await flush()
    expect(failed.state()).toMatchObject({ step: 0, pending: null, trouble: 'failed', drafts: { ask: '생물도감' } })
    failed.act.clearTrouble()
    expect(failed.state().trouble).toBeNull()
    failed.setTurn({ end: 'aborted' })
    failed.act.saveDraft('ask', '생물도감')
    failed.run(true)
    failed.run(false)
    await flush()
    expect(failed.state().trouble).toBe('cancelled')
    failed.setTurn(null)
    failed.act.saveDraft('ask', '생물도감')
    failed.run(true)
    failed.run(false)
    await flush()
    expect(failed.state().trouble).toBe('failed')
    failed.deps.readTurns.mockRejectedValueOnce(new Error('gone'))
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {})
    failed.act.saveDraft('ask', '생물도감')
    failed.run(true)
    failed.run(false)
    await flush()
    expect(failed.state()).toMatchObject({ trouble: 'failed', pending: null })
    quiet.mockRestore()

    const empty = setup({ panel: null, files: [] })
    empty.act.start()
    empty.act.enterStudio()
    await flush()
    empty.act.saveDraft('ask', '무슨 앱을 만들까?')
    empty.run(true)
    empty.run(false)
    await flush()
    expect(empty.state()).toMatchObject({ step: 0, trouble: 'nofile', appPath: null })
  })

  it('does not award a practice step for an unrelated reply or a missing file', async () => {
    const { act, state, run } = setup({ panel: null, files: [] })
    act.start()
    act.jump(8)
    await flush()
    run(true)
    run(false)
    await flush()
    act.confirmStep()
    expect(state().step).toBe(8)
    act.practice({}, true)
    act.confirmStep()
    expect(state().step).toBe(9)
    act.jump(10)
    act.confirmStep()
    expect(state().step).toBe(10)
  })

  it('arrives by keyboard, folds the guide, and answers the plaza keys', () => {
    const { bridge, act, state, live, world, dialog, engine, rest } = setup()
    expect(bridge.confirmKey()).toBe(true)
    expect(state().status).toBe('active')
    const benchSpot = BUILDINGS.find(b => b.id === 'bench')!.spot
    rest(100, 400)
    expect(live().atDoor).toBe(false)
    rest(benchSpot.x, benchSpot.y)
    expect(live().atDoor).toBe(true)
    expect(state().arrived.first).toBe(true)
    rest(benchSpot.x, benchSpot.y, 'north')
    expect(live().atDoor).toBe(false)
    rest(700, 400)
    expect(live().atDoor).toBe(false)
    expect(bridge.confirmKey()).toBe(true)
    expect(engine.walkTo).toHaveBeenCalledWith('bench')
    expect(bridge.escapeKey()).toBe(true)
    expect(state().talkFolded).toBe(true)
    expect(bridge.escapeKey()).toBe(false)
    expect(bridge.confirmKey()).toBe(false)
    act.foldTalk(false)
    world.set({ ...world.getSnapshot(), hero: { x: benchSpot.x, y: benchSpot.y, dir: 0, area: 'center' } })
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
    act.jump(3)
    await flush()
    act.nextChapter()
    expect(state()).toMatchObject({ step: 4, mode: 'town', chapterEnd: false })
    expect(deps.chooseView).toHaveBeenLastCalledWith('world')
    expect(setStep).toHaveBeenLastCalledWith({ sessionId: SESSION, step: 'feature', appPath: null, mode: 'live' })
    act.openChapter(5)
    expect(state().step).toBe(23)
    act.openChapter(6)
    expect(state().step).toBe(29)
    act.enterStudio()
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

    expect(dialog()).toBeNull()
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
  })

  it('runs without the optional services', async () => {
    const { act, state, setStep } = setup({ panel: null, services: false })
    act.start()
    act.enterStudio()
    await flush()
    expect(state().mode).toBe('studio')
    expect(setStep).toHaveBeenCalled()
  })

  it('gates live steps on inspectApp feature/secret checks and requires redeploy for permission step', async () => {
    let inspection = {
      exists: true, projectDir: '/work/school-bio-atlas', appPath: APP, packedHtml: '<html>ok</html>',
      byteSize: 20, version: 1, ready: false, secretIssues: [] as string[],
      checks: [{ id: 'photo', ok: false, detail: 'photo' }], missingReasons: ['photo'],
    }
    const inspectApp = vi.fn(async () => ({ ok: true, value: inspection }))
    const vercelDeploy = vi.fn(async () => ({
      ok: true,
      value: {
        ok: true,
        deployed: true,
        url: 'https://school-atlas-test.vercel.app',
        publiclyReachable: true,
        protectionBlocked: false,
        title: '도감',
      },
    }))
    const supabaseProvision = vi.fn(async () => ({
      ok: true,
      value: {
        ok: true,
        projectRef: 'abcdefghijklmnopqrst',
        supabaseUrl: 'https://abcdefghijklmnopqrst.supabase.co',
        classId: '11111111-1111-4111-8111-111111111111',
        schemaPath: '/work/schema.sql',
        configPath: '/work/supabase-config.js',
        teacherEmail: 't@moran.invalid',
        team1Email: 't1@moran.invalid',
        team2Email: 't2@moran.invalid',
        teacherPassword: 'p0',
        team1Password: 'p1',
        team2Password: 'p2',
      },
    }))
    const { act, state, run } = setup({
      panel: null,
      remote: {
        inspectApp,
        prepareProject: vi.fn(async () => ({ ok: true, value: { projectDir: '/work/school-bio-atlas', appPath: APP, exists: true } })),
        checkEnvironment: vi.fn(async () => ({ ok: false, error: 'offline' })),
        vercelDeploy,
        supabaseProvision,
      },
    })
    act.start()
    act.enterStudio()
    await flush()

    // Incomplete app blocks ask step
    act.saveDraft('ask', '생물도감')
    run(true)
    run(false)
    await flush()
    expect(state().trouble).toBe('incomplete')
    expect(state().passed.ask).toBeUndefined()

    // Secret leak blocks step
    inspection = { ...inspection, secretIssues: ['leak.js: service_role'] }
    act.saveDraft('ask', '생물도감')
    run(true)
    run(false)
    await flush()
    expect(state().trouble).toBe('secret')

    // Permission step stays incomplete until Vercel redeploy succeeds after Supabase wiring
    act.jump(stepIndexOf('permission'))
    await flush()
    act.supabaseProvision({ projectRef: 'abcdefghijklmnopqrst' })
    await flush()
    inspection = {
      ...inspection,
      ready: true,
      secretIssues: [],
      checks: [{ id: 'supabaseSdk', ok: true, detail: 'supabase-client' }],
      missingReasons: [],
    }
    act.saveDraft('permission', 'supabase 연결')
    run(true)
    run(false)
    await flush()
    expect(state().passed.permission).toBeUndefined()
    expect(state().live.supabaseDeployed).toBe(false)

    act.vercelDeploy({ confirmPublic: true, projectName: 'atlas' })
    await flush()
    expect(state().live.supabaseDeployed).toBe(true)
    expect(state().passed.permission).toBe(true)
  })

  it('keeps Ch5 interview Q&A separate from settle(), enforces app immutability before approval, and sends approved implementation', async () => {
    let appSha = 'sha-initial-ch4'
    const inspectApp = vi.fn(async () => ({
      ok: true as const,
      value: {
        exists: true,
        projectDir: '/work/school-bio-atlas',
        appPath: APP,
        packedHtml: '<html>v1</html>',
        byteSize: 16,
        version: 1,
        contentSha256: appSha,
        hasPrdLeakInApp: false,
        visibleMemoGuidanceMatched: true,
        hasDistinctCounts: true,
        ready: true,
        secretIssues: [] as string[],
        checks: [{ id: 'authAndReview', ok: true, detail: 'ok' }],
        missingReasons: [] as string[],
      },
    }))
    let snap = {
      state: {
        sessionId: SESSION,
        workspaceRoot: '/work',
        prdRelativePath: 'school-bio-atlas-plan/PRD.md',
        prdAbsolutePath: '/work/school-bio-atlas-plan/PRD.md',
        mode: 'tutorial' as const,
        phase: 'interviewing' as InterviewPhase,
        toolLocked: true,
        shadowedBy: null,
        forceBuiltinSkill: true,
        preExistingPrdDetected: false,
        questionCount: 2,
        decisions: [
          {
            id: 'D1',
            topic: '공개 범위',
            question: '언제 보이나요?',
            answer: '교사 승인 전 비공개',
            origin: 'userAnswer' as const,
            status: 'confirmed' as const,
            requirementIds: ['R1'],
            criterionIds: ['C1'],
            updatedAt: 1,
          },
          {
            id: 'D2',
            topic: '메모 안내',
            question: '문구?',
            answer: '색과 무늬를 보고 구별하게 하고 싶어요',
            origin: 'userAnswer' as const,
            status: 'confirmed' as const,
            requirementIds: ['R3'],
            criterionIds: ['C4'],
            exactGuidanceCopy: '어떤 색과 무늬가 보이나요?',
            updatedAt: 2,
          },
        ],
        requirements: [{ id: 'R1', title: '비공개', summary: '대기', origin: 'userAnswer' as const, decisionIds: ['D1'], criterionIds: ['C1'] }],
        criteria: [{ id: 'C1', text: '0->1->2', requirementIds: ['R1'], verifiedByUser: false }],
        preservedFeatures: [],
        excludedItems: [],
        openQuestions: [],
        confirmedGuidanceCopy: ['어떤 색과 무늬가 보이나요?'],
        prdExists: false,
        prdSha256: null as string | null,
        prdUpdatedAt: null,
        latestApproval: null as null | { version: number; sha256: string },
        history: [],
        externalModified: false,
        selectedRequirementIds: ['R1'],
        implementationSentCount: 0,
      },
      prdMarkdown: '',
      diff: {
        hasApprovedBaseline: false,
        changedSinceApproval: false,
        baseVersion: null,
        baseSha256: null,
        currentSha256: null,
        unifiedDiff: '',
        addedLines: 0,
        removedLines: 0,
      },
    }
    const store = createSnapshotStore({ bySession: {}, modalSessionId: null, modalTab: 'preview' as const, error: null, busy: false })
    const sendImpl = vi.fn(async () => ({
      snapshot: { ...snap, state: { ...snap.state, phase: 'implementing', implementationSentCount: 1 } } as never,
      promptText: 'impl',
      dispatched: true,
      deduplicated: false,
    }))
    const interviewMock: InterviewClientService = {
      store,
      openModal: vi.fn(),
      closeModal: vi.fn(),
      setModalTab: vi.fn(),
      clearError: vi.fn(),
      requestDraftTurn: vi.fn(async () => {}),
      syncSession: vi.fn(async () => snap as never),
      getState: vi.fn(async () => snap as never),
      start: vi.fn(async () => snap as never),
      recordDecision: vi.fn(async () => snap as never),
      savePrd: vi.fn(async () => snap as never),
      approve: vi.fn(async () => {
        snap = {
          ...snap,
          state: {
            ...snap.state,
            phase: 'approved',
            prdExists: true,
            prdSha256: 'sha-prd-v1',
            latestApproval: { version: 1, sha256: 'sha-prd-v1' },
          },
        }
        return { snapshot: snap as never, approval: snap.state.latestApproval as never }
      }),
      prepareImplementation: vi.fn(),
      sendImplementation: sendImpl,
      finishDesignOnly: vi.fn(async () => snap as never),
      markVerified: vi.fn(async () => snap as never),
      reset: vi.fn(async () => snap as never),
    }

    const { act, state, run } = setup({
      panel: null,
      files: [],
      interview: interviewMock,
      pluginManager: {
        listBundles: vi.fn(async () => ({ ok: true, value: [{ name: '@morancode/interview', enabled: true }] })),
        setBundleEnabled: vi.fn(async () => ({ ok: true, value: { application: 'applied' } })),
      },
      remote: {
        inspectApp,
        prepareProject: vi.fn(async () => ({ ok: true, value: { projectDir: '/work/school-bio-atlas', appPath: APP, exists: true } })),
        checkEnvironment: vi.fn(async () => ({ ok: false, error: 'offline' })),
      },
    })

    act.start()
    act.jump(stepIndexOf('interview'))
    await flush()
    expect(state().liveInterview.appHashBeforeApproval).toBe('sha-initial-ch4')

    // Running a Q&A turn inside Ch5 must NOT set `pending` or fail with `nofile`.
    run(true)
    expect(state().pending).toBeNull()
    run(false)
    await flush()
    expect(state().trouble).toBeNull()
    expect(state().passed.interview).toBe(true)

    // Unapproved PRD cannot hand off to Ch6.
    act.handoffLivePrdToCh6()
    expect(state().liveInterview.handedOffToCh6).toBe(false)

    // If app code mutated during Ch5, draftPrd pass is blocked.
    appSha = 'sha-tampered'
    snap = { ...snap, state: { ...snap.state, prdExists: true, prdSha256: 'sha-prd-v1' } }
    act.refreshInterview()
    await flush()
    expect(state().passed.draftPrd).toBeUndefined()

    // Restore clean app SHA -> approve PRD -> handoff succeeds -> send implementation from permission settles cleanly.
    appSha = 'sha-initial-ch4'
    act.approveLivePrd()
    await flush()
    expect(state().passed.approvePrd).toBe(true)
    act.handoffLivePrdToCh6()
    await flush()
    expect(state().liveInterview.handedOffToCh6).toBe(true)
    expect(state().passed.usePrd).toBe(true)

    act.jump(stepIndexOf('permission'))
    await flush()
    act.sendApprovedPrdImplementation({ note: 'Ch6 승인 적용' })
    await flush()
    expect(sendImpl).toHaveBeenCalled()
    run(true)
    run(false)
    await flush()
    expect(state().live.supabaseDeployed).toBe(false)
  })

  it('captures the Ch5 app-hash baseline only after entering Ch5, verifies store updates, and keeps v2CompleterNeedsCh5 on dismiss', async () => {
    let appSha = 'sha-ch2'
    const inspectApp = vi.fn(async () => ({
      ok: true as const,
      value: {
        exists: true,
        projectDir: '/work/school-bio-atlas',
        appPath: APP,
        packedHtml: '<html>v1</html>',
        byteSize: 16,
        version: 1,
        contentSha256: appSha,
        hasPrdLeakInApp: false,
        visibleMemoGuidanceMatched: true,
        hasDistinctCounts: true,
        ready: true,
        secretIssues: [] as string[],
        checks: [{ id: 'authAndReview', ok: true, detail: 'ok' }],
        missingReasons: [] as string[],
      },
    }))
    const baseSnap = {
      state: {
        sessionId: SESSION,
        workspaceRoot: '/work',
        prdRelativePath: 'school-bio-atlas-plan/PRD.md',
        prdAbsolutePath: '/work/school-bio-atlas-plan/PRD.md',
        mode: 'tutorial' as const,
        phase: 'interviewing' as InterviewPhase,
        toolLocked: true,
        shadowedBy: null,
        forceBuiltinSkill: true,
        preExistingPrdDetected: false,
        questionCount: 2,
        decisions: [
          {
            id: 'D1',
            topic: '메모 안내',
            question: '문구?',
            answer: '색과 무늬를 보고 구별하게 하고 싶어요',
            origin: 'userAnswer' as const,
            status: 'confirmed' as const,
            requirementIds: ['R3'],
            criterionIds: ['C4'],
            exactGuidanceCopy: '어떤 색과 무늬가 보이나요?',
            updatedAt: 1,
          },
        ],
        requirements: [{ id: 'R3', title: '안내', summary: '안내 문구', origin: 'userAnswer' as const, decisionIds: ['D1'], criterionIds: ['C4'] }],
        criteria: [{ id: 'C4', text: '안내 일치', requirementIds: ['R3'], verifiedByUser: false }],
        preservedFeatures: [],
        excludedItems: [],
        openQuestions: [],
        confirmedGuidanceCopy: ['어떤 색과 무늬가 보이나요?'],
        prdExists: true,
        prdSha256: 'sha-prd-draft' as string | null,
        prdUpdatedAt: 10,
        latestApproval: null,
        history: [],
        externalModified: false,
        selectedRequirementIds: ['R3'],
        implementationSentCount: 0,
      },
      prdMarkdown: '# PRD',
      diff: {
        hasApprovedBaseline: false,
        changedSinceApproval: false,
        baseVersion: null,
        baseSha256: null,
        currentSha256: 'sha-prd-draft',
        unifiedDiff: '',
        addedLines: 0,
        removedLines: 0,
      },
    }
    let currentSnap = baseSnap
    const store = createSnapshotStore({ bySession: {}, modalSessionId: null, modalTab: 'preview' as const, error: null, busy: false })
    const interviewMock: InterviewClientService = {
      store,
      openModal: vi.fn(),
      closeModal: vi.fn(),
      setModalTab: vi.fn(),
      clearError: vi.fn(),
      requestDraftTurn: vi.fn(async () => {}),
      syncSession: vi.fn(async () => currentSnap as never),
      getState: vi.fn(async () => currentSnap as never),
      start: vi.fn(async () => currentSnap as never),
      recordDecision: vi.fn(async () => currentSnap as never),
      savePrd: vi.fn(async () => currentSnap as never),
      approve: vi.fn(),
      prepareImplementation: vi.fn(),
      sendImplementation: vi.fn(),
      finishDesignOnly: vi.fn(async () => currentSnap as never),
      markVerified: vi.fn(async () => currentSnap as never),
      reset: vi.fn(async () => currentSnap as never),
    }

    const { act, state, bridge } = setup({
      panel: null,
      files: [],
      interview: interviewMock,
      pluginManager: {
        listBundles: vi.fn(async () => ({ ok: true, value: [{ name: '@morancode/interview', enabled: true }] })),
        setBundleEnabled: vi.fn(async () => ({ ok: true, value: { application: 'applied' } })),
      },
      remote: {
        inspectApp,
        prepareProject: vi.fn(async () => ({ ok: true, value: { projectDir: '/work/school-bio-atlas', appPath: APP, exists: true } })),
        checkEnvironment: vi.fn(async () => ({ ok: false, error: 'offline' })),
      },
    })

    // Visiting Ch2-4 must NOT lock in an obsolete pre-Ch5 app hash.
    act.start()
    act.jump(stepIndexOf('commit'))
    await flush()
    expect(state().liveInterview.appHashBeforeApproval).toBeNull()

    // Simulate Ch4 finishing with an updated HTML hash before entering Ch5.
    appSha = 'sha-ch4-final'
    act.jump(stepIndexOf('interview'))
    await flush()
    expect(state().liveInterview.appHashBeforeApproval).toBe('sha-ch4-final')

    // Store updates from the interview service must NOT bypass app-hash verification when HTML mutated.
    appSha = 'sha-tampered-during-ch5'
    currentSnap = { ...baseSnap, state: { ...baseSnap.state, questionCount: 3 } }
    store.set({ ...store.getSnapshot(), bySession: { [SESSION]: currentSnap as never } })
    await flush()
    expect(state().passed.interview).toBeUndefined()
    expect(state().passed.draftPrd).toBeUndefined()

    // Dismissing the v2 completer banner must keep v2CompleterNeedsCh5 intact.
    bridge.store.set({ ...state(), v2MigratedNotice: true, v2CompleterNeedsCh5: true })
    act.dismissV2Notice()
    expect(state().v2MigratedNotice).toBe(false)
    expect(state().v2CompleterNeedsCh5).toBe(true)
  })

  it('marks enableInterview passed automatically when @morancode/interview is already enabled on switching to live', async () => {
    const listBundles = vi.fn(async () => ({ ok: true as const, value: [{ name: '@morancode/interview', enabled: true }] }))
    const setBundleEnabled = vi.fn(async () => ({ ok: true as const, value: { application: 'applied' } }))
    const { act, state } = setup({
      panel: null,
      files: [],
      pluginManager: { listBundles, setBundleEnabled },
    })

    act.start()
    act.setTrack('sim')
    act.jump(stepIndexOf('enableInterview'))
    await flush()
    expect(state().liveInterview.pluginEnabled).toBe(false)
    expect(state().passed.enableInterview).toBeUndefined()

    act.setTrack('live')
    await flush()
    expect(listBundles).toHaveBeenCalled()
    expect(setBundleEnabled).not.toHaveBeenCalled()
    expect(state().liveInterview.pluginEnabled).toBe(true)
    expect(state().passed.enableInterview).toBe(true)
  })
})
