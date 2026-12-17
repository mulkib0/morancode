/**
 * 튜토리얼을 앱에 잇는다. 진행 저장소 하나를 두고 마을 탐험과 나란히 실습이 같이 읽게 하며, 실제 기능에 건다:
 * 실습 대화(기본 작업 폴더의 대화 하나), 입력창 자리 표시와 시작 화면, 보낸 요청의 결과 읽기(턴 끝·만든 파일), 미리보기,
 * 전시관, 그리고 Host의 튜토리얼 지침(`worldTutorial.setStep`). 화면 전환은 상태만 바꾸고 아무것도 보내지 않는다.
 */
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-api-remotes/client'
import type { WorkspaceId } from '@deepseek-ai/dsh-api-workspace-controller/client'
import { createSnapshotStore, type ObservableSnapshot, type SnapshotStore } from '@deepseek-ai/dsh-client-store'
import type {} from '@deepseek-ai/dsh-client-ui-settings/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar-right/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { TypertRemoteContribution } from '@deepseek-ai/dsh-typert-protocol'
import type {} from '@morancode/world/remote'
import type { PlaceId } from '../engine/map.ts'
import type { PlazaLink } from '../link.ts'
import type { TurnResult } from '../results.ts'
import type { WorldBuilding } from '../service.ts'
import { withExhibit, type ExhibitInput, type HeroPlace, type WorldState, type WorldView } from '../state.ts'
import type { Town } from '../town.ts'
import type { TutorialDialogInjected, TutorialDialogKind, TutorialInjected } from './contract.ts'
import { chapterOf, firstUndoneOf, stepAt, STEPS, type CourseStep, type StepKey } from './course.ts'
import type { TutorialKey } from './locales/index.ts'
import { targetOf, type QuestTarget, type QuestTranslate } from './quest.ts'
import {
  createTutorialStore, tutorialStorageKey, withDraft, withNextChapter, withStep, withStepDone, withTutorialReset,
  withTutorialStarted, withTutorialStopped, type TutorialState, type TutorialTrouble,
} from './state.ts'
import { exhibitTitleKey, INITIAL_LIVE, townTalk, type TutorialLive } from './talk.ts'

/** 예시 판의 탭 종류 이름과 구현 id. */
export const EXAMPLE_TAB_KIND = 'moranTutorialExample'
/** 예시 판 본문 slot key. */
export const EXAMPLE_TAB_ID = '@morancode/world/tutorial-example'

/** 문 앞이라고 보는 거리(지도 px, 프리뷰와 같다). */
const DOOR_REACH = 44

/** 오른쪽 판이 대화 화면에 붙기를 기다리며 다시 해 보는 횟수(애니메이션 프레임). */
const PANE_TRIES = 180

/** 예시 판을 저절로 여는 최소 창 폭(px). 더 좁으면 입력창이 눌리므로 열지 않는다. */
const PANE_AUTO_WIDTH = 1180

/** 마을(`mount.ts`)이 튜토리얼에 빌려주는 것. */
export interface TutorialDeps {
  /** 생성된 Remote 정의(`worldTutorial`). */
  readonly remote: TypertRemoteContribution
  /** MoRan 계정 id. 모르면 null. */
  readonly username: string | null
  readonly t: QuestTranslate
  readonly link: PlazaLink
  readonly world: SnapshotStore<WorldState>
  readonly town: ObservableSnapshot<Town>
  readonly standing: ObservableSnapshot<readonly WorldBuilding[]>
  readonly say: (text: string) => void
  readonly closeSpeech: () => void
  readonly chooseView: (view: WorldView) => void
  readonly inWorld: () => boolean
  readonly mainSessionId: () => SessionId | undefined
  readonly workspaceOf: (sessionId: string) => string | null
  readonly focusComposer: (sessionId?: string) => void
  readonly readTurns: (sessionId: SessionId, waitForEnd: boolean) => Promise<readonly TurnResult[]>
  readonly existingFiles: (sessionId: string, paths: readonly string[]) => Promise<readonly string[]>
  readonly candidatePaths: (result: TurnResult, sessionId: string) => readonly string[]
  readonly showFile: (sessionId: SessionId, path: string) => void
  readonly openWithSystem: (path: string) => Promise<void>
  readonly openGallery: () => void
  readonly burstAt: (x: number, y: number) => void
  readonly saveNow: () => void
  readonly exhibitId: () => string
}

