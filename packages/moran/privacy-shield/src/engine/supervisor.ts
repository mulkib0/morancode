/**
 * Single warm sidecar daemon supervisor for `moran-privacy-engine`.
 * Owns child process lifecycle, `moran-privacy/1` NDJSON JSON-RPC framing,
 * `generation + requestId` stale-response isolation, `$/cancelRequest` forwarding,
 * bounded backoff restarts (0.5s -> 2s -> 8s, max 3), and strict fail-closed handling.
 * @module @morancode/privacy-shield/engine/supervisor
 */

import { spawn, type ChildProcess } from 'node:child_process'
import { StringDecoder } from 'node:string_decoder'
import { PrivacyShieldError, mapRpcErrorCode } from '../errors.ts'
import type {
  PrivacyEngineHealthResult,
  PrivacyEngineHelloResult,
  PrivacyEngineLoadResult,
  PrivacyEngineLock,
  PrivacyEngineState,
  PrivacyEngineStatus,
  PrivacyInspectParams,
  PrivacyInspectResponse,
  PrivacyRequestPriority,
  PrivacyRestoreResult,
  PrivacyScanParams,
  PrivacyScanResponse,
} from '../types.ts'
import {
  loadEngineLock,
  resolveEngineBinary,
  verifyResolvedEngineBinary,
  type ResolveEngineBinaryOptions,
  type ResolvedEngineBinary,
} from './binary.ts'
import {
  MAX_NDJSON_LINE_BYTES,
  PRIVACY_PROTOCOL_VERSION,
  decodeRpcLine,
  encodeRpcLine,
} from './protocol.ts'
import { EnginePriorityQueue } from './queue.ts'

interface PendingRpc {
  readonly id: number
  readonly generation: number
  readonly method: string
  readonly resolve: (result: unknown) => void
  readonly reject: (error: PrivacyShieldError) => void
  readonly timer: ReturnType<typeof setTimeout>
  cancelGraceTimer?: ReturnType<typeof setTimeout>
}

interface RunningProcess {
  readonly child: ChildProcess
  readonly generation: number
  readonly binary: ResolvedEngineBinary
  hello: PrivacyEngineHelloResult
  modelLoaded: boolean
  modelDir: string | undefined
  modelName: string | undefined
  modelVersion: string | undefined
  activeScopes: number
  readonly decoder: StringDecoder
  buffer: string
  bufferBytes: number
  closing: boolean
}

/** Configuration options for {@link EngineSupervisor}. */
export interface EngineSupervisorOptions {
  /** Dynamic binary resolution options provider. */
  readonly resolveBinaryOptions?: () => ResolveEngineBinaryOptions
  /** Optional custom lock file override (tests). */
  readonly engineLock?: PrivacyEngineLock
  /** Maximum queue depth (default 8). */
  readonly maxQueueDepth?: number
  /** Default RPC timeout in ms (default 40s). */
  readonly defaultTimeoutMs?: number
  /** Draft preview RPC timeout in ms (default 2s). */
  readonly draftTimeoutMs?: number
  /** Startup handshake timeout in ms (default 10s). */
  readonly startTimeoutMs?: number
  /** Grace period in ms after `$/cancelRequest` before killing stuck sidecar (default 1.5s). */
  readonly cancelGraceMs?: number
  /** Backoff delays in ms between consecutive crash restarts (default `[500, 2000, 8000]`). */
  readonly restartBackoffMs?: readonly number[]
  /** Sidecar `--idle-unload-secs` argument (default 300 = 5m). */
  readonly idleUnloadSecs?: number
  /** Sidecar `--idle-exit-secs` argument (default 900 = 15m). */
  readonly idleExitSecs?: number
  /** Skip spec SHA-256 enforcement when explicitly testing mock engines. */
  readonly allowAnySpecHash?: boolean
}

