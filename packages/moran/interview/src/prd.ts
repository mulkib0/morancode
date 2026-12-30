/**
 * Pure Markdown PRD parser, serializer, SHA-256 digester, diff engine, and implementation prompt builder.
 * @module @morancode/interview/prd
 */

import { createHash } from 'node:crypto'
import { createTwoFilesPatch } from 'diff'
import type {
  DecisionOrigin,
  DecisionStatus,
  InterviewDecision,
  PrdApprovalRecord,
  PrdCriterion,
  PrdDiffSummary,
  PrdRequirement,
} from './types.ts'

/** Structured content rendered to or parsed from a `PRD.md` file. */
export interface ParsedPrdDocument {
  /** Document title extracted from the first `# ` heading. */
  readonly title: string
  /** Structured decisions (`D1`, `D2`, ...) parsed from Markdown when available. */
  readonly decisions: readonly InterviewDecision[]
  /** Structured requirements (`R1`, `R2`, ...). */
  readonly requirements: readonly PrdRequirement[]
  /** Verification criteria (`C1`, `C2`, ...). */
  readonly criteria: readonly PrdCriterion[]
  /** Existing features required to stay intact. */
  readonly preservedFeatures: readonly string[]
  /** Items excluded from scope. */
  readonly excludedItems: readonly string[]
  /** Deferred or remaining open items. */
  readonly openQuestions: readonly string[]
  /** Exact user-confirmed UI guidance copy lines parsed cleanly from the document. */
  readonly confirmedGuidanceCopy: readonly string[]
}

/** Input payload passed to {@link renderPrdMarkdown}. */
export interface RenderPrdInput {
  /** Main document heading. */
  readonly title: string
  /** Optional subtitle / chapter or version summary. */
  readonly summary?: string
  /** Attribution-tagged decisions gathered during the interview. */
  readonly decisions?: readonly InterviewDecision[]
  /** Requirements (`R1`, ...). */
  readonly requirements: readonly PrdRequirement[]
  /** Preserved existing capabilities. */
  readonly preservedFeatures?: readonly string[]
  /** Out-of-scope exclusions. */
  readonly excludedItems?: readonly string[]
  /** Acceptance criteria (`C1`, ...). */
  readonly criteria: readonly PrdCriterion[]
  /** Deferred / open items. */
  readonly openQuestions?: readonly string[]
  /** Version label when known (e.g. `v1`). */
  readonly versionLabel?: string
}

/** Input payload passed to {@link buildImplementationPrompt}. */
export interface BuildImplementationPromptInput {
  /** Verified disk-backed approval record. */
  readonly approval: PrdApprovalRecord
  /** Live parsed document read from disk immediately before dispatch. */
  readonly parsedDisk: ParsedPrdDocument
  /** Selected requirement IDs (`R#`); omitted/empty selects all parsed requirements. */
  readonly selectedRequirementIds?: readonly string[]
  /** Additional user exclusions chosen in scope confirmation UI. */
  readonly extraExcludedItems?: readonly string[]
  /** Optional extra note added by the user when sending. */
  readonly note?: string
  /** When true, scopes output toward updating `school-bio-atlas/index.html` cleanly without touching `PRD.md`. */
  readonly isTutorialMode: boolean
}

const ORIGIN_LABELS: Record<DecisionOrigin, string> = {
  userAnswer: '사용자 답',
  lessonConstraint: '수업 조건',
  aiSuggestion: 'AI 제안',
}

/**
 * Compute lowercase hexadecimal SHA-256 hash of a UTF-8 Markdown string.
 * @param content - raw Markdown content.
 * @returns 64-character hex digest.
 */
export function sha256Hex(content: string): string {
  return createHash('sha256').update(content, 'utf8').digest('hex')
}

/**
 * Compute a unified line diff and counts between the approved baseline and current disk content.
 * @param approvedMarkdown - previous approved Markdown text, or null when unapproved.
 * @param currentMarkdown - current disk Markdown text.
 * @param approvedVersion - version number of `approvedMarkdown`, or null.
 * @param fileLabel - workspace-relative display path.
 * @returns diff summary with changed flag, counts, and unified patch text.
 */
