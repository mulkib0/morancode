/**
 * Real tutorial workspace project setup, asset packing, and step-aware HTML inspection.
 * Ensures the teacher's `school-bio-atlas/` folder stays strictly separated from MoRanCode Desktop's own source tree.
 */
import { createHash } from 'node:crypto'
import { constants as fsConstants } from 'node:fs'
import { access, copyFile, mkdir, readdir, readFile, realpath, stat, writeFile } from 'node:fs/promises'
import { dirname, extname, isAbsolute, join, relative, resolve } from 'node:path'
import type { StepKey } from '../client/tutorial/course.ts'
import type { TutorialAppCheck, TutorialAppInspection, TutorialProjectInfo } from '../types.ts'
import { scanProjectForSecrets } from './secrets.ts'

/** 튜토리얼 설계서(`PRD.md`) 전용 폴더 이름(`school-bio-atlas/` 바깥에 분리). */
export const PLAN_DIR_NAME = 'school-bio-atlas-plan'

/** Subdirectory under the tutorial workspace where the bio atlas web app lives. */
export const PROJECT_DIR_NAME = 'school-bio-atlas'

/** Licensed Wikimedia sample WebP assets copied into `school-bio-atlas/assets/`. */
export const SAMPLE_ASSET_FILES = [
  'atlas-bug.webp',
  'atlas-bird.webp',
  'atlas-frog.webp',
  'atlas-flower.webp',
  'atlas-butterfly.webp',
  'atlas-bug2.webp',
] as const

const DEFAULT_GITIGNORE = [
  '.env',
  '.env.local',
  '.env.*.local',
  '*.xlsx',
  '*.xls',
  'originals/',
  '.vercel/',
  '.supabase/',
  'supabase/.temp/',
  'node_modules/',
  '.DS_Store',
  '',
].join('\n')

const MAX_READ_BYTES = 2 * 1024 * 1024

const PREVIEW_TELEMETRY_SCRIPT = `<script>(function(){
if(window.__moranAtlasTelemetry)return;window.__moranAtlasTelemetry=true;
var send=function(ev,el){
  try{
    var tag=el&&el.tagName?String(el.tagName).toLowerCase():'';
    var inputType=tag==='input'&&typeof el.type==='string'?el.type.toLowerCase():'';
    var isSensitive=inputType==='password'||inputType==='hidden';
    var text=el&&el.textContent?String(el.textContent).trim().slice(0,80):'';
    var val=!isSensitive&&el&&typeof el.value==='string'?el.value.slice(0,80):'';
    window.parent&&window.parent.postMessage({source:'moran-atlas-preview',event:ev,tag:tag,text:text,value:val},'*');
  }catch(e){}
};
document.addEventListener('click',function(e){send('click',e.target&&e.target.closest?e.target.closest('button,a,[role=button],input,select'):e.target);},true);
document.addEventListener('change',function(e){send('change',e.target);},true);
})();</script>`

async function exists(path: string): Promise<boolean> {
  try {
    await access(path, fsConstants.F_OK)
    return true
  } catch {
    // Missing path simply means the file or directory does not exist yet.
    return false
  }
}

/**
 * Guard against accidentally targeting the MoRanCode Desktop development repository as the teacher's tutorial folder.
 * @param dir - candidate workspace or project directory.
 */
export async function assertNotDesktopRepo(dir: string): Promise<void> {
  let current = resolve(dir)
  while (true) {
    const markerA = join(current, 'packages/moran/world/src/tutorial-host.ts')
    const markerB = join(current, 'apps/desktop/scripts/moran-app.mjs')
    if (await exists(markerA) || await exists(markerB)) {
      throw new Error('Cannot use the MoRanCode Desktop repository as the school-bio-atlas tutorial workspace.')
    }
    const parent = dirname(current)
    if (parent === current) break
    current = parent
  }
}

/**
 * Resolve and validate `<workspaceRoot>/school-bio-atlas`.
 * @param workspaceRoot - active tutorial session workspace directory.
 * @returns absolute path to `school-bio-atlas`.
 */
export async function resolveTutorialProjectDir(workspaceRoot: string): Promise<string> {
  if (!workspaceRoot || !isAbsolute(workspaceRoot)) {
    throw new Error('Workspace root must be a valid absolute path.')
  }
  const info = await stat(workspaceRoot).catch(() => null)
  if (info === null || !info.isDirectory()) {
    throw new Error(`Workspace folder does not exist: ${workspaceRoot}`)
  }
  await assertNotDesktopRepo(workspaceRoot)
  return join(resolve(workspaceRoot), PROJECT_DIR_NAME)
}