const DEFAULT_BACKOFF_MS: readonly number[] = [500, 2000, 8000]

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  if (ms <= 0) return Promise.resolve()
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new PrivacyShieldError('ENGINE_CANCELLED', '재기동 대기가 취소되었습니다.'))
      return
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort)
      resolve()
    }, ms)
    const onAbort = (): void => {
      clearTimeout(timer)
      reject(new PrivacyShieldError('ENGINE_CANCELLED', '재기동 대기가 취소되었습니다.'))
    }
    signal?.addEventListener('abort', onAbort, { once: true })
  })
}

/**
 * Supervises one warm `moran-privacy-engine` process per Host instance.
 */
export class EngineSupervisor {
  private readonly resolveBinaryOptions: () => ResolveEngineBinaryOptions
  private readonly engineLock: PrivacyEngineLock
  private readonly queue: EnginePriorityQueue
  private readonly defaultTimeoutMs: number
  private readonly draftTimeoutMs: number
  private readonly startTimeoutMs: number
  private readonly cancelGraceMs: number
  private readonly restartBackoffMs: readonly number[]
  private readonly idleUnloadSecs: number
  private readonly idleExitSecs: number
  private readonly allowAnySpecHash: boolean
  private readonly listeners = new Set<() => void>()

  private proc: RunningProcess | undefined
  private starting: Promise<RunningProcess> | undefined
  private startAbort: AbortController | undefined
  private readonly pending = new Map<number, PendingRpc>()
  private generation = 0
  private nextRpcId = 1
  private restartCount = 0
  private state: PrivacyEngineState = 'stopped'
  private lastError: string | undefined
  private disposed = false

  /**
   * @param options - supervisor runtime and timeout configuration.
   */
  constructor(options: EngineSupervisorOptions = {}) {
    this.resolveBinaryOptions = options.resolveBinaryOptions ?? (() => ({}))
    this.engineLock = options.engineLock ?? loadEngineLock()
    this.queue = new EnginePriorityQueue(options.maxQueueDepth ?? 8)
    this.defaultTimeoutMs = options.defaultTimeoutMs ?? 40_000
    this.draftTimeoutMs = options.draftTimeoutMs ?? 2_000
    this.startTimeoutMs = options.startTimeoutMs ?? 10_000
    this.cancelGraceMs = options.cancelGraceMs ?? 1_500
    this.restartBackoffMs = options.restartBackoffMs ?? DEFAULT_BACKOFF_MS
    this.idleUnloadSecs = options.idleUnloadSecs ?? 300
    this.idleExitSecs = options.idleExitSecs ?? 900
    this.allowAnySpecHash = options.allowAnySpecHash === true
  }

  /**
   * Subscribe to engine status changes.
   * @param listener - invalidation callback.
   * @returns unsubscribe disposer.
   */
  subscribe(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }

  private notify(): void {
    for (const listener of this.listeners) listener()
  }

  /** Current monotonic process generation counter (used by review and stream-gate stamps). */
  get currentGeneration(): number {
    return this.generation
  }

  /**
   * Probe binary availability and return the current immutable {@link PrivacyEngineStatus}.
   * Does not spawn the sidecar.
   * @returns current engine status snapshot.
   */
  snapshot(): PrivacyEngineStatus {
    const resolved = this.proc?.binary ?? resolveEngineBinary({
      ...this.resolveBinaryOptions(),
      engineLock: this.engineLock,
    })
    const effectiveState: PrivacyEngineState = !resolved.available && this.proc === undefined
      ? 'unavailable'
      : this.state
    return {
      state: effectiveState,
      available: resolved.available,
      source: resolved.source,
      ...(resolved.binaryPath === undefined ? {} : { binaryPath: resolved.binaryPath }),
      ...(resolved.ortPath === undefined ? {} : { ortPath: resolved.ortPath }),
      ...(this.proc?.hello === undefined ? {} : {
        engineVersion: this.proc.hello.engine_version,
        protocolVersion: this.proc.hello.protocol_version,
        specVersion: this.proc.hello.spec_version,
        specBundleSha256: this.proc.hello.spec_bundle_sha256,
        unicodeVersion: this.proc.hello.unicode_version,
      }),
      modelLoaded: this.proc?.modelLoaded === true,
      ...(this.proc?.modelName === undefined ? {} : { modelName: this.proc.modelName }),
      ...(this.proc?.modelVersion === undefined ? {} : { modelVersion: this.proc.modelVersion }),
      activeScopes: this.proc?.activeScopes ?? 0,
      queueDepth: this.queue.depth(),
      restartCount: this.restartCount,
      ...(this.lastError === undefined ? {} : { lastError: this.lastError }),
    }
  }

