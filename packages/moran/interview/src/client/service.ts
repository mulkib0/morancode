/**
 * Client-side reactive store, Typert Remote RPC wrapper, and UI modal controller for `@morancode/interview`.
 * Instantiated inside `apply()` so module-level stores never leak across Cordis scopes.
 * @module @morancode/interview/client/service
 */

import { useEffect, useState } from 'react'
import { createSnapshotStore, type SnapshotStore } from '@deepseek-ai/dsh-client-store'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { SessionRequestId } from '@deepseek-ai/dsh-api-session-controller/types'
import type { RemoteResult } from '@deepseek-ai/dsh-typert-protocol'
import type {
  InterviewApproveRequest,
  InterviewApproveResult,
  InterviewDecisionRequest,
  InterviewFinishRequest,
  InterviewMode,
  InterviewPrepareImplRequest,
  InterviewPrepareImplResult,
  InterviewReadSnapshot,
  InterviewRemoteApi,
  InterviewResetRequest,
  InterviewSavePrdRequest,
  InterviewSendImplRequest,
  InterviewSendImplResult,
  InterviewStartRequest,
  InterviewStateRequest,
  InterviewVerifyRequest,
} from '../types.ts'

/** UI snapshot owned by {@link InterviewClientService}. */
export interface InterviewClientSnapshot {
  /** Snapshots keyed by `${sessionId}::${workspaceRoot}::${prdRelativePath}` and `${sessionId}`. */
  readonly bySession: Readonly<Record<string, InterviewReadSnapshot>>
  /** Active modal session key (`null` when modal is closed). */
  readonly modalSessionId: string | null
  /** Active tab inside the PRD review modal. */
  readonly modalTab: 'preview' | 'edit' | 'diff' | 'implement'
  /** Latest error message from an interview action, if any. */
  readonly error: string | null
  /** True while an RPC call is in flight. */
  readonly busy: boolean
}

/** Public client service exposed via `ctx.interview` for integration with `@morancode/world`. */
export interface InterviewClientService extends InterviewRemoteApi {
  /** Reactive UI store backing conversation docks and review modal. */
  readonly store: SnapshotStore<InterviewClientSnapshot>
  /** Open the PRD review / approval / implementation modal for a session. */
  openModal: (sessionId: string, tab?: InterviewClientSnapshot['modalTab']) => void
  /** Close the PRD review modal. */
  closeModal: () => void
  /** Set modal tab. */
  setModalTab: (tab: InterviewClientSnapshot['modalTab']) => void
  /** Clear last error banner. */
  clearError: () => void
  /** Ask the assistant in the active conversation session to draft `PRD.md` now. */
  requestDraftTurn: (sessionId: string) => Promise<void>
  /** Synchronize snapshot from disk for a session/workspace without opening the modal. */
  syncSession: (
    sessionId: string,
    workspaceRoot?: string,
    mode?: InterviewMode,
    chapterScope?: string,
  ) => Promise<InterviewReadSnapshot | null>
}

/**
 * Subscribe a React component to a {@link SnapshotStore} using local state & effect without global contexts.
 * @param store - snapshot store instance to observe.
 * @returns current snapshot value.
 */
export function useClientSnapshot<T>(store: SnapshotStore<T>): T {
  const [value, setValue] = useState<T>(() => store.getSnapshot())
  useEffect(() => {
    setValue(store.getSnapshot())
    return store.subscribe(() => {
      setValue(store.getSnapshot())
    })
  }, [store])
  return value
}

/** Optional Remote session prompt sender wired when `@deepseek-ai/dsh-api-session-controller` is present. */
export interface SessionPromptSender {
  /** Dispatch a text prompt into the active session. */
  prompt: (req: {
    readonly sessionId: SessionId
    readonly requestId: SessionRequestId
    readonly mode: 'queue' | 'steer'
    readonly content: readonly { readonly type: 'text'; readonly text: string }[]
  }) => Promise<unknown>
}

/** Typert Remote client proxy whose methods wrap responses in {@link RemoteResult}. */
export type InterviewRemoteClient = {
  [K in keyof InterviewRemoteApi]: InterviewRemoteApi[K] extends (...args: infer Args) => Promise<infer Res>
    ? (...args: Args) => Promise<RemoteResult<Res>>
    : never
}

/**
 * Create the client service instance wrapping the Host `@Remote` `interview` service.
 * @param getRemote - accessor returning the registered Host `interview` Remote proxy.
 * @param getSessionRemote - optional accessor returning `remote.session` for sending draft prompts.
 * @returns {@link InterviewClientService}.
 */
