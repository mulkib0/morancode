// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ko } from '../src/client/locales/ko.ts'
import type {} from '../src/client/index.ts'
import { InterviewHeaderButton, InterviewHeroChip } from '../src/client/InterviewLauncher.tsx'
import { InterviewPanel } from '../src/client/InterviewPanel.tsx'
import { createInterviewClientService, type InterviewRemoteClient } from '../src/client/service.ts'
import type { InterviewReadSnapshot, InterviewSessionState } from '../src/types.ts'

afterEach(() => {
  cleanup()
})

function t(key: keyof typeof ko, params?: Record<string, string | number>): string {
  let out: string = ko[key]
  if (params) {
    for (const [k, v] of Object.entries(params)) {
      out = out.replaceAll(`{${k}}`, String(v))
    }
  }
  return out
}

type HeroProps = Parameters<typeof InterviewHeroChip>[0]
type HeaderProps = Parameters<typeof InterviewHeaderButton>[0]
type PanelProps = Parameters<typeof InterviewPanel>[0]

function makeSnapshot(overrides: Partial<InterviewSessionState> = {}, prdMarkdown = ''): InterviewReadSnapshot {
  const baseState: InterviewSessionState = {
    sessionId: 's1',
    workspaceRoot: '/tmp/ws',
    prdRelativePath: 'PRD.md',
    prdAbsolutePath: '/tmp/ws/PRD.md',
    mode: 'general',
    phase: 'review',
    toolLocked: true,
    shadowedBy: null,
    forceBuiltinSkill: true,
    preExistingPrdDetected: false,
    questionCount: 2,
    decisions: [
      {
        id: 'D1',
        topic: '안내 문구',
        question: '고정 안내는?',
        answer: '한 줄 메모 위 고정 안내',
        origin: 'userAnswer',
        status: 'confirmed',
        requirementIds: ['R1'],
        criterionIds: ['C1'],
        exactGuidanceCopy: '어떤 점이 눈에 띄었나요?',
        updatedAt: 100,
      },
    ],
    requirements: [
      {
        id: 'R1',
        title: '고정 안내',
        summary: '입력칸 위 고정 문구 렌더링',
        origin: 'userAnswer',
        decisionIds: ['D1'],
        criterionIds: ['C1'],
        exactGuidanceCopy: '어떤 점이 눈에 띄었나요?',
      },
      {
        id: 'R2',
        title: '분류 태그',
        summary: '주제별 필터',
        origin: 'aiSuggestion',
        decisionIds: ['D2'],
        criterionIds: ['C2'],
      },
    ],
    criteria: [
      { id: 'C1', text: '안내 문구 표시 확인', requirementIds: ['R1'], verifiedByUser: false },
      { id: 'C2', text: '필터 동작 확인', requirementIds: ['R2'], verifiedByUser: false },
    ],
    preservedFeatures: ['기존 목록'],
    excludedItems: ['채팅'],
    openQuestions: [],
    confirmedGuidanceCopy: ['어떤 점이 눈에 띄었나요?'],
    prdExists: true,
    prdSha256: 'sha-v1',
    prdUpdatedAt: 100,
    latestApproval: null,
    history: [],
    externalModified: false,
    selectedRequirementIds: ['R1', 'R2'],
    lastSentHash: null,
    lastSentAt: null,
    implementationSentCount: 0,
    updatedAt: 100,
    ...overrides,
  }
  return {
    state: baseState,
    prdMarkdown,
    diff: {
      hasApprovedBaseline: baseState.latestApproval !== null,
      changedSinceApproval: baseState.externalModified,
      baseVersion: baseState.latestApproval?.version ?? null,
      baseSha256: baseState.latestApproval?.sha256 ?? null,
      currentSha256: baseState.prdSha256,
      unifiedDiff: baseState.externalModified ? '@@ -1 +1 @@\n-old\n+new\n' : '',
      addedLines: baseState.externalModified ? 1 : 0,
      removedLines: baseState.externalModified ? 1 : 0,
    },
  }
}

