/**
 * Fail when a change set touches MoRanCode Desktop product code without raising the app version.
 * The version is `1.0.<entry count of apps/desktop/scripts/moran-changes.mjs>`, so a feature merged
 * without its line ships under the previous number and the app's update notice stays silent.
 * Runs on plain Node (no install): `node scripts/verify-moran-version.ts --base <ref>`.
 * @module scripts/verify-moran-version
 */

import { spawnSync } from 'node:child_process'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const CHANGES_FILE = 'apps/desktop/scripts/moran-changes.mjs'

/** Files that ship in the app: sources, dictionaries, skills, installer, renderer, and the MoRan layer. */
const PRODUCT_PATHS = [
  /^packages\/(?:.+\/)?(?:src|locale|skills|assets)\//u,
  /^packages\/moran\/.+\.patch\.yml$/u,
  /^apps\/(?:cli|desktop|web)\/(?:src|renderer|installer)\//u,
] as const

const NOT_PRODUCT = [
  /(?:^|\/)(?:tests?|__tests__|fixtures)\//u,
  /\.(?:spec|test)\.[cm]?tsx?$/u,
  /^packages\/test-support\//u,
  // The sidebar's copy of the version itself.
  /^packages\/moran\/desktop-shell\/src\/client\/app-version\.ts$/u,
] as const

/** One commit-message line that states why product code changed without a user-noticeable difference. */
const UNCHANGED_RE = /^Version-Unchanged:[ \t]*(\S.*)$/mu

/** What the check compares. */
export interface MoranVersionInput {
  /** Repository-relative paths changed since the merge base. */
  readonly files: readonly string[]
  /** Change titles at the merge base, in order. */
  readonly before: readonly string[]
  /** Change titles now, in order. */
  readonly after: readonly string[]
  /** Full commit messages since the merge base. */
  readonly messages: readonly string[]
}

/**
 * Whether a changed file ships in the app.
 * @param file - repository-relative path with forward slashes.
 * @returns true for product code.
 */
export function isProductFile(file: string): boolean {
  return PRODUCT_PATHS.some(re => re.test(file)) && !NOT_PRODUCT.some(re => re.test(file))
}

/**
 * Check one change set against the version rule.
 * @param input - the change set.
 * @returns the line to print when it passes.
 * @throws {Error} when an existing entry changed, or product code changed without a new entry or a stated reason.
 */
export function checkMoranVersion({ files, before, after, messages }: MoranVersionInput): string {
  const moved = before.findIndex((title, index) => after[index] !== title)
  if (moved !== -1) {
    throw new Error(
      `verify-moran-version: ${CHANGES_FILE}의 ${String(moved + 1)}번째 줄이 바뀌었습니다: "${before[moved] ?? ''}"\n`
      + '  이미 있는 줄은 지우거나 고치거나 순서를 바꾸지 않습니다. 새 줄은 맨 끝에 더하세요.',
    )
  }
  const versions = `1.0.${String(before.length)} → 1.0.${String(after.length)}`
  if (after.length > before.length) return `verify-moran-version: ok (${versions}).`
  const product = files.filter(isProductFile)
  if (product.length === 0) return `verify-moran-version: ok (제품 코드 변경 없음, 1.0.${String(after.length)}).`
  const reason = messages.map(message => UNCHANGED_RE.exec(message)?.[1]).find(found => found !== undefined)
  if (reason !== undefined) return `verify-moran-version: ok (1.0.${String(after.length)} 그대로: ${reason.trim()}).`
  const shown = product.slice(0, 10).map(file => `  ${file}`)
  if (product.length > shown.length) shown.push(`  … 외 ${String(product.length - shown.length)}개`)
  throw new Error(
    `verify-moran-version: 제품 코드를 바꿨는데 앱 버전이 1.0.${String(after.length)} 그대로입니다.\n${shown.join('\n')}\n`
    + `  사용자가 알아챌 기능·수정마다 ${CHANGES_FILE} 맨 끝에 한 줄씩 더하세요.\n`
    + '  알아챌 변화가 없으면 커밋 메시지에 "Version-Unchanged: <까닭>" 한 줄을 적으세요.',
  )
}

function git(root: string, args: readonly string[]): string {
  const result = spawnSync('git', args, { cwd: root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
  if (result.status !== 0) throw new Error(`verify-moran-version: git ${args.join(' ')} 실패: ${result.stderr.trim()}`)
  return result.stdout
}

async function titlesAt(root: string, commit: string): Promise<string[]> {
  // The list has no imports, so its committed text loads as a standalone module.
  const source = git(root, ['show', `${commit}:${CHANGES_FILE}`])
  const loaded = await import(`data:text/javascript,${encodeURIComponent(source)}`) as { MORAN_CHANGES?: readonly { title: string }[] }
  if (loaded.MORAN_CHANGES === undefined) throw new Error(`verify-moran-version: ${commit}의 ${CHANGES_FILE}에 MORAN_CHANGES가 없습니다.`)
  return loaded.MORAN_CHANGES.map(change => change.title)
}

/**
 * Check the commits between the merge base of `base` and `head`.
 * @param root - repository root.
 * @param base - the branch or commit the change set will merge into.
 * @param head - the change set's last commit.
 * @returns the line to print when it passes.
 */
export async function verifyMoranVersion(root: string, base: string, head = 'HEAD'): Promise<string> {
  const from = git(root, ['merge-base', base, head]).trim()
  return checkMoranVersion({
    files: git(root, ['diff', '--name-only', '--no-renames', '-z', from, head]).split('\0').filter(Boolean),
    before: await titlesAt(root, from),
    after: await titlesAt(root, head),
    messages: git(root, ['log', '--format=%B%x00', `${from}..${head}`]).split('\0'),
  })
}

const invokedPath = process.argv[1]
if (invokedPath !== undefined && import.meta.url === pathToFileURL(invokedPath).href) {
  const option = (name: string, fallback: string): string => {
    const index = process.argv.indexOf(name)
    return index === -1 ? fallback : process.argv[index + 1] ?? fallback
  }
  try {
    console.log(await verifyMoranVersion(resolve(import.meta.dirname, '..'), option('--base', 'origin/main'), option('--head', 'HEAD')))
  } catch (error) {
    console.error(error instanceof Error ? error.message : error)
    process.exitCode = 1
  }
}
