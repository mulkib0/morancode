/**
 * 튜토리얼을 앱에 잇는다. 진행 저장소 하나를 두고 마을 탐험과 나란히 실습이 같이 읽게 하며, 실제 기능에 건다:
 * 실습 대화(기본 작업 폴더의 대화 하나), `school-bio-atlas/` 프로젝트 준비·검사·미리보기, Git/GitHub·Vercel·Supabase
 * 실전 연동, 전시관, 그리고 Host의 튜토리얼 지침(`worldTutorial.setStep`). 실전(`live`)과 모의(`sim`) 진도는 분리한다.
 */
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-api-remotes/client'
import type { WorkspaceId } from '@deepseek-ai/dsh-api-workspace-controller/client'
import { createSnapshotStore, type ObservableSnapshot, type SnapshotStore } from '@deepseek-ai/dsh-client-store'
import type {} from '@deepseek-ai/dsh-client-ui-settings/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar-right/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { TypertRemoteContribution } from '@deepseek-ai/dsh-typert-protocol'
import type { InterviewClientService } from '@morancode/interview/client'
import type { InterviewReadSnapshot } from '@morancode/interview/types'
import type {} from '@morancode/world/remote'
import type { TutorialStepRequest } from '../../types.ts'
import { layerOf, type AreaId, type PlaceId } from '../engine/map.ts'
import type { PlazaLink } from '../link.ts'
import type { TurnResult } from '../results.ts'
import type { WorldBuilding } from '../service.ts'
import { withExhibit, type ExhibitInput, type HeroPlace, type WorldState, type WorldView } from '../state.ts'
import type { Town } from '../town.ts'
import type { TutorialDialogInjected, TutorialDialogKind, TutorialInjected } from './contract.ts'
import {
  chapterOf, CHAPTERS, firstStepOf, firstUndoneOf, stepAt, stepIndexOf, STEPS, type CourseStep, type StepKey,
} from './course.ts'
import type { TutorialKey } from './locales/index.ts'
import { targetOf, type QuestTarget, type QuestTranslate } from './quest.ts'
import {
  activeDone, activePassed, createTutorialStore, tutorialStorageKey, withDraft, withLiveInterviewPatch,
  withLivePatch, withNextChapter, withSimInterviewPatch, withStep, withStepDone, withTrack, withTutorialReset,
  withTutorialStarted, withTutorialStopped,
  type TutorialState, type TutorialTrouble,
} from './state.ts'
import { exhibitTitleKey, INITIAL_LIVE, townTalk, type TutorialLive } from './talk.ts'

const INTERVIEW_PACKAGE = '@morancode/interview'
const INTERVIEW_PRD_REL_PATH = 'school-bio-atlas-plan/PRD.md'

