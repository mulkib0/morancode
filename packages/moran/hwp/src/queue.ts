/**
 * Bounded concurrency queue, 64 MiB LRU render cache, and safe `rhwp` subprocess executor.
 * Passwords are passed strictly through `--password-stdin` and scrubbed from every output.
 * @module @morancode/hwp/queue
 */

import { spawn } from 'node:child_process'
import { HwpKitError, scrubSecrets } from './errors.ts'
import { HWP_LIMITS } from './types.ts'

/** Scheduling priority for queued `rhwp` executions. */
export type HwpJobPriority = 'foreground' | 'background'

/** Raw process result returned by {@link HwpExecutionQueue.execRhwp}. */
export interface RhwpExecResult {
  /** Exit status (`0`, `2`, `3`, `4` for valid JSON envelopes, or `1` when allowed). */
  readonly exitCode: number
  /** Sanitized stdout text. */
  readonly stdout: string
  /** Sanitized stderr text. */
  readonly stderr: string
  /** Parsed JSON object when stdout contained a single JSON envelope. */
  readonly json?: Readonly<Record<string, unknown>>
}

/** Options accepted when executing a `rhwp` command. */
export interface RhwpExecOptions {
  /** Working directory for subprocess execution. */
  readonly cwd?: string | undefined
  /** Scheduling priority (`foreground` runs ahead of `background`). */
  readonly priority?: HwpJobPriority | undefined
  /** Cancellation signal aborting queued or running work immediately. */
  readonly signal?: AbortSignal | undefined
  /** Timeout override in milliseconds (defaults to `HWP_LIMITS.timeoutMs`). */
  readonly timeoutMs?: number | undefined
  /** Optional document password piped strictly via `--password-stdin`. */
  readonly password?: string | undefined
  /** Allow non-zero exit codes whose stdout holds structured envelopes (default: `[0, 2, 3, 4]`). */
  readonly acceptedExitCodes?: readonly number[] | undefined
}

/** Configurable queue and cache resource bounds. */
export interface HwpQueueLimits {
  /** Maximum concurrent `rhwp` subprocesses. */
  readonly maxConcurrent: number
  /** Default subprocess timeout in milliseconds. */
  readonly timeoutMs: number
  /** Maximum retained LRU render cache bytes. */
  readonly maxCachedBytes: number
}

interface PendingTask {
  readonly priority: HwpJobPriority
  readonly signal?: AbortSignal
  readonly run: () => Promise<void>
  readonly cancel: (reason: Error) => void
  onAbort?: () => void
}

interface CacheEntry {
  readonly bytes: number
  readonly value: string
}

const DEFAULT_ACCEPTED_CODES: readonly number[] = [0, 2, 3, 4]

function tryParseJsonEnvelope(stdout: string): Readonly<Record<string, unknown>> | undefined {
  const trimmed = stdout.trim()
  if (!trimmed.startsWith('{')) return undefined
  try {
    const parsed: unknown = JSON.parse(trimmed)
    return typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)
      ? parsed as Readonly<Record<string, unknown>>
      : undefined
  } catch {
    // NDJSON or plain text stdout is returned verbatim without failing JSON parse.
    return undefined
  }
}

function classifyFailureMessage(stderr: string, stdout: string, exitCode: number): HwpKitError {
  const combined = `${stderr}\n${stdout}`
  if (/암호|password|encrypt/iu.test(combined)) {
    if (/틀렸|불일치|wrong|invalid|incorrect/iu.test(combined)) {
      return new HwpKitError('invalid-password', '문서 암호가 일치하지 않습니다.')
    }
    return new HwpKitError('password-required', '암호로 보호된 문서입니다. 암호를 입력해 주세요.')
  }
  if (/지원하지 않|unsupported|HML_SOURCE_REQUIRED/iu.test(combined)) {
    return new HwpKitError('unsupported-format', stderr || stdout || '지원하지 않는 형식 변환입니다.')
  }
  return new HwpKitError(
    'command-failed',
    stderr || stdout || `rhwp 실행 실패 (종료 코드 ${String(exitCode)})`,
    { exitCode },
  )
}

/**
 * Coordinates concurrent `rhwp` invocations and caches rendered SVG pages in memory.
 */
export class HwpExecutionQueue {
  private readonly limits: HwpQueueLimits
  private active = 0
  private readonly queue: PendingTask[] = []
  private readonly cache = new Map<string, CacheEntry>()
  private cachedBytes = 0
  private disposed = false

  /**
   * @param limits - optional overrides for concurrency, timeout, and LRU cache size.
   */
  constructor(limits: Partial<HwpQueueLimits> = {}) {
    this.limits = {
      maxConcurrent: limits.maxConcurrent ?? HWP_LIMITS.maxConcurrent,
      timeoutMs: limits.timeoutMs ?? HWP_LIMITS.timeoutMs,
      maxCachedBytes: limits.maxCachedBytes ?? HWP_LIMITS.maxRenderCacheBytes,
    }
  }