export function computePrdDiff(
  approvedMarkdown: string | null,
  currentMarkdown: string,
  approvedVersion: number | null,
  fileLabel = 'PRD.md',
): PrdDiffSummary {
  const currentSha = currentMarkdown === '' ? null : sha256Hex(currentMarkdown)
  if (approvedMarkdown === null || approvedVersion === null) {
    const lineCount = currentMarkdown === '' ? 0 : currentMarkdown.split(/\r?\n/u).length
    return {
      hasApprovedBaseline: false,
      changedSinceApproval: false,
      baseVersion: null,
      baseSha256: null,
      currentSha256: currentSha,
      unifiedDiff: '',
      addedLines: lineCount,
      removedLines: 0,
    }
  }
  const baseSha = sha256Hex(approvedMarkdown)
  if (baseSha === currentSha) {
    return {
      hasApprovedBaseline: true,
      changedSinceApproval: false,
      baseVersion: approvedVersion,
      baseSha256: baseSha,
      currentSha256: currentSha,
      unifiedDiff: '',
      addedLines: 0,
      removedLines: 0,
    }
  }
  const patch = createTwoFilesPatch(
    `${fileLabel} (v${String(approvedVersion)})`,
    `${fileLabel} (현재 저장본)`,
    approvedMarkdown,
    currentMarkdown,
    '',
    '',
    { context: 3 },
  )
  let added = 0
  let removed = 0
  for (const line of patch.split(/\r?\n/u)) {
    if (line.startsWith('+') && !line.startsWith('+++')) added += 1
    else if (line.startsWith('-') && !line.startsWith('---')) removed += 1
  }
  return {
    hasApprovedBaseline: true,
    changedSinceApproval: true,
    baseVersion: approvedVersion,
    baseSha256: baseSha,
    currentSha256: currentSha,
    unifiedDiff: patch,
    addedLines: added,
    removedLines: removed,
  }
}

function originFromText(text: string): DecisionOrigin {
  if (/수업\s*조건|lessonConstraint|기본\s*안전/iu.test(text)) return 'lessonConstraint'
  if (/AI\s*제안|aiSuggestion/iu.test(text)) return 'aiSuggestion'
  return 'userAnswer'
}

function extractCodes(text: string, prefix: 'R' | 'C' | 'D'): string[] {
  const re = new RegExp(`\\b${prefix}\\d+\\b`, 'g')
  const found = new Set<string>()
  for (const match of text.matchAll(re)) found.add(match[0])
  return [...found]
}

function cleanBulletText(line: string): string {
  return line.replace(/^\s*(?:[-*+]|\d+\.)\s+/u, '').trim()
}