/** 마을이 튜토리얼에서 돌려받는 것. */
export interface TutorialBridge {
  readonly store: SnapshotStore<TutorialState>
  readonly live: ObservableSnapshot<TutorialLive>
  /** 화면 조각 공통 값. */
  readonly injected: TutorialInjected
  /** 대화상자 값. */
  readonly dialogs: TutorialDialogInjected
  /** 지금 장의 목적지. 진행 중이 아니면 null. */
  readonly target: () => QuestTarget | null
  /**
   * 광장 대상에 닿았을 때 먼저 묻는다. 진행 중인 장의 목적지면 도착으로 처리하고 true(그 건물의 평소 동작은 하지 않는다).
   * @param id - 닿은 대상.
   * @returns 튜토리얼이 처리했으면 true.
   */
  readonly intercept: (id: PlaceId) => boolean
  /** 캐릭터가 멈춘 자리. 목적지 문 앞이면 도착으로 본다. */
  readonly onRest: (hero: HeroPlace) => void
  /** 걷기 시작: 목적지로 가는 길이 아니면 ‘이동 중’을 거둔다. */
  readonly onWalk: (toward: PlaceId | '') => void
  /** 광장의 Space·Enter: 모모 안내창의 큰 단추를 누른다. 안내창이 없으면 false. */
  readonly confirmKey: () => boolean
  /** 광장의 Esc: 모모 안내창을 접는다. 접을 것이 없으면 false. */
  readonly escapeKey: () => boolean
}

const isHtml = (path: string): boolean => /\.html?$/i.test(path)

/** 턴 끝을 걸음이 못 끝난 까닭으로 옮긴다. 잘 끝났으면 null. */
function troubleOf(end: TurnResult['end'] | undefined): TutorialTrouble | null {
  if (end === 'completed') return null
  return end === 'aborted' ? 'cancelled' : 'failed'
}

/**
 * 튜토리얼을 붙인다.
 * @param ctx - Client 플러그인 수명.
 * @param deps - 마을이 빌려주는 값과 동작.
 * @returns 저장소와 화면 조각 값, 광장이 부르는 고리.
 */