  /**
   * Current number of running subprocess slots (useful for diagnostics and tests).
   * @returns active slot count.
   */
  get activeCount(): number {
    return this.active
  }

  /**
   * Current retained byte size in the LRU SVG cache.
   * @returns cached byte total.
   */
  get cacheByteSize(): number {
    return this.cachedBytes
  }

  /**
   * Retrieve a cached SVG string and mark it most-recently used.
   * @param key - stable cache key incorporating generation, path, SHA-256, and page index.
   * @returns cached SVG markup or `undefined`.
   */
  getCachedSvg(key: string): string | undefined {
    const hit = this.cache.get(key)
    if (hit === undefined) return undefined
    this.cache.delete(key)
    this.cache.set(key, hit)
    return hit.value
  }

  /**
   * Store an SVG string in the bounded LRU cache.
   * @param key - stable cache key.
   * @param svg - rendered SVG markup.
   */
  setCachedSvg(key: string, svg: string): void {
    const bytes = Buffer.byteLength(svg, 'utf8')
    if (bytes > this.limits.maxCachedBytes) return
    const prev = this.cache.get(key)
    if (prev !== undefined) {
      this.cachedBytes -= prev.bytes
      this.cache.delete(key)
    }
    this.cache.set(key, { bytes, value: svg })
    this.cachedBytes += bytes
    while (this.cachedBytes > this.limits.maxCachedBytes && this.cache.size > 0) {
      const oldest = this.cache.entries().next().value
      if (oldest === undefined) break
      const [oldestKey, oldestEntry] = oldest
      this.cache.delete(oldestKey)
      this.cachedBytes -= oldestEntry.bytes
    }
  }

  /**
   * Remove all retained cached renders.
   */
  clearCache(): void {
    this.cache.clear()
    this.cachedBytes = 0
  }

  /**
   * Cancel queued tasks and stop admitting new work.
   */
  dispose(): void {
    this.disposed = true
    while (this.queue.length > 0) {
      const task = this.queue.shift()
      if (task !== undefined) {
        if (task.onAbort && task.signal) task.signal.removeEventListener('abort', task.onAbort)
        task.cancel(new HwpKitError('unavailable', '한글 문서 서비스가 종료되었습니다.'))
      }
    }
    this.clearCache()
  }

  /**
   * Schedule one async job under the bounded concurrency limit.
   * @param fn - job callback executed when a slot is acquired.
   * @param priority - scheduling band (`foreground` runs ahead of `background`).
   * @param signal - optional abort signal removing queued jobs or propagating cancellation.
   * @returns job result value.
   */
  enqueue<T>(fn: () => Promise<T>, priority: HwpJobPriority = 'foreground', signal?: AbortSignal): Promise<T> {
    if (this.disposed) {
      return Promise.reject(new HwpKitError('unavailable', '한글 문서 서비스가 종료되었습니다.'))
    }
    if (signal?.aborted) {
      return Promise.reject(signal.reason instanceof Error ? signal.reason : new Error('작업이 취소되었습니다.'))
    }
    return new Promise<T>((resolve, reject) => {
      const task: PendingTask = {
        priority,
        ...(signal === undefined ? {} : { signal }),
        run: async () => {
          try {
            const value = await fn()
            resolve(value)
          } catch (error) {
            reject(error instanceof Error ? error : new Error(String(error)))
          }
        },
        cancel: (reason) => { reject(reason) },
      }
      if (signal !== undefined) {
        const onAbort = (): void => {
          const idx = this.queue.indexOf(task)
          if (idx >= 0) {
            this.queue.splice(idx, 1)
            reject(signal.reason instanceof Error ? signal.reason : new Error('작업이 취소되었습니다.'))
          }
        }
        task.onAbort = onAbort
        signal.addEventListener('abort', onAbort, { once: true })
      }
      if (priority === 'foreground') {
        const firstBg = this.queue.findIndex(item => item.priority === 'background')
        if (firstBg === -1) this.queue.push(task)
        else this.queue.splice(firstBg, 0, task)
      } else {
        this.queue.push(task)
      }
      this.drain()
    })
  }

  private drain(): void {
    while (this.active < this.limits.maxConcurrent && this.queue.length > 0) {
      const next = this.queue.shift()
      if (next === undefined) break
      if (next.onAbort && next.signal) next.signal.removeEventListener('abort', next.onAbort)
      if (next.signal?.aborted) {
        next.cancel(next.signal.reason instanceof Error ? next.signal.reason : new Error('작업이 취소되었습니다.'))
        continue
      }
      this.active += 1
      void next.run().finally(() => {
        this.active -= 1
        this.drain()
      })
    }
  }

