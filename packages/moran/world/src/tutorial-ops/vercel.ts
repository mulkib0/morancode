/**
 * Real Vercel CLI linking, production deployment, and unauthenticated public-reachability verification
 * for `school-bio-atlas/`. Refuses deployment if any secret key (`sb_secret_`, `service_role`, tokens)
 * is present, and detects Deployment Protection / Vercel SSO login walls so protected URLs are never
 * reported as student-accessible.
 */
import { constants as fsConstants } from 'node:fs'
import { access, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type {
  TutorialUrlVerifyResult,
  TutorialVercelDeployRequest,
  TutorialVercelDeployResult,
  TutorialVercelStatus,
} from '../types.ts'
import { runCli } from './cli.ts'
import { assertNotDesktopRepo, listProjectFiles } from './project.ts'
import { scanProjectForSecrets } from './secrets.ts'

const SAFE_SLUG_RE = /^[A-Za-z0-9._-]{1,100}$/u
const VERCEL_URL_RE = /https:\/\/[a-z0-9-]+(?:\.[a-z0-9-]+)*\.vercel\.app(?:\/[^\s"']*)?/giu
const GENERIC_HTTPS_RE = /https:\/\/[a-z0-9.-]+\.[a-z]{2,}(?:\/[^\s"']*)?/giu

async function exists(path: string): Promise<boolean> {
  try {
    await access(path, fsConstants.F_OK)
    return true
  } catch {
    // Missing `.vercel/project.json` simply indicates the folder has not been linked yet.
    return false
  }
}

async function readLinkedProject(projectDir: string): Promise<{ projectId: string | null; orgId: string | null }> {
  const file = join(projectDir, '.vercel', 'project.json')
  if (!(await exists(file))) return { projectId: null, orgId: null }
  try {
    const parsed = JSON.parse(await readFile(file, 'utf8')) as { projectId?: unknown; orgId?: unknown }
    return {
      projectId: typeof parsed.projectId === 'string' ? parsed.projectId : null,
      orgId: typeof parsed.orgId === 'string' ? parsed.orgId : null,
    }
  } catch {
    // Malformed local `.vercel/project.json` is treated as unlinked.
    return { projectId: null, orgId: null }
  }
}

function parseTeamsJson(stdout: string): { id: string; name: string }[] | null {
  const trimmed = stdout.trim()
  const start = trimmed.search(/[\[{]/u)
  if (start < 0) return null
  try {
    const parsed: unknown = JSON.parse(trimmed.slice(start))
    const list: unknown[] = Array.isArray(parsed)
      ? parsed
      : (typeof parsed === 'object' && parsed !== null && 'teams' in parsed && Array.isArray(Reflect.get(parsed, 'teams')))
        ? (Reflect.get(parsed, 'teams') as unknown[])
        : []
    const out: { id: string; name: string }[] = []
    for (const item of list) {
      if (typeof item !== 'object' || item === null) continue
      const fields = new Map<string, unknown>(Object.entries(item))
      const slug = fields.get('slug')
      const rawId = fields.get('id')
      const rawName = fields.get('name')
      const id = typeof slug === 'string' && SAFE_SLUG_RE.test(slug)
        ? slug
        : (typeof rawId === 'string' && SAFE_SLUG_RE.test(rawId) ? rawId : '')
      if (id === '') continue
      const name = typeof rawName === 'string' && rawName.trim() !== '' ? rawName.trim() : id
      out.push({ id, name })
    }
    return out
  } catch {
    // Non-JSON Vercel CLI output falls back to columnar text parsing.
    return null
  }
}

function parseTeamsOutput(stdout: string): { id: string; name: string }[] {
  const teams: { id: string; name: string }[] = []
  for (const rawLine of stdout.split('\n')) {
    const line = rawLine.trim()
    if (line === '' || line.startsWith('Fetching') || line.startsWith('id')) continue
    const cleaned = line.replace(/^✔\s*/u, '').trim()
    const parts = cleaned.split(/\s{2,}|\s+/u).filter(Boolean)
    const id = parts[0]
    if (id === undefined || !SAFE_SLUG_RE.test(id)) continue
    const name = parts.slice(1).join(' ') || id
    teams.push({ id, name })
  }
  return teams
}

function parseWhoami(stdout: string): string | null {
  for (const rawLine of stdout.split('\n')) {
    const line = rawLine.trim().replace(/^>\s*/u, '').trim()
    if (line !== '' && !line.startsWith('Vercel CLI') && SAFE_SLUG_RE.test(line)) {
      return line
    }
  }
  return null
}

/**
 * Inspect Vercel CLI installation, authentication state, available teams, and `.vercel/project.json` link.
 * @param projectDir - absolute path to `school-bio-atlas`.
 * @returns non-secret Vercel CLI status.
 */
export async function checkVercelStatus(projectDir: string): Promise<TutorialVercelStatus> {
  await assertNotDesktopRepo(projectDir)
  const ver = await runCli('vercel', ['--version'])
  const linked = await readLinkedProject(projectDir)
  if (!ver.ok) {
    return {
      installed: false,
      loggedIn: false,
      username: null,
      teams: [],
      linkedProjectId: linked.projectId,
      linkedOrgId: linked.orgId,
    }
  }
  const whoami = await runCli('vercel', ['whoami', '--non-interactive'])
  const username = whoami.ok ? parseWhoami(whoami.stdout) : null
  const loggedIn = whoami.ok && username !== null
  let teams: { id: string; name: string }[] = []
  if (loggedIn) {
    const teamsRes = await runCli('vercel', ['teams', 'ls', '--format', 'json', '--non-interactive'])
    if (teamsRes.ok) teams = parseTeamsJson(teamsRes.stdout) ?? parseTeamsOutput(teamsRes.stdout)
  }
  return {
    installed: true,
    loggedIn,
    username,
    teams,
    linkedProjectId: linked.projectId,
    linkedOrgId: linked.orgId,
  }
}

/**
 * Perform an unauthenticated GET check against a deployed URL to verify public reachability
 * without Deployment Protection / Vercel SSO login walls.
 * @param rawUrl - candidate deployment URL.
 * @returns reachability, HTTP status, title, and protection check result.
 */
export async function verifyDeployedUrl(rawUrl: string): Promise<TutorialUrlVerifyResult> {
  let parsed: URL
  try {
    parsed = new URL(rawUrl.trim())
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      throw new Error('URL must use http or https')
    }
  } catch (error) {
    return {
      ok: false,
      url: rawUrl,
      statusCode: null,
      publiclyReachable: false,
      protectionBlocked: false,
      title: null,
      finalUrl: rawUrl,
      error: error instanceof Error ? error.message : 'Invalid URL',
    }
  }

  try {
    const first = await fetch(parsed.toString(), {
      method: 'GET',
      redirect: 'manual',
      signal: AbortSignal.timeout(15_000),
    })
    const firstBody = await first.text()
    const location = first.headers.get('location') ?? ''
    const isSsoRedirect = first.status >= 300 && first.status < 400
      && (/vercel\.com|_vercel\/sso|auth/iu.test(location))
    const isAuthStatus = first.status === 401 || first.status === 403
    const hasProtectionText = /Vercel Authentication|_vercel\/sso-api|Authentication Required/iu.test(firstBody)
    if (isSsoRedirect || isAuthStatus || hasProtectionText) {
      return {
        ok: false,
        url: parsed.toString(),
        statusCode: first.status,
        publiclyReachable: false,
        protectionBlocked: true,
        title: null,
        finalUrl: location || parsed.toString(),
        error: 'Deployment Protection or authentication wall blocked unauthenticated student access.',
      }
    }

    let finalStatus = first.status
    let finalUrl = parsed.toString()
    let body = firstBody
    if (first.status >= 300 && first.status < 400 && location !== '') {
      const nextUrl = new URL(location, parsed).toString()
      const followed = await fetch(nextUrl, {
        method: 'GET',
        redirect: 'follow',
        signal: AbortSignal.timeout(15_000),
      })
      body = await followed.text()
      finalStatus = followed.status
      finalUrl = followed.url || nextUrl
      if (followed.status === 401 || followed.status === 403
        || /Vercel Authentication|_vercel\/sso-api|Authentication Required/iu.test(body)
        || /vercel\.com\/login/iu.test(finalUrl)) {
        return {
          ok: false,
          url: parsed.toString(),
          statusCode: followed.status,
          publiclyReachable: false,
          protectionBlocked: true,
          title: null,
          finalUrl,
          error: 'Deployment redirected to authentication.',
        }
      }
    }

    const titleMatch = /<title[^>]*>([^<]*)<\/title>/iu.exec(body)
    const title = titleMatch?.[1]?.trim() || null
    const ok = finalStatus >= 200 && finalStatus < 300 && body.trim().length > 0
    return {
      ok,
      url: parsed.toString(),
      statusCode: finalStatus,
      publiclyReachable: ok,
      protectionBlocked: false,
      title,
      finalUrl,
      ...(ok ? {} : { error: `HTTP ${String(finalStatus)}` }),
    }
  } catch (error) {
    return {
      ok: false,
      url: parsed.toString(),
      statusCode: null,
      publiclyReachable: false,
      protectionBlocked: false,
      title: null,
      finalUrl: parsed.toString(),
      error: error instanceof Error ? error.message : 'Request failed',
    }
  }
}

function extractDeploymentUrl(stdout: string, stderr: string): string | null {
  const combined = `${stdout}\n${stderr}`
  const vercelMatches = [...combined.matchAll(VERCEL_URL_RE)].map(m => m[0])
  if (vercelMatches.length > 0) return vercelMatches.at(-1) ?? null
  const lines = stdout.split('\n').map(l => l.trim()).filter(Boolean).reverse()
  for (const line of lines) {
    const match = line.match(GENERIC_HTTPS_RE)
    if (match !== null && !/vercel\.com\/docs/iu.test(match[0])) {
      return match[0]
    }
  }
  return null
}

const VERCEL_IGNORE_DEFAULT = [
  '.env',
  '.env.local',
  '.env.*.local',
  '*.xlsx',
  '*.xls',
  'originals/',
  'supabase/.temp/',
  '.supabase/',
  'node_modules/',
  '.DS_Store',
  '',
].join('\n')

async function ensureVercelIgnore(projectDir: string): Promise<void> {
  const target = join(projectDir, '.vercelignore')
  if (await exists(target)) return
  await writeFile(target, VERCEL_IGNORE_DEFAULT, 'utf8')
}

/**
 * Link (if needed) and deploy `school-bio-atlas/` to Vercel production, then verify that the live URL
 * opens publicly without login or Deployment Protection walls.
 * @param projectDir - absolute path to `school-bio-atlas`.
 * @param req - explicit public confirmation, optional project/team scope.
 * @returns real deployment URL and unauthenticated verification status.
 */
export async function deployToVercel(
  projectDir: string,
  req: TutorialVercelDeployRequest,
): Promise<TutorialVercelDeployResult> {
  await assertNotDesktopRepo(projectDir)
  if (!req.confirmPublic) {
    return {
      ok: false, deployed: false, url: null, publiclyReachable: false,
      protectionBlocked: false, title: null, error: 'Public scope must be confirmed before deploying.',
    }
  }
  await ensureVercelIgnore(projectDir)
  const indexExists = await exists(join(projectDir, 'index.html'))
  if (!indexExists) {
    return {
      ok: false, deployed: false, url: null, publiclyReachable: false,
      protectionBlocked: false, title: null, error: 'index.html does not exist in school-bio-atlas.',
    }
  }
  const files = (await listProjectFiles(projectDir)).filter(rel => !rel.startsWith('supabase/'))
  const secrets = (await scanProjectForSecrets(projectDir, files)).filter(f => f.kind === 'secret-value')
  if (secrets.length > 0) {
    return {
      ok: false, deployed: false, url: null, publiclyReachable: false, protectionBlocked: false,
      title: null, error: `Blocked deployment because secret(s) were found: ${secrets.map(s => s.file).join(', ')}`,
    }
  }

  const status = await checkVercelStatus(projectDir)
  if (!status.installed || !status.loggedIn) {
    return {
      ok: false, deployed: false, url: null, publiclyReachable: false, protectionBlocked: false,
      title: null, error: !status.installed ? 'Vercel CLI is not installed.' : 'Vercel CLI is not logged in.',
    }
  }

  const scopeArgs = req.team && SAFE_SLUG_RE.test(req.team) ? ['--scope', req.team] : []
  if (status.linkedProjectId === null) {
    const linkArgs = ['link', '--yes', '--non-interactive']
    if (req.projectName && SAFE_SLUG_RE.test(req.projectName)) linkArgs.push('--project', req.projectName)
    if (req.team && SAFE_SLUG_RE.test(req.team)) linkArgs.push('--team', req.team)
    const linkRes = await runCli('vercel', linkArgs, { cwd: projectDir, timeoutMs: 45_000 })
    if (!linkRes.ok && req.projectName && SAFE_SLUG_RE.test(req.projectName)) {
      await runCli('vercel', ['project', 'add', req.projectName, '--non-interactive', ...scopeArgs], {
        cwd: projectDir, timeoutMs: 30_000,
      })
      const retryLink = await runCli('vercel', linkArgs, { cwd: projectDir, timeoutMs: 45_000 })
      if (!retryLink.ok) {
        return {
          ok: false, deployed: false, url: null, publiclyReachable: false, protectionBlocked: false,
          title: null, error: retryLink.stderr || retryLink.errorMessage || 'vercel link failed',
        }
      }
    } else if (!linkRes.ok) {
      return {
        ok: false, deployed: false, url: null, publiclyReachable: false, protectionBlocked: false,
        title: null, error: linkRes.stderr || linkRes.errorMessage || 'vercel link failed',
      }
    }
  }

  const deployRes = await runCli('vercel', [
    'deploy', '--prod', '--yes', '--non-interactive', ...scopeArgs,
  ], { cwd: projectDir, timeoutMs: 120_000 })

  if (!deployRes.ok) {
    return {
      ok: false, deployed: false, url: null, publiclyReachable: false, protectionBlocked: false,
      title: null, error: deployRes.stderr || deployRes.stdout || deployRes.errorMessage || 'vercel deploy failed',
    }
  }

  const url = extractDeploymentUrl(deployRes.stdout, deployRes.stderr)
  if (url === null) {
    return {
      ok: false, deployed: true, url: null, publiclyReachable: false, protectionBlocked: false,
      title: null, error: 'Deployment succeeded but no live URL was returned by Vercel CLI.',
    }
  }

  const verify = await verifyDeployedUrl(url)
  return {
    ok: verify.ok,
    deployed: true,
    url,
    publiclyReachable: verify.publiclyReachable,
    protectionBlocked: verify.protectionBlocked,
    title: verify.title,
    ...(verify.error === undefined ? {} : { error: verify.error }),
  }
}