describe('@morancode/interview client launcher & panel UI', () => {
  it('starts a general interview via hero/header buttons and supports edit, approve, design-only, and scoped send', async () => {
    let currentSnap = makeSnapshot({ phase: 'idle', prdExists: false, decisions: [], requirements: [], prdSha256: null, questionCount: 0 })
    const startMock = vi.fn(async () => {
      currentSnap = makeSnapshot({ phase: 'review' }, '# PRD\n- **R1. 고정 안내**: 설명\n')
      return { ok: true as const, value: currentSnap }
    })
    const savePrdMock = vi.fn(async (req: { markdown: string }) => {
      currentSnap = makeSnapshot({ phase: 'review', prdSha256: 'sha-edited' }, req.markdown)
      return { ok: true as const, value: currentSnap }
    })
    const approveMock = vi.fn(async (req: { expectedSha256: string }) => {
      const approval = {
        version: 1,
        filePath: 'PRD.md',
        sha256: req.expectedSha256,
        approvedAt: 200,
        summary: 'v1',
        requirements: currentSnap.state.requirements,
        criteria: currentSnap.state.criteria,
        excludedItems: currentSnap.state.excludedItems,
        preservedFeatures: currentSnap.state.preservedFeatures,
        openQuestions: [],
        confirmedGuidanceCopy: ['어떤 점이 눈에 띄었나요?'],
        markdown: currentSnap.prdMarkdown,
      }
      currentSnap = makeSnapshot({ phase: 'approved', latestApproval: approval, prdSha256: req.expectedSha256 }, currentSnap.prdMarkdown)
      return { ok: true as const, value: { snapshot: currentSnap, approval } }
    })
    const finishMock = vi.fn(async () => {
      currentSnap = makeSnapshot({
        phase: 'done',
        toolLocked: false,
        latestApproval: currentSnap.state.latestApproval,
        prdSha256: currentSnap.state.prdSha256,
      }, currentSnap.prdMarkdown)
      return { ok: true as const, value: currentSnap }
    })
    const sendImplMock = vi.fn(async () => {
      currentSnap = makeSnapshot({
        phase: 'implementing',
        toolLocked: false,
        latestApproval: currentSnap.state.latestApproval,
        implementationSentCount: 1,
      }, currentSnap.prdMarkdown)
      return { ok: true as const, value: { snapshot: currentSnap, promptText: 'ok', dispatched: true, deduplicated: false } }
    })

    const remote: InterviewRemoteClient = {
      getState: vi.fn(async () => ({ ok: true as const, value: currentSnap })),
      start: startMock,
      recordDecision: vi.fn(async () => ({ ok: true as const, value: currentSnap })),
      savePrd: savePrdMock,
      approve: approveMock,
      prepareImplementation: vi.fn(async () => ({
        ok: true as const,
        value: {
          snapshot: currentSnap,
          readyToSend: true,
          blockedReason: null,
          requirements: currentSnap.state.requirements,
          preservedFeatures: currentSnap.state.preservedFeatures,
          excludedItems: currentSnap.state.excludedItems,
          criteria: currentSnap.state.criteria,
          confirmedGuidanceCopy: currentSnap.state.confirmedGuidanceCopy,
        },
      })),
      sendImplementation: sendImplMock,
      finishDesignOnly: finishMock,
      markVerified: vi.fn(async () => ({ ok: true as const, value: currentSnap })),
      reset: vi.fn(async () => ({ ok: true as const, value: currentSnap })),
    }

    const service = createInterviewClientService(() => remote)
    const useSession = <T,>(sel: (s: { running: boolean }) => T): T => sel({ running: false })
    const useSessions = <T,>(sel: (s: { byId: Record<string, { cwd?: string }> }) => T): T => sel({ byId: { s1: { cwd: '/tmp/ws' } } })

    render(
      <>
        <InterviewHeroChip
          {...({
            sessionId: 's1',
            useSessions,
            t,
            service,
          } as HeroProps)}
        />
        <InterviewHeaderButton
          {...({
            sessionId: 's1',
            useSessions,
            t,
            service,
          } as HeaderProps)}
        />
        <InterviewPanel
          {...({
            sessionId: 's1',
            useSession,
            useSessions,
            t,
            service,
          } as PanelProps)}
        />
      </>,
    )

    fireEvent.click(screen.getByTestId('moran-interview-hero-start'))
    await waitFor(() => {
      expect(startMock).toHaveBeenCalledWith({
        sessionId: 's1',
        workspaceRoot: '/tmp/ws',
        mode: 'general',
        startTurn: true,
      })
      expect(screen.getByTestId('moran-interview-dock')).toBeTruthy()
    })

    expect(screen.getByTestId('moran-interview-lock').textContent).toBe(ko['panel.toolLocked'])
    fireEvent.click(screen.getByTestId('moran-interview-open-review'))
    expect(screen.getByTestId('moran-interview-modal')).toBeTruthy()

    // Edit & Save PRD.md
    fireEvent.click(screen.getByTestId('moran-interview-tab-edit'))
    fireEvent.change(screen.getByTestId('moran-interview-editor'), { target: { value: '# 수정된 PRD\n' } })
    fireEvent.click(screen.getByTestId('moran-interview-save-prd'))
    await waitFor(() => {
      expect(savePrdMock).toHaveBeenCalled()
    })

    // Explicitly approve
    fireEvent.click(screen.getByTestId('moran-interview-approve'))
    await waitFor(() => {
      expect(approveMock).toHaveBeenCalledWith(expect.objectContaining({
        expectedSha256: 'sha-edited',
      }))
    })

    // Option 1: Finish design without coding
    fireEvent.click(screen.getByTestId('moran-interview-finish-only'))
    await waitFor(() => {
      expect(finishMock).toHaveBeenCalledTimes(1)
      expect(screen.getByTestId('moran-interview-lock').textContent).toBe(ko['panel.toolUnlocked'])
    })

    // Simulate returning to approved state with implement scope picker
    const approvedSnap = makeSnapshot({
      phase: 'approved',
      latestApproval: {
        version: 1,
        filePath: 'PRD.md',
        sha256: 'sha-v1',
        approvedAt: 200,
        summary: 'v1',
        requirements: currentSnap.state.requirements,
        criteria: currentSnap.state.criteria,
        excludedItems: [],
        preservedFeatures: [],
        openQuestions: [],
        confirmedGuidanceCopy: ['어떤 점이 눈에 띄었나요?'],
        markdown: '# PRD',
      },
      externalModified: false,
      prdSha256: 'sha-v1',
    })
    act(() => {
      service.store.set({
        ...service.store.getSnapshot(),
        bySession: { s1: approvedSnap },
        modalSessionId: 's1',
        modalTab: 'implement',
      })
    })

    // Deselect R2 and send only R1
    const r2Box = screen.getAllByRole('checkbox')[1] as HTMLInputElement
    fireEvent.click(r2Box)
    fireEvent.click(screen.getByTestId('moran-interview-send-impl'))
    await waitFor(() => {
      expect(sendImplMock).toHaveBeenCalledWith(expect.objectContaining({
        selectedRequirementIds: ['R1'],
      }))
    })
  })

  it('shows stale warning banner and switches header CTA when modified externally', async () => {
    const staleSnap = makeSnapshot({
      phase: 'stale',
      externalModified: true,
      latestApproval: {
        version: 1,
        filePath: 'PRD.md',
        sha256: 'approved-sha-1234',
        approvedAt: 100,
        summary: 'v1',
        requirements: [],
        criteria: [],
        excludedItems: [],
        preservedFeatures: [],
        openQuestions: [],
        confirmedGuidanceCopy: [],
        markdown: '',
      },
    })
    const remote: InterviewRemoteClient = {
      getState: vi.fn(async () => ({ ok: true as const, value: staleSnap })),
      start: vi.fn(async () => ({ ok: true as const, value: staleSnap })),
      recordDecision: vi.fn(async () => ({ ok: true as const, value: staleSnap })),
      savePrd: vi.fn(async () => ({ ok: true as const, value: staleSnap })),
      approve: vi.fn(async () => ({ ok: true as const, value: { snapshot: staleSnap, approval: staleSnap.state.latestApproval! } })),
      prepareImplementation: vi.fn(async () => ({
        ok: true as const,
        value: {
          snapshot: staleSnap,
          readyToSend: false,
          blockedReason: 'external-modified' as const,
          requirements: [],
          preservedFeatures: [],
          excludedItems: [],
          criteria: [],
          confirmedGuidanceCopy: [],
        },
      })),
      sendImplementation: vi.fn(async () => ({ ok: true as const, value: { snapshot: staleSnap, promptText: '', dispatched: false, deduplicated: false } })),
      finishDesignOnly: vi.fn(async () => ({ ok: true as const, value: staleSnap })),
      markVerified: vi.fn(async () => ({ ok: true as const, value: staleSnap })),
      reset: vi.fn(async () => ({ ok: true as const, value: staleSnap })),
    }
    const service = createInterviewClientService(() => remote)
    await service.getState({ sessionId: 's1', workspaceRoot: '/tmp/ws' })

    render(
      <InterviewPanel
        {...({
          sessionId: 's1',
          useSession: <T,>(sel: (s: { running: boolean }) => T): T => sel({ running: false }),
          useSessions: <T,>(sel: (s: { byId: Record<string, { cwd?: string }> }) => T): T => sel({ byId: { s1: { cwd: '/tmp/ws' } } }),
          t,
          service,
        } as PanelProps)}
      />,
    )

    expect(screen.getByTestId('moran-interview-stale-banner').textContent).toContain(ko['panel.externalModifiedTitle'])
    expect(screen.getByTestId('moran-interview-phase').textContent).toBe(ko['phase.stale'])
  })

  it('deduplicates identical syncSession snapshots without re-emitting store notifications', async () => {
    const snap = makeSnapshot()
    const remote: InterviewRemoteClient = {
      getState: vi.fn(async () => ({ ok: true as const, value: snap })),
      start: vi.fn(async () => ({ ok: true as const, value: snap })),
      recordDecision: vi.fn(async () => ({ ok: true as const, value: snap })),
      savePrd: vi.fn(async () => ({ ok: true as const, value: snap })),
      approve: vi.fn(async () => ({ ok: true as const, value: { snapshot: snap, approval: snap.state.latestApproval! } })),
      prepareImplementation: vi.fn(async () => ({
        ok: true as const,
        value: {
          snapshot: snap,
          readyToSend: true,
          blockedReason: null,
          requirements: snap.state.requirements,
          preservedFeatures: snap.state.preservedFeatures,
          excludedItems: snap.state.excludedItems,
          criteria: snap.state.criteria,
          confirmedGuidanceCopy: snap.state.confirmedGuidanceCopy,
        },
      })),
      sendImplementation: vi.fn(async () => ({ ok: true as const, value: { snapshot: snap, promptText: '', dispatched: false, deduplicated: false } })),
      finishDesignOnly: vi.fn(async () => ({ ok: true as const, value: snap })),
      markVerified: vi.fn(async () => ({ ok: true as const, value: snap })),
      reset: vi.fn(async () => ({ ok: true as const, value: snap })),
    }
    const service = createInterviewClientService(() => remote)
    const emissions = vi.fn()
    const off = service.store.subscribe(emissions)
    await service.syncSession('s1', '/tmp/ws')
    await service.syncSession('s1', '/tmp/ws')
    await service.syncSession('s1', '/tmp/ws')
    off()
    expect(emissions).toHaveBeenCalledTimes(1)
  })
})
