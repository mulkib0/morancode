/**
 * Host Remote service and Cordis plugin runtime for `@morancode/interview`.
 * Owns bundled self-contained `/interview` skill registration, dynamic read-only tool
 * confinement prior to approval, external `PRD.md` hash verification, and approved prompt handoff.
 * @module @morancode/interview
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { Service, type Context } from '@deepseek-ai/cordis'
import type { PreStepDecision } from '@deepseek-ai/dsh-agent'
import type {} from '@deepseek-ai/dsh-api-session-controller'
import type { SessionRequestId } from '@deepseek-ai/dsh-api-session-controller/types'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { CommandDefinitionId } from '@deepseek-ai/dsh-commands'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { SkillCandidate, SkillDefinition } from '@deepseek-ai/dsh-skill'
import type {} from '@deepseek-ai/dsh-system-prompt'
import type {} from '@deepseek-ai/dsh-tools'
import { Remote, TypertRemoteService } from '@deepseek-ai/dsh-typert-protocol'
import { createInterviewTools, guardInterviewToolCall, isInterviewToolVisible } from './confinement.ts'
import { buildImplementationPrompt, parsePrdMarkdown, sha256Hex } from './prd.ts'
import { assertSafePrdPath, canonicalizeWorkspacePath, InterviewStore, resolvePrdTarget, type StoredTargetRecord } from './storage.ts'
import type {
  InterviewApproveRequest,
  InterviewApproveResult,
  InterviewDecision,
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
  PrdApprovalRecord,
} from './types.ts'

/** Optional configuration accepted by `@morancode/interview`. */
export interface InterviewServiceConfig {
  /** Override root directory for durable interview state and backups (defaults to `dshHomePath('interview')`). */
  readonly stateRoot?: string
}

// Starting from the banner and typing /interview must agree. Observing or
// joining an ongoing review or implementation must not restart its interview.
function activationPhase(record: StoredTargetRecord, extendApproved = false): StoredTargetRecord['phase'] {
  if (extendApproved) return 'drafting'
  if (record.phase !== 'idle' && record.phase !== 'done') return record.phase
  return record.latestApproval ? 'drafting' : 'interviewing'
}

interface ParsedBundledSkill {
  readonly description: string
  readonly whenToUse?: string
  readonly content: string
  readonly path: string
  readonly dir: string
}

const DEFAULT_BUILTIN_SKILL_BODY = [
  '한 번에 한 질문씩 사용자의 의도와 예외 조건을 끌어내어 PRD.md를 작성하고, 명시적 승인 전까지 코드 수정을 잠근 채 설계를 정리하세요.',
  '1. 외부 스킬(grill-me 등)이나 웹 검색에 위임하지 마세요.',
  '2. 일반 프로젝트에는 특정 예제 앱이나 튜토리얼 규칙·정답을 절대 강요하지 말고 사용자의 실제 주제에만 맞춰 질문하세요.',
  '3. 각 답변마다 interview_record로 출처(userAnswer/lessonConstraint/aiSuggestion)와 상태를 기록하고, 초안 합의 시 interview_write_prd로 PRD.md를 저장하세요.',
  '4. 사용자 승인 버튼 전에는 절대 코드를 고치거나 스스로 승인하지 마세요.',
].join('\n')

function loadBundledSkill(): ParsedBundledSkill {
  const skillPath = resolve(import.meta.dirname, '..', 'skills', 'interview', 'SKILL.md')
  const skillDir = dirname(skillPath)
  try {
    if (existsSync(skillPath)) {
      const raw = readFileSync(skillPath, 'utf8')
      const fm = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/u.exec(raw)
      const body = fm ? raw.slice(fm[0].length).trim() : raw.trim()
      let description = '한 번에 한 질문씩 규칙과 예외를 정리하고 PRD.md 승인 전까지 코드 수정을 잠급니다.'
      let whenToUse: string | undefined
      if (fm?.[1]) {
        const descMatch = /^description:\s*"?(.+?)"?\s*$/mu.exec(fm[1])
        if (descMatch?.[1]) description = descMatch[1].trim()
        const whenMatch = /^whenToUse:\s*"?(.+?)"?\s*$/mu.exec(fm[1])
        if (whenMatch?.[1]) whenToUse = whenMatch[1].trim()
      }
      return { description, ...(whenToUse ? { whenToUse } : {}), content: body, path: skillPath, dir: skillDir }
    }
  } catch {
    // Fallback guarantees built-in guidance even if packaged skill file is missing in unit mocks.
  }
  return {
    description: '한 번에 한 질문씩 규칙과 예외를 정리하고 PRD.md 승인 전까지 코드 수정을 잠급니다.',
    content: DEFAULT_BUILTIN_SKILL_BODY,
    path: skillPath,
    dir: skillDir,
  }
}