function extractQuotedCopy(text: string): string | undefined {
  const backtick = /`([^`\n]{2,140})`/u.exec(text)
  if (backtick?.[1] !== undefined) return backtick[1].trim()
  const quoted = /['"“‘]([^'"”’\n]{2,140})['"”’]/u.exec(text)
  if (quoted?.[1] !== undefined) return quoted[1].trim()
  return undefined
}

function isGuidanceContext(text: string): boolean {
  return /(?:고정\s*안내|메모\s*안내|안내\s*문구|입력[^\n]{0,14}(?:안내|문구|고정)|질문\s*문구|프롬프트|메모|guidance)/iu.test(text)
}

/**
 * Render structured interview decisions, requirements, and criteria into clean Markdown for `PRD.md`.
 * @param input - structured PRD sections.
 * @returns deterministic UTF-8 Markdown document ending with a trailing newline.
 */
export function renderPrdMarkdown(input: RenderPrdInput): string {
  const lines: string[] = []
  lines.push(`# ${input.title.trim() || '설계서 (PRD)'}`)
  lines.push('')
  if (input.versionLabel || input.summary) {
    const metaParts: string[] = []
    if (input.versionLabel) metaParts.push(`버전: ${input.versionLabel}`)
    if (input.summary) metaParts.push(input.summary.trim())
    lines.push(`> ${metaParts.join(' · ')}`)
    lines.push('')
  }

  if (input.decisions && input.decisions.length > 0) {
    lines.push('## 결정 사항과 근거')
    lines.push('')
    for (const dec of input.decisions) {
      const originLabel = ORIGIN_LABELS[dec.origin]
      const statusSuffix = dec.status === 'deferred'
        ? ' [보류]'
        : dec.status === 'revised'
          ? ' [수정됨]'
          : ''
      const links = [...dec.requirementIds, ...dec.criterionIds].join(', ')
      const linkText = links ? ` (${links})` : ''
      lines.push(`- **${dec.id}. ${dec.topic}** [${originLabel}]${statusSuffix}${linkText}: ${dec.answer.trim()}`)
      if (dec.exactGuidanceCopy) {
        lines.push(`  - 고정 안내 문구: \`${dec.exactGuidanceCopy.trim()}\``)
      }
    }
    lines.push('')
  }

  lines.push('## 요구사항')
  lines.push('')
  for (const req of input.requirements) {
    const originLabel = ORIGIN_LABELS[req.origin]
    const critPart = req.criterionIds.length > 0 ? ` · 기준: ${req.criterionIds.join(', ')}` : ''
    const decPart = req.decisionIds.length > 0 ? ` · 근거: ${req.decisionIds.join(', ')}` : ''
    const keptTag = req.preserved ? ' [기존 유지 포함]' : ''
    lines.push(`- **${req.id}. ${req.title.trim()}** [${originLabel}${decPart}${critPart}]${keptTag}: ${req.summary.trim()}`)
    if (req.exactGuidanceCopy) {
      lines.push(`  - 고정 안내 문구: \`${req.exactGuidanceCopy.trim()}\``)
    }
  }
  lines.push('')

  const preserved = (input.preservedFeatures ?? []).map(s => s.trim()).filter(Boolean)
  lines.push('## 유지할 기존 기능')
  lines.push('')
  if (preserved.length > 0) {
    for (const item of preserved) lines.push(`- ${item}`)
  } else {
    lines.push('- 기존 화면과 저장된 데이터 동작을 임의로 삭제하지 않고 유지합니다.')
  }
  lines.push('')

  const excluded = (input.excludedItems ?? []).map(s => s.trim()).filter(Boolean)
  lines.push('## 이번 범위에서 제외할 항목')
  lines.push('')
  if (excluded.length > 0) {
    for (const item of excluded) lines.push(`- ${item}`)
  } else {
    lines.push('- 승인되지 않은 임의 기능 추가는 이번 범위에 포함하지 않습니다.')
  }
  lines.push('')

  lines.push('## 완료 기준')
  lines.push('')
  for (const crit of input.criteria) {
    const mark = crit.verifiedByUser ? 'x' : ' '
    const reqPart = crit.requirementIds.length > 0 ? ` (${crit.requirementIds.join(', ')})` : ''
    lines.push(`- [${mark}] **${crit.id}**${reqPart}: ${crit.text.trim()}`)
  }
  lines.push('')

  const open = (input.openQuestions ?? []).map(s => s.trim()).filter(Boolean)
  if (open.length > 0) {
    lines.push('## 미정·보류 항목')
    lines.push('')
    for (const item of open) lines.push(`- ${item}`)
    lines.push('')
  }

  return `${lines.join('\n').trimEnd()}\n`
}

/**
 * Parse arbitrary edited or generated `PRD.md` Markdown back into structured requirements,
 * criteria, preserved features, exclusions, open questions, and verbatim guidance strings.
 * @param markdown - UTF-8 contents of `PRD.md`.
 * @param decisions - optional recorded decisions used only as fallback metadata when lines omit codes.
 * @returns structured {@link ParsedPrdDocument}.
 */