  /**
   * Ensure the warm sidecar is running and handshaked (`engine.hello`).
   * @param signal - optional cancellation signal.
   * @returns handshake {@link PrivacyEngineHelloResult}.
   */
  async ensureStarted(signal?: AbortSignal): Promise<PrivacyEngineHelloResult> {
    const proc = await this.getOrStart(signal)
    return proc.hello
  }

  /**
   * Load a verified Kestrel model directory into the sidecar's ONNX Runtime session.
   * @param modelDir - verified local model directory.
   * @param options - optional threads, modelName, and cancellation signal.
   * @returns model load metadata.
   */
  async loadModel(
    modelDir: string,
    options?: { readonly modelName?: string; readonly threads?: number; readonly signal?: AbortSignal },
  ): Promise<PrivacyEngineLoadResult> {
    return await this.queue.enqueue('gate', async (sig) => {
      const proc = await this.getOrStart(sig)
      if (proc.modelLoaded && proc.modelDir === modelDir && proc.modelName !== undefined && proc.modelVersion !== undefined) {
        const cachedName = proc.modelName
        const cachedVersion = proc.modelVersion
        const health = await this.sendRpc<PrivacyEngineHealthResult>(proc, 'engine.health', {}, this.startTimeoutMs, sig)
        proc.modelLoaded = health.model_loaded
        proc.modelName = health.model_name ?? undefined
        proc.modelVersion = health.model_version ?? undefined
        proc.activeScopes = health.active_scopes
        if (health.model_loaded) {
          proc.modelName = health.model_name ?? cachedName
          proc.modelVersion = health.model_version ?? cachedVersion
          return {
            model_name: proc.modelName,
            model_version: proc.modelVersion,
            pad_token_id: 49999,
            window_chars: 400,
            window_overlap: 100,
            batch_size: 8,
          }
        }
        proc.modelDir = undefined
        this.notify()
      }
      const res = await this.sendRpc<PrivacyEngineLoadResult>(proc, 'engine.load', {
        model_dir: modelDir,
        ...(options?.modelName === undefined ? {} : { model_name: options.modelName }),
        ...(proc.binary.ortPath === undefined ? {} : { ort_dylib_path: proc.binary.ortPath }),
        threads: options?.threads ?? 2,
      }, this.defaultTimeoutMs, sig)
      proc.modelLoaded = true
      proc.modelDir = modelDir
      proc.modelName = res.model_name
      proc.modelVersion = res.model_version
      this.restartCount = 0
      this.lastError = undefined
      this.notify()
      return res
    }, options?.signal)
  }

  /**
   * Unload the ONNX Runtime session to reclaim memory while keeping the daemon alive.
   * @param signal - optional cancellation signal.
   * @returns `true` if a model was unloaded.
   */
  async unloadModel(signal?: AbortSignal): Promise<boolean> {
    if (this.proc === undefined) return false
    return await this.queue.enqueue('gate', async (sig) => {
      const active = this.proc
      if (active === undefined) return false
      const res = await this.sendRpc<{ unloaded: boolean }>(active, 'engine.unload', {}, this.startTimeoutMs, sig)
      active.modelLoaded = false
      active.modelDir = undefined
      active.modelName = undefined
      active.modelVersion = undefined
      this.notify()
      return res.unloaded
    }, signal)
  }