function promiseTry<T>(fn: () => T): Promise<T> {
  try {
    return Promise.resolve(fn())
  } catch (error) {
    return Promise.reject(error instanceof Error ? error : new Error(String(error)))
  }
}

/**
 * Parse a leading `/interview` command from a user prompt.
 * Ignores mid-sentence occurrences (`foo /interview bar`) and Markdown quotes (`> /interview`).
 * @param text - raw user prompt message text.
 * @returns match status and any trailing arguments on the command line or following lines.
 */
export function matchLeadingInterviewCommand(text: string): { matched: true; remainder: string } | { matched: false } {
  const lines = text.split(/\r?\n/u).map(line => line.trim()).filter(line => line !== '')
  const first = lines[0]
  if (first === undefined || first.startsWith('>')) return { matched: false }
  const match = /^\/interview(?:(?:\s+)([\s\S]*))?$/iu.exec(first)
  if (!match) return { matched: false }
  const tailLines = lines.slice(1)
  const remainder = [match[1]?.trim() ?? '', ...tailLines].filter(Boolean).join('\n').trim()
  return { matched: true, remainder }
}

const INTERVIEW_BUNDLED_SKILL_RANK = 600
const MAX_PROCESSED_COMMANDS = 1000

/**
 * Cordis Host service & Typert Remote endpoint for `@morancode/interview`.
 */
export class InterviewService extends TypertRemoteService implements InterviewRemoteApi {
  static inject = ['tools', 'systemPrompt', 'skills', 'sessions', 'agents']

  private readonly store: InterviewStore
  private readonly bundledSkill: ParsedBundledSkill
  private readonly processedCommandKeys = new Set<string>()

  constructor(ctx: Context, config?: InterviewServiceConfig) {
    super(ctx, 'interview', { namespace: 'interview' })
    this.store = new InterviewStore(config?.stateRoot)
    this.bundledSkill = loadBundledSkill()
  }

