/**
 * 수업 제작 프리셋의 `check_lesson` 도구: 수업 폴더를 읽어 수업 파일 형식 진단을 돌려준다.
 * 에이전트는 수업 파일을 쓴 뒤 이 도구로 빠진 칸과 어긋난 값을 찾아 고친다.
 * @module @morancode/literacy/authoring/check-tool
 */

import { existsSync, realpathSync } from 'node:fs'
import { dirname, isAbsolute, join, relative, resolve } from 'node:path'
import type {} from '@deepseek-ai/dsh-sandbox-policy'
import { HarnessError } from '@deepseek-ai/dsh-error'
import { defineTool, type GenericCallView, type GenericResultView } from '@deepseek-ai/dsh-tools'
import type { LessonDiagnostic } from '../bundle/model.ts'
import { parseLesson } from '../bundle/parse.ts'
import { readLessonFiles } from '../bundle/read.ts'
import type {} from '../check/service.ts'
import type { LessonCheckMeta } from './model.ts'
import { CHECK_LESSON_TOOL } from './preset.ts'

/** `check_lesson`의 결과 값. */
export interface LessonCheckValue {
  /** 쓸 수 있음 / 경고가 남음 / 오류로 쓸 수 없음. */
  readonly status: 'ready' | 'warnings' | 'invalid'
  /** `error` 진단 수. */
  readonly errors: number
  /** `warning` 진단 수. */
  readonly warnings: number
  /** 위치 순 진단. */
  readonly diagnostics: readonly LessonDiagnostic[]
}

const DESCRIPTION = 'Check a lesson folder against the lesson file format and list every problem with its file, field, and line. '
  + 'Run it after writing or editing lesson files, and fix every error before telling the teacher the lesson is ready. '
  + 'Warnings must be fixed before the teacher can deploy the lesson.'

const DIAGNOSTIC_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    severity: { type: 'string', enum: ['error', 'warning'], required: true },
    code: { type: 'string', required: true },
    file: { type: 'string', required: true },
    field: { type: 'string' },
    line: { type: 'integer' },
    message: { type: 'string', required: true },
  },
} as const

/** 오류 코드: 경로가 절대 경로가 아니다. */
export const LESSON_PATH_INVALID = 'LITERACY_LESSON_PATH_INVALID'
/** 오류 코드: 그 경로에 폴더가 없다. */
export const LESSON_FOLDER_MISSING = 'LITERACY_LESSON_FOLDER_MISSING'

/** 모델이 읽는 글로 쓸 결과. 기록에서 다시 읽은 값은 진단 코드가 넓은 글일 수 있다. */
export type LessonCheckReport = Omit<LessonCheckValue, 'diagnostics'> & {
  /** 진단. */
  readonly diagnostics: readonly (Omit<LessonDiagnostic, 'code'> & { readonly code: string })[]
}

/**
 * 진단 목록을 모델이 읽는 글로 쓴다.
 * @param value - 도구 결과.
 * @returns 한 줄 요약 뒤에 진단 한 줄씩.
 */
export function renderLessonCheck(value: LessonCheckReport): string {
  const head = value.status === 'ready'
    ? 'Lesson check passed: no problems.'
    : `Lesson check: ${String(value.errors)} error(s), ${String(value.warnings)} warning(s).`
  const lines = value.diagnostics.map((item) => {
    const where = [item.file, item.line === undefined ? '' : `:${String(item.line)}`, item.field === undefined ? '' : ` (${item.field})`].join('')
    return `- ${item.severity} ${item.code} at ${where}: ${item.message}`
  })
  return [head, ...lines].join('\n')
}

/**
 * 수업 폴더를 검사한다.
 * @param path - 수업 폴더의 절대 경로.
 * @returns 상태 · 개수 · 진단.
 * @throws `HarnessError` `LITERACY_LESSON_PATH_INVALID` · `LITERACY_LESSON_FOLDER_MISSING`.
 */
