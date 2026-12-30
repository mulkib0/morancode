/**
 * Secret and sensitive-file scanner for the school bio atlas tutorial workspace.
 * Distinguishes public browser-safe config (`sb_publishable_...` / Supabase URL) from secret keys,
 * personal access tokens, private keys, and student personal files (`.env*`, spreadsheets, original photos).
 */
import { readFile } from 'node:fs/promises'
import { basename, join } from 'node:path'

/** One detected privacy or secret issue inside the tutorial project. */
export interface SecretFinding {
  readonly file: string
  readonly kind: 'sensitive-file' | 'secret-value'
  readonly reason: string
}

const SENSITIVE_NAME_PATTERNS: readonly { readonly re: RegExp; readonly reason: string }[] = [
  { re: /(?:^|[\\/])\.env(?:\.(?!example$)[^\\/]*)?$/iu, reason: '.env environment file' },
  { re: /\.(?:xlsx?|xlsm)$/iu, reason: 'spreadsheet file' },
  { re: /(?:^|[\\/])originals(?:[\\/]|$)/iu, reason: 'original photos folder' },
  { re: /(?:^|[\\/])\.vercel(?:[\\/]|$)/iu, reason: '.vercel local link directory' },
  { re: /(?:^|[\\/])\.supabase(?:[\\/]|$)/iu, reason: '.supabase local link directory' },
]

const BINARY_EXT_RE = /\.(?:webp|png|jpe?g|gif|ico|woff2?|ttf|otf|pdf|zip|mp3|mp4)$/iu

const SECRET_VALUE_PATTERNS: readonly { readonly re: RegExp; readonly reason: string }[] = [
  { re: /\bsb_secret_[A-Za-z0-9._-]+/u, reason: 'Supabase secret key (sb_secret_)' },
  { re: /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9_]{10,}/u, reason: 'GitHub token' },
  { re: /\bgithub_pat_[A-Za-z0-9_]{10,}/u, reason: 'GitHub fine-grained token' },
  { re: /\bsbp_[A-Za-z0-9_]{10,}/u, reason: 'Supabase personal access token' },
  { re: /\bsk-[A-Za-z0-9_-]{16,}/u, reason: 'API secret key (sk-)' },
  { re: /\bAIza[A-Za-z0-9_-]{20,}/u, reason: 'Google API key' },
  { re: /-----BEGIN [A-Z ]*PRIVATE KEY-----/u, reason: 'private key block' },
  {
    re: /\b(?:SUPABASE_SERVICE_ROLE_KEY|service_role_key|POSTGRES_PASSWORD|DB_PASSWORD|DATABASE_URL)\s*[:=]\s*['"`]?[^\s'"`#]{8,}/iu,
    reason: 'server-only credential assignment',
  },
]

const JWT_RE = /\beyJ[A-Za-z0-9_-]{10,}\.([A-Za-z0-9_-]{10,})\.[A-Za-z0-9_-]{10,}\b/gu

function isServiceRoleJwt(text: string): boolean {
  for (const match of text.matchAll(JWT_RE)) {
    const payload = match[1]
    if (payload === undefined) continue
    try {
      const json = Buffer.from(payload, 'base64url').toString('utf8')
      const parsed = JSON.parse(json) as { role?: unknown }
      if (parsed.role === 'service_role') return true
    } catch {
      // Malformed base64/JSON token segments are ignored; only valid service_role JWTs trigger a secret finding.
    }
  }
  return false
}

/**
 * Check whether a workspace-relative path is a sensitive file or directory that must not be staged or deployed.
 * @param relPath - path relative to the tutorial project directory.
 * @returns finding if sensitive, otherwise null.
 */
export function classifySensitivePath(relPath: string): SecretFinding | null {
  const normalized = relPath.replaceAll('\\', '/').replace(/^\.\//u, '')
  const base = basename(normalized)
  if (base === '.env.example') return null
  for (const entry of SENSITIVE_NAME_PATTERNS) {
    if (entry.re.test(normalized)) {
      return { file: normalized, kind: 'sensitive-file', reason: entry.reason }
    }
  }
  return null
}

/**
 * Scan a text file's contents for leaked secret keys, tokens, or `service_role` JWTs.
 * Public Supabase publishable keys (`sb_publishable_...`) and URLs are intentionally permitted.
 * @param text - UTF-8 source contents.
 * @param relPath - relative filename for diagnostics.
 * @returns detected secret findings.
 */
export function scanTextForSecrets(text: string, relPath: string): SecretFinding[] {
  const findings: SecretFinding[] = []
  for (const rule of SECRET_VALUE_PATTERNS) {
    if (rule.re.test(text)) {
      findings.push({ file: relPath, kind: 'secret-value', reason: rule.reason })
    }
  }
  if (isServiceRoleJwt(text)) {
    findings.push({ file: relPath, kind: 'secret-value', reason: 'Supabase service_role JWT' })
  }
  return findings
}

/**
 * Scan the given relative paths inside `projectDir` for sensitive filenames or leaked secrets.
 * @param projectDir - absolute path to the tutorial project root.
 * @param relPaths - relative file paths to inspect.
 * @returns all findings across the specified files.
 */
export async function scanProjectForSecrets(projectDir: string, relPaths: readonly string[]): Promise<SecretFinding[]> {
  const findings: SecretFinding[] = []
  for (const rel of relPaths) {
    const fileFinding = classifySensitivePath(rel)
    if (fileFinding !== null) findings.push(fileFinding)
    if (BINARY_EXT_RE.test(rel)) continue
    try {
      const text = await readFile(join(projectDir, rel), 'utf8')
      findings.push(...scanTextForSecrets(text, rel))
    } catch {
      // Unreadable or missing files are skipped here and reported by file-existence checks elsewhere.
    }
  }
  return findings
}