  protected [Service.init](): Promise<void> {
    // 1. Register bundled self-contained `interview` skill (explicit user/UI activation only).
    const candidate: SkillCandidate = {
      name: 'interview',
      description: this.bundledSkill.description,
      ...(this.bundledSkill.whenToUse ? { whenToUse: this.bundledSkill.whenToUse } : {}),
      invocation: { modelInvocable: false, userInvocable: true },
      source: 'bundled',
      provider: 'moran-interview',
      resourceBase: { kind: 'directory', path: this.bundledSkill.dir },
      rank: INTERVIEW_BUNDLED_SKILL_RANK,
      locator: this.bundledSkill.path,
      path: this.bundledSkill.path,
    }
    const definition: SkillDefinition = {
      ...candidate,
      content: this.bundledSkill.content,
    }
    this.ctx.effect(() => this.ctx.skills.registerProvider(() => ({
      name: 'moran-interview',
      list: () => Promise.resolve([candidate]),
      get: requested => Promise.resolve(requested.locator === candidate.locator ? definition : undefined),
    })), 'interview: skill provider')

    // 2. Register interview decision & PRD draft tools scoped only to active interview sessions.
    const { recordTool, writePrdTool } = createInterviewTools(this.store)
    this.ctx.effect(() => this.ctx.tools.register(recordTool, {
      when: ({ agent }) => isInterviewToolVisible(this.store, agent.session.id),
    }), 'interview: register interview_record')
    this.ctx.effect(() => this.ctx.tools.register(writePrdTool, {
      when: ({ agent }) => isInterviewToolVisible(this.store, agent.session.id),
    }), 'interview: register interview_write_prd')

    // 3. Single service-scoped guard covering every existing and future live agent immediately.
    this.ctx.effect(() => this.ctx.tools.guard((exec) => {
      const sessionId = exec.agent?.session.id
      if (!sessionId) return undefined
      return guardInterviewToolCall(this.store, String(sessionId), exec.name)
    }), 'interview: global session tool lock')

    // 4. Register `/interview` slash command so Turn 1 activates BEFORE `tools.resolve()` and `systemPrompt.assemble()`.
    this.ctx.inject(['commands'], (cmdCtx) => {
      cmdCtx.commands.register({
        definitionId: brandString<CommandDefinitionId>('@morancode/interview'),
        name: 'interview',
        description: '한 번에 한 질문씩 설계를 정리하고 PRD.md 승인 전까지 코드 수정을 잠급니다.',
        input: { hint: '[off|reset|주제]' },
        handler: async ({ agent, rawInput }) => {
          const sessionId = String(agent.session.id)
          const remainder = rawInput.trim()
          const normalized = remainder.toLowerCase()
          if (normalized === 'off' || normalized === 'reset') {
            const current = this.store.getBySession(sessionId)
            if (current) this.store.reset(sessionId, current.targetKey, normalized === 'reset')
            return {
              kind: 'success',
              text: normalized === 'reset'
                ? '인터뷰 상태를 초기화했습니다. PRD.md 파일은 그대로 유지됩니다.'
                : '인터뷰 잠금을 해제했습니다.',
            }
          }
          await this.activateFromCommand(sessionId)
          if (remainder !== '') {
            const controller = this.ctx.get('sessionController')
            if (controller) {
              await controller.prompt({
                sessionId: brandString<SessionId>(sessionId),
                requestId: brandString<SessionRequestId>(`interview-cmd-${String(Date.now())}`),
                mode: 'queue',
                content: [{ type: 'text', text: remainder }],
              }, new AbortController().signal)
            }
          }
          return {
            kind: 'success',
            text: '인터뷰 모드를 켰습니다. PRD.md 승인 전까지 코드 수정 도구가 잠깁니다.',
          }
        },
      })
    })

    // 5. Fallback leading `/interview` pre-step hook and disk reconciliation before every step.
    this.ctx.effect(() => this.ctx.on('agent/pre-step', async ({ agent, messages }, next): Promise<PreStepDecision> => {
      const sessionId = String(agent.session.id)
      const latestUser = [...messages].reverse().find(msg => msg.source.kind === 'user')
      if (latestUser) {
        const userText = latestUser.content
          .filter(part => part.type === 'text')
          .map(part => part.text)
          .join('\n')
        const cmd = matchLeadingInterviewCommand(userText)
        const dedupKey = `${sessionId}:${latestUser.id}`
        if (cmd.matched && !this.processedCommandKeys.has(dedupKey)) {
          this.rememberCommandKey(dedupKey)
          const normalized = cmd.remainder.trim().toLowerCase()
          if (normalized === 'reset' || normalized === 'off') {
            const current = this.store.getBySession(sessionId)
            if (current) this.store.reset(sessionId, current.targetKey, normalized === 'reset')
          } else {
            await this.activateFromCommand(sessionId)
          }
        }
      }

      // Always reconcile disk hash before each model step to catch out-of-band PRD edits immediately.
      const bound = this.store.getBySession(sessionId)
      if (bound) {
        this.store.reconcileWithDisk(bound)
      }
      return next()
    }), 'interview: pre-step activation & reconciliation')

    // 6. Inject step system prompt instructions when interview state is active.
    this.ctx.effect(() => this.ctx.systemPrompt.section({
      name: 'moran-interview:session',
      order: 156,
      text: (context) => {
        const sessionId = context.agent?.session.id
        if (!sessionId) return ''
        return this.buildSystemSection(String(sessionId))
      },
    }), 'interview: system prompt section')
    return Promise.resolve()
  }

  private rememberCommandKey(key: string): void {
    this.processedCommandKeys.add(key)
    if (this.processedCommandKeys.size > MAX_PROCESSED_COMMANDS) {
      const oldest = this.processedCommandKeys.values().next().value
      if (oldest !== undefined) this.processedCommandKeys.delete(oldest)
    }
  }

  private async activateFromCommand(sessionId: string): Promise<void> {
    const workspaceRoot = this.resolveWorkspaceRoot(sessionId)
    const shadow = await this.detectShadowing(workspaceRoot)
    const existing = this.store.getBySession(sessionId)
    const target = existing
      ? resolvePrdTarget(existing.workspaceRoot, existing.prdRelativePath, existing.mode)
      : resolvePrdTarget(workspaceRoot, 'PRD.md', 'general')
    const record = this.store.ensureTarget(sessionId, target, existing?.mode ?? 'general', existing?.chapterScope)
    this.store.saveTarget({
      ...record,
      sessionId,
      phase: activationPhase(record),
      shadowedBy: shadow,
    })
  }

  private resolveWorkspaceRoot(sessionId: string | undefined, explicitRoot?: string): string {
    if (explicitRoot && explicitRoot.trim() !== '') return canonicalizeWorkspacePath(explicitRoot)
    if (sessionId) {
      try {
        const header = this.ctx.sessions.get(brandString<SessionId>(sessionId))?.header
        if (header?.cwd) return canonicalizeWorkspacePath(header.cwd)
      } catch {
        // Session may not exist yet on pure service calls.
      }
      const existing = this.store.getBySession(sessionId)
      if (existing) return existing.workspaceRoot
    }
    return canonicalizeWorkspacePath(process.cwd())
  }