export async function checkLessonFolder(path: string): Promise<LessonCheckValue> {
  if (!isAbsolute(path)) throw new HarnessError(`path must be the absolute path of the lesson folder, got "${path}"`, LESSON_PATH_INVALID)
  let files
  try {
    files = await readLessonFiles(path)
  } catch (error: unknown) {
    const code = (error as { code?: unknown }).code
    if (code === 'ENOENT' || code === 'ENOTDIR') throw new HarnessError(`no lesson folder at "${path}"`, LESSON_FOLDER_MISSING, { cause: error })
    throw error
  }
  const { diagnostics } = parseLesson(files)
  const errors = diagnostics.filter(item => item.severity === 'error').length
  const warnings = diagnostics.length - errors
  return { status: errors > 0 ? 'invalid' : warnings > 0 ? 'warnings' : 'ready', errors, warnings, diagnostics }
}

function canonicalPath(targetPath: string): string {
  const abs = resolve(targetPath)
  const tail: string[] = []
  let cursor = abs
  while (!existsSync(cursor)) {
    const parent = dirname(cursor)
    if (parent === cursor) return abs
    tail.unshift(cursor.slice(parent.length).replace(/^[/\\]+/u, ''))
    cursor = parent
  }
  try {
    return join(realpathSync(cursor), ...tail)
  } catch {
    return abs
  }
}

function insideAllowedRoot(root: string, candidate: string): boolean {
  const rel = relative(canonicalPath(root), canonicalPath(candidate))
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel))
}

/** `check_lesson` 도구 정의. 수업 제작 프리셋 안의 `@morancode/literacy/authoring` 행이 등록한다. */
export const checkLessonTool = defineTool({
  name: CHECK_LESSON_TOOL,
  description: DESCRIPTION,
  parameters: {
    path: { type: 'string', required: true, description: 'Absolute path of the lesson folder (the workspace folder while authoring a lesson).' },
  },
  output: {
    schema: {
      type: 'object',
      additionalProperties: false,
      properties: {
        status: { type: 'string', enum: ['ready', 'warnings', 'invalid'], required: true },
        errors: { type: 'integer', required: true },
        warnings: { type: 'integer', required: true },
        diagnostics: { type: 'array', items: DIAGNOSTIC_SCHEMA, required: true },
      },
    },
    render: (_args, value) => [{ type: 'text', text: renderLessonCheck(value) }],
    presentationMeta: (_args, value): LessonCheckMeta => ({ status: value.status, errors: value.errors, warnings: value.warnings }),
  },
  async execute(args, exec) {
    if (exec.agent !== undefined) {
      const allowedRoots: string[] = []
      const lessonsRoot = exec.agent.ctx.get('lessonCheck')?.spec.lessonsRoot
      if (lessonsRoot !== undefined) allowedRoots.push(lessonsRoot)
      const workspaceRoot = exec.agent.ctx.get('sandboxPolicy')?.resolve({ session: exec.agent.session }).workspaceRoot
        ?? exec.agent.session.header.cwd
      if (workspaceRoot !== undefined) allowedRoots.push(workspaceRoot)
      if (allowedRoots.length > 0 && !allowedRoots.some(root => insideAllowedRoot(root, args.path))) {
        throw new HarnessError(`path must stay inside the lesson folder or lessons root, got "${args.path}"`, LESSON_PATH_INVALID)
      }
    }
    const value = await checkLessonFolder(args.path)
    return { ...value, diagnostics: value.diagnostics.map(item => ({ ...item })) }
  },
  presentCall: (args): GenericCallView => ({ card: 'generic', title: 'Check lesson files', kind: 'read', locations: [{ path: args.path }] }),
  presentResult: (_args, result): GenericResultView => ({
    card: 'generic',
    title: result.isError ? 'Lesson check failed' : 'Checked lesson files',
  }),
})