async function findPackageAssetPath(assetName: string): Promise<string | null> {
  const stem = assetName.replace(/\.webp$/iu, '')
  const hashedRe = new RegExp(`^${stem}-[a-f0-9]+\\.webp$`, 'iu')
  let dir = import.meta.dirname
  for (let depth = 0; depth < 5; depth += 1) {
    const srcCandidate = join(dir, 'src/client/assets', assetName)
    if (await exists(srcCandidate)) return srcCandidate
    const directCandidate = join(dir, 'client/assets', assetName)
    if (await exists(directCandidate)) return directCandidate
    const libAssetsDir = join(dir, 'lib/assets')
    if (await exists(libAssetsDir)) {
      const entries = await readdir(libAssetsDir).catch(() => [] as string[])
      const match = entries.find(entry => hashedRe.test(entry))
      if (match !== undefined) return join(libAssetsDir, match)
    }
    const siblingAssetsDir = join(dir, 'assets')
    if (await exists(siblingAssetsDir)) {
      const entries = await readdir(siblingAssetsDir).catch(() => [] as string[])
      const exact = entries.find(entry => entry === assetName || hashedRe.test(entry))
      if (exact !== undefined) return join(siblingAssetsDir, exact)
    }
    const parent = dirname(dir)
    if (parent === dir) break
    dir = parent
  }
  return null
}

/**
 * List workspace-relative file paths inside `projectDir` (excluding `.git/` and `node_modules/`).
 * @param projectDir - absolute path to `school-bio-atlas`.
 * @returns sorted relative file paths.
 */
export async function listProjectFiles(projectDir: string): Promise<string[]> {
  const out: string[] = []
  const walk = async (current: string): Promise<void> => {
    const entries = await readdir(current, { withFileTypes: true }).catch(() => [])
    for (const entry of entries) {
      if (entry.name === '.git' || entry.name === 'node_modules') continue
      const full = join(current, entry.name)
      const rel = relative(projectDir, full).replaceAll('\\', '/')
      if (entry.isDirectory()) {
        await walk(full)
      } else if (entry.isFile()) {
        out.push(rel)
      }
    }
  }
  if (await exists(projectDir)) await walk(projectDir)
  return out.sort()
}

/**
 * Ensure `school-bio-atlas/`, `school-bio-atlas/assets/` with the 6 sample photos, and `.gitignore` exist.
 * @param workspaceRoot - active tutorial workspace root.
 * @returns project paths, asset readiness, and file list.
 */
export async function prepareTutorialProject(workspaceRoot: string): Promise<TutorialProjectInfo> {
  const projectDir = await resolveTutorialProjectDir(workspaceRoot)
  const assetsDir = join(projectDir, 'assets')
  await mkdir(assetsDir, { recursive: true })
  let assetsReady = true
  for (const name of SAMPLE_ASSET_FILES) {
    const dest = join(assetsDir, name)
    if (await exists(dest)) continue
    const source = await findPackageAssetPath(name)
    if (source === null) {
      assetsReady = false
      continue
    }
    await copyFile(source, dest)
  }
  const gitignorePath = join(projectDir, '.gitignore')
  if (!(await exists(gitignorePath))) {
    await writeFile(gitignorePath, DEFAULT_GITIGNORE, 'utf8')
  }
  const appPath = join(projectDir, 'index.html')
  const files = await listProjectFiles(projectDir)
  return {
    projectDir,
    appPath,
    exists: await exists(appPath),
    assetsReady,
    files,
  }
}

function inside(baseDir: string, candidate: string): boolean {
  const rel = relative(resolve(baseDir), resolve(candidate))
  return rel !== '' && !rel.startsWith('..') && !isAbsolute(rel)
}

async function insideReal(baseDir: string, candidate: string): Promise<boolean> {
  if (!inside(baseDir, candidate)) return false
  try {
    const [realBase, realCandidate] = await Promise.all([realpath(baseDir), realpath(candidate)])
    return inside(realBase, realCandidate)
  } catch {
    return false
  }
}

function mimeForExt(path: string): string {
  switch (extname(path).toLowerCase()) {
    case '.webp': return 'image/webp'
    case '.png': return 'image/png'
    case '.jpg':
    case '.jpeg': return 'image/jpeg'
    case '.gif': return 'image/gif'
    case '.svg': return 'image/svg+xml'
    default: return 'application/octet-stream'
  }
}

