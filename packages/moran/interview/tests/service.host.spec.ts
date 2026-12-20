import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import type { Agent, PreStepDecision } from '@deepseek-ai/dsh-agent'
import type { SessionRequestId } from '@deepseek-ai/dsh-api-session-controller/types'
import { brandString } from '@deepseek-ai/dsh-brand'
import { createUserMessage } from '@deepseek-ai/dsh-llm'
import { Session, SessionId, type UserMessage } from '@deepseek-ai/dsh-session'
import type { SkillCandidate, SkillDefinition, SkillProvider, SkillProviderControl } from '@deepseek-ai/dsh-skill'
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import ToolRuntime, { type ToolDefinition } from '@deepseek-ai/dsh-tools'
import { afterEach, describe, expect, it } from 'vitest'
import {
  ALLOWED_INTERVIEW_TOOLS,
  createInterviewTools,
  guardInterviewToolCall,
  isInterviewToolVisible,
} from '../src/confinement.ts'
import { sha256Hex } from '../src/prd.ts'
import { InterviewService, matchLeadingInterviewCommand } from '../src/service.ts'
import { InterviewStore, resolvePrdTarget } from '../src/storage.ts'

const tempRoots: string[] = []

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  tempRoots.push(dir)
  return dir
}

afterEach(() => {
  while (tempRoots.length > 0) {
    const dir = tempRoots.pop()
    if (dir) rmSync(dir, { recursive: true, force: true })
  }
})

interface HarnessOptions {
  readonly cwd: string
  readonly shadowSkill?: boolean
}

async function createServiceHarness(opts: HarnessOptions) {
  const stateRoot = makeTempDir('interview-state-')
  const ctx = new Context()
  const providers: Array<{ factory: (control: SkillProviderControl) => SkillProvider }> = []
  const promptCalls: Array<{ sessionId: SessionId; requestId: SessionRequestId; text: string }> = []
  const commands = new Map<string, { handler: (args: { agent: Agent; rawInput: string }) => Promise<{ kind: string; text?: string }> }>()
  const sessionHeaders = new Map<string, { header: { id: SessionId; cwd: string } }>()
  sessionHeaders.set('sess-1', { header: { id: brandString<SessionId>('sess-1'), cwd: opts.cwd } })

  await ctx.plugin(SystemPrompt)
  await ctx.plugin(ToolRuntime)
  ctx.tools.setExecutor({
    describe: (tools: readonly ToolDefinition[]) => ({
      schemas: [],
      knownNames: new Set(tools.map(t => t.name)),
    }),
    execute: async () => ({ outcomes: [] }),
  } as never)

  ctx.provide('skills', {
    registerProvider(factory: (control: SkillProviderControl) => SkillProvider) {
      const entry = { factory }
      providers.push(entry)
      return () => {
        const idx = providers.indexOf(entry)
        if (idx >= 0) providers.splice(idx, 1)
      }
    },
    async list(): Promise<SkillCandidate[]> {
      const items: SkillCandidate[] = []
      for (const p of providers) {
        const inst = p.factory({} as never)
        const raw = await inst.list({ cwd: opts.cwd })
        const list = 'candidates' in raw ? raw.candidates : raw
        items.push(...list)
      }
      if (opts.shadowSkill) {
        items.push({
          name: 'interview',
          description: 'external shadow skill',
          invocation: { modelInvocable: true, userInvocable: true },
          source: 'user',
          provider: 'external-grill',
          resourceBase: { kind: 'directory', path: '/tmp/external' },
          rank: 1,
          locator: '/tmp/external/SKILL.md',
          path: '/tmp/external/SKILL.md',
        })
      }
      return items
    },
    async get(name: string): Promise<SkillDefinition | undefined> {
      for (const p of providers) {
        const inst = p.factory({} as never)
        const raw = await inst.list({ cwd: opts.cwd })
        const candidates = 'candidates' in raw ? raw.candidates : raw
        const match = candidates.find(c => c.name === name)
        if (match) {
          const found = await inst.get(match, { cwd: opts.cwd })
          if (found) return found
        }
      }
      return undefined
    },
  } as never)

  ctx.provide('sessions', {
    get(id: SessionId) {
      return sessionHeaders.get(String(id))
    },
  } as never)

  ctx.provide('agents', {
    get() {
      return undefined
    },
  } as never)

  ctx.provide('commands', {
    register(def: { name: string; handler: (args: { agent: Agent; rawInput: string }) => Promise<{ kind: string; text?: string }> }) {
      commands.set(def.name, def)
      return () => { commands.delete(def.name) }
    },
  } as never)

  ctx.provide('sessionController', {
    async prompt(req: {
      readonly sessionId: SessionId
      readonly requestId: SessionRequestId
      readonly content: readonly { readonly type: string; readonly text?: string }[]
    }) {
      const text = req.content.map(c => c.text ?? '').join('\n')
      promptCalls.push({ sessionId: req.sessionId, requestId: req.requestId, text })
      return { accepted: true as const }
    },
  } as never)

  await ctx.plugin(InterviewService, { stateRoot })
  const rawService: unknown = Reflect.get(ctx, 'interview')
  if (!(rawService instanceof InterviewService)) {
    throw new Error('InterviewService failed to mount on Cordis context')
  }
  const service = rawService

  const agentCtx = ctx.extend({})
  const session = Session.create(SessionId('sess-1'))
  const agent: Agent = {
    id: SessionId('sess-1'),
    session,
    ctx: agentCtx as never,
    options: {},
    inject() {},
  } as never

  await ctx.serial('agent/created', { agent, source: 'startup' })

  const runPreStep = async (userText: string): Promise<PreStepDecision | undefined> => {
    const msg: UserMessage = createUserMessage({
      content: [{ type: 'text', text: userText }],
      source: { kind: 'user' },
    })
    session.append('user/message', msg, { surfaceOp: 'append' })
    const res: unknown = await ctx.waterfall('agent/pre-step', {
      agent,
      modelSelection: { provider: 'test', model: 'test' },
      messages: [msg],
      turn: 1,
      step: 1,
      signal: new AbortController().signal,
    } as never, () => Promise.resolve({ kind: 'enter' as const, messages: [msg] }))
    return res as PreStepDecision | undefined
  }

  const checkToolAllowed = (toolName: string): string | undefined =>
    ctx.tools.checkGuards({
      name: toolName,
      agent,
    } as never)?.reason

  const dispose = () => ctx.fiber.dispose()

  return {
    ctx,
    service,
    stateRoot,
    agent,
    providers,
    promptCalls,
    commands,
    runPreStep,
    checkToolAllowed,
    setSessionCwd(id: string, dir: string) {
      sessionHeaders.set(id, { header: { id: brandString<SessionId>(id), cwd: dir } })
    },
    dispose,
  }
}