  /**
   * Run `rhwp` inside the concurrency queue with strict timeout, cancellation, secret masking,
   * and JSON envelope parsing for exit codes 0/2/3/4.
   * @param binaryPath - absolute path to the `rhwp` executable.
   * @param args - argument vector (must never include `--password`).
   * @param options - priority, cwd, timeout, signal, and optional stdin password.
   * @returns sanitized stdout/stderr, exit code, and optional parsed JSON envelope.
   */
  execRhwp(binaryPath: string, args: readonly string[], options: RhwpExecOptions = {}): Promise<RhwpExecResult> {
    if (args.includes('--password')) {
      return Promise.reject(new HwpKitError('command-failed', '보안상 --password 인자 사용이 금지됩니다. --password-stdin을 사용하세요.'))
    }
    const secrets = options.password !== undefined ? [options.password] : []
    const fullArgs = options.password !== undefined ? ['--password-stdin', ...args] : [...args]
    const accepted = new Set(options.acceptedExitCodes ?? DEFAULT_ACCEPTED_CODES)
    const timeoutMs = options.timeoutMs ?? this.limits.timeoutMs

    return this.enqueue(() => new Promise<RhwpExecResult>((resolve, reject) => {
      const child = spawn(binaryPath, fullArgs, {
        ...(options.cwd === undefined ? {} : { cwd: options.cwd }),
        stdio: [options.password !== undefined ? 'pipe' : 'ignore', 'pipe', 'pipe'],
        windowsHide: true,
      })

      if (options.password !== undefined && child.stdin !== null) {
        child.stdin.on('error', () => {
          // Process may close stdin early on parse error; exit code handler reports it.
        })
        child.stdin.end(`${options.password}\n`, 'utf8')
      }

      const stdoutChunks: Buffer[] = []
      const stderrChunks: Buffer[] = []
      let stdoutBytes = 0
      let stderrBytes = 0
      const maxBuffered = 32 * 1024 * 1024
      let settled = false
      let killedReason: 'timeout' | 'abort' | 'overflow' | undefined

      const terminate = (reason: 'timeout' | 'abort' | 'overflow'): void => {
        if (killedReason !== undefined) return
        killedReason = reason
        child.kill('SIGTERM')
        const killTimer = setTimeout(() => {
          if (!settled) child.kill('SIGKILL')
        }, 1_500)
        killTimer.unref()
      }

      const timer = setTimeout(() => { terminate('timeout') }, timeoutMs)
      timer.unref()

      const onAbort = (): void => { terminate('abort') }
      options.signal?.addEventListener('abort', onAbort, { once: true })

      child.stdout?.on('data', (chunk: Buffer) => {
        stdoutBytes += chunk.byteLength
        if (stdoutBytes > maxBuffered) {
          terminate('overflow')
          return
        }
        stdoutChunks.push(chunk)
      })
      child.stderr?.on('data', (chunk: Buffer) => {
        stderrBytes += chunk.byteLength
        if (stderrBytes > maxBuffered) {
          terminate('overflow')
          return
        }
        stderrChunks.push(chunk)
      })

      child.on('error', (error) => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        options.signal?.removeEventListener('abort', onAbort)
        reject(new HwpKitError('unavailable', scrubSecrets(error.message, secrets), undefined, { cause: error }))
      })

      child.on('close', (code) => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        options.signal?.removeEventListener('abort', onAbort)

        if (killedReason === 'timeout') {
          reject(new HwpKitError('timeout', `처리 시간이 ${String(Math.ceil(timeoutMs / 1000))}초를 초과해 작업을 중단했습니다. 원본 파일은 변경되지 않았습니다.`))
          return
        }
        if (killedReason === 'abort') {
          const reason: unknown = options.signal?.reason
          reject(reason instanceof Error ? reason : new Error('작업이 취소되었습니다.'))
          return
        }
        if (killedReason === 'overflow') {
          reject(new HwpKitError('output-too-large', '출력 크기가 허용 한도를 초과했습니다. 일부 쪽만 선택해 다시 시도하세요.'))
          return
        }

        const exitCode = code ?? 1
        const stdout = scrubSecrets(Buffer.concat(stdoutChunks).toString('utf8'), secrets)
        const stderr = scrubSecrets(Buffer.concat(stderrChunks).toString('utf8'), secrets)
        const json = tryParseJsonEnvelope(stdout)

        if (accepted.has(exitCode) || (json !== undefined && (exitCode === 2 || exitCode === 3 || exitCode === 4))) {
          resolve({ exitCode, stdout, stderr, ...(json === undefined ? {} : { json }) })
          return
        }
        reject(classifyFailureMessage(stderr, stdout, exitCode))
      })
    }), options.priority ?? 'foreground', options.signal)
  }
}