export function parsePrdMarkdown(
  markdown: string,
  decisions: readonly InterviewDecision[] = [],
): ParsedPrdDocument {
  const lines = markdown.split(/\r?\n/u)
  let title = '설계서 (PRD)'
  let section: 'none' | 'decisions' | 'requirements' | 'preserved' | 'excluded' | 'criteria' | 'open' = 'none'
  const parsedDecisions: InterviewDecision[] = []
  const requirements: PrdRequirement[] = []
  const criteria: PrdCriterion[] = []
  const preservedFeatures: string[] = []
  const excludedItems: string[] = []
  const openQuestions: string[] = []
  const guidanceSet = new Set<string>()
  let lastReqIndex = -1
  let inHeadingRequirement = false

  const pushExplicitRequirement = (reqId: string, titleSource: string, bracketMeta: string, summary: string): void => {
    inHeadingRequirement = false
    const titleRaw = titleSource.replace(/\*+/gu, '').trim()
    const copy = extractQuotedCopy(summary)
    const isMemoLine = isGuidanceContext(`${titleRaw} ${summary}`)
    if (copy && isMemoLine) guidanceSet.add(copy)
    const metaCombined = `${bracketMeta} ${summary}`
    requirements.push({
      id: reqId,
      title: titleRaw || reqId,
      summary,
      origin: originFromText(bracketMeta || summary),
      criterionIds: extractCodes(metaCombined, 'C'),
      decisionIds: extractCodes(metaCombined, 'D'),
      ...(copy && isMemoLine ? { exactGuidanceCopy: copy } : {}),
      ...(bracketMeta.includes('기존 유지') ? { preserved: true } : {}),
    })
    lastReqIndex = requirements.length - 1
  }

  for (const rawLine of lines) {
    const trimmed = rawLine.trim()
    if (trimmed === '') continue

    const h1 = /^#\s+(.+)$/u.exec(trimmed)
    if (h1?.[1] !== undefined && title === '설계서 (PRD)') {
      title = h1[1].trim()
      continue
    }

    const h2 = /^(#{2,3})\s+(.+)$/u.exec(trimmed)
    if (h2?.[1] !== undefined && h2[2] !== undefined) {
      const level = h2[1].length
      const heading = h2[2].trim()
      inHeadingRequirement = false
      if (/결정|근거|decision/iu.test(heading)) section = 'decisions'
      else if (/요구\s*사항|requirement|\bR\d+/iu.test(heading)) section = 'requirements'
      else if (/유지|보존|keep|preserve/iu.test(heading)) section = 'preserved'
      else if (/제외|out\s*of\s*scope|exclu/iu.test(heading)) section = 'excluded'
      else if (/완료\s*기준|검증|acceptance|criteria|\bC\d+/iu.test(heading)) section = 'criteria'
      else if (/보류|미정|남은\s*결정|open|defer/iu.test(heading)) section = 'open'
      else if (level === 2) section = 'none'
      // Allow heading-style requirement (`### R1: ...` / `### R1. ...`).
      const headingReq = /\b(R\d+)\b\s*[.:—\-]?\s*(.+)$/u.exec(heading)
      if (headingReq?.[1] !== undefined && headingReq[2] !== undefined) {
        section = 'requirements'
        inHeadingRequirement = true
        const cleanTitle = headingReq[2].trim()
        requirements.push({
          id: headingReq[1],
          title: cleanTitle,
          summary: cleanTitle,
          origin: originFromText(heading),
          criterionIds: extractCodes(heading, 'C'),
          decisionIds: extractCodes(heading, 'D'),
        })
        lastReqIndex = requirements.length - 1
      }
      continue
    }

    // Sub-bullet fixed guidance copy attached to previous requirement or decision line.
    if (/^\s+[-*+]\s*(?:고정\s*안내(?:\s*문구)?(?:\s*원문)?|메모\s*안내(?:\s*문구)?(?:\s*원문)?|안내\s*문구(?:\s*원문)?|guidance)/iu.test(rawLine)) {
      const copy = extractQuotedCopy(trimmed)
      if (copy) {
        guidanceSet.add(copy)
        if (lastReqIndex >= 0 && lastReqIndex < requirements.length) {
          const prev = requirements[lastReqIndex]
          if (prev !== undefined) {
            requirements[lastReqIndex] = { ...prev, exactGuidanceCopy: copy }
          }
        }
      }
      continue
    }

    if (section === 'decisions' && trimmed.startsWith('|')) {
      const rawCells = trimmed.split('|')
      const cells = rawCells.slice(1, rawCells.length - 1).map(c => c.trim())
      const idCell = cells[0] ?? ''
      if (/^D\d+$/u.test(idCell) && cells.slice(1).some(cell => cell !== '' && !/^[-:\s]+$/u.test(cell))) {
        let originCell = ''
        let statusCell = ''
        let linkCell = ''
        let answerCell = ''
        for (const cell of cells.slice(1)) {
          if (/^(?:userAnswer|lessonConstraint|aiSuggestion|사용자\s*답|수업\s*조건|AI\s*제안)$/iu.test(cell)) {
            originCell = cell
          } else if (/^(?:confirmed|deferred|revised|확정|보류|미정|수정)$/iu.test(cell)) {
            statusCell = cell
          } else if (/^(?:(?:[RC]\d+(?:\s*,\s*[RC]\d+)*)|없음.*)$/iu.test(cell)) {
            linkCell = cell
          } else if (cell.length > answerCell.length) {
            answerCell = cell
          }
        }
        const meta = `${originCell} ${statusCell} ${linkCell}`.trim()
        const status: DecisionStatus = /deferred|보류|미정/iu.test(statusCell || answerCell)
          ? 'deferred'
          : /revised|수정/iu.test(statusCell)
            ? 'revised'
            : 'confirmed'
        const decCopy = extractQuotedCopy(answerCell)
        if (decCopy && isGuidanceContext(answerCell)) guidanceSet.add(decCopy)
        parsedDecisions.push({
          id: idCell,
          topic: answerCell.split(/[.:—\-]/u)[0]?.trim().slice(0, 48) || idCell,
          question: idCell,
          answer: answerCell || idCell,
          origin: originFromText(meta || answerCell),
          status,
          requirementIds: extractCodes(linkCell, 'R'),
          criterionIds: extractCodes(linkCell || answerCell, 'C'),
          ...(decCopy && isGuidanceContext(answerCell) ? { exactGuidanceCopy: decCopy } : {}),
          updatedAt: 0,
        })
      }
      continue
    }

    const reqColonRe = new RegExp(
      '^(?:[-*+]|\\d+\\.)?\\s*\\*{0,2}(R\\d+)\\b(?:\\s*[.:—\\-]\\s*([^\\*\\n]+?))?\\*{0,2}'
      + '(?:\\s*\\[([^\\]]+)\\])?(?:\\s*\\[([^\\]]+)\\])?\\s*:\\s*(.+)$',
      'u',
    )
    const reqColonMatch = reqColonRe.exec(trimmed)
    if (reqColonMatch?.[1] !== undefined && reqColonMatch[5] !== undefined) {
      pushExplicitRequirement(
        reqColonMatch[1],
        reqColonMatch[2] ?? reqColonMatch[1],
        `${reqColonMatch[3] ?? ''} ${reqColonMatch[4] ?? ''}`.trim(),
        reqColonMatch[5].trim(),
      )
      continue
    }

    const reqDashRe = new RegExp(
      '^(?:[-*+]|\\d+\\.)\\s*\\*{0,2}(R\\d+)\\b(?:\\s*[.:—\\-]\\s*([^\\*\\n]+?))?\\*{0,2}'
      + '(?:\\s*\\[([^\\]]+)\\])?(?:\\s*\\[([^\\]]+)\\])?\\s+[—–-]{1,2}\\s+(.+)$',
      'u',
    )
    const reqDashMatch = reqDashRe.exec(trimmed)
    if (reqDashMatch?.[1] !== undefined && reqDashMatch[5] !== undefined) {
      pushExplicitRequirement(
        reqDashMatch[1],
        reqDashMatch[2] ?? reqDashMatch[1],
        `${reqDashMatch[3] ?? ''} ${reqDashMatch[4] ?? ''}`.trim(),
        reqDashMatch[5].trim(),
      )
      continue
    }

    const critRe = new RegExp(
      '^(?:[-*+]|\\d+\\.)\\s*(?:\\[([xX\\s])\\]\\s*)?\\*{0,2}(C\\d+)\\b\\.?\\*{0,2}'
      + '(?:\\s*\\(([^)]+)\\))?\\*{0,2}\\s*(?:[:.]\\s*|—\\s+)(.+)$',
      'u',
    )
    const critMatch = critRe.exec(trimmed)
    if (critMatch?.[2] !== undefined && critMatch[4] !== undefined) {
      inHeadingRequirement = false
      const text = critMatch[4].trim()
      const copy = extractQuotedCopy(text)
      if (copy && isGuidanceContext(text)) guidanceSet.add(copy)
      criteria.push({
        id: critMatch[2],
        text,
        requirementIds: extractCodes(`${critMatch[3] ?? ''} ${text}`, 'R'),
        verifiedByUser: critMatch[1]?.toLowerCase() === 'x',
      })
      lastReqIndex = -1
      continue
    }

    if (/^(?:[-*+]|\d+\.)\s+/u.test(trimmed)) {
      const body = cleanBulletText(trimmed)
      if (body === '') continue
      const isIndentedSubBullet = /^\s{2,}(?:[-*+]|\d+\.)\s+/u.test(rawLine)
      if (section === 'preserved') {
        preservedFeatures.push(body)
      } else if (section === 'excluded') {
        excludedItems.push(body)
      } else if (section === 'open') {
        openQuestions.push(body)
      } else if (section === 'decisions') {
        const decRe = new RegExp(
          '^\\*{0,2}(D\\d+)\\b(?:\\s*[.:—\\-]\\s*([^\\*\\n]+?))?\\*{0,2}'
          + '(?:\\s*\\[([^\\]]+)\\])?(?:\\s*\\[([^\\]]+)\\])?\\s*(?::|[—–-]{1,2})\\s*(.+)$',
          'u',
        )
        const decMatch = decRe.exec(body)
        if (decMatch?.[1] !== undefined && decMatch[5] !== undefined) {
          const decMeta = `${decMatch[3] ?? ''} ${decMatch[4] ?? ''}`.trim()
          const answer = decMatch[5].trim()
          const decCopy = extractQuotedCopy(answer)
          if (decCopy && isGuidanceContext(`${decMatch[2] ?? ''} ${answer}`)) guidanceSet.add(decCopy)
          parsedDecisions.push({
            id: decMatch[1],
            topic: (decMatch[2] ?? decMatch[1]).replace(/\*+/gu, '').trim(),
            question: decMatch[1],
            answer,
            origin: originFromText(decMeta || answer),
            status: /보류|미정|deferred/iu.test(decMeta) ? 'deferred' : /수정|revised/iu.test(decMeta) ? 'revised' : 'confirmed',
            requirementIds: extractCodes(decMeta, 'R'),
            criterionIds: extractCodes(decMeta, 'C'),
            ...(decCopy && isGuidanceContext(`${decMatch[2] ?? ''} ${answer}`) ? { exactGuidanceCopy: decCopy } : {}),
            updatedAt: 0,
          })
        } else {
          const decCopy = extractQuotedCopy(body)
          if (decCopy && isGuidanceContext(body)) guidanceSet.add(decCopy)
        }
      } else if (section === 'requirements') {
        const copy = extractQuotedCopy(body)
        const isGuidance = Boolean(copy && isGuidanceContext(body))
        if (copy && isGuidance) guidanceSet.add(copy)
        if ((isIndentedSubBullet || inHeadingRequirement) && lastReqIndex >= 0 && lastReqIndex < requirements.length) {
          const prev = requirements[lastReqIndex]
          if (prev !== undefined) {
            const mergedSummary = prev.summary === prev.title ? body : `${prev.summary} / ${body}`
            requirements[lastReqIndex] = {
              ...prev,
              summary: mergedSummary,
              criterionIds: [...new Set([...prev.criterionIds, ...extractCodes(body, 'C')])],
              decisionIds: [...new Set([...prev.decisionIds, ...extractCodes(body, 'D')])],
              ...(copy && isGuidance ? { exactGuidanceCopy: copy } : {}),
            }
          }
        } else {
          const nextId = `R${String(requirements.length + 1)}`
          requirements.push({
            id: nextId,
            title: body.split(/[:—]/u)[0]?.trim() || nextId,
            summary: body,
            origin: originFromText(body),
            criterionIds: extractCodes(body, 'C'),
            decisionIds: extractCodes(body, 'D'),
            ...(copy && isGuidance ? { exactGuidanceCopy: copy } : {}),
          })
          lastReqIndex = requirements.length - 1
        }
      } else if (section === 'criteria') {
        const nextId = `C${String(criteria.length + 1)}`
        criteria.push({
          id: nextId,
          text: body.replace(/^\[[xX\s]\]\s*/u, ''),
          requirementIds: extractCodes(body, 'R'),
          verifiedByUser: /^\[x\]/iu.test(body),
        })
      }
    }
  }

  const hadExplicitOpenQuestions = openQuestions.length > 0
  for (const dec of decisions) {
    if (dec.status === 'deferred' && !hadExplicitOpenQuestions) {
      openQuestions.push(`${dec.topic}: ${dec.answer}`)
    }
    if (dec.exactGuidanceCopy) guidanceSet.add(dec.exactGuidanceCopy)
  }

  return {
    title,
    decisions: parsedDecisions,
    requirements,
    criteria,
    preservedFeatures,
    excludedItems,
    openQuestions,
    confirmedGuidanceCopy: [...guidanceSet],
  }
}

/**
 * Build the complete self-contained implementation prompt passed into `sessionController`
 * once disk `PRD.md` has been re-read and verified against the latest approval hash.
 * Embeds verbatim selected requirements, preserved features, exclusions, exact confirmed guidance copy,
 * and linked completion criteria so the model never relies on vague memory or file path alone.
 * @param input - approved record, live parsed disk PRD, and user scope selection.
 * @returns exact prompt string ready for execution.
 */
export function buildImplementationPrompt(input: BuildImplementationPromptInput): string {
  const { approval, parsedDisk, selectedRequirementIds, extraExcludedItems, note, isTutorialMode } = input
  const wanted = selectedRequirementIds && selectedRequirementIds.length > 0
    ? new Set(selectedRequirementIds)
    : null
  const chosenReqs = wanted
    ? parsedDisk.requirements.filter(req => wanted.has(req.id))
    : parsedDisk.requirements
  if (wanted !== null && chosenReqs.length === 0) {
    throw new Error('선택한 요구사항 ID가 승인된 PRD.md에 없습니다. 구현할 요구사항을 다시 선택하세요.')
  }
  const reqSet = new Set(chosenReqs.map(req => req.id))

  const chosenCriteria = parsedDisk.criteria.filter((crit) => {
    if (wanted === null) return true
    if (crit.requirementIds.length === 0) return true
    return crit.requirementIds.some(id => reqSet.has(id))
  })
  const mergedExclusions = [...new Set([
    ...parsedDisk.excludedItems,
    ...(extraExcludedItems ?? []).map(item => item.trim()).filter(Boolean),
  ])]
  const mergedGuidance = [...new Set([
    ...(wanted === null ? parsedDisk.confirmedGuidanceCopy : []),
    ...chosenReqs.flatMap(req => req.exactGuidanceCopy ? [req.exactGuidanceCopy] : []),
  ])]

  const lines: string[] = []
  lines.push(`승인된 설계서(${approval.filePath} · v${String(approval.version)}, sha256 ${approval.sha256.slice(0, 12)})를 기준으로 아래 선택 범위를 실제 코드에 구현해 주세요.`)
  lines.push('')
  if (isTutorialMode) {
    lines.push('대상 파일: `school-bio-atlas/index.html` (설계서 폴더 `school-bio-atlas-plan/`이나 `PRD.md`는 수정하거나 앱 폴더 안으로 복사하지 마세요).')
  } else {
    lines.push(`설계서 파일 \`${approval.filePath}\`은 이미 사용자 승인을 마친 기준 문서입니다. 승인 범위를 임의로 축소하거나 바꾸지 말고 앱 코드만 구현하세요.`)
  }
  lines.push('')
  lines.push('## 선택한 구현 요구사항 (원문 그대로 반영)')
  for (const req of chosenReqs) {
    lines.push(`- ${req.id} (${req.title}): ${req.summary}`)
    if (req.exactGuidanceCopy) {
      lines.push(`  - 반드시 화면에 그대로 표시할 고정 안내 문구: "${req.exactGuidanceCopy}"`)
    }
  }
  lines.push('')

  if (mergedGuidance.length > 0) {
    lines.push('## 학생/사용자 입력칸 위 고정 안내 문구 (placeholder만이 아니라 입력 중에도 계속 보이는 라벨·안내 요소로 렌더링)')
    for (const copy of mergedGuidance) {
      lines.push(`- "${copy}"`)
    }
    lines.push('')
  }

  lines.push('## 반드시 유지할 기존 기능')
  if (parsedDisk.preservedFeatures.length > 0) {
    for (const item of parsedDisk.preservedFeatures) lines.push(`- ${item}`)
  } else if (isTutorialMode) {
    lines.push('- 기존 카드·분류·메모·저장 동작을 그대로 유지하세요.')
  } else {
    lines.push('- 기존 화면과 저장된 데이터 동작을 임의로 삭제하지 않고 유지합니다.')
  }
  lines.push('')

  lines.push('## 이번 구현에서 제외할 항목 (만들지 말 것)')
  if (mergedExclusions.length > 0) {
    for (const item of mergedExclusions) lines.push(`- ${item}`)
  } else {
    lines.push('- 승인되지 않은 임의 기능 추가는 이번 범위에 포함하지 않습니다.')
  }
  lines.push('')

  lines.push('## 완료 기준 (모두 동작하도록 검증)')
  if (chosenCriteria.length > 0) {
    for (const crit of chosenCriteria) {
      lines.push(`- ${crit.id}: ${crit.text}`)
    }
  } else {
    lines.push('- 선택한 요구사항과 기존 기능 유지 조건을 모두 충족하고 오류 없이 동작하게 하세요.')
  }

  if (note && note.trim() !== '') {
    lines.push('')
    lines.push('## 사용자 추가 지시')
    lines.push(note.trim())
  }

  return lines.join('\n')
}