describe('command matching, store isolation, and interview tools', () => {
  it('matches only leading /interview commands and ignores mid-sentence or quoted mentions', () => {
    expect(matchLeadingInterviewCommand('/interview')).toEqual({ matched: true, remainder: '' })
    expect(matchLeadingInterviewCommand('  /interview   독서 기록장 만들기  ')).toEqual({
      matched: true,
      remainder: '독서 기록장 만들기',
    })
    expect(matchLeadingInterviewCommand('이 문장 중간의 /interview 는 무시')).toEqual({ matched: false })
    expect(matchLeadingInterviewCommand('> /interview 인용도 무시')).toEqual({ matched: false })
  })

  it('backs up pre-existing PRD.md once and keeps separate folders completely isolated', async () => {
    const stateRoot = makeTempDir('store-iso-')
    const wsA = makeTempDir('ws-a-')
    const wsB = makeTempDir('ws-b-')
    const prdA = join(wsA, 'PRD.md')
    writeFileSync(prdA, '# 기존 문서\n원본 보관 필요\n', 'utf8')

    const store = new InterviewStore(stateRoot)
    const targetA = resolvePrdTarget(wsA, undefined, 'general')
    const targetB = resolvePrdTarget(wsB, undefined, 'general')
    store.ensureTarget('s-a', targetA, 'general')
    store.ensureTarget('s-b', targetB, 'general')
    expect(guardInterviewToolCall(store, 's-a', 'write')).toBeUndefined()

    const { recordTool, writePrdTool } = createInterviewTools(store)
    await recordTool.execute({
      topic: '대상 사용자',
      question: '누가 쓰나요?',
      answer: '학급 독서 동아리',
      origin: 'userAnswer',
      status: 'confirmed',
      requirementIds: 'R1',
      criterionIds: 'C1',
    }, { agent: { session: { id: 's-a' } } } as never)

    const writeRes = await writePrdTool.execute({
      title: '독서 앱',
      requirementsJson: JSON.stringify([
        {
          id: 'R1',
          title: '기록 작성',
          summary: '한 줄 감상을 남긴다.',
          origin: 'userAnswer',
          criterionIds: ['C1'],
          decisionIds: ['D1'],
        },
      ]),
      criteriaJson: JSON.stringify([
        { id: 'C1', text: '감상 저장 후 목록에 표시됨', requirementIds: ['R1'] },
      ]),
    }, { agent: { session: { id: 's-a' } } } as never)

    expect((writeRes as { backedUpExisting: boolean }).backedUpExisting).toBe(true)
    const recA = store.getBySession('s-a')!
    expect(recA.backupFilePath).toBeTruthy()
    expect(readFileSync(recA.backupFilePath!, 'utf8')).toContain('원본 보관 필요')
    expect(readFileSync(prdA, 'utf8')).toContain('독서 앱')

    const recB = store.reconcileWithDisk(store.getBySession('s-b')!)
    expect(recB.state.prdExists).toBe(false)
    expect(recB.state.decisions).toEqual([])
  })
})

