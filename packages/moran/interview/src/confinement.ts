/**
 * Tool guard policy and custom interview tools (`interview_record`, `interview_write_prd`).
 * Enforces read-only design confinement before explicit human approval while keeping the
 * session unlockable once implementation starts or design-only work finishes.
 * @module @morancode/interview/confinement
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { z } from 'zod'
import { defineTool, type ToolDefinition } from '@deepseek-ai/dsh-tools'
import { parsePrdMarkdown, renderPrdMarkdown, sha256Hex } from './prd.ts'
import { assertSafePrdPath, isPhaseDesignLocked, type InterviewStore, type StoredTargetRecord } from './storage.ts'
import type { DecisionOrigin, DecisionStatus, InterviewDecision, PrdRequirement } from './types.ts'

const RequirementSchema = z.object({
  id: z.string(),
  title: z.string(),
  summary: z.string(),
  origin: z.enum(['userAnswer', 'lessonConstraint', 'aiSuggestion']).default('userAnswer'),
  criterionIds: z.array(z.string()).default([]),
  decisionIds: z.array(z.string()).default([]),
  exactGuidanceCopy: z.string().optional(),
  preserved: z.boolean().optional(),
})

const CriterionSchema = z.object({
  id: z.string(),
  text: z.string(),
  requirementIds: z.array(z.string()).default([]),
  verifiedByUser: z.boolean().default(false),
})

const StringArraySchema = z.array(z.string())

/** Read-only and interview-specific tools allowed while design lock is active. */
export const ALLOWED_INTERVIEW_TOOLS: ReadonlySet<string> = new Set([
  'read',
  'glob',
  'grep',
  'read_image',
  'ask_user_question',
  'interview_record',
  'interview_write_prd',
])

const ACTIVE_INTERVIEW_TOOL_PHASES = new Set([
  'interviewing',
  'drafting',
  'review',
  'stale',
  'approved',
  'preparing',
])

/**
 * Evaluate the synchronous guard decision for one agent session.
 * Returns undefined (allow) outside design-locked phases or for read-only / interview tools.
 * @param store - interview state store.
 * @param sessionId - active agent session identifier.
 * @param toolName - candidate tool name about to execute.
 * @returns denial message string when blocked, or undefined to allow execution.
 */
export function guardInterviewToolCall(
  store: InterviewStore,
  sessionId: string,
  toolName: string,
): string | undefined {
  const record = store.getBySession(sessionId)
  if (record === undefined) return undefined
  if (!isPhaseDesignLocked(record.phase)) return undefined
  if (ALLOWED_INTERVIEW_TOOLS.has(toolName)) return undefined
  if (toolName === 'run_code') {
    return `인터뷰 설계 잠금 상태(${record.phase})에서는 사용자 승인 및 구현 요청 전송 전까지 PTC "run_code" 도구를 실행할 수 없습니다. 읽기 도구, interview_record, interview_write_prd를 직접 호출하세요.`
  }
  return `인터뷰 설계 잠금 상태(${record.phase})에서는 사용자 승인 및 구현 요청 전송 전까지 "${toolName}" 도구를 실행할 수 없습니다. 읽기 도구, interview_record, interview_write_prd만 사용하세요.`
}

/**
 * Check whether the custom interview tools should appear in the model's step tool schema.
 * @param store - interview state store.
 * @param sessionId - active agent session identifier.
 * @returns true when the session has an active interview workflow.
 */
export function isInterviewToolVisible(store: InterviewStore, sessionId: string | undefined): boolean {
  if (!sessionId) return false
  const record = store.getBySession(sessionId)
  return record !== undefined && ACTIVE_INTERVIEW_TOOL_PHASES.has(record.phase)
}

/**
 * Create the `interview_record` and `interview_write_prd` tool definitions bound to `store`.
 * @param store - interview state store.
 * @param onMutated - optional callback invoked whenever a tool updates target state.
 * @returns registered {@link ToolDefinition} pair.
 */
