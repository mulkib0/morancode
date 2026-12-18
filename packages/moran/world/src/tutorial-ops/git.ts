/**
 * Real Git and GitHub CLI operations scoped strictly to `school-bio-atlas/`.
 * Refuses sensitive files (`.env*`, spreadsheets, original photos) and secret leaks before staging or pushing,
 * and reads version comparisons (`v1` vs `v2`) directly from Git objects without altering the working tree.
 */
import { constants as fsConstants } from 'node:fs'
import { access, readFile, writeFile } from 'node:fs/promises'
import { isAbsolute, join, relative, resolve } from 'node:path'
import type {
  TutorialGitCommitRequest,
  TutorialGitCommitResult,
  TutorialGitCompareResult,
  TutorialGitFileEntry,
  TutorialGitFiles,
  TutorialGitPrepareResult,
  TutorialGitStatus,
} from '../types.ts'
import { runCli } from './cli.ts'
import { assertNotDesktopRepo, listProjectFiles, packHtmlWithAssets } from './project.ts'
import { classifySensitivePath, scanProjectForSecrets } from './secrets.ts'

const SAFE_GIT_REF_RE = /^[A-Za-z0-9._/-]{1,80}$/u
const SAFE_REPO_NAME_RE = /^[A-Za-z0-9._-]{1,80}$/u

async function exists(path: string): Promise<boolean> {
  try {
    await access(path, fsConstants.F_OK)
    return true
  } catch {
    // Path absence indicates repo/file has not been initialized yet.
    return false
  }
}

async function ensureGitignore(projectDir: string): Promise<void> {
  const path = join(projectDir, '.gitignore')
  const required = [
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
  ]
  const current = await readFile(path, 'utf8').catch(() => '')
  const existing = new Set(current.split(/\r?\n/u).map(line => line.trim()))
  const missing = required.filter(entry => !existing.has(entry))
  if (missing.length === 0) return
  const next = [current.trimEnd(), ...missing, ''].filter((line, idx, arr) => idx > 0 || line !== '' || arr.length === 1).join('\n')
  await writeFile(path, next, 'utf8')
}

/**
 * Inspect Git & GitHub CLI availability, active account username (never tokens), and local repo state.
 * Never traverses into parent directories when `<projectDir>/.git` does not exist yet.
 * @param projectDir - absolute path to `school-bio-atlas`.
 * @returns non-secret Git and GitHub status.
 */
export async function checkGitStatus(projectDir: string): Promise<TutorialGitStatus> {
  await assertNotDesktopRepo(projectDir)
  const [gitVer, ghVer] = await Promise.all([
    runCli('git', ['--version']),
    runCli('gh', ['--version']),
  ])
  let ghLoggedIn = false
  let ghUser: string | null = null
  if (ghVer.ok) {
    const auth = await runCli('gh', ['api', 'user', '--jq', '.login'])
    if (auth.ok && auth.stdout.trim() !== '') {
      ghLoggedIn = true
      ghUser = auth.stdout.trim().split(/\s+/u)[0] ?? null
    }
  }
  const hasGit = await exists(join(projectDir, '.git'))
  if (!hasGit) {
    return {
      gitInstalled: gitVer.ok,
      ghInstalled: ghVer.ok,
      ghLoggedIn,
      ghUser,
      repoInitialized: false,
      branch: null,
      remoteUrl: null,
      dirty: false,
      commits: [],
    }
  }
  const [branchRes, remoteRes, statusRes, logRes] = await Promise.all([
    runCli('git', ['rev-parse', '--abbrev-ref', 'HEAD'], { cwd: projectDir }),
    runCli('git', ['remote', 'get-url', 'origin'], { cwd: projectDir }),
    runCli('git', ['status', '--porcelain'], { cwd: projectDir }),
    runCli('git', ['log', '-n', '20', '--format=%H%x1f%h%x1f%s%x1f%cI'], { cwd: projectDir }),
  ])
  const commits = logRes.ok
    ? logRes.stdout
      .split('\n')
      .map(line => line.trim())
      .filter(Boolean)
      .map((line) => {
        const [hash = '', shortHash = '', message = '', date = ''] = line.split('\x1f')
        return { hash, shortHash, message, date }
      })
    : []
  return {
    gitInstalled: gitVer.ok,
    ghInstalled: ghVer.ok,
    ghLoggedIn,
    ghUser,
    repoInitialized: true,
    branch: branchRes.ok ? branchRes.stdout.trim() : null,
    remoteUrl: remoteRes.ok ? remoteRes.stdout.trim() : null,
    dirty: statusRes.ok && statusRes.stdout.trim() !== '',
    commits,
  }
}