  /**
   * Query live engine health from the running sidecar.
   * @param signal - optional cancellation signal.
   * @returns live {@link PrivacyEngineHealthResult}.
   */
  async health(signal?: AbortSignal): Promise<PrivacyEngineHealthResult> {
    return await this.queue.enqueue('gate', async (sig) => {
      const proc = await this.getOrStart(sig)
      const res = await this.sendRpc<PrivacyEngineHealthResult>(proc, 'engine.health', {}, this.startTimeoutMs, sig)
      proc.modelLoaded = res.model_loaded
      proc.modelName = res.model_name ?? undefined
      proc.modelVersion = res.model_version ?? undefined
      proc.activeScopes = res.active_scopes
      this.notify()
      return res
    }, signal)
  }

  /**
   * Run `privacy.inspect` through the prioritized fail-closed queue.
   * @param params - inspection parameters.
   * @param options - priority class, timeout override, and cancellation signal.
   * @returns sanitized inspection response.
   */
  async inspect(
    params: PrivacyInspectParams,
    options?: {
      readonly priority?: PrivacyRequestPriority
      readonly timeoutMs?: number
      readonly signal?: AbortSignal
    },
  ): Promise<PrivacyInspectResponse> {
    const priority = options?.priority ?? 'gate'
    const timeoutMs = options?.timeoutMs ?? (priority === 'draft' ? this.draftTimeoutMs : this.defaultTimeoutMs)
    return await this.queue.enqueue(priority, async (sig) => {
      const proc = await this.getOrStart(sig)
      try {
        const res = await this.sendRpc<PrivacyInspectResponse>(proc, 'privacy.inspect', params, timeoutMs, sig)
        this.restartCount = 0
        return res
      } catch (error) {
        if (error instanceof PrivacyShieldError && error.code === 'MODEL_NOT_LOADED') {
          proc.modelLoaded = false
          proc.modelDir = undefined
          this.notify()
        }
        throw error
      }
    }, options?.signal)
  }

  /**
   * Run detection-only `privacy.scan` (e.g., for draft preview highlights).
   * @param params - scan parameters.
   * @param options - priority class, timeout override, and cancellation signal.
   * @returns scan findings and summary.
   */
  async scan(
    params: PrivacyScanParams,
    options?: {
      readonly priority?: PrivacyRequestPriority
      readonly timeoutMs?: number
      readonly signal?: AbortSignal
    },
  ): Promise<PrivacyScanResponse> {
    const priority = options?.priority ?? 'draft'
    const timeoutMs = options?.timeoutMs ?? (priority === 'draft' ? this.draftTimeoutMs : this.defaultTimeoutMs)
    return await this.queue.enqueue(priority, async (sig) => {
      const proc = await this.getOrStart(sig)
      try {
        const res = await this.sendRpc<PrivacyScanResponse>(proc, 'privacy.scan', params, timeoutMs, sig)
        this.restartCount = 0
        return res
      } catch (error) {
        if (error instanceof PrivacyShieldError && error.code === 'MODEL_NOT_LOADED') {
          proc.modelLoaded = false
          proc.modelDir = undefined
          this.notify()
        }
        throw error
      }
    }, options?.signal)
  }

  /**
   * Open an in-memory session Vault scope inside the sidecar.
   * @param scopeId - session scope identifier.
   * @param ttlSecs - optional TTL in seconds.
   * @param signal - optional cancellation signal.
   */
  async openScope(scopeId: string, ttlSecs?: number, signal?: AbortSignal): Promise<void> {
    await this.queue.enqueue('gate', async (sig) => {
      const proc = await this.getOrStart(sig)
      await this.sendRpc(proc, 'scope.open', {
        scope_id: scopeId,
        ...(ttlSecs === undefined ? {} : { ttl_secs: ttlSecs }),
      }, this.startTimeoutMs, sig)
    }, signal)
  }

  /**
   * Close and purge an in-memory session Vault scope.
   * @param scopeId - session scope identifier.
   * @param signal - optional cancellation signal.
   */
  async closeScope(scopeId: string, signal?: AbortSignal): Promise<void> {
    if (this.proc === undefined) return
    await this.queue.enqueue('gate', async (sig) => {
      if (this.proc === undefined) return
      await this.sendRpc(this.proc, 'scope.close', { scope_id: scopeId }, this.startTimeoutMs, sig)
    }, signal)
  }