export function createInterviewTools(
  store: InterviewStore,
  onMutated?: (sessionId: string) => void,
): {
  readonly recordTool: ToolDefinition
  readonly writePrdTool: ToolDefinition
} {
  const recordTool = defineTool({
    name: 'interview_record',
    description: '인터뷰 문답 중 확정·보류·수정된 결정 사항과 출처(사용자 답/수업 조건/AI 제안) 및 요구사항·완료기준 연결을 기록합니다. 한 번에 하나씩 기록하고, 사용자가 고른 화면 문구가 있으면 exactGuidanceCopy에 원문 그대로 넣으세요.',
    parameters: {
      id: { type: 'string', description: '결정 ID(예: D1, D2). 수정할 때는 기존 ID를 넘기세요.' },
      topic: { type: 'string', required: true, description: '결정 주제(짧은 제목)' },
      question: { type: 'string', required: true, description: '사용자에게 물었던 질문 내용' },
      answer: { type: 'string', required: true, description: '사용자 답변 또는 합의된 결정 내용' },
      origin: { type: 'string', required: true, enum: ['userAnswer', 'lessonConstraint', 'aiSuggestion'], description: '출처 구분: userAnswer | lessonConstraint | aiSuggestion' },
      status: { type: 'string', required: true, enum: ['confirmed', 'deferred', 'revised'], description: '상태: confirmed | deferred | revised' },
      requirementIds: { type: 'string', description: '연결할 요구사항 ID 쉼표 구분(예: R1,R2)' },
      criterionIds: { type: 'string', description: '연결할 완료 기준 ID 쉼표 구분(예: C1,C2)' },
      exactGuidanceCopy: { type: 'string', description: '사용자가 확정한 화면 안내 문구 원문(있는 경우 한 글자도 바꾸지 않고 기록)' },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          recordedId: { type: 'string', required: true },
          totalConfirmed: { type: 'number', required: true },
          origin: { type: 'string', required: true },
          status: { type: 'string', required: true },
        },
      },
      render: (_args, value) => [{
        type: 'text',
        text: `${value.recordedId} (${value.origin}/${value.status}) 기록 완료 · 확정/수정 결정 ${String(value.totalConfirmed)}건`,
      }],
    },
    execute: (args, exec) => {
      const sessionId = exec.agent?.session.id
      if (!sessionId) throw new Error('interview_record requires an active agent session')
      const record = store.getBySession(sessionId)
      if (!record) throw new Error('No active interview state for this session. Start /interview first.')
      if (record.phase === 'approved' || record.phase === 'preparing') {
        throw new Error('이미 승인된 설계서의 결정은 수정할 수 없습니다. 새 개정본을 만들려면 먼저 PRD.md를 편집하거나 인터뷰를 다시 시작하세요.')
      }

      const parseList = (raw: string | undefined): string[] => (raw ?? '')
        .split(/[,\s]+/u)
        .map(s => s.trim())
        .filter(Boolean)

      const normalizedOrigin: DecisionOrigin = args.origin === 'lessonConstraint' || args.origin === 'aiSuggestion'
        ? args.origin
        : 'userAnswer'
      const normalizedStatus: DecisionStatus = args.status === 'deferred' || args.status === 'revised'
        ? args.status
        : 'confirmed'

      const trimmedId = args.id?.trim()
      const existingIdx = trimmedId
        ? record.decisions.findIndex(item => item.id === trimmedId)
        : -1
      const targetId = trimmedId || `D${String(record.decisions.length + 1)}`
      const guidance = args.exactGuidanceCopy?.trim() || undefined
      const entry: InterviewDecision = {
        id: targetId,
        topic: args.topic.trim(),
        question: args.question.trim(),
        answer: args.answer.trim(),
        origin: normalizedOrigin,
        status: existingIdx >= 0 && normalizedStatus === 'confirmed' ? 'revised' : normalizedStatus,
        requirementIds: parseList(args.requirementIds),
        criterionIds: parseList(args.criterionIds),
        ...(guidance ? { exactGuidanceCopy: guidance } : {}),
        updatedAt: Date.now(),
      }
      const nextDecisions = existingIdx >= 0
        ? record.decisions.map((item, idx) => (idx === existingIdx ? entry : item))
        : [...record.decisions, entry]

      const nextRecord: StoredTargetRecord = store.saveTarget({
        ...record,
        decisions: nextDecisions,
        phase: record.phase === 'idle' ? 'interviewing' : record.phase,
      })
      onMutated?.(sessionId)
      const totalConfirmed = nextRecord.decisions.filter(d => d.status === 'confirmed' || d.status === 'revised').length
      return Promise.resolve({
        recordedId: entry.id,
        totalConfirmed,
        origin: entry.origin,
        status: entry.status,
      })
    },
  })

  const writePrdTool = defineTool({
    name: 'interview_write_prd',
    description: '현재 세션의 지정된 PRD.md(튜토리얼에서는 school-bio-atlas-plan/PRD.md)에 설계서 초안 또는 개정본을 저장합니다. 다른 파일이나 앱 코드는 수정할 수 없습니다.',
    parameters: {
      title: { type: 'string', required: true, description: '설계서 제목' },
      summary: { type: 'string', description: '설계 버전 또는 범위 요약' },
      requirementsJson: { type: 'string', description: '요구사항 배열 JSON ([{id,title,summary,origin,criterionIds,decisionIds,exactGuidanceCopy?,preserved?}])' },
      criteriaJson: { type: 'string', description: '완료 기준 배열 JSON ([{id,text,requirementIds}])' },
      preservedFeaturesJson: { type: 'string', description: '유지할 기존 기능 문자열 배열 JSON' },
      excludedItemsJson: { type: 'string', description: '이번 범위 제외 항목 문자열 배열 JSON' },
      openQuestionsJson: { type: 'string', description: '미정·보류 항목 문자열 배열 JSON' },
      markdown: { type: 'string', description: '직접 구성한 전체 Markdown 본문(주어지면 우선 사용하며, 요구사항 R#와 완료 기준 C# 섹션을 반드시 포함해야 함)' },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          filePath: { type: 'string', required: true },
          sha256: { type: 'string', required: true },
          requirementCount: { type: 'number', required: true },
          criterionCount: { type: 'number', required: true },
          backedUpExisting: { type: 'boolean', required: true },
        },
      },
      render: (_args, value) => [{
        type: 'text',
        text: `${value.filePath} 저장 완료 (요구사항 ${String(value.requirementCount)}개 · 완료 기준 ${String(value.criterionCount)}개 · sha256 ${value.sha256.slice(0, 12)})`,
      }],
    },
    execute: (args, exec) => {
      const sessionId = exec.agent?.session.id
      if (!sessionId) throw new Error('interview_write_prd requires an active agent session')
      let record = store.getBySession(sessionId)
      if (!record) throw new Error('No active interview state for this session. Start /interview first.')

      const parsedReqs = args.requirementsJson && args.requirementsJson.trim() !== ''
        ? z.array(RequirementSchema).parse(JSON.parse(args.requirementsJson))
        : []
      const requirements: PrdRequirement[] = parsedReqs.map(item => ({
        id: item.id,
        title: item.title,
        summary: item.summary,
        origin: item.origin,
        criterionIds: item.criterionIds,
        decisionIds: item.decisionIds,
        ...(item.exactGuidanceCopy ? { exactGuidanceCopy: item.exactGuidanceCopy } : {}),
        ...(item.preserved ? { preserved: true } : {}),
      }))
      const criteria = args.criteriaJson && args.criteriaJson.trim() !== ''
        ? z.array(CriterionSchema).parse(JSON.parse(args.criteriaJson))
        : []
      const preservedFeatures = args.preservedFeaturesJson && args.preservedFeaturesJson.trim() !== ''
        ? StringArraySchema.parse(JSON.parse(args.preservedFeaturesJson))
        : []
      const excludedItems = args.excludedItemsJson && args.excludedItemsJson.trim() !== ''
        ? StringArraySchema.parse(JSON.parse(args.excludedItemsJson))
        : []
      const openQuestions = args.openQuestionsJson && args.openQuestionsJson.trim() !== ''
        ? StringArraySchema.parse(JSON.parse(args.openQuestionsJson))
        : []

      const versionLabel = record.latestApproval
        ? `v${String(record.latestApproval.version + 1)} (검토 중)`
        : 'v1 (검토 중)'
      const content = args.markdown && args.markdown.trim() !== ''
        ? `${args.markdown.trimEnd()}\n`
        : renderPrdMarkdown({
          title: args.title.trim(),
          ...(args.summary ? { summary: args.summary } : {}),
          decisions: record.decisions,
          requirements,
          preservedFeatures,
          excludedItems,
          criteria,
          openQuestions,
          versionLabel,
        })

      assertSafePrdPath(record.workspaceRoot, record.prdAbsolutePath)
      let backedUpExisting = false
      if (existsSync(record.prdAbsolutePath) && !record.prdCreatedByInterview && !record.backupFilePath) {
        const previous = readFileSync(record.prdAbsolutePath, 'utf8')
        record = store.backupPreExistingPrd(record, previous)
        backedUpExisting = true
      }

      mkdirSync(dirname(record.prdAbsolutePath), { recursive: true })
      writeFileSync(record.prdAbsolutePath, content, 'utf8')

      const parsed = parsePrdMarkdown(content, record.decisions)
      const sha = sha256Hex(content)
      store.saveTarget({
        ...record,
        phase: 'review',
        prdCreatedByInterview: true,
        selectedRequirementIds: parsed.requirements.map(r => r.id),
      })
      onMutated?.(sessionId)
      return Promise.resolve({
        filePath: record.prdRelativePath,
        sha256: sha,
        requirementCount: parsed.requirements.length,
        criterionCount: parsed.criteria.length,
        backedUpExisting,
      })
    },
  })

  return { recordTool, writePrdTool }
}
