/**
 * Non-interactive CLI runner and secret redaction helpers for Host tutorial operations.
 * Runs external tools (`git`, `gh`, `vercel`, `supabase`) directly without a shell and strips
 * model/platform secret environment variables before spawning child processes.
 */
import { execFile } from 'node:child_process'
import { homedir } from 'node:os'
import { delimiter, join } from 'node:path'

const DEFAULT_TIMEOUT_MS = 30_000
const DEFAULT_MAX_BUFFER = 4 * 1024 * 1024

const STRIPPED_ENV_NAME_RE = /(?:KEY|PASSWORD|SECRET|TOKEN|CREDENTIAL|^MORAN_|^DSH_)/iu

/** Result of one completed or failed CLI invocation. */
export interface CliResult {
  readonly ok: boolean
  readonly exitCode: number | null
  readonly stdout: string
  readonly stderr: string
  readonly timedOut: boolean
  readonly unavailable: boolean
  readonly errorMessage?: string
}

/** Options for {@link runCli}. */
export interface CliRunOptions {
  readonly cwd?: string
  readonly timeoutMs?: number
  readonly maxBufferBytes?: number
  readonly input?: string
  readonly extraEnv?: Readonly<Record<string, string>>
  readonly signal?: AbortSignal
  /** Set to `false` only when the caller must parse raw secret tokens from stdout in memory (stderr/errors stay redacted). */
  readonly redactStdout?: boolean
}

/**
 * Build a PATH string that still finds Homebrew / user-local CLIs inside packaged Electron apps.
 * @param basePath - existing PATH value.
 * @returns deduplicated PATH string.
 */
export function augmentedPath(basePath: string | undefined = process.env.PATH): string {
  const home = homedir()
  const candidates = [
    ...(basePath ? basePath.split(delimiter).filter(Boolean) : []),
    ...(home ? [join(home, '.local', 'bin'), join(home, '.npm-global', 'bin'), join(home, '.volta', 'bin')] : []),
    ...(process.platform === 'win32' ? [] : ['/opt/homebrew/bin', '/usr/local/bin', '/usr/bin', '/bin']),
  ]
  return [...new Set(candidates)].join(delimiter)
}

/**
 * Create a clean, non-interactive environment for external tool CLIs.
 * @param extraEnv - explicit safe overrides for the invocation.
 * @returns environment dictionary without model/app secrets.
 */
export function scrubbedCliEnv(extraEnv?: Readonly<Record<string, string>>): Record<string, string> {
  const env: Record<string, string> = {}
  for (const [key, value] of Object.entries(process.env)) {
    if (value === undefined || STRIPPED_ENV_NAME_RE.test(key)) continue
    env[key] = value
  }
  env.PATH = augmentedPath(process.env.PATH)
  env.CI = '1'
  env.NO_COLOR = '1'
  env.CLICOLOR = '0'
  env.GH_PROMPT_DISABLED = '1'
  env.GH_NO_UPDATE_NOTIFIER = '1'
  env.GH_PAGER = ''
  env.NO_UPDATE_NOTIFIER = '1'
  env.GIT_TERMINAL_PROMPT = '0'
  if (extraEnv !== undefined) {
    for (const [key, value] of Object.entries(extraEnv)) env[key] = value
  }
  return env
}

const SECRET_REPLACEMENTS: readonly RegExp[] = [
  /\bsb_secret_[A-Za-z0-9._-]+/gu,
  /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9_]+/gu,
  /\bgithub_pat_[A-Za-z0-9_]+/gu,
  /\bsbp_[A-Za-z0-9_]+/gu,
  /\bsk-[A-Za-z0-9_-]{16,}/gu,
  /\bAIza[A-Za-z0-9_-]{20,}/gu,
  /\bBearer\s+[a-z0-9._~+/-]+=*/giu,
]

/**
 * Mask secret tokens and API keys before returning diagnostics to the client UI or logs.
 * @param text - raw diagnostic text.
 * @param literals - exact runtime secrets to scrub in addition to known token prefixes.
 * @returns text with secret fragments replaced by `[REDACTED]`.
 */
export function redactSecrets(text: string, literals: readonly string[] = []): string {
  let out = text
  for (const secret of literals) {
    if (secret !== '') out = out.split(secret).join('[REDACTED]')
  }
  for (const pattern of SECRET_REPLACEMENTS) {
    out = out.replace(pattern, '[REDACTED]')
  }
  return out
}

/**
 * Execute an external CLI command with `shell: false` and non-interactive flags.
 * @param command - executable name or absolute path.
 * @param args - literal argument list.
 * @param options - working directory, timeout, input, and cancellation.
 * @returns captured exit status and redacted streams.
 */
export function runCli(
  command: string,
  args: readonly string[],
  options: CliRunOptions = {},
): Promise<CliResult> {
  return new Promise((resolve) => {
    const child = execFile(
      command,
      [...args],
      {
        cwd: options.cwd,
        env: scrubbedCliEnv(options.extraEnv),
        shell: false,
        timeout: options.timeoutMs ?? DEFAULT_TIMEOUT_MS,
        maxBuffer: options.maxBufferBytes ?? DEFAULT_MAX_BUFFER,
        signal: options.signal,
        encoding: 'utf8',
      },
      (error, stdout, stderr) => {
        const out = options.redactStdout === false ? stdout : redactSecrets(stdout)
        const err = redactSecrets(stderr)
        if (error === null) {
          resolve({ ok: true, exitCode: 0, stdout: out, stderr: err, timedOut: false, unavailable: false })
          return
        }
        const nodeErr = error as NodeJS.ErrnoException & { killed?: boolean; signal?: string; code?: string | number }
        const unavailable = nodeErr.code === 'ENOENT'
        const timedOut = nodeErr.killed === true && nodeErr.signal === 'SIGTERM' && !options.signal?.aborted
        const exitCode = typeof nodeErr.code === 'number' ? nodeErr.code : null
        resolve({
          ok: false,
          exitCode,
          stdout: out,
          stderr: err,
          timedOut,
          unavailable,
          errorMessage: redactSecrets(error.message),
        })
      },
    )
    if (options.input !== undefined && child.stdin !== null) {
      child.stdin.on('error', () => {
        // Ignore EPIPE when the child exits before consuming stdin.
      })
      child.stdin.write(options.input)
      child.stdin.end()
    } else if (child.stdin !== null) {
      child.stdin.on('error', () => {})
      child.stdin.end()
    }
  })
}