  /**
   * Restore display-only alias tokens for an open Vault scope.
   * @param scopeId - session scope identifier.
   * @param text - display text containing alias tokens.
   * @param signal - optional cancellation signal.
   * @returns restored text and replacement count.
   */
  async restore(scopeId: string, text: string, signal?: AbortSignal): Promise<PrivacyRestoreResult> {
    return await this.queue.enqueue('gate', async (sig) => {
      const proc = await this.getOrStart(sig)
      return await this.sendRpc<PrivacyRestoreResult>(proc, 'privacy.restore', {
        scope_id: scopeId,
        text,
      }, this.startTimeoutMs, sig)
    }, signal)
  }

  /**
   * Gracefully shut down the active sidecar process and reset restart counters.
   */
  async shutdown(): Promise<void> {
    this.startAbort?.abort()
    const inFlight = this.starting
    if (inFlight !== undefined) {
      await inFlight.catch(() => {})
    }
    const proc = this.proc
    if (proc === undefined) {
      this.state = 'stopped'
      this.notify()
      return
    }
    proc.closing = true
    try {
      await this.sendRpc(proc, 'engine.shutdown', {}, 2_000)
    } catch {
      // Fall back to SIGKILL if graceful shutdown does not finish in time.
    }
    this.killProcess(proc, new PrivacyShieldError('ENGINE_CANCELLED', '엔진을 종료했습니다.'))
    this.restartCount = 0
    this.state = 'stopped'
    this.notify()
  }

  /**
   * Reset failure counters and restart cleanly after settings or model changes.
   */
  async reset(): Promise<void> {
    this.restartCount = 0
    this.lastError = undefined
    await this.shutdown()
  }

  /**
   * Permanently dispose the supervisor, cancelling queued work and terminating any child process.
   */
  async dispose(): Promise<void> {
    this.disposed = true
    this.startAbort?.abort()
    this.queue.cancelAll(new PrivacyShieldError('ENGINE_CANCELLED', '개인정보 보호 서비스가 종료되었습니다.'))
    await this.shutdown()
  }

  private async getOrStart(signal?: AbortSignal): Promise<RunningProcess> {
    if (this.disposed) {
      throw new PrivacyShieldError('ENGINE_UNAVAILABLE', '개인정보 보호 서비스가 종료되었습니다.')
    }
    if (this.proc !== undefined && !this.proc.closing && this.proc.child.exitCode === null) {
      return this.proc
    }
    if (this.starting !== undefined) {
      return await this.starting
    }

    const startController = new AbortController()
    this.startAbort = startController
    const effectiveSignal = signal === undefined
      ? startController.signal
      : AbortSignal.any([startController.signal, signal])
    const startPromise = this.startWithBackoff(effectiveSignal).finally(() => {
      if (this.starting === startPromise) {
        this.starting = undefined
        this.startAbort = undefined
      }
    })
    this.starting = startPromise
    return await startPromise
  }

  private isStartCancelled(signal?: AbortSignal): boolean {
    return this.disposed || signal?.aborted === true
  }

  private async startWithBackoff(signal?: AbortSignal): Promise<RunningProcess> {
    if (this.restartCount > this.restartBackoffMs.length) {
      this.state = 'failed'
      this.notify()
      throw new PrivacyShieldError(
        'ENGINE_CRASHED',
        '엔진이 반복적으로 비정상 종료되어 차단되었습니다. 설정에서 진단을 실행해 주세요.',
      )
    }
    if (this.restartCount > 0) {
      const delay = this.restartBackoffMs[this.restartCount - 1] ?? 0
      this.state = 'restarting'
      this.notify()
      await sleep(delay, signal)
    }

    this.state = 'starting'
    this.notify()
    try {
      const proc = await this.spawnAndHandshake(signal)
      if (this.isStartCancelled(signal)) {
        this.killProcess(proc, new PrivacyShieldError('ENGINE_CANCELLED', '사이드카 시작이 취소되었습니다.'))
        throw new PrivacyShieldError('ENGINE_CANCELLED', '사이드카 시작이 취소되었습니다.')
      }
      this.proc = proc
      this.state = 'ready'
      this.lastError = undefined
      this.notify()
      return proc
    } catch (error) {
      const shieldErr = error instanceof PrivacyShieldError
        ? error
        : new PrivacyShieldError('ENGINE_CRASHED', error instanceof Error ? error.message : String(error), { cause: error })
      if (this.disposed) {
        this.state = 'stopped'
      } else {
        this.lastError = shieldErr.message
        this.state = shieldErr.code === 'ENGINE_UNAVAILABLE' ? 'unavailable' : 'failed'
      }
      this.notify()
      throw shieldErr
    }
  }