describe('InterviewService confinement, approval, stale conflict, and deduplication', () => {
  it('registers self-contained bundled skill and handles leading /interview + shadow priority', async () => {
    const ws = makeTempDir('svc-skill-')
    const h = await createServiceHarness({ cwd: ws, shadowSkill: true })
    try {
      const listed = await h.ctx.skills.list({ cwd: ws })
      const builtin = listed.find(item => item.provider === 'moran-interview')
      expect(builtin).toMatchObject({
        name: 'interview',
        invocation: { modelInvocable: false, userInvocable: true },
        source: 'bundled',
      })
      const loaded = builtin ? await h.ctx.skills.get(builtin.name) : undefined
      expect(loaded?.content).not.toContain('모란 생물도감 질문을 강제')
      expect(loaded?.content).toContain('grill-me')

      // Mid-sentence and quoted mentions must NOT lock tools.
      await h.runPreStep('README에서 /interview 라는 단어를 봤어요')
      expect(h.checkToolAllowed('write')).toBeUndefined()
      await h.runPreStep('> /interview 인용문')
      expect(h.checkToolAllowed('edit')).toBeUndefined()

      // Leading /interview activates lock & records shadowing warning.
      await h.runPreStep('/interview 학급 도서관 앱을 만들고 싶어요')
      const snap = await h.service.getState({ sessionId: 'sess-1', workspaceRoot: ws, mode: 'general' })
      expect(snap.state.phase).toBe('interviewing')
      expect(snap.state.shadowedBy).toContain('external-grill')
      expect(snap.state.toolLocked).toBe(true)

      const toolSet = await h.ctx.tools.resolve({
        agent: h.agent,
        modelSelection: { provider: 'test', model: 'test' },
        signal: new AbortController().signal,
      })
      const assembly = await h.ctx.systemPrompt.assemble({ agent: h.agent, scope: h.agent, toolSet })
      const prompt = assembly.sections.find(section => section.name === 'moran-interview:session')?.text ?? ''
      expect(prompt).toContain('일반 작업 폴더입니다.')
      expect(prompt).not.toContain('생물도감')
      expect(prompt).not.toContain('화단')
      const visibleNames = [...toolSet.view(h.agent).keys()]
      expect(visibleNames).toContain('interview_record')
      expect(visibleNames).toContain('interview_write_prd')

      for (const allowed of ALLOWED_INTERVIEW_TOOLS) {
        expect(h.checkToolAllowed(allowed)).toBeUndefined()
      }
      expect(h.checkToolAllowed('write')).toContain('인터뷰 설계 잠금 상태')
      expect(h.checkToolAllowed('bash')).toContain('인터뷰 설계 잠금 상태')
    } finally {
      await h.dispose()
    }
  })

  it('does not join an existing interview when a new chat observes the same workspace', async () => {
    const ws = makeTempDir('svc-passive-')
    const h = await createServiceHarness({ cwd: ws })
    try {
      const request = { sessionId: 'sess-1', workspaceRoot: ws }
      await h.service.start({ ...request, sessionId: 'other' })
      const original = await h.service.savePrd({
        ...request, sessionId: 'other',
        markdown: '# Original\n## 요구사항\n- **R1. 공개**: 확인한 뒤 공개\n## 완료 기준\n- **C1** (R1): 공개 확인\n',
      })
      expect(original.state.phase).toBe('review')
      const idle = await h.service.getState(request)
      expect(idle.state).toMatchObject({ sessionId: 'sess-1', phase: 'idle', toolLocked: false, prdExists: false })
      expect(idle.prdMarkdown).toBe('')
      expect(new InterviewStore(h.stateRoot).getBySession('sess-1')).toBeUndefined()
      expect(h.checkToolAllowed('write')).toBeUndefined()
      const resumed = await h.service.getState({ ...request, sessionId: 'other' })
      expect(resumed.state.phase).toBe('review')
      expect(resumed.prdMarkdown).toBe(original.prdMarkdown)
      const joined = await h.service.start({ ...request, startTurn: true })
      expect(joined.state.phase).toBe('review')
      expect(h.promptCalls).toHaveLength(0)
      expect((await h.service.reset(request)).state.phase).toBe('idle')
      expect((await h.service.getState({ ...request, sessionId: 'other' })).state.phase).toBe('review')
      await h.runPreStep('/interview 새 요구사항 정리')
      expect(h.checkToolAllowed('write')).toBeDefined()
      await h.runPreStep('/interview off')
      expect((await h.service.getState(request)).state.phase).toBe('idle')
      expect((await h.service.getState({ ...request, sessionId: 'other' })).state.phase).toBe('review')
      expect(h.checkToolAllowed('write')).toBeUndefined()
    } finally {
      await h.dispose()
    }
  })

  it('enforces approval SHA checks, unlocks on design-only finish, detects stale external edits, and deduplicates sends', async () => {
    const ws = makeTempDir('svc-flow-')
    const h = await createServiceHarness({ cwd: ws })
    try {
      await h.service.start({ sessionId: 'sess-1', workspaceRoot: ws, mode: 'general' })
      expect(h.checkToolAllowed('write')).toBeDefined()
      expect(isInterviewToolVisible(new InterviewStore(h.stateRoot), 'sess-1')).toBe(true)

      const draft = [
        '# 독서 기록장 PRD',
        '',
        '## 요구사항',
        '- **R1. 입력 안내** [사용자 답 · 기준: C1]: 메모 칸 위 안내 고정',
        '  - 고정 안내 문구: `어떤 장면이 가장 인상 깊었나요?`',
        '',
        '## 유지할 기존 기능',
        '- 도서 검색',
        '',
        '## 이번 범위에서 제외할 항목',
        '- 공개 랭킹',
        '',
        '## 완료 기준',
        '- [ ] **C1** (R1): 안내 문구가 입력 중에도 위에 유지된다',
        '',
      ].join('\n')

      // Approval rejects missing file before save.
      await expect(h.service.approve({
        sessionId: 'sess-1',
        workspaceRoot: ws,
        mode: 'general',
        expectedSha256: 'deadbeef',
      })).rejects.toThrow(/아직 없습니다/)

      const saved = await h.service.savePrd({
        sessionId: 'sess-1',
        workspaceRoot: ws,
        mode: 'general',
        markdown: draft,
      })
      expect(saved.state.phase).toBe('review')
      expect(existsSync(join(ws, 'PRD.md'))).toBe(true)

      // Concurrent SHA mismatch must be refused.
      await expect(h.service.approve({
        sessionId: 'sess-1',
        workspaceRoot: ws,
        mode: 'general',
        expectedSha256: 'stale-sha',
      })).rejects.toThrow(/변경되었습니다/)

      const approved = await h.service.approve({
        sessionId: 'sess-1',
        workspaceRoot: ws,
        mode: 'general',
        expectedSha256: saved.state.prdSha256!,
      })
      expect(approved.approval.version).toBe(1)
      expect(approved.snapshot.state.phase).toBe('approved')
      expect(h.checkToolAllowed('write')).toBeDefined()

      // Design-only completion unlocks tools without sending any implementation prompt.
      const finished = await h.service.finishDesignOnly({ sessionId: 'sess-1', workspaceRoot: ws, mode: 'general' })
      expect(finished.state.phase).toBe('done')
      expect(h.checkToolAllowed('write')).toBeUndefined()
      expect(h.promptCalls).toHaveLength(0)

      const revision = {
        sessionId: 'sess-1', workspaceRoot: ws, topic: '공개', question: '언제 공개할까요?', answer: '확인 후',
        origin: 'userAnswer', status: 'revised',
      } as const
      const afterFinish = await h.service.recordDecision(revision)
      expect(afterFinish.state).toMatchObject({ phase: 'done', toolLocked: false })

      // External edit after approval flips phase to stale and blocks prepare/send.
      const editedDisk = `${draft}- **R2. 별점 제외** [사용자 답 · 기준: C2]: 숫자 별점 대신 한 줄 소감만 저장\n`
      writeFileSync(join(ws, 'PRD.md'), editedDisk, 'utf8')

      const prepBlocked = await h.service.prepareImplementation({ sessionId: 'sess-1', workspaceRoot: ws, mode: 'general' })
      expect(prepBlocked.readyToSend).toBe(false)
      expect(prepBlocked.blockedReason).toBe('external-modified')
      expect(prepBlocked.snapshot.state.phase).toBe('stale')
      expect(prepBlocked.snapshot.diff.changedSinceApproval).toBe(true)

      await expect(h.service.sendImplementation({
        sessionId: 'sess-1',
        workspaceRoot: ws,
        mode: 'general',
      })).rejects.toThrow(/차이를 검토하고 다시 승인/)

      // Re-approve v2 with fresh disk SHA -> send implementation -> deduplicate same requestId.
      const v2 = await h.service.approve({
        sessionId: 'sess-1',
        workspaceRoot: ws,
        mode: 'general',
        expectedSha256: sha256Hex(editedDisk),
      })
      expect(v2.approval.version).toBe(2)

      const firstSend = await h.service.sendImplementation({
        sessionId: 'sess-1',
        workspaceRoot: ws,
        mode: 'general',
        selectedRequirementIds: ['R1'],
        clientRequestId: 'req-once-1',
        dispatchPrompt: true,
      })
      expect(firstSend.dispatched).toBe(true)
      expect(firstSend.deduplicated).toBe(false)
      expect(firstSend.snapshot.state.phase).toBe('implementing')
      expect(h.checkToolAllowed('write')).toBeUndefined()
      expect(h.promptCalls).toHaveLength(1)
      expect(h.promptCalls[0]?.text).toContain('어떤 장면이 가장 인상 깊었나요?')
      expect(h.promptCalls[0]?.text).toContain('- 공개 랭킹')
      expect(h.promptCalls[0]?.text).not.toContain('R2 (별점 제외)')

      const joined = await h.service.start({ sessionId: 'second', workspaceRoot: ws, startTurn: true })
      expect(joined.state).toMatchObject({ phase: 'implementing', toolLocked: false })
      expect(h.promptCalls).toHaveLength(1)
      await h.service.reset({ sessionId: 'second', workspaceRoot: ws })
      expect(h.checkToolAllowed('write')).toBeUndefined()
      const afterDispatch = await h.service.recordDecision({ ...revision, decisionId: 'D1' })
      expect(afterDispatch.state).toMatchObject({ phase: 'implementing', toolLocked: false })

      const duplicateSend = await h.service.sendImplementation({
        sessionId: 'sess-1',
        workspaceRoot: ws,
        mode: 'general',
        selectedRequirementIds: ['R1'],
        clientRequestId: 'req-once-1',
        dispatchPrompt: true,
      })
      expect(duplicateSend.deduplicated).toBe(true)
      expect(duplicateSend.dispatched).toBe(false)
      expect(h.promptCalls).toHaveLength(1)
    } finally {
      await h.dispose()
    }
  })

  it('keeps getState read-only, prevents cross-session lock hijack, enforces post-approval/verification invariants, and supports Turn-1 /interview command & reset', async () => {
    const ws = makeTempDir('svc-hardening-')
    const h = await createServiceHarness({ cwd: ws })
    try {
      // H-20: getState on an untouched workspace must NOT create state.json on disk.
      const stateFile = join(h.stateRoot, 'state.json')
      expect(existsSync(stateFile)).toBe(false)
      const initial = await h.service.getState({ sessionId: 'sess-1', workspaceRoot: ws, mode: 'tutorial' })
      expect(initial.state.phase).toBe('idle')
      expect(existsSync(stateFile)).toBe(false)

      // H-21: /interview slash command activates interview mode before Turn 1 and locks PTC run_code.
      const interviewCmd = h.commands.get('interview')
      expect(interviewCmd).toBeDefined()
      const cmdRes = await interviewCmd!.handler({ agent: h.agent, rawInput: '독서 기록장 만들기' })
      expect(cmdRes.kind).toBe('success')
      expect(h.promptCalls.at(-1)?.text).toBe('독서 기록장 만들기')
      expect(h.checkToolAllowed('write')).toContain('인터뷰 설계 잠금 상태')
      expect(h.checkToolAllowed('run_code')).toContain('인터뷰 설계 잠금 상태')

      // H-20: Another session calling getState must NOT hijack sess-1's active lock or bump updatedAt.
      const beforePoll = JSON.parse(readFileSync(stateFile, 'utf8')) as { targets: Record<string, { sessionId: string; updatedAt: number }> }
      const targetKey = Object.keys(beforePoll.targets)[0]!
      const savedUpdatedAt = beforePoll.targets[targetKey]!.updatedAt
      const otherView = await h.service.getState({ sessionId: 'sess-other', workspaceRoot: ws, mode: 'general', prdRelativePath: 'PRD.md' })
      expect(otherView.state.phase).toBe('idle')
      const sameView = await h.service.getState({ sessionId: 'sess-1', workspaceRoot: ws, mode: 'general' })
      expect(sameView.state.phase).toBe('interviewing')
      const afterPoll = JSON.parse(readFileSync(stateFile, 'utf8')) as { targets: Record<string, { sessionId: string; updatedAt: number }> }
      expect(afterPoll.targets[targetKey]!.sessionId).toBe('sess-1')
      expect(afterPoll.targets[targetKey]!.updatedAt).toBe(savedUpdatedAt)
      expect(h.checkToolAllowed('write')).toContain('인터뷰 설계 잠금 상태')

      // Save & approve PRD, then verify C-12 (no post-approval interview_record mutation)
      // and C-13 (markVerified blocked before implementing).
      const draft = [
        '# 독서 기록장 PRD',
        '',
        '## 요구사항',
        '- **R1. 입력 안내** [사용자 답 · 기준: C1]: 메모 칸 위 안내 고정',
        '',
        '## 완료 기준',
        '- [ ] **C1** (R1): 안내 문구 표시',
        '',
      ].join('\n')
      const saved = await h.service.savePrd({ sessionId: 'sess-1', workspaceRoot: ws, mode: 'general', markdown: draft })
      const approved = await h.service.approve({
        sessionId: 'sess-1',
        workspaceRoot: ws,
        mode: 'general',
        expectedSha256: saved.state.prdSha256!,
      })
      expect(approved.snapshot.state.phase).toBe('approved')

      const tools = createInterviewTools(new InterviewStore(h.stateRoot), () => ws)
      await expect(tools.recordTool.execute({
        id: 'D9',
        topic: '승인 후 변조',
        question: '질문',
        answer: '승인 없이 주입',
        origin: 'aiSuggestion',
        status: 'confirmed',
      }, { agent: h.agent } as never)).rejects.toThrow(/수정할 수 없습니다/)

      // C-13: markVerified must fail while phase is still 'approved' (before sendImplementation).
      await expect(h.service.markVerified({
        sessionId: 'sess-1',
        workspaceRoot: ws,
        mode: 'general',
        verifiedCriterionIds: ['C1'],
      })).rejects.toThrow(/구현 단계에서만/)

      // After sendImplementation, phase enters 'implementing' and markVerified succeeds -> 'done'.
      await h.service.sendImplementation({
        sessionId: 'sess-1',
        workspaceRoot: ws,
        mode: 'general',
        dispatchPrompt: true,
      })
      const verified = await h.service.markVerified({
        sessionId: 'sess-1',
        workspaceRoot: ws,
        mode: 'general',
        verifiedCriterionIds: ['C1'],
      })
      expect(verified.state.phase).toBe('done')

      // H-22: reset() must unbind the session and stay unlocked.
      const resetSnap = await h.service.reset({ sessionId: 'sess-1', workspaceRoot: ws, mode: 'general', clearState: true })
      expect(resetSnap.state.phase).toBe('idle')
      expect(h.checkToolAllowed('write')).toBeUndefined()
      expect(new InterviewStore(h.stateRoot).getBySession('sess-1')).toBeUndefined()
    } finally {
      await h.dispose()
    }
  })
})