  private async detectShadowing(cwd: string): Promise<string | null> {
    try {
      const listed = await this.ctx.skills.list({ cwd })
      const shadow = listed.find(item => item.name === 'interview' && item.provider !== 'moran-interview')
      return shadow ? `${shadow.provider}:${shadow.path ?? shadow.name}` : null
    } catch {
      return null
    }
  }

  private resolveTarget(req: {
    readonly sessionId?: string
    readonly workspaceRoot?: string
    readonly prdRelativePath?: string
    readonly mode?: InterviewMode
    readonly chapterScope?: string
  }) {
    const existingBySession = req.sessionId ? this.store.getBySession(req.sessionId) : undefined
    const mode: InterviewMode = req.mode ?? existingBySession?.mode ?? 'general'
    const rawRoot = this.resolveWorkspaceRoot(req.sessionId, req.workspaceRoot)
    const canonicalEffective = resolvePrdTarget(rawRoot, req.prdRelativePath, mode).workspaceRoot
    const canReuseSessionPath = existingBySession !== undefined
      && existingBySession.mode === mode
      && (!req.workspaceRoot || existingBySession.workspaceRoot === canonicalEffective)
    const requestedPath = req.prdRelativePath ?? (canReuseSessionPath ? existingBySession.prdRelativePath : undefined)
    return {
      target: resolvePrdTarget(rawRoot, requestedPath, mode),
      mode,
      chapterScope: req.chapterScope ?? existingBySession?.chapterScope,
    }
  }

  private resolveReadTarget(req: InterviewStateRequest): StoredTargetRecord {
    const existingBySession = req.sessionId ? this.store.getBySession(req.sessionId) : undefined
    const { target, mode, chapterScope } = this.resolveTarget(req)
    if (existingBySession !== undefined && existingBySession.targetKey === target.targetKey) {
      return existingBySession
    }
    return this.store.readTarget(req.sessionId ?? existingBySession?.sessionId ?? '', target, mode, chapterScope).record
  }

  private resolveBoundOrExplicitTarget(req: InterviewStateRequest): StoredTargetRecord {
    const { target, mode, chapterScope } = this.resolveTarget(req)
    return this.store.ensureTarget(req.sessionId ?? '', target, mode, chapterScope)
  }

  private buildSystemSection(sessionId: string): string {
    const raw = this.store.getBySession(sessionId)
    if (!raw) return ''
    const { state } = this.store.reconcileWithDisk(raw)
    if (state.phase === 'idle' || state.phase === 'done') return ''

    const lines: string[] = []
    if (state.phase === 'stale') {
      lines.push('[인터뷰 설계 변경 경고]')
      lines.push(`승인되었던 설계서 \`${state.prdRelativePath}\`가 외부에서 수정되었습니다.`)
      lines.push('지금은 앱 코드를 절대 수정하지 마세요. 변경점(이전 승인본 대비 현재 저장본)을 설명하고, 사용자가 검토 패널에서 새 버전을 다시 승인하도록 안내하세요.')
      return lines.join('\n')
    }

    if (state.phase === 'implementing' || state.phase === 'verifying') {
      if (!state.latestApproval) return ''
      lines.push(`[승인된 설계서 구현 모드 — ${state.prdRelativePath} v${String(state.latestApproval.version)}]`)
      lines.push('사용자 승인 버전과 일치하는 범위만 구현하세요. 승인 범위 밖 기능을 임의로 추가하거나 기존 기능을 삭제하지 마세요.')
      if (state.latestApproval.confirmedGuidanceCopy.length > 0) {
        lines.push(`화면 고정 안내 문구 원문(입력 중에도 계속 보이도록 입력칸 위에 표시): ${state.latestApproval.confirmedGuidanceCopy.map(s => `"${s}"`).join(', ')}`)
      }
      return lines.join('\n')
    }

    // Active design phase: interviewing | drafting | review | approved | preparing
    lines.push(`[모란 인터뷰 활성 — 단계: ${state.phase} · 모드: ${state.mode === 'tutorial' ? `튜토리얼 (${state.chapterScope ?? 'interview'})` : '일반 프로젝트'}]`)
    lines.push(`목표 설계서 경로: \`${state.prdRelativePath}\``)
    if (state.forceBuiltinSkill) {
      lines.push('내장 인터뷰 지침:')
      lines.push(this.bundledSkill.content)
    }
    if (state.mode === 'general') {
      lines.push('중요: 이 대화는 일반 작업 폴더입니다. 사용자의 실제 프로젝트 주제와 폴더 파일(읽기 도구로 확인)에만 맞춰 한 번에 한 질문씩 진행하며, 특정 예제 앱의 질문이나 정답을 강요하지 마세요.')
    }
    if (state.decisions.length > 0) {
      lines.push('지금까지 기록된 결정:')
      for (const dec of state.decisions) {
        lines.push(`- ${dec.id} (${dec.topic} / ${dec.origin} / ${dec.status}): ${dec.answer}`)
      }
    }
    lines.push('중요: 사용자가 답할 때마다 다음 질문을 하기 전에 반드시 interview_record 도구를 먼저 호출해 결정(D#)과 출처(userAnswer/lessonConstraint/aiSuggestion)를 기록하세요.')
    lines.push('현재 단계에서는 승인 전 코드 수정 금지 잠금이 켜져 있습니다. 앱 소스나 index.html을 수정하지 마세요.')
    return lines.join('\n')
  }