  private async spawnAndHandshake(signal?: AbortSignal): Promise<RunningProcess> {
    const resolved = resolveEngineBinary({
      ...this.resolveBinaryOptions(),
      engineLock: this.engineLock,
    })
    const strictPins = resolved.source === 'bundled' && process.versions.electron !== undefined
      && resolved.binaryPath?.includes('app.asar.unpacked') === true
    await verifyResolvedEngineBinary(resolved, signal, { strictPins })
    if (this.isStartCancelled(signal)) {
      throw new PrivacyShieldError('ENGINE_CANCELLED', '사이드카 시작이 취소되었습니다.')
    }
    const binaryPath = resolved.binaryPath
    if (binaryPath === undefined) {
      throw new PrivacyShieldError('ENGINE_UNAVAILABLE', 'moran-privacy-engine 바이너리를 찾을 수 없습니다.')
    }

    const generation = ++this.generation
    const child = spawn(binaryPath, [
      '--idle-unload-secs',
      String(this.idleUnloadSecs),
      '--idle-exit-secs',
      String(this.idleExitSecs),
    ], {
      shell: false,
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
      env: {
        ...process.env,
        ORT_DISABLE_TELEMETRY: '1',
        ...(resolved.ortPath === undefined ? {} : { ORT_DYLIB_PATH: resolved.ortPath }),
      },
    })

    const placeholderHello: PrivacyEngineHelloResult = {
      protocol_version: '',
      engine_version: '',
      spec_version: '',
      spec_bundle_sha256: '',
      unicode_version: '',
      offset_unit: 'utf16',
      profiles: [],
    }
    const running: RunningProcess = {
      child,
      generation,
      binary: resolved,
      hello: placeholderHello,
      modelLoaded: false,
      modelDir: undefined,
      modelName: undefined,
      modelVersion: undefined,
      activeScopes: 0,
      decoder: new StringDecoder('utf8'),
      buffer: '',
      bufferBytes: 0,
      closing: false,
    }
    if (this.isStartCancelled(signal)) {
      this.killProcess(running, new PrivacyShieldError('ENGINE_CANCELLED', '사이드카 시작이 취소되었습니다.'))
      throw new PrivacyShieldError('ENGINE_CANCELLED', '사이드카 시작이 취소되었습니다.')
    }

    child.stdin.on('error', () => {
      // Ignore async EPIPE errors when the sidecar exits before queued pipe writes flush.
    })
    child.stdout.on('data', (chunk: Buffer) => {
      this.handleStdoutChunk(running, chunk)
    })
    child.stderr.on('data', () => {
      // Drain stderr without retaining or logging potentially sensitive diagnostics.
    })
    child.on('error', (error: Error) => {
      this.handleProcessExit(running, new PrivacyShieldError('ENGINE_CRASHED', `사이드카 실행 오류: ${error.message}`, { cause: error }))
    })
    child.on('exit', (code: number | null, sig: NodeJS.Signals | null) => {
      const reason = running.closing
        ? new PrivacyShieldError('ENGINE_CANCELLED', '사이드카가 종료되었습니다.')
        : new PrivacyShieldError('ENGINE_CRASHED', `사이드카가 예기치 않게 종료되었습니다(code=${String(code)}, signal=${String(sig)}).`)
      this.handleProcessExit(running, reason)
    })

    try {
      const hello = await this.sendRpc<PrivacyEngineHelloResult>(
        running,
        'engine.hello',
        { offset_unit: 'utf16' },
        this.startTimeoutMs,
        signal,
      )
      if (hello.protocol_version !== PRIVACY_PROTOCOL_VERSION) {
        throw new PrivacyShieldError(
          'ENGINE_SPEC_MISMATCH',
          `지원하지 않는 사이드카 프로토콜 버전: ${hello.protocol_version}`,
        )
      }
      if (!this.allowAnySpecHash && hello.spec_bundle_sha256 !== this.engineLock.spec_bundle_sha256) {
        throw new PrivacyShieldError(
          'ENGINE_SPEC_MISMATCH',
          '사이드카 스펙 해시가 앱의 engine-lock.json과 일치하지 않습니다.',
        )
      }
      if (this.isStartCancelled(signal)) {
        throw new PrivacyShieldError('ENGINE_CANCELLED', '사이드카 시작이 취소되었습니다.')
      }
      running.hello = hello
      return running
    } catch (error) {
      this.killProcess(
        running,
        error instanceof PrivacyShieldError
          ? error
          : new PrivacyShieldError('ENGINE_CRASHED', '사이드카 초기화 핸드셰이크에 실패했습니다.', { cause: error }),
      )
      throw error
    }
  }

