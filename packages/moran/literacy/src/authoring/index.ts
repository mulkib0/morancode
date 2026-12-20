/**
 * `@morancode/literacy/authoring`: 수업 제작 프리셋 안에서만 올라가는 함수 플러그인. 수업 파일 형식 스킬
 * `lesson-bundle`과 도구(`AUTHORING_TOOLS`)를 그 프리셋 층에 등록한다. 프리셋 밖 대화에는 보이지 않는다.
 * @module @morancode/literacy/authoring
 */

import { existsSync, realpathSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { dirname, isAbsolute, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { Context } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import type {} from '@deepseek-ai/dsh-sandbox-policy'
import type {} from '@deepseek-ai/dsh-skill'
import type { ToolDefinition } from '@deepseek-ai/dsh-tools'
import { parse as parseYaml } from 'yaml'
import { checkLessonTool } from './check-tool.ts'
import { reviewLessonTool } from '../check/tool.ts'

/** 플러그인 이름. */
export const name = 'literacy-authoring'

/** 스킬 등록 · 도구 등록에 쓰는 서비스. */
export const inject = ['tools', 'skills']

/** 스킬 이름. 스킬 폴더 이름과 같다. */
export const LESSON_BUNDLE_SKILL = 'lesson-bundle'

/**
 * 수업 제작 프리셋이 여는 도구. 수업을 다루는 도구를 더하는 작업은 이 목록에 한 줄을 더한다.
 */
export const AUTHORING_TOOLS: readonly ToolDefinition[] = [checkLessonTool, reviewLessonTool]

/** 행 `config`. */
export interface Config {
  /** `lesson-bundle/SKILL.md`를 담은 스킬 폴더(절대 경로). 비우면 패키지의 `assets/skills`. */
  skillRoot?: string
}

/** `Config` 검증기. */
export const Config: z<Config> = z.object({
  skillRoot: z.string().description('Absolute folder holding lesson-bundle/SKILL.md.'),
})

/**
 * 스킬 폴더를 정한다. 이 모듈은 `src/authoring/index.ts`와 `lib/authoring/index.js` 어디서나 패키지 뿌리에서 두 단계 아래다.
 * @param config - 행 설정.
 * @returns 스킬 폴더의 절대 경로.
 * @throws `TypeError` 설정한 경로가 절대 경로가 아닐 때.
 */
export function resolveSkillRoot(config: Config): string {
  if (config.skillRoot === undefined) return fileURLToPath(new URL('../../assets/skills/', import.meta.url))
  if (!isAbsolute(config.skillRoot)) throw new TypeError(`literacy-authoring: config.skillRoot must be an absolute path, got ${JSON.stringify(config.skillRoot)}`)
  return config.skillRoot
}

/**
 * `SKILL.md`를 머리말(`description`)과 본문으로 나눈다.
 * @param raw - 파일 글.
 * @param path - 오류 문구에 쓰는 경로.
 * @returns 설명과 본문.
 * @throws `Error` 머리말이나 설명이 없을 때.
 */
export function parseSkillFile(raw: string, path: string): { readonly description: string; readonly content: string } {
  const head = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/u.exec(raw)
  const metadata: unknown = head === null ? undefined : parseYaml(head[1] as string)
  const description = (metadata as { description?: unknown } | null | undefined)?.description
  if (head === null || typeof description !== 'string' || description === '') throw new Error(`literacy-authoring: ${path} needs frontmatter with a description`)
  return { description, content: raw.slice(head[0].length).trim() }
}

/** 아직 생성되지 않은 하위 경로를 포함해 가장 가까운 실존 조상의 `realpath`로 정규화한다. */
function canonicalizePath(targetPath: string): string {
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

function isInsideRoot(root: string, candidate: string): boolean {
  const canonicalRoot = canonicalizePath(root)
  const canonicalCandidate = canonicalizePath(candidate)
  const rel = relative(canonicalRoot, canonicalCandidate)
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel))
}

function authoringTargetPath(args: unknown): string | undefined {
  if (typeof args !== 'object' || args === null) return undefined
  const record = args as { file_path?: unknown; path?: unknown }
  if (typeof record.file_path === 'string' && record.file_path.trim() !== '') return record.file_path.trim()
  if (typeof record.path === 'string' && record.path.trim() !== '') return record.path.trim()
  return undefined
}

/**
 * 스킬과 도구를 등록한다. 스킬 파일을 읽지 못하면 불러오기가 실패한다.
 * @param ctx - 프리셋 층의 플러그인 컨텍스트.
 * @param config - 행 설정.
 */
export async function apply(ctx: Context, config: Config): Promise<void> {
  const dir = join(resolveSkillRoot(config), LESSON_BUNDLE_SKILL)
  const path = join(dir, 'SKILL.md')
  const skill = parseSkillFile(await readFile(path, 'utf8'), path)
  ctx.skills.register({
    name: LESSON_BUNDLE_SKILL,
    ...skill,
    source: 'bundled',
    path,
    resourceBase: { kind: 'directory', path: dir },
    invocation: { modelInvocable: true, userInvocable: false },
  })
  for (const tool of AUTHORING_TOOLS) ctx.tools.register(tool)
  // 수업 제작 프리셋에서는 쓰기·수정 도구가 현재 수업 작업 폴더 바깥(또는 심볼릭 링크 우회 경로)을 건드리지 못하게 막는다.
  if (typeof ctx.tools.guard === 'function') {
    ctx.tools.guard((exec) => {
      if (exec.name !== 'write' && exec.name !== 'edit') return undefined
      const target = authoringTargetPath(exec.arguments)
      if (target === undefined) return undefined
      const sandbox = exec.agent?.ctx.get('sandboxPolicy')
      const workspaceRoot = exec.agent === undefined
        ? undefined
        : (sandbox?.resolve({ session: exec.agent.session }).workspaceRoot ?? exec.agent.session.header.cwd)
      if (workspaceRoot === undefined) return undefined
      const resolvedTarget = isAbsolute(target) ? target : resolve(workspaceRoot, target)
      if (!isInsideRoot(workspaceRoot, resolvedTarget)) {
        return `lesson authoring can only write or edit files inside the lesson folder (${workspaceRoot})`
      }
      return undefined
    })
  }
}