/**
 * Classify files inside `school-bio-atlas/` into safe app files vs excluded sensitive/secret files.
 * @param projectDir - absolute path to `school-bio-atlas`.
 * @returns classified file entries.
 */
export async function inspectGitFiles(projectDir: string): Promise<TutorialGitFiles> {
  await assertNotDesktopRepo(projectDir)
  const relPaths = await listProjectFiles(projectDir)
  const findings = await scanProjectForSecrets(projectDir, relPaths)
  const secretReasons = new Map<string, string>()
  for (const finding of findings) {
    if (finding.kind === 'secret-value') secretReasons.set(finding.file, finding.reason)
  }
  const entries: TutorialGitFileEntry[] = relPaths.map((path) => {
    const secretReason = secretReasons.get(path)
    if (secretReason !== undefined) return { path, kind: 'secret', reason: secretReason }
    const sensitive = classifySensitivePath(path)
    if (sensitive !== null) return { path, kind: 'excluded', reason: sensitive.reason }
    return { path, kind: 'app', reason: 'app-code' }
  })
  const rank = (entry: TutorialGitFileEntry): number => {
    if (entry.kind === 'secret') return 0
    if (entry.kind === 'excluded') return 1
    if (entry.path === 'index.html') return 2
    if (!entry.path.startsWith('assets/')) return 3
    return 4
  }
  entries.sort((a, b) => rank(a) - rank(b) || a.path.localeCompare(b.path))
  return { projectDir, entries }
}