  private handleStdoutChunk(proc: RunningProcess, chunk: Buffer): void {
    // Discard late output from stale process generations.
    if (proc.generation !== this.generation) return
    proc.bufferBytes += chunk.byteLength
    if (proc.bufferBytes > MAX_NDJSON_LINE_BYTES) {
      this.killProcess(proc, new PrivacyShieldError('PAYLOAD_TOO_LARGE', '사이드카 응답 줄이 8 MiB 한도를 초과했습니다.'))
      return
    }
    proc.buffer += proc.decoder.write(chunk)
    let nl = proc.buffer.indexOf('\n')
    while (nl !== -1) {
      const line = proc.buffer.slice(0, nl).trim()
      proc.buffer = proc.buffer.slice(nl + 1)
      proc.bufferBytes = Buffer.byteLength(proc.buffer, 'utf8')
      if (line !== '') {
        this.dispatchResponseLine(proc.generation, line)
      }
      nl = proc.buffer.indexOf('\n')
    }
  }

  private dispatchResponseLine(generation: number, line: string): void {
    if (generation !== this.generation) return
    let frame
    try {
      frame = decodeRpcLine(line)
    } catch (error) {
      // Malformed frame terminates the current generation fail-closed.
      if (this.proc?.generation === generation) {
        this.killProcess(
          this.proc,
          error instanceof PrivacyShieldError
            ? error
            : new PrivacyShieldError('ENGINE_PROTOCOL_ERROR', '사이드카 프로토콜 오류가 발생했습니다.'),
        )
      }
      return
    }
    if (typeof frame.id !== 'number') return
    const pending = this.pending.get(frame.id)
    if (pending === undefined || pending.generation !== generation) return
    this.pending.delete(frame.id)
    clearTimeout(pending.timer)
    if (pending.cancelGraceTimer !== undefined) clearTimeout(pending.cancelGraceTimer)

    if (frame.error !== undefined) {
      pending.reject(new PrivacyShieldError(mapRpcErrorCode(frame.error.code), frame.error.message, {
        details: { rpcCode: frame.error.code, method: pending.method },
      }))
      return
    }
    pending.resolve(frame.result)
  }

  private handleProcessExit(proc: RunningProcess, reason: PrivacyShieldError): void {
    const wasCurrent = this.proc?.generation === proc.generation
    if (wasCurrent) {
      this.proc = undefined
    }
    for (const [id, item] of this.pending.entries()) {
      if (item.generation === proc.generation) {
        this.pending.delete(id)
        clearTimeout(item.timer)
        if (item.cancelGraceTimer !== undefined) clearTimeout(item.cancelGraceTimer)
        item.reject(reason)
      }
    }
    if (!proc.closing && !this.disposed && proc.generation === this.generation) {
      this.restartCount += 1
      this.lastError = reason.message
      this.state = this.restartCount > this.restartBackoffMs.length ? 'failed' : 'stopped'
      this.notify()
    }
  }