/** 문 앞이라고 보는 거리(지도 px). */
const DOOR_REACH = 54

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
  readonly cwdOf?: (sessionId: string) => string | undefined
  readonly submitPrompt?: (sessionId: SessionId, text: string) => boolean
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
  const enabled = (): boolean => !deps.world.getSnapshot().off && !deps.world.getSnapshot().tutorialOff
  const active = (): boolean => enabled() && state().status === 'active'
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
  const nearDoor = (hero: { readonly x: number; readonly y: number; readonly area?: AreaId }): boolean => {
    if (hero.area !== undefined && layerOf(hero.area) !== 'shore') return false
    const goal = target()
    return goal !== null && Math.hypot(hero.x - goal.spot.x, hero.y - goal.spot.y) < DOOR_REACH
  }
  const refreshDoor = (): void => { setLive({ atDoor: nearDoor(deps.world.getSnapshot().hero) }) }

  // ---- Host Remote 다리 ----
  type FullWorldRemote = Context['remote']['worldTutorial']
  type TutorialRemoteClient = Partial<FullWorldRemote> & Pick<FullWorldRemote, 'setStep'>
  let tutorRemote: TutorialRemoteClient | null = null

  const remoteErrorText = (err: unknown): string => {
    if (typeof err === 'string' && err.trim() !== '') return err
    if (err instanceof Error) return err.message
    if (typeof err === 'object' && err !== null && 'message' in err && typeof err.message === 'string') return err.message
    return t('tutorial.live.actionFailed')
  }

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
  const sessionContextArg = (sessionId: string): { sessionId: string; workspaceRoot: string | null } => ({
    sessionId,
    workspaceRoot: deps.cwdOf?.(sessionId) ?? null,
  })
  const prepareLiveWorkspace = async (sessionId: string): Promise<void> => {
    if (tutorRemote?.prepareProject === undefined) return
    try {
      const res = await tutorRemote.prepareProject(sessionContextArg(sessionId))
      if (!res.ok) return
      const info = res.value
      update((now) => {
        const nextApp = info.exists && now.appPath === null ? info.appPath : now.appPath
        const withDir = withLivePatch(now, { projectDir: info.projectDir })
        return nextApp === withDir.appPath ? withDir : { ...withDir, appPath: nextApp }
      })
    } catch (error) {
      console.error('moran-world: preparing school-bio-atlas failed', error)
    }
  }
  const refreshPreview = async (): Promise<void> => {
    const now = state()
    if (now.track !== 'live' || now.sessionId === null || tutorRemote?.inspectApp === undefined) return
    try {
      const expectedMemo = now.liveInterview.memoGuidanceCopy
      const res = await tutorRemote.inspectApp({
        ...sessionContextArg(now.sessionId),
        step: current().key,
        appPath: now.appPath,
        ...(expectedMemo ? { expectedMemoPrompt: expectedMemo } : {}),
      })
      if (!res.ok) return
      const info = res.value
      setLive({
        previewHtml: info.packedHtml,
        previewVersion: info.version,
        previewChecks: info.checks,
        missingReasons: info.missingReasons,
        secretIssues: info.secretIssues,
      })
      update((curr) => {
        let next = withLivePatch(curr, { projectDir: info.projectDir })
        if (info.exists && next.appPath !== info.appPath) next = { ...next, appPath: info.appPath }
        if (
          chapterOf(current()).id === 'interview'
          && info.contentSha256
          && next.liveInterview.approvedVersion < 1
          && next.liveInterview.appHashBeforeApproval === null
        ) {
          next = withLiveInterviewPatch(next, { appHashBeforeApproval: info.contentSha256 })
        }
        return next
      })
    } catch (error) {
      console.error('moran-world: inspecting tutorial app failed', error)
    }
  }
  const refreshEnv = async (): Promise<void> => {
    const now = state()
    if (now.track !== 'live' || now.sessionId === null || tutorRemote?.checkEnvironment === undefined) return
    setLive({ envBusy: true })
    try {
      const res = await tutorRemote.checkEnvironment(sessionContextArg(now.sessionId))
      if (res.ok) {
        const env = res.value
        setLive({ env, envBusy: false })
        update((curr) => {
          const patch: Partial<typeof curr.live> = { projectDir: env.projectDir }
          const v1 = env.git.commits.at(-1)?.shortHash
          const v2 = env.git.commits.length >= 2 ? env.git.commits[0]?.shortHash : undefined
          return withLivePatch(curr, {
            ...patch,
            ...(env.git.remoteUrl ? { repoUrl: env.git.remoteUrl } : {}),
            ...(v1 && curr.live.v1Commit === null ? { v1Commit: v1 } : {}),
            ...(v2 && curr.live.v2Commit === null ? { v2Commit: v2 } : {}),
          })
        })
      } else {
        setLive({ envBusy: false })
      }
    } catch (error) {
      console.error('moran-world: checking CLI environment failed', error)
      setLive({ envBusy: false })
    }
  }

  const showChat = (chat: boolean): void => {
    setLive({ chat })
    const sidebar = ctx.get('sidebarRight')
    if (!chat && sidebar?.mounted.getSnapshot() === state().sessionId && sidebar.isExpanded()) sidebar.toggleExpanded()
  }
  let entering = false
  const enterStudio = async (): Promise<void> => {
    if (!active() || entering) return
    entering = true
    try {
      const sessionId = await ensureSession()
      if (sessionId === null || !active() || state().sessionId !== sessionId) return
      closeDialog()
      deps.closeSpeech()
      const chapter = chapterOf(current()).id
      update(now => ({ ...now, mode: 'studio', arrived: now.arrived[chapter] === true ? now.arrived : { ...now.arrived, [chapter]: true } }))
      setLive({ moving: false })
      ctx.uiWorkspace.openSession(sessionId)
      refreshSession()
      showChat(false)
      if (state().track === 'live') {
        await prepareLiveWorkspace(sessionId)
        if (current().key === 'enableInterview' && (interviewClient !== null || checkInterviewEnabled !== null)) void refreshInterview()
        void refreshPreview()
        void refreshEnv()
      }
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
  let enterOnArrival = false
  const reach = (): void => {
    const item = current()
    const chapter = chapterOf(item).id
    const goal = targetOf(item, deps.standing.getSnapshot())
    const first = state().arrived[chapter] !== true
    setLive({ moving: false, atDoor: true })
    update(now => ({ ...now, arrived: first ? { ...now.arrived, [chapter]: true } : now.arrived, talkFolded: false }))
    if (first) deps.burstAt(goal.spot.x, goal.spot.y)
    if (enterOnArrival) { enterOnArrival = false; void enterStudio(); return }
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
  const finish = (key: StepKey): void => {
    const before = state()
    const alreadyDone = activeDone(before)[key] !== undefined
    update(now => withStepDone(now, key, Date.now()))
    const after = state()
    if (!alreadyDone) deps.say(t('tutorial.notice.stepDone', { short: t(`tutorial.step.${key}.short`) }))
    if (after.chapterEnd && !before.chapterEnd) dialog.set('end')
  }
  const pass = (key: StepKey, change: Partial<TutorialState> = {}): void => {
    update((now) => {
      if (now.track === 'sim') {
        return { ...now, ...change, simPassed: { ...now.simPassed, [key]: true } }
      }
      return { ...now, ...change, passed: { ...now.passed, [key]: true } }
    })
  }
  /** 보낸 요청이 끝났다: 턴 끝과 실제 앱 파일 검사를 거쳐 걸음을 끝내거나 막힌 까닭을 남긴다. */
  let settling = false
  const settle = async (): Promise<void> => {
    const pending = state().pending
    if (pending === null || settling) return
    settling = true
    try {
      const item = STEPS.find(entry => entry.key === pending.step)
      const sessionId = pending.sessionId as SessionId
      const last = (await deps.readTurns(sessionId, true)).at(-1)
      if (state().pending !== pending) return
      const trouble = troubleOf(last?.end)
      if (item === undefined || last === undefined || trouble !== null) {
        update(now => ({ ...now, pending: null, trouble: trouble ?? 'failed' }))
        return
      }
      const files = await deps.existingFiles(sessionId, deps.candidatePaths(last, sessionId))
      if (state().pending !== pending) return
      const known = state().appPath
      const atlasHtml = files.find(path => isHtml(path) && path.includes('school-bio-atlas'))
      const app = atlasHtml ?? (known !== null && files.includes(known) ? known : files.find(isHtml))

      if (state().track === 'live' && tutorRemote?.inspectApp !== undefined) {
        const expectedMemo = state().liveInterview.memoGuidanceCopy
        const res = await tutorRemote.inspectApp({
          ...sessionContextArg(sessionId),
          step: item.key,
          appPath: app ?? known ?? null,
          ...(expectedMemo ? { expectedMemoPrompt: expectedMemo } : {}),
        })
        if (state().pending !== pending) return
        if (!res.ok) {
          update(now => ({ ...now, pending: null, trouble: 'failed' }))
          return
        }
        const info = res.value
        setLive({
          previewHtml: info.packedHtml,
          previewVersion: info.version,
          previewChecks: info.checks,
          missingReasons: info.missingReasons,
          secretIssues: info.secretIssues,
        })
        if (!info.exists) {
          update(now => ({ ...now, pending: null, trouble: 'nofile' }))
          return
        }
        if (info.secretIssues.length > 0) {
          update(now => withLivePatch({ ...now, pending: null, trouble: 'secret', appPath: info.appPath }, { projectDir: info.projectDir }))
          return
        }
        if (!info.ready) {
          update(now => withLivePatch(
            { ...now, pending: null, trouble: 'incomplete', appPath: info.appPath },
            { projectDir: info.projectDir },
          ))
          return
        }
        if (item.key === 'permission') {
          update(now => withLivePatch(
            { ...now, pending: null, trouble: null, appPath: info.appPath },
            { projectDir: info.projectDir, supabaseDeployed: false },
          ))
        } else {
          pass(item.key, {
            pending: null,
            trouble: null,
            appPath: info.appPath,
            live: { ...state().live, projectDir: info.projectDir },
          })
        }
        void refreshEnv()
        return
      }

      if (app === undefined) {
        update(now => ({ ...now, pending: null, trouble: 'nofile' }))
        return
      }
      pass(item.key, { pending: null, trouble: null, appPath: app })
    } catch (error) {
      if (state().pending !== pending) return
      console.error('moran-world: reading the tutorial turn failed', error)
      update(now => ({ ...now, pending: null, trouble: 'failed' }))
    } finally {
      settling = false
    }
  }
  let wasRunning: boolean | undefined
  let awaitingImplTurn = false
  let interviewClient: InterviewClientService | null = null
  let checkInterviewEnabled: (() => Promise<boolean>) | null = null
  let setInterviewBundleEnabled: ((on: boolean) => Promise<boolean>) | null = null
  let refreshingInterview = false
  let lastAppliedSnap: InterviewReadSnapshot | null = null
  let lastAppUnchanged = true

  const applyInterviewSnapshot = (snap: InterviewReadSnapshot | null, pluginEnabled: boolean, appUnchanged: boolean): void => {
    setLive({ interviewSnapshot: snap })
    update((curr) => {
      const s = snap?.state
      const memoCopy = s?.confirmedGuidanceCopy[0]
        ?? s?.decisions.find(d => d.exactGuidanceCopy)?.exactGuidanceCopy
        ?? ''
      const approvedVer = s?.latestApproval?.version ?? 0
      const ch7ApprovedVer = s?.latestApproval && curr.step >= stepIndexOf('own') && approvedVer >= 2
        ? approvedVer
        : curr.liveInterview.ch7ExtendedApprovedVersion
      let next = withLiveInterviewPatch(curr, {
        pluginEnabled,
        phase: s?.phase ?? (pluginEnabled ? 'idle' : 'disabled'),
        decisionCount: s?.questionCount ?? 0,
        prdPath: s?.prdRelativePath ?? INTERVIEW_PRD_REL_PATH,
        prdExists: s?.prdExists ?? false,
        prdSha256: s?.prdSha256 ?? null,
        approvedVersion: approvedVer,
        approvedSha256: s?.latestApproval?.sha256 ?? null,
        externalModified: s?.externalModified ?? false,
        memoGuidanceCopy: memoCopy,
        requirementsCount: s?.requirements.length ?? 0,
        criteriaCount: s?.criteria.length ?? 0,
        handoffSentCount: s?.implementationSentCount ?? 0,
        ch7ExtendedApprovedVersion: ch7ApprovedVer,
      })
      if (next.track === 'live') {
        const nextPassed = { ...next.passed }
        if (pluginEnabled) nextPassed.enableInterview = true
        if ((s?.questionCount ?? 0) >= 2 && memoCopy !== '' && appUnchanged) {
          nextPassed.interview = true
        }
        if (s?.prdExists && (s.requirements.length >= 1) && (s.criteria.length >= 1) && appUnchanged) {
          nextPassed.draftPrd = true
        }
        if (approvedVer >= 1 && !s?.externalModified && s?.prdSha256 === s?.latestApproval?.sha256) {
          nextPassed.approvePrd = true
        } else if (s?.externalModified) {
          delete nextPassed.approvePrd
          delete nextPassed.usePrd
        }
        next = { ...next, passed: nextPassed }
      }
      return next
    })
  }

  const refreshInterview = async (): Promise<void> => {
    if (refreshingInterview) return
    const now = state()
    if (now.track !== 'live') return
    refreshingInterview = true
    try {
      const pluginEnabled = (checkInterviewEnabled ? await checkInterviewEnabled() : false) || interviewClient !== null
      let appUnchanged = true
      if (
        chapterOf(current()).id === 'interview'
        && now.sessionId !== null
        && tutorRemote?.inspectApp !== undefined
        && now.liveInterview.approvedVersion < 1
      ) {
        try {
          const check = await tutorRemote.inspectApp({
            ...sessionContextArg(now.sessionId),
            step: current().key,
            appPath: now.appPath,
          })
          const sha = check.ok ? check.value.contentSha256 : null
          if (sha) {
            const baseline = state().liveInterview.appHashBeforeApproval
            if (baseline === null) {
              update(curr => curr.liveInterview.appHashBeforeApproval === null
                ? withLiveInterviewPatch(curr, { appHashBeforeApproval: sha })
                : curr)
            } else if (sha !== baseline) {
              appUnchanged = false
            }
          }
        } catch {
          // Ignore transient stat error during live refresh.
        }
      }
      lastAppUnchanged = appUnchanged
      if (interviewClient === null || now.sessionId === null) {
        lastAppliedSnap = null
        applyInterviewSnapshot(null, pluginEnabled, appUnchanged)
        return
      }
      try {
        const snap = await interviewClient.syncSession(
          now.sessionId,
          now.live.projectDir ?? undefined,
          'tutorial',
          chapterOf(current()).id,
        )
        lastAppliedSnap = snap
        applyInterviewSnapshot(snap, pluginEnabled, appUnchanged)
      } catch {
        lastAppliedSnap = null
        applyInterviewSnapshot(null, pluginEnabled, appUnchanged)
      }
    } finally {
      refreshingInterview = false
    }
  }

  ctx.inject(['interview'], (scope) => {
    const svc = scope.interview ?? null
    interviewClient = svc
    if (svc !== null) {
      void refreshInterview()
      const off = svc.store.subscribe(() => {
        if (!active() || refreshingInterview) return
        const now = state()
        if (now.track !== 'live' || now.sessionId === null) return
        const snap = svc.store.getSnapshot().bySession[now.sessionId] ?? null
        if (snap === lastAppliedSnap) return
        if (
          chapterOf(current()).id === 'interview'
          && now.liveInterview.approvedVersion < 1
          && tutorRemote?.inspectApp !== undefined
        ) {
          void refreshInterview()
          return
        }
        lastAppliedSnap = snap
        applyInterviewSnapshot(snap, true, lastAppUnchanged)
      })
      scope.effect(() => () => {
        off()
        if (interviewClient === svc) interviewClient = null
      }, 'moran-world: interview client listener')
    }
  })

  ctx.inject(['remote', 'remote.pluginManager'], (scope) => {
    checkInterviewEnabled = async () => {
      try {
        const res = await scope.remote.pluginManager.listBundles()
        if (!res.ok) return interviewClient !== null
        return res.value.some(bundle => bundle.name === INTERVIEW_PACKAGE && bundle.enabled)
      } catch {
        return interviewClient !== null
      }
    }
    setInterviewBundleEnabled = async (on: boolean) => {
      const outcome = await scope.remote.pluginManager.setBundleEnabled(INTERVIEW_PACKAGE, on)
      if (outcome.ok) return outcome.value.application === 'applied'
      throw new Error(remoteErrorText(outcome.error))
    }
    scope.effect(() => () => {
      checkInterviewEnabled = null
      setInterviewBundleEnabled = null
    }, 'moran-world: interview pluginManager binding')
  })

  const watchRun = (): void => {
    refreshSession()
    const now = state()
    const running = live.getSnapshot().running
    const before = wasRunning
    wasRunning = running
    if (now.sessionId === null) return
    if (!running && now.pending !== null && (before === true || before === undefined)) {
      awaitingImplTurn = false
      void settle()
    }
    if (!running && before === true && now.track === 'live') {
      const itemKey = current().key
      if (chapterOf(current()).id === 'interview' || itemKey === 'permission' || itemKey === 'own') {
        void refreshInterview()
      }
    }
    if (!active()) return
    const item = current()
    const lockedPhase = now.liveInterview.phase === 'interviewing'
      || now.liveInterview.phase === 'drafting'
      || now.liveInterview.phase === 'review'
      || now.liveInterview.phase === 'stale'
      || now.liveInterview.phase === 'approved'
      || now.liveInterview.phase === 'preparing'
    const inInterviewDesignPhase = chapterOf(item).id === 'interview'
      || ((item.key === 'permission' || item.key === 'own') && lockedPhase && !awaitingImplTurn)
    const aiEditable = !inInterviewDesignPhase && (
      item.kind === 'write'
      || (now.track === 'live' && (item.key === 'permission' || item.key === 'question'))
    )
    if (running && before === false && now.pending === null && aiEditable && !now.chapterEnd) {
      // 실제 대화 서비스가 수락해 턴이 시작된 뒤에만 기다린다.
      update(value => ({
        ...value, trouble: null,
        pending: { step: item.key, sessionId: now.sessionId ?? '', text: value.drafts[item.key] ?? '', since: Date.now() },
      }))
    }
  }

  // ---- Host의 튜토리얼 지침 ----
  let pushStep: ((request: TutorialStepRequest) => void) | null = null
  let pushed = ''
  let pushedSession: string | null = null
  const syncHost = (): void => {
    const push = pushStep
    if (push === null) return
    const now = state()
    const sessionId = active() ? now.sessionId : null
    const selection = now.atlas.photo === 'bug' && now.atlas.place < 0 ? {} : { photo: now.atlas.photo, place: now.atlas.place }
    const liveContext: Partial<TutorialStepRequest> = now.track === 'live'
      ? {
        mode: 'live',
        ...(now.live.projectDir ? { projectDir: now.live.projectDir } : {}),
        ...(now.live.repoUrl ? { githubRepo: now.live.repoUrl } : {}),
        ...(now.live.vercelUrl ? { vercelUrl: now.live.vercelUrl } : {}),
        ...(now.live.supabaseUrl ? { supabaseUrl: now.live.supabaseUrl } : {}),
        ...(now.live.classId ? { classId: now.live.classId } : {}),
      }
      : { mode: 'sim' }
    const request: TutorialStepRequest | null = sessionId === null
      ? null
      : { sessionId, step: stepAt(now.step).key, appPath: now.appPath, ...selection, ...liveContext }
    const signature = JSON.stringify(request)
    if (signature === pushed) return
    if (pushedSession !== null && pushedSession !== sessionId) push({ sessionId: pushedSession, step: null, appPath: null })
    if (request !== null) push(request)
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
    const remoteClient: TutorialRemoteClient = scope.remote.worldTutorial
    tutorRemote = remoteClient
    pushStep = (request) => {
      remoteClient.setStep(request).then(
        (result) => { if (!result.ok) console.error('moran-world: the tutorial step did not reach the Host', result.error) },
        (error: unknown) => { console.error('moran-world: the tutorial step did not reach the Host', error) },
      )
    }
    pushed = ''
    syncHost()
    if (active() && state().track === 'live' && state().sessionId !== null) {
      void prepareLiveWorkspace(state().sessionId as string).then(() => refreshPreview())
      void refreshEnv()
    }
    scope.effect(() => () => {
      tutorRemote = null
      pushStep = null
      pushed = ''
      pushedSession = null
    }, 'moran-world: tutorial step for the Host')
  })

  // ---- 실습 대화의 시작 화면과 입력창 자리 표시 ----
  let claimed: { readonly sessionId: string; readonly release: () => void } | null = null
  let placed: { readonly sessionId: string; readonly text: string } | null = null
  const syncComposer = (): void => {
    const conversation = ctx.get('conversation')
    if (conversation === undefined) return
    const now = state()
    const sessionId = active() ? now.sessionId : null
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
    claimed = null
    placed = null
    syncComposer()
  })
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
    const mode = deps.inWorld() ? 'town' : panel() === null ? 'studio' : state().mode
    if (mode !== state().mode) update(now => ({ ...now, mode }))
  }), 'moran-world: tutorial follows the selected panel')
  ctx.effect(() => deps.standing.subscribe(refreshDoor), 'moran-world: tutorial destination follows the greenhouse')
  ctx.effect(() => store.subscribe(() => { syncHost(); refreshDoor(); refreshSession() }), 'moran-world: tutorial state fan-out')
  refreshDoor()
  watchRun()
  // 마을·튜토리얼을 숨기면 일반 대화에 실습 지침이나 자리 표시가 남지 않게 한다.
  ctx.effect(() => {
    let visible = enabled()
    return deps.world.subscribe(() => {
      if (visible === enabled()) return
      visible = enabled()
      if (!visible) {
        closeDialog()
        enterOnArrival = false
        setLive({ moving: false })
      }
      syncHost()
      syncComposer()
      refreshDoor()
    })
  }, 'moran-world: tutorial visibility')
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

  // ---- 실전 연동 액션 ----
  const runLiveAction = async <T>(
    busyName: string,
    work: (sessionId: string, remote: TutorialRemoteClient) => Promise<T>,
  ): Promise<T | null> => {
    const sessionId = await ensureSession()
    if (sessionId === null || tutorRemote === null) {
      setLive({ actionBusy: null, actionError: t('tutorial.live.hostUnavailable') })
      return null
    }
    setLive({ actionBusy: busyName, actionError: null })
    try {
      return await work(sessionId, tutorRemote)
    } catch (error) {
      setLive({ actionError: remoteErrorText(error) })
      return null
    } finally {
      setLive({ actionBusy: null })
    }
  }

  const gitInspect = async (): Promise<void> => {
    await runLiveAction('gitInspect', async (sessionId, remote) => {
      if (remote.gitInspectFiles === undefined) return
      const res = await remote.gitInspectFiles(sessionContextArg(sessionId))
      if (res.ok) setLive({ gitFiles: res.value })
      else setLive({ actionError: remoteErrorText(res.error) })
    })
  }
  const gitPrepare = async (files: readonly string[]): Promise<void> => {
    await runLiveAction('gitPrepare', async (sessionId, remote) => {
      if (remote.gitPrepareRepo === undefined) return
      const res = await remote.gitPrepareRepo({ ...sessionContextArg(sessionId), files })
      if (!res.ok) { setLive({ actionError: remoteErrorText(res.error) }); return }
      if (!res.value.ok) { setLive({ actionError: res.value.error ?? t('tutorial.live.actionFailed') }); return }
      if (current().key === 'prep') pass('prep')
      await refreshEnv()
      await gitInspect()
    })
  }
  const gitCommit = async (
    message: string,
    options: {
      readonly tag?: string
      readonly push?: boolean
      readonly createRemote?: boolean
      readonly repoName?: string
      readonly visibility?: 'private' | 'public'
    } = {},
  ): Promise<void> => {
    await runLiveAction('gitCommit', async (sessionId, remote) => {
      if (remote.gitCommitAndPush === undefined) return
      const res = await remote.gitCommitAndPush({
        ...sessionContextArg(sessionId),
        message,
        push: options.push === true,
        createRemote: options.createRemote === true,
        ...(options.tag === undefined ? {} : { tag: options.tag }),
        ...(options.repoName === undefined ? {} : { repoName: options.repoName }),
        ...(options.visibility === undefined ? {} : { visibility: options.visibility }),
      })
      if (!res.ok) { setLive({ actionError: remoteErrorText(res.error) }); return }
      const out = res.value
      if (!out.ok) { setLive({ actionError: out.error ?? t('tutorial.live.actionFailed') }); return }
      const key = current().key
      const livePatch = {
        ...(out.remoteUrl ? { repoUrl: out.remoteUrl } : {}),
        ...(options.repoName ? { repoName: options.repoName } : {}),
        ...(key === 'commit' ? { v1Commit: out.shortHash ?? out.commitHash } : {}),
        ...(key === 'second' ? { v2Commit: out.shortHash ?? out.commitHash } : {}),
      }
      if (key === 'commit' || key === 'second') {
        pass(key, {
          atlas: { ...state().atlas, ...(key === 'commit' ? { commit: message } : {}) },
          live: { ...state().live, ...livePatch },
        })
      } else {
        update(now => withLivePatch(now, livePatch))
      }
      await refreshEnv()
    })
  }
  const gitCompare = async (baseRef?: string, headRef?: string): Promise<void> => {
    await runLiveAction('gitCompare', async (sessionId, remote) => {
      if (remote.gitCompareVersions === undefined) return
      const res = await remote.gitCompareVersions({
        ...sessionContextArg(sessionId),
        ...(baseRef === undefined ? {} : { baseRef }),
        ...(headRef === undefined ? {} : { headRef }),
      })
      if (!res.ok) { setLive({ actionError: remoteErrorText(res.error) }); return }
      if (!res.value.ok) { setLive({ actionError: res.value.error ?? t('tutorial.live.actionFailed') }); return }
      setLive({ gitCompare: res.value })
      if (current().key === 'compare') pass('compare', { atlas: { ...state().atlas, compared: true } })
    })
  }
  const vercelDeploy = async (
    options: { readonly confirmPublic: boolean; readonly projectName?: string; readonly team?: string },
  ): Promise<void> => {
    await runLiveAction('vercelDeploy', async (sessionId, remote) => {
      if (remote.vercelDeploy === undefined) return
      const res = await remote.vercelDeploy({
        ...sessionContextArg(sessionId),
        confirmPublic: options.confirmPublic,
        ...(options.projectName === undefined ? {} : { projectName: options.projectName }),
        ...(options.team === undefined ? {} : { team: options.team }),
      })
      if (!res.ok) { setLive({ actionError: remoteErrorText(res.error) }); return }
      const out = res.value
      const hasSupabaseApp = state().live.classId !== null
        && live.getSnapshot().previewChecks.some(c => c.id === 'supabaseSdk' && c.ok)
      const supabaseDeployed = out.ok && out.publiclyReachable && hasSupabaseApp
      update(now => withLivePatch(now, {
        ...(options.projectName ? { vercelProject: options.projectName } : {}),
        ...(out.url ? { vercelUrl: out.url } : {}),
        vercelPublic: out.publiclyReachable,
        ...(supabaseDeployed ? { supabaseDeployed: true } : {}),
      }))
      if (!out.ok) {
        setLive({ actionError: out.error ?? t('tutorial.live.vercelBlocked') })
        return
      }
      if (current().key === 'deploy' || (current().key === 'permission' && supabaseDeployed)) pass(current().key)
    })
  }
  const vercelVerify = async (url: string): Promise<void> => {
    await runLiveAction('vercelVerify', async (_sessionId, remote) => {
      if (remote.vercelVerifyUrl === undefined) return
      const res = await remote.vercelVerifyUrl({ url })
      if (!res.ok) { setLive({ actionError: remoteErrorText(res.error) }); return }
      const out = res.value
      const hasSupabaseApp = state().live.classId !== null
        && live.getSnapshot().previewChecks.some(c => c.id === 'supabaseSdk' && c.ok)
      const supabaseDeployed = out.ok && out.publiclyReachable && hasSupabaseApp
      update(now => withLivePatch(now, {
        vercelUrl: url,
        vercelPublic: out.publiclyReachable,
        ...(supabaseDeployed ? { supabaseDeployed: true } : {}),
      }))
      if (!out.ok) {
        setLive({ actionError: out.error ?? t('tutorial.live.vercelBlocked') })
        return
      }
      if (current().key === 'deploy' || (current().key === 'permission' && supabaseDeployed)) pass(current().key)
    })
  }
  const supabaseProvision = async (options: { readonly projectRef: string; readonly classTitle?: string }): Promise<void> => {
    await runLiveAction('supabaseProvision', async (sessionId, remote) => {
      if (remote.supabaseProvision === undefined) return
      const existingClassId = state().live.classId ?? undefined
      const res = await remote.supabaseProvision({
        ...sessionContextArg(sessionId),
        projectRef: options.projectRef,
        ...(existingClassId === undefined ? {} : { classId: existingClassId }),
        ...(options.classTitle === undefined ? {} : { classTitle: options.classTitle }),
      })
      if (!res.ok) { setLive({ actionError: remoteErrorText(res.error) }); return }
      const out = res.value
      if (!out.ok) { setLive({ actionError: out.error ?? t('tutorial.live.actionFailed') }); return }
      update(now => withLivePatch(now, {
        supabaseRef: out.projectRef,
        supabaseUrl: out.supabaseUrl,
        classId: out.classId,
        supabaseDeployed: false,
        teacherEmail: out.teacherEmail,
        team1Email: out.team1Email,
        team2Email: out.team2Email,
      }))
      setLive({
        demoCredentials: {
          teacherEmail: out.teacherEmail,
          teacherPassword: out.teacherPassword,
          team1Email: out.team1Email,
          team1Password: out.team1Password,
          team2Email: out.team2Email,
          team2Password: out.team2Password,
        },
      })
      await refreshPreview()
    })
  }
  const supabaseAudit = async (): Promise<void> => {
    await runLiveAction('supabaseAudit', async (sessionId, remote) => {
      const { supabaseRef, classId } = state().live
      if (supabaseRef === null || classId === null || remote.supabaseAudit === undefined) return
      const res = await remote.supabaseAudit({ ...sessionContextArg(sessionId), projectRef: supabaseRef, classId })
      if (!res.ok) { setLive({ actionError: remoteErrorText(res.error) }); return }
      const audit = res.value
      setLive({ supabaseAudit: audit })
      if (!audit.ok) { setLive({ actionError: audit.error ?? t('tutorial.live.actionFailed') }); return }
      const stepKey = current().key
      if (stepKey === 'submit' && audit.team1Count >= 1 && audit.team2Count >= 1 && audit.storagePhotos >= 1) {
        pass('submit', { atlas: { ...state().atlas, submitted: 3 } })
      } else if (stepKey === 'approve' && audit.approved === 1 && audit.pending >= 1) {
        pass('approve', { atlas: { ...state().atlas, approved: 1 } })
      } else if (stepKey === 'publish' && audit.approved >= 2) {
        pass('publish', { atlas: { ...state().atlas, approved: 2 } })
      }
    })
  }

  // ---- 동작 ----
  const stop = (status: 'paused' | 'skipped'): void => {
    closeDialog()
    update(now => withTutorialStopped(now, status))
    setLive({ moving: false })
    if (state().status === 'finished') { deps.chooseView('work'); return }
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
      showChat(true)
      deps.showFile(sessionId, appPath)
    }
    update(now => (now.opened ? now : { ...now, opened: true }))
  }
  const exhibit = async (): Promise<void> => {
    const now = state()
    const item = current()
    const { sessionId, appPath, atlas } = now
    if (item.kind !== 'exhibit' || sessionId === null) return
    if (item.key === 'exhibit' ? atlas.place < 0 : !atlas.inspected) return
    if (appPath === null || (await deps.existingFiles(sessionId, [appPath])).length === 0) {
      deps.say(t('tutorial.open.missing'))
      return
    }
    if (now !== state()) return
    const work: ExhibitInput = {
      title: (item.key === 'save' && atlas.title) || t(exhibitTitleKey(chapterOf(item).id)),
      workspaceId: now.workspaceId ?? deps.workspaceOf(sessionId) ?? '',
      sessionId,
      path: appPath,
      ...(now.track === 'live' && now.live.vercelUrl ? { liveUrl: now.live.vercelUrl } : {}),
      ...(now.track === 'live' && now.live.repoUrl ? { repoUrl: now.live.repoUrl } : {}),
      atlas: { kind: item.key === 'save' ? 'book' : 'card', data: atlas },
    }
    deps.world.set(withExhibit(deps.world.getSnapshot(), work, Date.now(), deps.exhibitId()).state)
    pass(item.key)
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
      setLive({ ...INITIAL_LIVE, interactive: live.getSnapshot().interactive })
      if (active()) enterTown()
    },
    setMode: (mode) => {
      if (!active()) return
      if (mode === 'town') enterTown()
      else void enterStudio()
    },
    setTrack: (track) => {
      update(now => withTrack(now, track))
      setLive({ actionError: null })
      if (track === 'live') {
        if (interviewClient !== null || checkInterviewEnabled !== null) void refreshInterview()
        if (state().sessionId !== null) {
          void prepareLiveWorkspace(state().sessionId as string).then(() => refreshPreview())
          void refreshEnv()
        }
      }
    },
    goToSite: () => { enterOnArrival = true; goToSite() },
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
      if (state().pending !== null) return
      closeDialog()
      update(now => withStep(now, index))
      void enterStudio()
    },
    openChapter: (chapter) => {
      if (!active()) { actions.start(); return }
      if (state().pending !== null) return
      if (chapter !== current().chapter) update(now => withStep(now, firstUndoneOf(chapter, activeDone(now))))
      if (state().mode === 'studio') void enterStudio()
      else goToSite()
    },
    showChat,
    practice: (change, passed) => {
      const item = current()
      update((now) => {
        const atlas = { ...now.atlas, ...change }
        const targetMap = now.track === 'sim' ? now.simPassed : now.passed
        const marks = { ...targetMap }
        const done = { ...now.done }
        if (change.photo !== undefined || change.place !== undefined) {
          delete marks.exhibit
          if (now.track === 'live') delete done.exhibit
          atlas.inspected = false
        }
        if (passed === true && item.kind === 'practice') marks[item.key] = true
        if (passed === false) {
          const { [item.key]: _mark, ...rest } = marks
          return now.track === 'sim'
            ? { ...now, atlas, simPassed: rest, done }
            : { ...now, atlas, passed: rest, done }
        }
        return now.track === 'sim'
          ? { ...now, atlas, simPassed: marks, done }
          : { ...now, atlas, passed: marks, done }
      })
    },
    verifyLiveStep: (change = {}) => {
      const item = current()
      update(now => ({
        ...now,
        atlas: { ...now.atlas, ...change },
        passed: { ...now.passed, [item.key]: true },
      }))
    },
    retry: () => {
      const item = current()
      if (state().pending !== null) return
      update((now) => {
        if (now.track === 'sim') {
          const { [item.key]: _mark, ...simPassed } = now.simPassed
          const { [item.key]: _time, ...simDone } = now.simDone
          return { ...now, simPassed, simDone, chapterEnd: false, trouble: null }
        }
        const { [item.key]: _mark, ...passed } = now.passed
        const { [item.key]: _time, ...done } = now.done
        return { ...now, passed, done, chapterEnd: false, trouble: null }
      })
    },
    saveDraft: (key, draft, caret) => { update(now => withDraft(now, key, draft, caret)) },
    openApp: () => { void openApp(false) },
    openInBrowser: () => { void openApp(true) },
    confirmStep: () => {
      const item = current()
      if (activePassed(state())[item.key] && state().pending === null) finish(item.key)
    },
    exhibit: () => { void exhibit() },
    clearTrouble: () => { update(now => (now.trouble === null ? now : { ...now, trouble: null })) },
    nextChapter: () => {
      closeDialog()
      update(withNextChapter)
      setLive({ moving: false })
      if (state().status === 'finished') { deps.chooseView('work'); return }
      if (state().mode === 'studio') { void enterStudio(); return }
      enterTown()
    },
    openGallery: () => {
      closeDialog()
      deps.openGallery()
    },
    refreshPreview: () => { void refreshPreview() },
    refreshEnv: () => { void refreshEnv() },
    gitInspect: () => { void gitInspect() },
    gitPrepare: (files) => { void gitPrepare(files) },
    gitCommit: (message, options) => { void gitCommit(message, options) },
    gitCompare: (baseRef, headRef) => { void gitCompare(baseRef, headRef) },
    vercelDeploy: (options) => { void vercelDeploy(options) },
    vercelVerify: (url) => { void vercelVerify(url) },
    supabaseProvision: (options) => { void supabaseProvision(options) },
    supabaseAudit: () => { void supabaseAudit() },
    sendCoachPrompt: (text) => {
      void (async () => {
        const sessionId = await ensureSession()
        if (sessionId === null) return
        if (deps.submitPrompt?.(sessionId, text) === true) {
          showChat(true)
        }
      })()
    },
    recordPreviewEvent: (event) => {
      const prev = live.getSnapshot().previewEvents
      setLive({ previewEvents: [event, ...prev].slice(0, 20) })
    },
    updateLive: (patch) => {
      update(now => withLivePatch(now, patch))
    },
    completeIntroSkill: () => {
      update(now => withLiveInterviewPatch(now, { introChecked: true }))
      pass('introSkill')
    },
    updateSimInterview: (patch, passKey) => {
      update((now) => {
        const updated = withSimInterviewPatch(now, patch)
        if (!passKey) return updated
        return { ...updated, simPassed: { ...updated.simPassed, [passKey]: true } }
      })
    },
    refreshInterview: () => {
      void refreshInterview()
    },
    toggleInterviewPlugin: (on) => {
      void (async () => {
        if (!setInterviewBundleEnabled) {
          setLive({ actionError: t('tutorial.live.actionFailed') })
          return
        }
        setLive({ actionBusy: 'toggleInterview', actionError: null })
        try {
          await setInterviewBundleEnabled(on)
          await refreshInterview()
        } catch (error) {
          setLive({ actionError: error instanceof Error ? error.message : String(error) })
        } finally {
          setLive({ actionBusy: null })
        }
      })()
    },
    startLiveInterview: (options) => {
      void (async () => {
        const sessionId = await ensureSession()
        if (!sessionId) return
        if (!interviewClient) {
          setLive({ actionError: t('tutorial.interview.pluginMissingError') })
          return
        }
        setLive({ actionBusy: 'startInterview', actionError: null })
        try {
          await prepareLiveWorkspace(sessionId)
          await refreshPreview()
          const workspaceRoot = state().live.projectDir
          await interviewClient.start({
            sessionId,
            ...(workspaceRoot ? { workspaceRoot } : {}),
            prdRelativePath: INTERVIEW_PRD_REL_PATH,
            mode: 'tutorial',
            chapterScope: options?.chapterScope ?? chapterOf(current()).id,
            ...(options?.extendApproved ? { extendApproved: true } : {}),
            ...(options?.initialGoal ? { initialGoal: options.initialGoal } : {}),
            startTurn: true,
          })
          showChat(true)
          await refreshInterview()
        } catch (error) {
          setLive({ actionError: error instanceof Error ? error.message : String(error) })
        } finally {
          setLive({ actionBusy: null })
        }
      })()
    },
    openLiveInterviewReview: (tab) => {
      void (async () => {
        const sessionId = await ensureSession()
        if (!sessionId || !interviewClient) return
        await refreshInterview()
        interviewClient.openModal(sessionId, tab ?? 'preview')
      })()
    },
    approveLivePrd: () => {
      void (async () => {
        const sessionId = await ensureSession()
        if (!sessionId || !interviewClient) return
        setLive({ actionBusy: 'approvePrd', actionError: null })
        try {
          // 사용자가 화면에서 확인한 SHA-256을 그대로 전달해 승인 직전 외부 수정(TOCTOU)을 차단한다.
          const viewedSnap = interviewClient.store.getSnapshot().bySession[sessionId]
          const expectedSha256 = state().liveInterview.prdSha256 ?? viewedSnap?.state.prdSha256 ?? null
          if (!expectedSha256) {
            await refreshInterview()
            throw new Error(t('tutorial.interview.prdMissingBeforeApprove'))
          }
          const workspaceRoot = viewedSnap?.state.workspaceRoot ?? state().live.projectDir
          await interviewClient.approve({
            sessionId,
            ...(workspaceRoot ? { workspaceRoot } : {}),
            prdRelativePath: viewedSnap?.state.prdRelativePath ?? INTERVIEW_PRD_REL_PATH,
            mode: 'tutorial',
            chapterScope: chapterOf(current()).id,
            expectedSha256,
          })
          await refreshInterview()
        } catch (error) {
          await refreshInterview()
          setLive({ actionError: error instanceof Error ? error.message : String(error) })
        } finally {
          setLive({ actionBusy: null })
        }
      })()
    },
    finishLiveDesignOnly: () => {
      void (async () => {
        const sessionId = await ensureSession()
        if (!sessionId || !interviewClient) return
        setLive({ actionBusy: 'finishDesignOnly', actionError: null })
        try {
          const workspaceRoot = state().live.projectDir
          await interviewClient.finishDesignOnly({
            sessionId,
            ...(workspaceRoot ? { workspaceRoot } : {}),
            prdRelativePath: INTERVIEW_PRD_REL_PATH,
            mode: 'tutorial',
          })
          await refreshInterview()
        } catch (error) {
          setLive({ actionError: error instanceof Error ? error.message : String(error) })
        } finally {
          setLive({ actionBusy: null })
        }
      })()
    },
    handoffLivePrdToCh6: () => {
      const now = state()
      if (now.liveInterview.approvedVersion < 1 || now.liveInterview.externalModified) {
        setLive({ actionError: t('tutorial.interview.needApprovedPrdError') })
        return
      }
      update(curr => withLiveInterviewPatch(curr, { handedOffToCh6: true }))
      pass('usePrd')
    },
    sendApprovedPrdImplementation: (options) => {
      void (async () => {
        const sessionId = await ensureSession()
        if (!sessionId || !interviewClient) {
          setLive({ actionError: t('tutorial.interview.pluginMissingError') })
          return
        }
        setLive({ actionBusy: 'sendImpl', actionError: null })
        try {
          const item = current()
          awaitingImplTurn = true
          update(curr => ({
            ...curr,
            trouble: null,
            pending: {
              step: item.key,
              sessionId,
              text: options?.note ?? '',
              since: Date.now(),
            },
          }))
          const workspaceRoot = state().live.projectDir
          const result = await interviewClient.sendImplementation({
            sessionId,
            ...(workspaceRoot ? { workspaceRoot } : {}),
            prdRelativePath: INTERVIEW_PRD_REL_PATH,
            mode: 'tutorial',
            ...(options?.selectedRequirementIds ? { selectedRequirementIds: options.selectedRequirementIds } : {}),
            ...(options?.note ? { note: options.note } : {}),
            dispatchPrompt: true,
          })
          if (!result.dispatched) {
            awaitingImplTurn = false
            update(curr => ({ ...curr, pending: null }))
          } else {
            showChat(true)
          }
          await refreshInterview()
        } catch (error) {
          awaitingImplTurn = false
          update(curr => ({ ...curr, pending: null }))
          setLive({ actionError: error instanceof Error ? error.message : String(error) })
        } finally {
          setLive({ actionBusy: null })
        }
      })()
    },
    dismissV2Notice: () => {
      update(now => ({ ...now, v2MigratedNotice: false }))
    },
  } satisfies Omit<TutorialInjected, 'hooks'>

  const hooks = { tutorial: store, live }
  const talkShown = (): boolean =>
    enabled() && deps.inWorld() && (active() || state().status === 'new' || state().status === 'paused') && !state().talkFolded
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
      if (toward !== goal?.id) enterOnArrival = false
      if (toward !== '' && toward !== 'fountain' && toward !== goal?.id && state().pending === null) {
        const chapter = CHAPTERS.findIndex((_, i) => targetOf(stepAt(firstStepOf(i)), deps.standing.getSnapshot()).id === toward)
        if (chapter >= 0) update(now => withStep(now, firstUndoneOf(chapter, activeDone(now))))
      }
      setLive({ moving: toward === target()?.id })
    },
    confirmKey: () => {
      if (!talkShown()) return false
      const talk = townTalk(state(), live.getSnapshot())
      if (talk.action === 'start') actions.start()
      else if (talk.action === 'go') actions.goToSite()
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