  /**
   * Read the current interview workflow state reconciled against disk `PRD.md`.
   * Automatically detects external edits and workspace folder switches.
   */
  @Remote
  getState(req: InterviewStateRequest): Promise<InterviewReadSnapshot> {
    return promiseTry(() => {
      // The resident composer polls even in a normal chat. Only explicit activation
      // may bind it to a project. Tutorial/document lookups are explicit requests.
      if (req.sessionId && !req.prdRelativePath && req.mode !== 'tutorial') {
        const { target, mode } = this.resolveTarget(req)
        const { state, prdMarkdown, diff } = this.store.observeSession(req.sessionId, target, mode)
        return { state, prdMarkdown, diff }
      }
      const { state, prdMarkdown, diff } = this.store.reconcileWithDisk(
        this.resolveReadTarget(req),
        { persistTransition: false },
      )
      return { state, prdMarkdown, diff }
    })
  }

  /**
   * Start or resume an interview on a workspace target (`PRD.md` or `school-bio-atlas-plan/PRD.md`).
   */
  @Remote
  async start(req: InterviewStartRequest): Promise<InterviewReadSnapshot> {
    const mode: InterviewMode = req.mode ?? 'general'
    const workspaceRoot = this.resolveWorkspaceRoot(req.sessionId, req.workspaceRoot)
    const target = resolvePrdTarget(workspaceRoot, req.prdRelativePath, mode)
    const shadowedBy = await this.detectShadowing(target.workspaceRoot)
    const base = this.store.ensureTarget(req.sessionId, target, mode, req.chapterScope)
    const nextPhase = activationPhase(base, req.extendApproved)
    const updated = this.store.saveTarget({
      ...base,
      sessionId: req.sessionId,
      mode,
      ...(req.chapterScope !== undefined ? { chapterScope: req.chapterScope } : {}),
      phase: nextPhase,
      shadowedBy,
      forceBuiltinSkill: req.forceBuiltinSkill ?? true,
    })

    if (req.startTurn && (nextPhase === 'interviewing' || nextPhase === 'drafting')) {
      const controller = this.ctx.get('sessionController')
      if (controller) {
        // State & built-in skill section are already active in the store;
        // omit `/interview` prefix so external `tool-skill` shadows are not injected.
        const opening = req.initialGoal && req.initialGoal.trim() !== ''
          ? req.initialGoal.trim()
          : '지금부터 한 번에 한 질문씩 규칙과 예외를 인터뷰로 정리해 주세요.'
        await controller.prompt({
          sessionId: brandString<SessionId>(req.sessionId),
          requestId: brandString<SessionRequestId>(`interview-start-${String(Date.now())}`),
          mode: 'queue',
          content: [{ type: 'text', text: opening }],
        }, new AbortController().signal)
      }
    }

    const { state, prdMarkdown, diff } = this.store.reconcileWithDisk(this.store.getByKey(target.targetKey) ?? updated)
    return { state, prdMarkdown, diff }
  }

  /**
   * Record, defer, or revise one decision directly from UI actions without touching app code.
   */
  @Remote
  recordDecision(req: InterviewDecisionRequest): Promise<InterviewReadSnapshot> {
    return promiseTry(() => {
      const record = this.resolveBoundOrExplicitTarget(req)
      const existingIdx = req.decisionId
        ? record.decisions.findIndex(item => item.id === req.decisionId)
        : -1
      const id = req.decisionId?.trim() || `D${String(record.decisions.length + 1)}`
      const decision: InterviewDecision = {
        id,
        topic: req.topic.trim(),
        question: req.question.trim(),
        answer: req.answer.trim(),
        origin: req.origin,
        status: req.status,
        requirementIds: existingIdx >= 0 ? (record.decisions[existingIdx]?.requirementIds ?? []) : [],
        criterionIds: existingIdx >= 0 ? (record.decisions[existingIdx]?.criterionIds ?? []) : [],
        ...(req.exactGuidanceCopy ? { exactGuidanceCopy: req.exactGuidanceCopy.trim() } : {}),
        updatedAt: Date.now(),
      }
      const decisions = existingIdx >= 0
        ? record.decisions.map((item, idx) => (idx === existingIdx ? decision : item))
        : [...record.decisions, decision]
      const updated = this.store.saveTarget({
        ...record,
        decisions,
        phase: record.phase === 'idle' ? 'interviewing' : record.phase,
      })
      const { state, prdMarkdown, diff } = this.store.reconcileWithDisk(updated)
      return { state, prdMarkdown, diff }
    })
  }