  private killProcess(proc: RunningProcess, reason: PrivacyShieldError): void {
    proc.closing = true
    try {
      proc.child.kill('SIGKILL')
    } catch {
      // Ignore kill errors when process already exited.
    }
    this.handleProcessExit(proc, reason)
  }

  private sendRpc<T>(
    proc: RunningProcess,
    method: string,
    params: unknown,
    timeoutMs: number,
    signal?: AbortSignal,
  ): Promise<T> {
    if (signal?.aborted) {
      return Promise.reject(new PrivacyShieldError('ENGINE_CANCELLED', '요청이 취소되었습니다.'))
    }
    const stdin = proc.child.stdin
    if (stdin === null || stdin.destroyed || proc.child.exitCode !== null) {
      return Promise.reject(new PrivacyShieldError('ENGINE_CRASHED', '사이드카 프로세스에 연결할 수 없습니다.'))
    }

    const id = this.nextRpcId++
    const payload = encodeRpcLine({ jsonrpc: '2.0', id, method, params })

    return new Promise<T>((resolve, reject) => {
      const cleanup = (): void => {
        signal?.removeEventListener('abort', onAbort)
      }

      const timer = setTimeout(() => {
        const entry = this.pending.get(id)
        if (entry === undefined) return
        this.sendCancelNotification(proc, id)
        this.pending.delete(id)
        cleanup()
        if (entry.cancelGraceTimer !== undefined) clearTimeout(entry.cancelGraceTimer)
        const err = new PrivacyShieldError('ENGINE_TIMEOUT', `사이드카 요청(${method}) 시간이 초과되었습니다.`)
        // Restart stuck daemon on timeout so subsequent requests do not wedge behind it.
        this.killProcess(proc, err)
        reject(err)
      }, timeoutMs)

      const entry: PendingRpc = {
        id,
        generation: proc.generation,
        method,
        resolve: (value) => {
          cleanup()
          resolve(value as T)
        },
        reject: (err) => {
          cleanup()
          reject(err)
        },
        timer,
      }

      const onAbort = (): void => {
        if (!this.pending.has(id)) return
        this.sendCancelNotification(proc, id)
        entry.cancelGraceTimer = setTimeout(() => {
          if (!this.pending.has(id)) return
          this.killProcess(proc, new PrivacyShieldError('ENGINE_CANCELLED', '취소 유예 시간을 초과해 사이드카를 재시작했습니다.'))
        }, this.cancelGraceMs)
      }
      signal?.addEventListener('abort', onAbort, { once: true })

      this.pending.set(id, entry)
      stdin.write(payload, 'utf8', (writeError) => {
        if (writeError !== null && writeError !== undefined) {
          const current = this.pending.get(id)
          if (current !== undefined) {
            this.pending.delete(id)
            clearTimeout(current.timer)
            if (current.cancelGraceTimer !== undefined) clearTimeout(current.cancelGraceTimer)
            cleanup()
            reject(new PrivacyShieldError('ENGINE_CRASHED', `사이드카 입력 파이프 쓰기 실패: ${writeError.message}`, { cause: writeError }))
          }
        }
      })
    })
  }

  private sendCancelNotification(proc: RunningProcess, rpcId: number): void {
    const stdin = proc.child.stdin
    if (stdin === null || stdin.destroyed || proc.child.exitCode !== null) return
    try {
      stdin.write(
        encodeRpcLine({ jsonrpc: '2.0', method: '$/cancelRequest', params: { id: rpcId } }),
        'utf8',
        () => {
          // Ignore async EPIPE when sidecar already exited.
        },
      )
    } catch {
      // Ignore write failures when sidecar already exited.
    }
  }
}