export function mountTutorial(ctx: Context, deps: TutorialDeps): TutorialBridge {
  const { t } = deps
  const store = createTutorialStore(tutorialStorageKey(deps.username))
  const live = createSnapshotStore<TutorialLive>(INITIAL_LIVE)
  const dialog = createSnapshotStore<TutorialDialogKind | null>(null)
  const state = (): TutorialState => store.getSnapshot()
  const active = (): boolean => state().status === 'active'
  const current = (): CourseStep => stepAt(state().step)
  const update = (change: (now: TutorialState) => TutorialState): void => {
    const before = state()
    const after = change(before)
    if (after === before) return
    store.set(after)
    deps.saveNow()
  }
  const setLive = (patch: Partial<TutorialLive>): void => {
    const before = live.getSnapshot()
    const after = { ...before, ...patch }
    if ((Object.keys(after) as (keyof TutorialLive)[]).some(key => after[key] !== before[key])) live.set(after)
  }
  const closeDialog = (): void => { if (dialog.getSnapshot() !== null) dialog.set(null) }

  // ---- 목적지 ----
  const target = (): QuestTarget | null => (active() ? targetOf(current(), deps.standing.getSnapshot()) : null)
  const nearDoor = (hero: { readonly x: number; readonly y: number }): boolean => {
    const goal = target()
    return goal !== null && Math.hypot(hero.x - goal.spot.x, hero.y - goal.spot.y) < DOOR_REACH
  }
  const refreshDoor = (): void => { setLive({ atDoor: nearDoor(deps.world.getSnapshot().hero) }) }

  // ---- 실습 대화 ----
  const sessionKnown = (sessionId: string): boolean => {
    const id = sessionId as SessionId
    return ctx.sessions.list.getSnapshot().ids.includes(id) && !ctx.workspaces.list.getSnapshot().archivedSessionIds.includes(id)
  }
  const panel = (): string | null => ctx.layout.panelInfo.getSnapshot().activePanelId
  const refreshSession = (): void => {
    const sessionId = state().sessionId
    const row = sessionId === null ? undefined : ctx.sessions.list.getSnapshot().byId[sessionId as SessionId]
    setLive({
      running: row?.running === true,
      sessionOpen: sessionId !== null && panel() === null && deps.mainSessionId() === sessionId,
    })
  }
  /** 실습 대화를 찾거나 기본 작업 폴더에 마련한다. 못 하면 null. */
  const ensureSession = async (): Promise<SessionId | null> => {
    const known = state().sessionId
    if (known !== null && sessionKnown(known)) return known as SessionId
    try {
      let workspaceId = deps.town.getSnapshot().defaultWorkspaceId
      if (workspaceId === null) workspaceId = (await ctx.workspaces.initializeDefault())?.workspaceId ?? null
      if (workspaceId === null) { deps.say(t('tutorial.notice.noFolder')); return null }
      const sessionId = await ctx.uiWorkspace.connectWorkspace(workspaceId as WorkspaceId)
      update(now => ({ ...now, sessionId, workspaceId, pending: null }))
      if (known !== null) deps.say(t('tutorial.notice.newChat'))
      return sessionId
    } catch (error) {
      console.error('moran-world: preparing the tutorial chat failed', error)
      deps.say(t('tutorial.notice.noFolder'))
      return null
    }
  }
  /** 실습 대화가 화면에 붙으면 오른쪽에 예시 판을 연다(첫 프롬프트를 쓰는 동안). */
  const showExample = (sessionId: SessionId): void => {
    if (window.innerWidth < PANE_AUTO_WIDTH) return
    let tries = 0
    const attempt = (): void => {
      if (!active() || state().sessionId !== sessionId || current().key !== 'ask' || state().pending !== null) return
      const sidebar = ctx.get('sidebarRight')
      if (sidebar !== undefined && sidebar.mounted.getSnapshot() === sessionId) {
        try {
          sidebar.openTabIn(sessionId, EXAMPLE_TAB_KIND)
        } catch (error) {
          console.error('moran-world: the example pane did not open', error)
        }
        return
      }
      tries += 1
      if (tries < PANE_TRIES) requestAnimationFrame(attempt)
    }
    requestAnimationFrame(attempt)
  }
  let entering = false
  const enterStudio = async (): Promise<void> => {
    if (!active() || entering) return
    entering = true
    try {
      const sessionId = await ensureSession()
      if (sessionId === null) return
      closeDialog()
      deps.closeSpeech()
      const chapter = chapterOf(current()).id
      update(now => ({ ...now, mode: 'studio', arrived: now.arrived[chapter] === true ? now.arrived : { ...now.arrived, [chapter]: true } }))
      setLive({ moving: false })
      ctx.uiWorkspace.openSession(sessionId)
      refreshSession()
      if (current().kind === 'write') deps.focusComposer(sessionId)
      if (current().key === 'ask') showExample(sessionId)
    } finally {
      entering = false
    }
  }
  const enterTown = (): void => {
    closeDialog()
    update(now => (now.mode === 'town' ? now : { ...now, mode: 'town' }))
    deps.chooseView('world')
    refreshDoor()
    deps.link.whenReady((engine) => { engine.focus() })
  }

  // ---- 도착 ----
  const reach = (): void => {
    const item = current()
    const chapter = chapterOf(item).id
    const goal = targetOf(item, deps.standing.getSnapshot())
    const first = state().arrived[chapter] !== true
    setLive({ moving: false, atDoor: true })
    update(now => ({ ...now, arrived: first ? { ...now.arrived, [chapter]: true } : now.arrived, talkFolded: false }))
    if (first) deps.burstAt(goal.spot.x, goal.spot.y)
    deps.link.whenReady((engine) => { engine.focus() })
  }
  const goToSite = (): void => {
    const goal = target()
    if (goal === null) return
    if (!deps.inWorld()) deps.chooseView('world')
    deps.link.whenReady((engine) => {
      engine.focus()
      if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
        engine.warpTo(goal.id)
        reach()
        return
      }
      // 걷기 시작(`onWalk`)이 ‘이동 중’을 켜고, 이미 문 앞이면 엔진이 곧바로 닿은 것으로 알린다.
      engine.walkTo(goal.id)
    })
  }

  // ---- 걸음 끝내기 ----
  const finish = (key: StepKey, more: Partial<TutorialState> = {}): void => {
    const before = state()
    update(now => ({ ...withStepDone(now, key, Date.now()), ...more }))
    const after = state()
    if (before.done[key] === undefined) deps.say(t('tutorial.notice.stepDone', { short: t(`tutorial.step.${key}.short`) }))
    if (after.chapterEnd && !before.chapterEnd) dialog.set('end')
    const next = current()
    const sessionId = after.sessionId
    if (after.mode === 'studio' && next.kind === 'write' && sessionId !== null) deps.focusComposer(sessionId)
  }
  /** 보낸 요청이 끝났다: 턴 끝과 그 턴이 만든 파일을 보고 걸음을 끝내거나 막힌 까닭을 남긴다. */
  let settling = false
  const settle = async (): Promise<void> => {
    const pending = state().pending
    if (pending === null || settling) return
    settling = true
    try {
      const item = STEPS.find(entry => entry.key === pending.step)
      const sessionId = pending.sessionId as SessionId
      const last = (await deps.readTurns(sessionId, true)).at(-1)
      const trouble = troubleOf(last?.end)
      if (item === undefined || last === undefined || trouble !== null) {
        update(now => ({ ...now, pending: null, trouble: trouble ?? 'failed' }))
        return
      }
      if (item.proof !== 'file') { finish(item.key, { pending: null }); return }
      const files = await deps.existingFiles(sessionId, deps.candidatePaths(last, sessionId))
      const pages = files.filter(isHtml)
      const known = state().appPath
      // 새 앱을 만드는 걸음은 그 턴이 만든 웹 문서가 있어야 하고, 고치는 걸음은 파일을 하나라도 고쳤으면 된다.
      const app = item.makesApp === true ? pages[0] ?? null : (known !== null && files.includes(known) ? known : pages[0] ?? known)
      if (app === null || files.length === 0) {
        update(now => ({ ...now, pending: null, trouble: 'nofile' }))
        return
      }
      finish(item.key, { pending: null, appPath: app })
    } catch (error) {
      console.error('moran-world: reading the tutorial turn failed', error)
      update(now => ({ ...now, pending: null, trouble: 'failed' }))
    } finally {
      settling = false
    }
  }
  let wasRunning: boolean | undefined
  const watchRun = (): void => {
    refreshSession()
    const now = state()
    const running = live.getSnapshot().running
    const before = wasRunning
    wasRunning = running
    if (!active() || now.sessionId === null) return
    const item = current()
    if (running && before === false && now.pending === null && item.kind === 'write' && !now.chapterEnd) {
      // 안내 카드가 알리기 전에 턴이 시작됐다(다른 길로 보냈다): 남겨 둔 문장으로 기다린다.
      update(value => ({
        ...value, trouble: null,
        pending: { step: item.key, sessionId: now.sessionId ?? '', text: value.drafts[item.key] ?? '', since: Date.now() },
      }))
      return
    }
    if (!running && now.pending !== null && (before === true || before === undefined)) void settle()
  }

  // ---- Host의 튜토리얼 지침 ----
  let pushStep: ((request: { sessionId: string; step: string | null; appPath: string | null }) => void) | null = null
  let pushed = ''
  let pushedSession: string | null = null
  const syncHost = (): void => {
    const push = pushStep
    if (push === null) return
    const now = state()
    const sessionId = now.status === 'active' ? now.sessionId : null
    const signature = sessionId === null ? '' : `${sessionId}\n${stepAt(now.step).key}\n${now.appPath ?? ''}`
    if (signature === pushed) return
    if (pushedSession !== null && pushedSession !== sessionId) push({ sessionId: pushedSession, step: null, appPath: null })
    if (sessionId !== null) push({ sessionId, step: stepAt(now.step).key, appPath: now.appPath })
    pushed = signature
    pushedSession = sessionId
  }
  // Remote 정의를 올려야 `remote.worldTutorial`이 생긴다. 다리가 없는 실행에서는 지침 없이 튜토리얼만 돈다.
  ctx.inject(['remote'], (scope) => {
    let unmount: (() => Promise<void>) | undefined
    let gone = false
    scope.remote.$mount(deps.remote).then(
      (off) => { if (gone) void off(); else unmount = off },
      (error: unknown) => { console.error('moran-world: mounting the tutorial Remote failed', error) },
    )
    scope.effect(() => () => {
      gone = true
      unmount?.().catch((error: unknown) => { console.error('moran-world: withdrawing the tutorial Remote failed', error) })
    }, 'moran-world: tutorial Remote')
  })
  ctx.inject(['remote', 'remote.worldTutorial'], (scope) => {
    pushStep = (request) => {
      scope.remote.worldTutorial.setStep(request).then(
        (result) => { if (!result.ok) console.error('moran-world: the tutorial step did not reach the Host', result.error) },
        (error: unknown) => { console.error('moran-world: the tutorial step did not reach the Host', error) },
      )
    }
    pushed = ''
    syncHost()
    scope.effect(() => () => { pushStep = null; pushed = ''; pushedSession = null }, 'moran-world: tutorial step for the Host')
  })

  // ---- 실습 대화의 시작 화면과 입력창 자리 표시 ----
  // 대화 서비스는 플러그인 수명 동안 여러 번 다시 붙을 수 있다. 붙을 때마다 지금 상태를 다시 맞추고, 거두는 일은 마을이 내려갈 때
  // 한 번만 한다(다시 붙는 쪽이 건 자리 표시를 떠나는 쪽의 정리가 지우지 않게).
  let claimed: { readonly sessionId: string; readonly release: () => void } | null = null
  let placed: { readonly sessionId: string; readonly text: string } | null = null
  const syncComposer = (): void => {
    const conversation = ctx.get('conversation')
    if (conversation === undefined) return
    const now = state()
    const sessionId = now.status === 'active' ? now.sessionId : null
    if (claimed !== null && claimed.sessionId !== sessionId) { claimed.release(); claimed = null }
    if (sessionId !== null && claimed === null) {
      claimed = { sessionId, release: conversation.starts.claim(sessionId as SessionId) }
    }
    const item = stepAt(now.step)
    const text = sessionId !== null && item.kind === 'write' && !now.chapterEnd ? t(`tutorial.step.${item.key}.placeholder` as TutorialKey) : ''
    if (placed !== null && (placed.sessionId !== sessionId || text === '')) {
      conversation.placeholders.set(placed.sessionId as SessionId, undefined)
      placed = null
    }
    if (sessionId !== null && text !== '' && conversation.placeholders.storeFor(sessionId as SessionId).getSnapshot() !== text) {
      conversation.placeholders.set(sessionId as SessionId, text)
      placed = { sessionId, text }
    }
  }
  ctx.effect(() => {
    const off = store.subscribe(syncComposer)
    return () => {
      off()
      claimed?.release()
      if (placed !== null) ctx.get('conversation')?.placeholders.set(placed.sessionId as SessionId, undefined)
      claimed = null
      placed = null
    }
  }, 'moran-world: tutorial start screen and placeholder')
  ctx.inject(['conversation'], () => {
    // 새로 붙은 서비스에는 앞의 것이 건 자리가 없다.
    claimed = null
    placed = null
    syncComposer()
  })
  // 실습 대화가 화면에 막 붙었을 때 입력창이 먼저 건 자리 표시를 놓치는 일이 있다. 붙은 뒤 한 번 비웠다가 다시 건다.
  let shownBefore = false
  ctx.effect(() => live.subscribe(() => {
    const shown = live.getSnapshot().sessionOpen
    if (shown === shownBefore) return
    shownBefore = shown
    const now = placed
    if (!shown || now === null) return
    ctx.get('conversation')?.placeholders.set(now.sessionId as SessionId, undefined)
    requestAnimationFrame(syncComposer)
  }), 'moran-world: tutorial placeholder once the chat is on screen')

  // ---- 미리보기가 스크립트를 실행하는지 ----
  ctx.inject(['configForms'], (scope) => {
    const enabled = scope.configForms.developerTools.enabled
    const read = (): void => { setLive({ interactive: enabled.getSnapshot() }) }
    scope.effect(() => {
      const off = enabled.subscribe(read)
      read()
      return () => { off(); setLive({ interactive: true }) }
    }, 'moran-world: whether the preview runs scripts')
  })

  // ---- 화면과 대화 따라가기 ----
  ctx.effect(() => ctx.sessions.list.subscribe(watchRun), 'moran-world: tutorial chat runs')
  ctx.effect(() => ctx.layout.panelInfo.subscribe(() => {
    refreshSession()
    if (!active()) return
    // 다른 길로 화면이 바뀌어도(레일, 사이드바의 대화) 두 칸이 지금 화면을 가리키게 한다.
    const mode = deps.inWorld() ? 'town' : panel() === null ? 'studio' : state().mode
    if (mode !== state().mode) update(now => ({ ...now, mode }))
  }), 'moran-world: tutorial follows the selected panel')
  ctx.effect(() => deps.standing.subscribe(refreshDoor), 'moran-world: tutorial destination follows the greenhouse')
  ctx.effect(() => store.subscribe(() => { syncHost(); refreshDoor(); refreshSession() }), 'moran-world: tutorial state fan-out')
  refreshDoor()
  watchRun()
  // 앱을 닫기 전에 실습 화면에 있었으면 그 대화로 돌아온다. 작업 폴더·대화 목록이 들어온 뒤에 연다.
  if (active() && state().mode === 'studio') {
    let resumed = false
    const resume = (): void => {
      if (resumed || !deps.town.getSnapshot().ready) return
      resumed = true
      if (active() && state().mode === 'studio' && panel() === null) void enterStudio()
    }
    ctx.effect(() => deps.town.subscribe(resume), 'moran-world: resume the tutorial chat')
    resume()
  }

  // ---- 동작 ----
  const stop = (status: 'paused' | 'skipped'): void => {
    closeDialog()
    update(now => withTutorialStopped(now, status))
    setLive({ moving: false })
    deps.say(t(status === 'paused' ? 'tutorial.notice.paused' : 'tutorial.notice.skipped'))
  }
  const openApp = async (browser: boolean): Promise<void> => {
    const { appPath } = state()
    const sessionId = await ensureSession()
    if (appPath === null || sessionId === null || (await deps.existingFiles(sessionId, [appPath])).length === 0) {
      deps.say(t('tutorial.open.missing'))
      return
    }
    if (browser) await deps.openWithSystem(appPath)
    else {
      if (deps.mainSessionId() !== sessionId || panel() !== null) ctx.uiWorkspace.openSession(sessionId)
      deps.showFile(sessionId, appPath)
    }
    const item = current()
    if (item.kind === 'open') finish(item.key, { opened: true })
    else update(now => (now.opened ? now : { ...now, opened: true }))
  }
  const exhibit = (): void => {
    const now = state()
    const item = current()
    if (item.kind !== 'exhibit' || now.appPath === null || now.sessionId === null) return
    const work: ExhibitInput = {
      title: t(exhibitTitleKey(chapterOf(item).id)),
      workspaceId: now.workspaceId ?? deps.workspaceOf(now.sessionId) ?? '',
      sessionId: now.sessionId,
      path: now.appPath,
    }
    deps.world.set(withExhibit(deps.world.getSnapshot(), work, Date.now(), deps.exhibitId()).state)
    finish(item.key)
  }
  const actions = {
    start: () => {
      closeDialog()
      update(withTutorialStarted)
      enterTown()
    },
    pause: () => { stop('paused') },
    skip: () => { stop('skipped') },
    reset: () => {
      closeDialog()
      update(withTutorialReset)
      setLive({ moving: false })
      if (active()) enterTown()
    },
    setMode: (mode) => {
      if (!active()) return
      if (mode === 'town') enterTown()
      else void enterStudio()
    },
    goToSite,
    enterStudio: () => { void enterStudio() },
    foldTalk: (folded) => {
      update(now => (now.talkFolded === folded ? now : { ...now, talkFolded: folded }))
      deps.link.whenReady((engine) => { engine.focus() })
    },
    openDialog: (kind) => {
      deps.link.engine?.stop()
      deps.closeSpeech()
      dialog.set(kind)
    },
    jump: (index) => {
      closeDialog()
      update(now => withStep(now, index))
      refreshDoor()
      const now = state()
      if (now.mode === 'studio') void enterStudio()
    },
    openChapter: (chapter) => {
      if (!active()) { actions.start(); return }
      if (chapter === current().chapter) { void enterStudio(); return }
      update(now => withStep(now, firstUndoneOf(chapter, now.done)))
      enterTown()
    },
    focusInput: () => {
      const sessionId = state().sessionId
      if (sessionId !== null) deps.focusComposer(sessionId)
    },
    setAskPhase: (phase) => { update(now => (now.askPhase === phase ? now : { ...now, askPhase: phase })) },
    saveDraft: (key, draft, caret) => { update(now => withDraft(now, key, draft, caret)) },
    noteSubmitted: (key, text) => {
      const sessionId = state().sessionId
      if (!active() || sessionId === null || current().key !== key) return
      update(now => ({
        ...withDraft(now, key, text), trouble: null, pending: { step: key, sessionId, text, since: Date.now() },
      }))
      // 벌써 끝났을 수도 있다(아주 짧은 답): 목록이 다시 오지 않아도 한 번 본다.
      watchRun()
    },
    openApp: () => { void openApp(false) },
    openInBrowser: () => { void openApp(true) },
    confirmStep: () => {
      const item = current()
      if (item.kind === 'try' || item.kind === 'confirm') finish(item.key)
    },
    exhibit,
    clearTrouble: () => { update(now => (now.trouble === null ? now : { ...now, trouble: null })) },
    nextChapter: () => {
      closeDialog()
      update(withNextChapter)
      setLive({ moving: false })
      if (state().status === 'finished') { dialog.set('journey'); return }
      enterTown()
    },
    openGallery: () => {
      closeDialog()
      deps.openGallery()
    },
  } satisfies Omit<TutorialInjected, 'hooks'>

  const hooks = { tutorial: store, live }
  const talkShown = (): boolean =>
    deps.inWorld() && (active() || state().status === 'new' || state().status === 'paused') && !state().talkFolded
  return {
    store,
    live,
    injected: { hooks, ...actions },
    dialogs: { hooks: { ...hooks, tutorialDialog: dialog }, ...actions, closeDialog },
    target,
    intercept: (id) => {
      const goal = target()
      if (goal === null || goal.id !== id || !deps.inWorld()) return false
      reach()
      return true
    },
    onRest: (hero) => {
      if (!active()) return
      const near = nearDoor(hero)
      // 걸어가던 길이 문 앞에서 끝나면 엔진이 대상에 닿았다고 따로 알린다(`intercept`). 방향키로 걸어온 도착은 여기서 받는다.
      if (near && !live.getSnapshot().atDoor && !live.getSnapshot().moving) { reach(); return }
      setLive({ atDoor: near, moving: near ? live.getSnapshot().moving : false })
    },
    onWalk: (toward) => {
      if (!active()) return
      const goal = target()
      setLive({ moving: goal !== null && toward === goal.id })
    },
    confirmKey: () => {
      if (!talkShown()) return false
      const talk = townTalk(state(), live.getSnapshot())
      if (talk.action === 'start') actions.start()
      else if (talk.action === 'go') goToSite()
      else if (talk.action === 'enter') void enterStudio()
      else if (talk.action === 'result') dialog.set('end')
      return true
    },
    escapeKey: () => {
      if (!talkShown()) return false
      actions.foldTalk(true)
      return true
    },
  }
}