  /**
   * Save directly edited `PRD.md` content to disk, recompute diff against prior approvals, and enter review.
   */
  @Remote
  savePrd(req: InterviewSavePrdRequest): Promise<InterviewReadSnapshot> {
    return promiseTry(() => {
      let record = this.resolveBoundOrExplicitTarget(req)
      assertSafePrdPath(record.workspaceRoot, record.prdAbsolutePath)
      const content = req.markdown.endsWith('\n') ? req.markdown : `${req.markdown}\n`
      if (existsSync(record.prdAbsolutePath) && !record.prdCreatedByInterview && !record.backupFilePath) {
        const existing = readFileSync(record.prdAbsolutePath, 'utf8')
        if (existing !== content) {
          record = this.store.backupPreExistingPrd(record, existing)
        }
      }
      mkdirSync(dirname(record.prdAbsolutePath), { recursive: true })
      writeFileSync(record.prdAbsolutePath, content, 'utf8')
      const parsed = parsePrdMarkdown(content, record.decisions)
      const updated = this.store.saveTarget({
        ...record,
        phase: 'review',
        prdCreatedByInterview: true,
        selectedRequirementIds: parsed.requirements.map(item => item.id),
      })
      const { state, prdMarkdown, diff } = this.store.reconcileWithDisk(updated)
      return { state, prdMarkdown, diff }
    })
  }

  /**
   * Commit an explicit user-only approval version of `PRD.md` after verifying the viewed SHA-256 matches disk.
   */
  @Remote
  approve(req: InterviewApproveRequest): Promise<InterviewApproveResult> {
    return promiseTry(() => {
      const record = this.resolveBoundOrExplicitTarget(req)
      assertSafePrdPath(record.workspaceRoot, record.prdAbsolutePath)
      if (!existsSync(record.prdAbsolutePath)) {
        throw new Error(`${record.prdRelativePath} 파일이 아직 없습니다. 먼저 초안을 저장하세요.`)
      }
      const diskMarkdown = readFileSync(record.prdAbsolutePath, 'utf8')
      const diskSha = sha256Hex(diskMarkdown)
      if (diskSha !== req.expectedSha256) {
        throw new Error(`${record.prdRelativePath} 내용이 검토 중 외부에서 변경되었습니다. 최신 변경점을 확인한 뒤 다시 승인하세요.`)
      }
      const parsed = parsePrdMarkdown(diskMarkdown, [])
      if (parsed.requirements.length === 0) {
        throw new Error(`${record.prdRelativePath}에 요구사항(R1 등)이 최소 1개 이상 필요합니다.`)
      }
      const version = (record.latestApproval?.version ?? 0) + 1
      const approval: PrdApprovalRecord = {
        version,
        filePath: record.prdRelativePath,
        sha256: diskSha,
        approvedAt: Date.now(),
        summary: req.summary?.trim() || `${parsed.title} (v${String(version)})`,
        ...(req.chapterScope ?? record.chapterScope ? { chapterScope: req.chapterScope ?? record.chapterScope } : {}),
        requirements: parsed.requirements,
        criteria: parsed.criteria,
        excludedItems: parsed.excludedItems,
        preservedFeatures: parsed.preservedFeatures,
        openQuestions: parsed.openQuestions,
        confirmedGuidanceCopy: parsed.confirmedGuidanceCopy,
        markdown: diskMarkdown,
      }
      const updated = this.store.saveTarget({
        ...record,
        phase: 'approved',
        latestApproval: approval,
        history: [...record.history, approval],
        selectedRequirementIds: parsed.requirements.map(item => item.id),
      })
      const { state, prdMarkdown, diff } = this.store.reconcileWithDisk(updated)
      return {
        snapshot: { state, prdMarkdown, diff },
        approval,
      }
    })
  }