function normalizeStagePaths(projectDir: string, paths: readonly string[]): string[] {
  const normalized: string[] = []
  for (const item of paths) {
    const clean = item.replaceAll('\\', '/').replace(/^\.\//u, '').trim()
    if (clean === '') continue
    const full = resolve(projectDir, clean)
    const rel = relative(projectDir, full).replaceAll('\\', '/')
    if (rel === '' || rel.startsWith('..') || isAbsolute(rel)) {
      throw new Error(`Refusing file outside tutorial project: ${item}`)
    }
    normalized.push(rel)
  }
  return [...new Set(normalized)]
}

/**
 * Initialize Git repository in `school-bio-atlas/`, enforce `.gitignore`, verify no secrets or sensitive files
 * are included, and stage the chosen safe files.
 * @param projectDir - absolute path to `school-bio-atlas`.
 * @param filesToStage - relative paths to stage (`['index.html', '.gitignore', ...]` when omitted uses safe app files).
 * @returns preparation outcome and staged file list.
 */
export async function prepareGitRepo(projectDir: string, filesToStage: readonly string[]): Promise<TutorialGitPrepareResult> {
  await assertNotDesktopRepo(projectDir)
  await ensureGitignore(projectDir)
  const requested = filesToStage.length > 0
    ? normalizeStagePaths(projectDir, filesToStage)
    : (await inspectGitFiles(projectDir)).entries.filter(entry => entry.kind === 'app').map(entry => entry.path)

  if (requested.length === 0) {
    return { ok: false, staged: [], excluded: [], error: 'No application files found to stage.' }
  }
  const findings = await scanProjectForSecrets(projectDir, requested)
  if (findings.length > 0) {
    return {
      ok: false,
      staged: [],
      excluded: findings.map(f => `${f.file} (${f.reason})`),
      error: `Refused sensitive or secret file(s): ${findings.map(f => f.file).join(', ')}`,
    }
  }
  if (!(await exists(join(projectDir, '.git')))) {
    const init = await runCli('git', ['init', '-b', 'main'], { cwd: projectDir })
    if (!init.ok) {
      return { ok: false, staged: [], excluded: [], error: init.stderr || init.errorMessage || 'git init failed' }
    }
  }
  const stageList = [...new Set(['.gitignore', ...requested])]
  const add = await runCli('git', ['add', '--', ...stageList], { cwd: projectDir })
  if (!add.ok) {
    return { ok: false, staged: [], excluded: [], error: add.stderr || add.errorMessage || 'git add failed' }
  }
  const cached = await runCli('git', ['diff', '--cached', '--name-only'], { cwd: projectDir })
  const staged = cached.ok ? cached.stdout.split('\n').map(s => s.trim()).filter(Boolean) : stageList
  return { ok: true, staged, excluded: [] }
}

async function ensureLocalGitIdentity(projectDir: string, ghUser: string | null): Promise<void> {
  const name = await runCli('git', ['config', 'user.name'], { cwd: projectDir })
  if (!name.ok || name.stdout.trim() === '') {
    await runCli('git', ['config', '--local', 'user.name', ghUser ?? 'MoRan Teacher'], { cwd: projectDir })
  }
  const email = await runCli('git', ['config', 'user.email'], { cwd: projectDir })
  if (!email.ok || email.stdout.trim() === '') {
    const fallback = ghUser ? `${ghUser}@users.noreply.github.com` : 'teacher@school-atlas.local'
    await runCli('git', ['config', '--local', 'user.email', fallback], { cwd: projectDir })
  }
}

/**
 * Commit staged/safe app files in `school-bio-atlas/` and optionally create/push to a private GitHub repository.
 * Idempotent: if working tree is clean and the tag already exists on HEAD, reuses the existing commit cleanly.
 * @param projectDir - absolute path to `school-bio-atlas`.
 * @param req - commit message, optional tag (`atlas-v1` / `atlas-v2`), and push options.
 * @returns commit hash, remote URL, push verification, and committed file list.
 */
export async function commitAndPush(projectDir: string, req: TutorialGitCommitRequest): Promise<TutorialGitCommitResult> {
  await assertNotDesktopRepo(projectDir)
  const message = req.message.trim()
  if (message === '') {
    return {
      ok: false, commitHash: null, shortHash: null, message: '', remoteUrl: null,
      pushed: false, filesCommitted: [], error: 'Commit message must not be empty.',
    }
  }
  const status = await checkGitStatus(projectDir)
  if (!status.gitInstalled) {
    return {
      ok: false, commitHash: null, shortHash: null, message, remoteUrl: null,
      pushed: false, filesCommitted: [], error: 'git is not installed.',
    }
  }
  const safeAppFiles = (await inspectGitFiles(projectDir)).entries.filter(entry => entry.kind === 'app').map(entry => entry.path)
  const prep = await prepareGitRepo(projectDir, safeAppFiles)
  if (!prep.ok) {
    return {
      ok: false, commitHash: null, shortHash: null, message, remoteUrl: status.remoteUrl,
      pushed: false, filesCommitted: [], ...(prep.error === undefined ? {} : { error: prep.error }),
    }
  }
  const cachedRes = await runCli('git', ['diff', '--cached', '--name-only'], { cwd: projectDir })
  const cachedFiles = cachedRes.ok ? cachedRes.stdout.split('\n').map(s => s.trim()).filter(Boolean) : []
  const cachedFindings = await scanProjectForSecrets(projectDir, cachedFiles)
  if (cachedFindings.length > 0) {
    return {
      ok: false, commitHash: null, shortHash: null, message, remoteUrl: status.remoteUrl,
      pushed: false, filesCommitted: [], error: `Blocked staged secret(s): ${cachedFindings.map(f => f.file).join(', ')}`,
    }
  }

  await ensureLocalGitIdentity(projectDir, status.ghUser)

  const tag = req.tag && SAFE_GIT_REF_RE.test(req.tag) ? req.tag : undefined
  const headBefore = await runCli('git', ['rev-parse', 'HEAD'], { cwd: projectDir })
  let commitHash: string | null = null

  if (cachedFiles.length === 0 && headBefore.ok) {
    commitHash = headBefore.stdout.trim()
  } else {
    const commitRes = await runCli('git', ['commit', '-m', message], { cwd: projectDir })
    if (!commitRes.ok) {
      return {
        ok: false, commitHash: null, shortHash: null, message, remoteUrl: status.remoteUrl,
        pushed: false, filesCommitted: [], error: commitRes.stderr || commitRes.errorMessage || 'git commit failed',
      }
    }
    const headAfter = await runCli('git', ['rev-parse', 'HEAD'], { cwd: projectDir })
    commitHash = headAfter.ok ? headAfter.stdout.trim() : null
  }

  if (tag !== undefined && commitHash !== null) {
    await runCli('git', ['tag', '-f', tag, commitHash], { cwd: projectDir })
  }

  let remoteUrl = status.remoteUrl
  let pushed = false
  if (req.push) {
    if (remoteUrl === null && req.createRemote) {
      if (!status.ghInstalled || !status.ghLoggedIn) {
        return {
          ok: false, commitHash, shortHash: commitHash?.slice(0, 7) ?? null, message, remoteUrl: null,
          pushed: false, filesCommitted: cachedFiles, error: 'GitHub CLI (gh) is not logged in.',
        }
      }
      const repoName = req.repoName && SAFE_REPO_NAME_RE.test(req.repoName.trim()) ? req.repoName.trim() : 'school-bio-atlas'
      const visibilityFlag = req.visibility === 'public' ? '--public' : '--private'
      const createRes = await runCli('gh', [
        'repo', 'create', repoName, visibilityFlag, '--source=.', '--remote=origin', '--push',
      ], { cwd: projectDir, timeoutMs: 45_000 })
      if (!createRes.ok) {
        return {
          ok: false, commitHash, shortHash: commitHash?.slice(0, 7) ?? null, message, remoteUrl: null,
          pushed: false, filesCommitted: cachedFiles, error: createRes.stderr || createRes.errorMessage || 'gh repo create failed',
        }
      }
      const urlRes = await runCli('git', ['remote', 'get-url', 'origin'], { cwd: projectDir })
      remoteUrl = urlRes.ok ? urlRes.stdout.trim() : null
      pushed = true
    } else if (remoteUrl !== null) {
      const pushArgs = tag !== undefined ? ['push', '-u', 'origin', 'HEAD', tag] : ['push', '-u', 'origin', 'HEAD']
      const pushRes = await runCli('git', pushArgs, { cwd: projectDir, timeoutMs: 45_000 })
      if (!pushRes.ok) {
        return {
          ok: false, commitHash, shortHash: commitHash?.slice(0, 7) ?? null, message, remoteUrl,
          pushed: false, filesCommitted: cachedFiles, error: pushRes.stderr || pushRes.errorMessage || 'git push failed',
        }
      }
      pushed = true
    }
    if (pushed) {
      const verify = await runCli('git', ['ls-remote', 'origin', 'HEAD'], { cwd: projectDir })
      if (!verify.ok || verify.stdout.trim() === '') {
        return {
          ok: false, commitHash, shortHash: commitHash?.slice(0, 7) ?? null, message, remoteUrl,
          pushed: false, filesCommitted: cachedFiles, error: 'Push could not be verified on origin.',
        }
      }
    }
  }

  const showFiles = commitHash === null
    ? null
    : await runCli('git', ['diff-tree', '--no-commit-id', '--name-only', '-r', '--root', commitHash], { cwd: projectDir })
  const filesCommitted = showFiles !== null && showFiles.ok
    ? showFiles.stdout.split('\n').map(s => s.trim()).filter(Boolean)
    : cachedFiles

  return {
    ok: commitHash !== null,
    commitHash,
    shortHash: commitHash === null ? null : commitHash.slice(0, 7),
    message,
    remoteUrl,
    pushed,
    filesCommitted,
  }
}

/**
 * Compare two committed versions (`v1` and `v2`) read-only via `git show` and `git diff`
 * without ever checking out older revisions or overwriting uncommitted edits in `school-bio-atlas/`.
 * @param projectDir - absolute path to `school-bio-atlas`.
 * @param baseRef - earlier commit hash or tag (defaults to `atlas-v1` or `HEAD~1`).
 * @param headRef - newer commit hash or tag (defaults to `atlas-v2` or `HEAD`).
 * @returns packed HTML for both versions plus the unified code diff.
 */
export async function compareGitVersions(
  projectDir: string,
  baseRef?: string,
  headRef?: string,
): Promise<TutorialGitCompareResult> {
  await assertNotDesktopRepo(projectDir)
  if (!(await exists(join(projectDir, '.git')))) {
    return {
      ok: false, baseRef: baseRef ?? '', headRef: headRef ?? '', baseHtml: null, headHtml: null,
      diff: '', error: 'Git repository is not initialized yet.',
    }
  }
  const log = await runCli('git', ['log', '-n', '20', '--format=%H'], { cwd: projectDir })
  const commits = log.ok ? log.stdout.split('\n').map(s => s.trim()).filter(Boolean) : []
  const resolvedHead = headRef && SAFE_GIT_REF_RE.test(headRef) ? headRef : (commits[0] ?? 'HEAD')
  const resolvedBase = baseRef && SAFE_GIT_REF_RE.test(baseRef) ? baseRef : (commits.at(-1) ?? commits[1] ?? resolvedHead)

  const [v1Show, v2Show, diffRes] = await Promise.all([
    runCli('git', ['show', `${resolvedBase}:index.html`], { cwd: projectDir }),
    runCli('git', ['show', `${resolvedHead}:index.html`], { cwd: projectDir }),
    runCli('git', ['diff', '--unified=3', resolvedBase, resolvedHead, '--', 'index.html'], { cwd: projectDir }),
  ])
  if (!v1Show.ok || !v2Show.ok) {
    return {
      ok: false, baseRef: resolvedBase, headRef: resolvedHead, baseHtml: null, headHtml: null,
      diff: '', error: v1Show.stderr || v2Show.stderr || 'Could not read index.html from both commits.',
    }
  }
  const [baseHtml, headHtml] = await Promise.all([
    packHtmlWithAssets(projectDir, v1Show.stdout, false),
    packHtmlWithAssets(projectDir, v2Show.stdout, false),
  ])
  return {
    ok: true,
    baseRef: resolvedBase,
    headRef: resolvedHead,
    baseHtml,
    headHtml,
    diff: diffRes.ok ? diffRes.stdout : '',
  }
}