async function readLocalTextIfSafe(projectDir: string, ref: string): Promise<string | null> {
  const clean = ref.split(/[?#]/u)[0] ?? ''
  if (clean === '' || /^(?:[a-z][a-z\d+.-]*:|\/\/)/iu.test(clean)) return null
  const full = resolve(projectDir, clean.replace(/^\.\//u, ''))
  if (!await insideReal(projectDir, full)) return null
  const info = await stat(full).catch(() => null)
  if (info === null || !info.isFile() || info.size > MAX_READ_BYTES) return null
  return readFile(full, 'utf8').catch(() => null)
}

/**
 * Inline local stylesheets, local scripts (including `supabase-config.js`), and `./assets/*` images
 * into an in-memory HTML string for sandboxed iframe preview without modifying any files on disk.
 * @param projectDir - absolute path to `school-bio-atlas`.
 * @param rawHtml - raw HTML source text.
 * @param withTelemetry - whether to append the read-only click/change postMessage listener.
 * @returns self-contained HTML string ready for a Blob URL iframe.
 */
export async function packHtmlWithAssets(projectDir: string, rawHtml: string, withTelemetry = true): Promise<string> {
  let html = rawHtml
  const styleMatches = [...html.matchAll(/<link\b[^>]*href=["']([^"']+)["'][^>]*>/giu)]
  for (const match of styleMatches) {
    const tag = match[0]
    const href = match[1] ?? ''
    if (!/\brel=["'][^"']*stylesheet/iu.test(tag)) continue
    const cssText = await readLocalTextIfSafe(projectDir, href)
    if (cssText !== null) {
      html = html.replace(tag, () => `<style>${cssText.replace(/<\/style/giu, '<\\/style')}</style>`)
    }
  }
  const scriptMatches = [...html.matchAll(/<script\b[^>]*src=["']([^"']+)["'][^>]*>\s*<\/script>/giu)]
  for (const match of scriptMatches) {
    const tag = match[0]
    const src = match[1] ?? ''
    const jsText = await readLocalTextIfSafe(projectDir, src)
    if (jsText !== null) {
      html = html.replace(tag, () => `<script>${jsText.replace(/<\/script/giu, '<\\/script')}</script>`)
    }
  }
  const assetRefs = [...new Set([...html.matchAll(/(?:\.\/)?assets\/([a-z0-9._-]+\.(?:webp|png|jpe?g|gif|svg))/giu)].map(m => m[0]))]
    .sort((a, b) => b.length - a.length)
  for (const ref of assetRefs) {
    const rel = ref.replace(/^\.\//u, '')
    const full = resolve(projectDir, rel)
    if (!await insideReal(projectDir, full)) continue
    const info = await stat(full).catch(() => null)
    if (info === null || !info.isFile() || info.size > MAX_READ_BYTES) continue
    const data = await readFile(full).catch(() => null)
    if (data === null) continue
    const dataUri = `data:${mimeForExt(full)};base64,${data.toString('base64')}`
    html = html.split(ref).join(dataUri)
  }
  if (!withTelemetry) return html
  if (/<\/body>/iu.test(html)) return html.replace(/<\/body>/iu, `${PREVIEW_TELEMETRY_SCRIPT}</body>`)
  return `${html}\n${PREVIEW_TELEMETRY_SCRIPT}`
}

function collectLocalScriptAndCssRefs(html: string): string[] {
  const refs: string[] = []
  for (const match of html.matchAll(/<(?:script\b[^>]*src|link\b[^>]*href)=["']([^"']+)["']/giu)) {
    const ref = (match[1] ?? '').split(/[?#]/u)[0] ?? ''
    if (ref !== '' && !/^(?:[a-z][a-z\d+.-]*:|\/\/)/iu.test(ref)) {
      refs.push(ref.replace(/^\.\//u, ''))
    }
  }
  return [...new Set(refs)]
}

function stripPlaceholderAttributes(html: string): string {
  return html
    .replace(/\bplaceholder\s*=\s*"[^"]*"/giu, ' ')
    .replace(/\bplaceholder\s*=\s*'[^']*'/giu, ' ')
}

const NAMED_HTML_ENTITIES: Readonly<Record<string, string>> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
}

function decodeHtmlEntities(input: string): string {
  return input.replace(/&(?:#(\d+)|#x([0-9a-f]+)|([a-z]+));/giu, (match, dec?: string, hex?: string, named?: string) => {
    if (dec !== undefined) {
      const cp = Number.parseInt(dec, 10)
      return Number.isFinite(cp) && cp >= 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : match
    }
    if (hex !== undefined) {
      const cp = Number.parseInt(hex, 16)
      return Number.isFinite(cp) && cp >= 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : match
    }
    if (named !== undefined) {
      return NAMED_HTML_ENTITIES[named.toLowerCase()] ?? match
    }
    return match
  })
}

function evaluateStepChecks(
  step: StepKey,
  combined: string,
  secretCount: number,
  options?: {
    readonly expectedMemoPrompt?: string
    readonly hasPrdLeakInApp?: boolean
    readonly visibleMemoGuidanceMatched?: boolean
    readonly hasDistinctCounts?: boolean
  },
): {
  readonly checks: readonly TutorialAppCheck[]
  readonly missingReasons: readonly string[]
} {
  const checks: TutorialAppCheck[] = []
  const add = (id: string, ok: boolean, detail: string): void => {
    checks.push({ id, ok, detail })
  }
  const hasPhoto = /<img\b|atlas-|<svg\b|data:image\//iu.test(combined)
  const hasName = /칠성무당벌레|참새|청개구리|서양민들레|생물|이름|species|name/iu.test(combined)
  const hasSwitch = /addEventListener|onclick|onchange|<select\b|<button\b/iu.test(combined)
  const hasPlace = /화단/u.test(combined) && (/연못/u.test(combined) || /운동장/u.test(combined))
  const hasCategory = /곤충/u.test(combined) && /전체/u.test(combined)
  const hasMemo = /메모|특징|memo|note/iu.test(combined) && /<textarea|<input|contenteditable|note|memo/iu.test(combined)

  switch (step) {
    case 'ask':
      add('photo', hasPhoto, 'photo')
      add('name', hasName, 'name')
      add('switch', hasSwitch, 'interactive-switch')
      break
    case 'edit':
      add('keepPhotoName', hasPhoto && hasName, 'photo-and-name')
      add('place', hasPlace && /<select\b|<button\b|radio|change|click/iu.test(combined), 'place-selector')
      break
    case 'feature':
      add('keepPlace', hasPlace, 'place-kept')
      add('list', /cards|list|목록|entries|observations|forEach|\.map\(|innerHTML|createElement/iu.test(combined), 'card-list')
      add('category', hasCategory, 'category-filter')
      break
    case 'bug':
      add('keepList', hasPlace && /곤충/u.test(combined) && /전체/u.test(combined), 'category-controls')
      add('filterFixed', /\.filter\(|if\s*\([^)]*(?:category|type|group|분류|selected|filter)|===\s*filter|===\s*active/iu.test(combined), 'filter-logic')
      break
    case 'memo':
      add('keepCategory', hasCategory, 'category-kept')
      add('memo', hasMemo, 'observation-memo')
      break
    case 'permission':
      add('supabaseSdk', /supabase-js|createClient|ATLAS_SUPABASE_CONFIG/iu.test(combined), 'supabase-client')
      add('authAndReview', (/signInWithPassword|auth/iu.test(combined)) && (/pending|approved|승인|검토/iu.test(combined)), 'auth-and-review')
      if (options?.expectedMemoPrompt) {
        add('memoGuidanceVisible', options.visibleMemoGuidanceMatched === true, 'memo-guidance-visible-above-input')
      }
      if (options?.hasPrdLeakInApp) {
        add('prdIsolated', false, 'prd-leaked-into-app')
      }
      add('noSecrets', secretCount === 0, 'no-secrets')
      break
    case 'own':
      add('keepCardsMemo', hasMemo && /화단/u.test(combined), 'memo-kept')
      add('campusMap', /화단/u.test(combined) && /연못/u.test(combined) && /운동장/u.test(combined), 'campus-places')
      add('seasonFilter', /봄/u.test(combined) && /여름/u.test(combined), 'season-filter')
      add('distinctCounts', options?.hasDistinctCounts === true, 'distinct-counts-and-caution')
      add('inquiryQuestion', /질문|탐구|question|title|제목/iu.test(combined), 'inquiry-question')
      if (options?.hasPrdLeakInApp) {
        add('prdIsolated', false, 'prd-leaked-into-app')
      }
      add('noSecrets', secretCount === 0, 'no-secrets')
      break
    default:
      add('appExists', combined.trim().length > 0, 'html-present')
      add('noSecrets', secretCount === 0, 'no-secrets')
      break
  }

  return {
    checks,
    missingReasons: checks.filter(c => !c.ok).map(c => c.detail),
  }
}

/**
 * Read and inspect the teacher's real app under `school-bio-atlas/`, check for secrets and step requirements,
 * and produce an asset-packed HTML string for safe sandboxed preview.
 * @param workspaceRoot - active tutorial workspace root.
 * @param requestedPath - optional path returned by turn detection.
 * @param step - current tutorial step key.
 * @param expectedMemoPrompt - optional verbatim memo guidance text expected outside input placeholders.
 * @returns inspection summary and packed preview HTML.
 */
export async function inspectTutorialApp(
  workspaceRoot: string,
  requestedPath: string | null,
  step: StepKey,
  expectedMemoPrompt?: string,
): Promise<TutorialAppInspection> {
  const projectDir = await resolveTutorialProjectDir(workspaceRoot)
  const defaultApp = join(projectDir, 'index.html')
  let appPath = defaultApp
  if (requestedPath !== null && requestedPath !== '') {
    const candidate = isAbsolute(requestedPath) ? resolve(requestedPath) : resolve(projectDir, requestedPath)
    if (await insideReal(projectDir, candidate) && await exists(candidate)) {
      appPath = candidate
    }
  }
  const hasPrdLeakInApp = await exists(join(projectDir, 'PRD.md'))
  const info = await stat(appPath).catch(() => null)
  if (info === null || !info.isFile() || info.size > MAX_READ_BYTES || !await insideReal(projectDir, appPath)) {
    return {
      exists: false,
      projectDir,
      appPath,
      packedHtml: null,
      byteSize: 0,
      version: null,
      contentSha256: null,
      hasPrdLeakInApp,
      visibleMemoGuidanceMatched: false,
      hasDistinctCounts: false,
      ready: false,
      secretIssues: [],
      checks: [],
      missingReasons: hasPrdLeakInApp ? ['missing-index-html', 'prd-leaked-into-app'] : ['missing-index-html'],
    }
  }
  const html = await readFile(appPath, 'utf8')
  const contentSha256 = createHash('sha256').update(html, 'utf8').digest('hex')
  const localRefs = collectLocalScriptAndCssRefs(html)
  const extraTexts: string[] = []
  for (const ref of localRefs) {
    const content = await readLocalTextIfSafe(projectDir, ref)
    if (content !== null) extraTexts.push(content)
  }
  const combined = [html, ...extraTexts].join('\n')
  const expectedTrimmed = expectedMemoPrompt?.trim() ?? ''
  const visibleHtmlWithoutPlaceholders = stripPlaceholderAttributes(html)
  const visibleMemoGuidanceMatched = expectedTrimmed !== ''
    && (visibleHtmlWithoutPlaceholders.includes(expectedTrimmed)
      || decodeHtmlEntities(visibleHtmlWithoutPlaceholders).includes(expectedTrimmed))
  const hasDistinctCounts = (/관찰/u.test(combined) && (/생물\s*이름/u.test(combined) || /종/u.test(combined)))
    && (/해석|단정|예시/u.test(combined))

  const filesToScan = [...new Set([relative(projectDir, appPath).replaceAll('\\', '/'), ...localRefs, ...(await listProjectFiles(projectDir))])]
    .filter(rel => !rel.startsWith('supabase/'))
  const secrets = await scanProjectForSecrets(projectDir, filesToScan)
  const secretIssues = secrets.filter(s => s.kind === 'secret-value').map(s => `${s.file}: ${s.reason}`)
  const { checks, missingReasons } = evaluateStepChecks(step, combined, secretIssues.length, {
    ...(expectedTrimmed ? { expectedMemoPrompt: expectedTrimmed } : {}),
    hasPrdLeakInApp,
    visibleMemoGuidanceMatched,
    hasDistinctCounts,
  })
  const packedHtml = secretIssues.length > 0 ? null : await packHtmlWithAssets(projectDir, html, true)
  return {
    exists: true,
    projectDir,
    appPath,
    packedHtml,
    byteSize: info.size,
    version: Math.round(info.mtimeMs),
    contentSha256,
    hasPrdLeakInApp,
    visibleMemoGuidanceMatched,
    hasDistinctCounts,
    ready: secretIssues.length === 0 && missingReasons.length === 0,
    secretIssues,
    checks,
    missingReasons,
  }
}