  /**
   * Finish at the approved `PRD.md` without dispatching implementation code changes.
   */
  @Remote
  finishDesignOnly(req: InterviewFinishRequest): Promise<InterviewReadSnapshot> {
    return promiseTry(() => {
      const record = this.resolveBoundOrExplicitTarget(req)
      const { state: before } = this.store.reconcileWithDisk(record)
      if (!before.latestApproval || before.externalModified) {
        throw new Error('먼저 최신 PRD.md를 검토하고 승인한 뒤에 마칠 수 있습니다.')
      }
      const updated = this.store.saveTarget({
        ...record,
        phase: 'done',
      })
      const { state, prdMarkdown, diff } = this.store.reconcileWithDisk(updated)
      return { state, prdMarkdown, diff }
    })
  }

  /**
   * Inspect disk `PRD.md` vs latest approval and return selectable scope options for implementation.
   */
  @Remote
  prepareImplementation(req: InterviewPrepareImplRequest): Promise<InterviewPrepareImplResult> {
    return promiseTry(() => {
      const record = this.resolveBoundOrExplicitTarget(req)
      const reconciled = this.store.reconcileWithDisk(record)
      const snapshot: InterviewReadSnapshot = {
        state: reconciled.state,
        prdMarkdown: reconciled.prdMarkdown,
        diff: reconciled.diff,
      }
      if (!reconciled.state.prdExists) {
        return {
          snapshot,
          readyToSend: false,
          blockedReason: 'missing-file',
          requirements: [],
          preservedFeatures: [],
          excludedItems: [],
          criteria: [],
          confirmedGuidanceCopy: [],
        }
      }
      const approval = reconciled.state.latestApproval
      if (!approval) {
        return {
          snapshot,
          readyToSend: false,
          blockedReason: 'unapproved',
          requirements: reconciled.state.requirements,
          preservedFeatures: reconciled.state.preservedFeatures,
          excludedItems: reconciled.state.excludedItems,
          criteria: reconciled.state.criteria,
          confirmedGuidanceCopy: reconciled.state.confirmedGuidanceCopy,
        }
      }
      if (reconciled.state.prdSha256 !== approval.sha256) {
        const staleRecord = this.store.saveTarget({
          ...reconciled.record,
          phase: 'stale',
        })
        const afterStale = this.store.reconcileWithDisk(staleRecord)
        return {
          snapshot: { state: afterStale.state, prdMarkdown: afterStale.prdMarkdown, diff: afterStale.diff },
          readyToSend: false,
          blockedReason: 'external-modified',
          requirements: afterStale.state.requirements,
          preservedFeatures: afterStale.state.preservedFeatures,
          excludedItems: afterStale.state.excludedItems,
          criteria: afterStale.state.criteria,
          confirmedGuidanceCopy: afterStale.state.confirmedGuidanceCopy,
        }
      }
      return {
        snapshot,
        readyToSend: true,
        blockedReason: null,
        requirements: approval.requirements,
        preservedFeatures: approval.preservedFeatures,
        excludedItems: approval.excludedItems,
        criteria: approval.criteria,
        confirmedGuidanceCopy: approval.confirmedGuidanceCopy,
      }
    })
  }