export function createInterviewClientService(
  getRemote: () => InterviewRemoteClient | undefined,
  getSessionRemote?: () => SessionPromptSender | undefined,
): InterviewClientService {
  const store = createSnapshotStore<InterviewClientSnapshot>({
    bySession: {},
    modalSessionId: null,
    modalTab: 'preview',
    error: null,
    busy: false,
  }, { flush: 'sync' })

  const sameSnapshot = (a: InterviewReadSnapshot | undefined, b: InterviewReadSnapshot): boolean => {
    if (a === undefined) return false
    return a.state.updatedAt === b.state.updatedAt
      && a.state.prdUpdatedAt === b.state.prdUpdatedAt
      && a.state.phase === b.state.phase
      && a.state.externalModified === b.state.externalModified
      && a.state.prdSha256 === b.state.prdSha256
      && a.state.latestApproval?.sha256 === b.state.latestApproval?.sha256
      && a.state.questionCount === b.state.questionCount
      && a.state.decisions.length === b.state.decisions.length
      && a.state.requirements.length === b.state.requirements.length
      && a.state.criteria.length === b.state.criteria.length
      && a.state.implementationSentCount === b.state.implementationSentCount
      && a.prdMarkdown === b.prdMarkdown
      && a.diff.unifiedDiff === b.diff.unifiedDiff
  }

  const updateSnapshot = (sessionId: string | undefined, snap: InterviewReadSnapshot): void => {
    const key = sessionId || snap.state.sessionId
    if (!key) return
    const prev = store.getSnapshot()
    if (prev.error === null && sameSnapshot(prev.bySession[key], snap)) return
    store.set({
      ...prev,
      error: null,
      bySession: {
        ...prev.bySession,
        [key]: snap,
      },
    })
  }

  const runRpc = async <T>(fn: (remote: InterviewRemoteClient) => Promise<RemoteResult<T>>): Promise<T> => {
    const remote = getRemote()
    if (!remote) {
      const msg = 'Interview host service is not mounted yet.'
      store.set({ ...store.getSnapshot(), error: msg })
      throw new Error(msg)
    }
    store.set({ ...store.getSnapshot(), busy: true, error: null })
    try {
      const rpc = await fn(remote)
      if (rpc.ok) return rpc.value
      const msg = rpc.error.message || 'Interview request failed.'
      store.set({ ...store.getSnapshot(), error: msg })
      throw new Error(msg)
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error)
      store.set({ ...store.getSnapshot(), error: msg })
      throw error
    } finally {
      store.set({ ...store.getSnapshot(), busy: false })
    }
  }

  const service: InterviewClientService = {
    store,
    openModal: (sessionId, tab = 'preview') => {
      const prev = store.getSnapshot()
      store.set({ ...prev, modalSessionId: sessionId, modalTab: tab, error: null })
    },
    closeModal: () => {
      const prev = store.getSnapshot()
      store.set({ ...prev, modalSessionId: null, error: null })
    },
    setModalTab: (tab) => {
      const prev = store.getSnapshot()
      store.set({ ...prev, modalTab: tab })
    },
    clearError: () => {
      const prev = store.getSnapshot()
      if (prev.error !== null) store.set({ ...prev, error: null })
    },
    getState: async (req: InterviewStateRequest) => {
      const snap = await runRpc(remote => remote.getState(req))
      updateSnapshot(req.sessionId, snap)
      return snap
    },
    start: async (req: InterviewStartRequest) => {
      const snap = await runRpc(remote => remote.start(req))
      updateSnapshot(req.sessionId, snap)
      return snap
    },
    recordDecision: async (req: InterviewDecisionRequest) => {
      const snap = await runRpc(remote => remote.recordDecision(req))
      updateSnapshot(req.sessionId, snap)
      return snap
    },
    savePrd: async (req: InterviewSavePrdRequest) => {
      const snap = await runRpc(remote => remote.savePrd(req))
      updateSnapshot(req.sessionId, snap)
      return snap
    },
    approve: async (req: InterviewApproveRequest): Promise<InterviewApproveResult> => {
      const result = await runRpc(remote => remote.approve(req))
      updateSnapshot(req.sessionId, result.snapshot)
      return result
    },
    prepareImplementation: async (req: InterviewPrepareImplRequest): Promise<InterviewPrepareImplResult> => {
      const result = await runRpc(remote => remote.prepareImplementation(req))
      updateSnapshot(req.sessionId, result.snapshot)
      return result
    },
    sendImplementation: async (req: InterviewSendImplRequest): Promise<InterviewSendImplResult> => {
      const result = await runRpc(remote => remote.sendImplementation(req))
      updateSnapshot(req.sessionId, result.snapshot)
      return result
    },
    finishDesignOnly: async (req: InterviewFinishRequest) => {
      const snap = await runRpc(remote => remote.finishDesignOnly(req))
      updateSnapshot(req.sessionId, snap)
      return snap
    },
    markVerified: async (req: InterviewVerifyRequest) => {
      const snap = await runRpc(remote => remote.markVerified(req))
      updateSnapshot(req.sessionId, snap)
      return snap
    },
    reset: async (req: InterviewResetRequest) => {
      const snap = await runRpc(remote => remote.reset(req))
      updateSnapshot(req.sessionId, snap)
      return snap
    },
    requestDraftTurn: async (sessionId: string) => {
      const sessionRemote = getSessionRemote?.()
      if (!sessionRemote) {
        throw new Error('Session remote is unavailable to send draft prompt.')
      }
      await sessionRemote.prompt({
        sessionId: brandString<SessionId>(sessionId),
        requestId: brandString<SessionRequestId>(`interview-draft-${String(Date.now())}`),
        mode: 'queue',
        content: [{
          type: 'text',
          text: '지금까지 정리된 결정을 바탕으로 목표 PRD.md 초안을 interview_write_prd 도구로 저장하고, 각 결정이 어느 요구사항(R#)과 완료 기준(C#)에 연결됐는지 설명해 주세요. 아직 코드는 수정하지 마세요.',
        }],
      })
    },
    syncSession: async (sessionId: string, workspaceRoot?: string, mode?: InterviewMode, chapterScope?: string) => {
      const remote = getRemote()
      if (!remote) return null
      try {
        const result = await remote.getState({
          sessionId,
          ...(workspaceRoot ? { workspaceRoot } : {}),
          ...(mode ? { mode } : {}),
          ...(chapterScope ? { chapterScope } : {}),
        })
        if (!result.ok) return null
        updateSnapshot(sessionId, result.value)
        return result.value
      } catch {
        // Ignore background sync failures (e.g. cold session before cwd attaches).
        return null
      }
    },
  }

  return service
}