  /**
   * Verify disk `PRD.md` matches the approved version, build the complete requirements prompt,
   * unlock mutating tools for implementation, and guard against duplicate sends.
   */
  @Remote
  async sendImplementation(req: InterviewSendImplRequest): Promise<InterviewSendImplResult> {
    const record = this.resolveBoundOrExplicitTarget(req)
    const reconciled = this.store.reconcileWithDisk(record)
    if (!reconciled.state.prdExists) {
      throw new Error(`${reconciled.state.prdRelativePath} 파일이 없어 구현 요청을 보낼 수 없습니다.`)
    }
    const approval = reconciled.state.latestApproval
    if (!approval) {
      throw new Error('먼저 검토 패널에서 PRD.md를 명시적으로 승인해야 구현 요청을 보낼 수 있습니다.')
    }
    if (reconciled.state.prdSha256 !== approval.sha256) {
      const staleRecord = this.store.saveTarget({ ...reconciled.record, phase: 'stale' })
      this.store.reconcileWithDisk(staleRecord)
      throw new Error(`${reconciled.state.prdRelativePath}가 마지막 승인(v${String(approval.version)}) 이후 변경되었습니다. 차이를 검토하고 다시 승인하세요.`)
    }

    const parsedDisk = parsePrdMarkdown(reconciled.prdMarkdown, [])
    const selectedIds = req.selectedRequirementIds && req.selectedRequirementIds.length > 0
      ? [...req.selectedRequirementIds]
      : parsedDisk.requirements.map(r => r.id)
    const promptText = buildImplementationPrompt({
      approval,
      parsedDisk,
      selectedRequirementIds: selectedIds,
      ...(req.extraExcludedItems ? { extraExcludedItems: req.extraExcludedItems } : {}),
      ...(req.note ? { note: req.note } : {}),
      isTutorialMode: reconciled.state.mode === 'tutorial',
    })

    // Duplicate transmission guard.
    if (req.clientRequestId && reconciled.record.lastClientRequestId === req.clientRequestId) {
      return {
        snapshot: {
          state: reconciled.state,
          prdMarkdown: reconciled.prdMarkdown,
          diff: reconciled.diff,
        },
        promptText,
        dispatched: false,
        deduplicated: true,
      }
    }

    const promptHash = sha256Hex(promptText)
    const prevRecord = reconciled.record
    const unlockedRecord = this.store.saveTarget({
      ...prevRecord,
      sessionId: req.sessionId,
      phase: 'implementing',
      selectedRequirementIds: selectedIds,
      lastClientRequestId: req.clientRequestId ?? `send-${promptHash.slice(0, 12)}-${String(Date.now())}`,
      lastSentHash: promptHash,
      lastSentAt: Date.now(),
      implementationSentCount: prevRecord.implementationSentCount + 1,
    })

    let dispatched = false
    if (req.dispatchPrompt !== false) {
      const controller = this.ctx.get('sessionController')
      if (!controller) {
        this.store.saveTarget(prevRecord)
        throw new Error('sessionController service is unavailable to dispatch implementation prompt')
      }
      try {
        await controller.prompt({
          sessionId: brandString<SessionId>(req.sessionId),
          requestId: brandString<SessionRequestId>(req.clientRequestId ?? `interview-impl-${String(Date.now())}`),
          mode: 'queue',
          content: [{ type: 'text', text: promptText }],
        }, new AbortController().signal)
        dispatched = true
      } catch (error) {
        // Restore prior locked state if the session rejected the prompt before turn start.
        this.store.saveTarget(prevRecord)
        throw error
      }
    }

    const after = this.store.reconcileWithDisk(unlockedRecord)
    return {
      snapshot: {
        state: after.state,
        prdMarkdown: after.prdMarkdown,
        diff: after.diff,
      },
      promptText,
      dispatched,
      deduplicated: false,
    }
  }

  /**
   * Mark completion criteria as verified after checking the built application.
   */
  @Remote
  markVerified(req: InterviewVerifyRequest): Promise<InterviewReadSnapshot> {
    return promiseTry(() => {
      const record = this.resolveBoundOrExplicitTarget(req)
      const reconciled = this.store.reconcileWithDisk(record)
      if (
        reconciled.state.latestApproval === null
        || reconciled.state.externalModified
        || (reconciled.state.phase !== 'implementing' && reconciled.state.phase !== 'verifying')
      ) {
        throw new Error('PRD.md 승인 및 구현 단계에서만 완료 기준을 검증 처리할 수 있습니다.')
      }
      const mergedVerified = [...new Set([
        ...(reconciled.record.verifiedCriterionIds ?? []),
        ...req.verifiedCriterionIds,
      ])]
      const verifiedSet = new Set(mergedVerified)
      const allVerified = reconciled.state.criteria.length > 0
        && reconciled.state.criteria.every(c => c.verifiedByUser || verifiedSet.has(c.id))
      const nextRecord = this.store.saveTarget({
        ...reconciled.record,
        verifiedCriterionIds: mergedVerified,
        phase: allVerified ? 'done' : 'verifying',
      })
      const after = this.store.reconcileWithDisk(nextRecord)
      return {
        state: after.state,
        prdMarkdown: after.prdMarkdown,
        diff: after.diff,
      }
    })
  }

  /**
   * Detach a session or reset interview workflow state cleanly while leaving `PRD.md` intact on disk.
   */
  @Remote
  reset(req: InterviewResetRequest): Promise<InterviewReadSnapshot> {
    return promiseTry(() => {
      const { target, mode } = this.resolveTarget(req)
      this.store.reset(req.sessionId, target.targetKey, req.clearState === true)
      const after = this.store.observeSession(req.sessionId ?? '', target, mode)
      return { state: after.state, prdMarkdown: after.prdMarkdown, diff: after.diff }
    })
  }
}

export type {
  InterviewApproveRequest,
  InterviewApproveResult,
  InterviewDecisionRequest,
  InterviewFinishRequest,
  InterviewPrepareImplRequest,
  InterviewPrepareImplResult,
  InterviewReadSnapshot,
  InterviewResetRequest,
  InterviewSavePrdRequest,
  InterviewSendImplRequest,
  InterviewSendImplResult,
  InterviewStartRequest,
  InterviewStateRequest,
  InterviewVerifyRequest,
} from './types.ts'
