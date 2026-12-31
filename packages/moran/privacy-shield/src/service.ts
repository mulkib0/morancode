/**
 * Main Cordis Host service and Typert Remote namespace (`privacyShield`)
 * for `@morancode/privacy-shield`.
 * Coordinates settings, verified Kestrel model installation/offline import,
 * warm `moran-privacy-engine` supervision, live `follow()` status streaming,
 * and fail-closed inspection APIs consumed by PR M2 Host hooks.
 * @module @morancode/privacy-shield/service
 */

import { join } from 'node:path'
import { Service, type Context } from '@deepseek-ai/cordis'
import { dshHomePath } from '@deepseek-ai/dsh-home-paths'
import { Remote, RemoteError, TypertRemoteService } from '@deepseek-ai/dsh-typert-protocol'
import { loadEngineLock } from './engine/binary.ts'
import { EngineSupervisor, type EngineSupervisorOptions } from './engine/supervisor.ts'
import { PrivacyShieldError } from './errors.ts'
import { attachProtectionHooks } from './guard/attach.ts'
import {
  DEFAULT_REVIEW_TTL_MS,
  InspectionLedger,
  ReviewLedger,
  computePolicyDigest,
  loadOrCreateLedgerKey,
} from './guard/ledger.ts'
import { ModelInstaller, type ModelInstallerOptions } from './model/installer.ts'
import { loadPrivacySettings, mergePrivacySettings, savePrivacySettings } from './settings.ts'
import type {
  PrivacyDiagnosticResult,
  PrivacyInspectParams,
  PrivacyInspectResponse,
  PrivacyOfflineImportResult,
  PrivacyPhase1ScopeNotice,
  PrivacyRequestPriority,
  PrivacyResolveReviewRequest,
  PrivacyResolveReviewResult,
  PrivacyScanParams,
  PrivacyScanResponse,
  PrivacySettings,
  PrivacySettingsPatch,
  PrivacyShieldSnapshot,
} from './types.ts'

declare module '@deepseek-ai/cordis' {
  interface Context {
    /** Shared local PII & secret protection service backed by `moran-privacy-engine`. */
    privacyShield: PrivacyShieldService
  }
}

/** Optional configuration accepted by {@link PrivacyShieldService}. */
export interface PrivacyShieldConfig {
  /** Override root directory for persisted settings and managed model pack. */
  readonly stateRoot?: string
  /** Override model installer options (tests / offline deployments). */
  readonly modelOptions?: Partial<ModelInstallerOptions>
  /** Override sidecar supervisor options (tests / custom binaries). */
  readonly supervisorOptions?: EngineSupervisorOptions
  /** Wait for interactive `resolveReview()` approval when PII is detected (default `false` in PR M2 before PR M3 UI). */
  readonly interactiveReview?: boolean
  /** Pending review TTL in milliseconds (default 2 minutes). */
  readonly reviewTtlMs?: number
  /** Require loaded Kestrel NER model for protection hooks (default `true`, fail-closed). */
  readonly requireNer?: boolean
}

const PHASE1_SCOPE_NOTICE: PrivacyPhase1ScopeNotice = {
  protectedAreas: [
    'external_llm_egress',
    'hwp_copy_masking',
    'high_risk_secret_block',
  ],
  unprotectedAreas: [
    'local_disk_session_history',
    'subagent_external_cli',
    'image_ocr_content',
  ],
}

function toRemoteError(error: unknown): RemoteError<'privacyShield/failed'> {
  if (error instanceof RemoteError) return error as RemoteError<'privacyShield/failed'>
  if (error instanceof PrivacyShieldError) {
    return new RemoteError('privacyShield/failed', error.message, {
      code: error.code,
      ...(error.details === undefined ? {} : { details: error.details }),
    }, { cause: error })
  }
  const message = error instanceof Error ? error.message : String(error)
  return new RemoteError('privacyShield/failed', message, { code: 'PRIVACY_BLOCKED' }, { cause: error })
}

/**
 * Cordis Host service owning the `moran-privacy-engine` warm daemon,
 * `kestrel-edu-ner-v1.2-int8` model pack lifecycle, and `privacyShield` Remote API.
 */
export class PrivacyShieldService extends TypertRemoteService {
  /** Managed Kestrel model installer and verifier. */
  readonly modelInstaller: ModelInstaller
  /** Warm `moran-privacy-engine` sidecar supervisor. */
  readonly supervisor: EngineSupervisor
  /** HMAC-SHA256 inspection approval digest ledger (never stores raw text). */
  readonly ledger: InspectionLedger
  /** Single-use in-memory `PendingReview` ledger enforcing 2-minute TTL and high-risk blocks. */
  readonly reviews: ReviewLedger

  private readonly settingsPath: string
  private readonly interactiveReview: boolean
  private readonly requireNer: boolean
  private readonly defaultSpecSha: string
  private settings: PrivacySettings
  private readonly listeners = new Set<() => void>()
  private readonly unsubscribers: (() => void)[] = []

  /**
   * @param ctx - Host plugin context.
   * @param config - optional test or deployment overrides.
   */
  constructor(ctx: Context, config: PrivacyShieldConfig = {}) {
    super(ctx, 'privacyShield')
    const stateRoot = config.stateRoot ?? dshHomePath('privacy-shield')
    this.settingsPath = join(stateRoot, 'settings.json')
    this.settings = loadPrivacySettings(this.settingsPath)
    this.interactiveReview = config.interactiveReview === true
    this.requireNer = config.requireNer !== false
    this.defaultSpecSha = config.supervisorOptions?.engineLock?.spec_bundle_sha256 ?? loadEngineLock().spec_bundle_sha256

    const ledgerKey = loadOrCreateLedgerKey(stateRoot)
    this.ledger = new InspectionLedger(ledgerKey, join(stateRoot, 'ledger.json'))
    this.reviews = new ReviewLedger(ledgerKey, config.reviewTtlMs ?? DEFAULT_REVIEW_TTL_MS)

    this.modelInstaller = new ModelInstaller({
      managedRoot: join(stateRoot, 'models'),
      getCustomModelDir: () => this.settings.customModelDir,
      ...config.modelOptions,
    })

    this.supervisor = new EngineSupervisor({
      resolveBinaryOptions: () => ({
        ...(this.settings.customBinaryPath === undefined ? {} : { manualBinaryPath: this.settings.customBinaryPath }),
        ...(this.settings.customOrtPath === undefined ? {} : { manualOrtPath: this.settings.customOrtPath }),
        ...config.supervisorOptions?.resolveBinaryOptions?.(),
      }),
      ...config.supervisorOptions,
    })

    this.unsubscribers.push(
      this.modelInstaller.subscribe(() => { this.emitChange() }),
      this.supervisor.subscribe(() => { this.emitChange() }),
      this.reviews.subscribe(() => { this.emitChange() }),
    )
  }

  /**
   * Cordis service startup: inspect existing verified models on disk without spawning the engine
   * or downloading, and attach PR M2 Host protection hooks onto mounted optional services.
   * @returns async disposer generator stopping the sidecar and detaching hooks on unmount.
   */
  async * [Service.init](): AsyncGenerator<() => Promise<void>, void, unknown> {
    await this.modelInstaller.inspect().catch(() => {
      // Initial disk inspection failure leaves status in not_installed/failed without crashing Host boot.
    })
    const detachHooks = attachProtectionHooks(this.ctx, {
      ctx: this.ctx,
      ledger: this.ledger,
      reviews: this.reviews,
      interactiveReview: this.interactiveReview,
      requireNer: this.requireNer,
      getSettings: () => this.settings,
      getPolicyDigest: () => computePolicyDigest(this.settings, this.supervisor.snapshot().specBundleSha256 ?? this.defaultSpecSha),
      getEngineGeneration: () => this.supervisor.currentGeneration,
      inspectText: (params, options) => this.inspectText(params, options),
    })
    this.unsubscribers.push(detachHooks)
    yield async () => {
      this.reviews.dispose()
      for (const off of this.unsubscribers.splice(0)) off()
      await this.supervisor.dispose()
    }
  }

  private emitChange(): void {
    for (const listener of this.listeners) listener()
  }

  /**
   * Build the latest immutable status snapshot.
   * @returns complete {@link PrivacyShieldSnapshot}.
   */
  snapshot(): PrivacyShieldSnapshot {
    return {
      settings: this.settings,
      model: this.modelInstaller.snapshot(),
      engine: this.supervisor.snapshot(),
      phase1Notice: PHASE1_SCOPE_NOTICE,
      pendingReviews: this.reviews.listSummaries(),
      updatedAt: Date.now(),
    }
  }

  /**
   * Resolve one pending interactive privacy review (`mask`, `send-raw`, or `edit`).
   * @param request - review identifier and chosen decision.
   * @returns resolution confirmation.
   */
  @Remote
  resolveReview(request: PrivacyResolveReviewRequest): PrivacyResolveReviewResult {
    try {
      const decision = this.reviews.resolve(request.reviewId, request.decision)
      return {
        resolved: true,
        reviewId: request.reviewId,
        decision,
      }
    } catch (error) {
      throw toRemoteError(error)
    }
  }

  /**
   * Return the current status snapshot over Typert Remote.
   * @returns latest {@link PrivacyShieldSnapshot}.
   */
  @Remote
  getStatus(): PrivacyShieldSnapshot {
    return this.snapshot()
  }

  /**
   * Stream live status snapshots whenever model download progress, settings, or engine health changes.
   * @param signal - Client observation lifetime.
   * @returns async iterable yielding initial and subsequent snapshots.
   */
  @Remote({ mode: 'stream' })
  async *follow(signal: AbortSignal): AsyncIterable<PrivacyShieldSnapshot> {
    yield this.snapshot()
    if (signal.aborted) return

    let notifyNext: ((stopped: boolean) => void) | undefined
    const state = { dirty: false }
    const wake = (): void => {
      state.dirty = true
      const fn = notifyNext
      notifyNext = undefined
      fn?.(false)
    }
    this.listeners.add(wake)
    const onAbort = (): void => {
      const fn = notifyNext
      notifyNext = undefined
      fn?.(true)
    }
    signal.addEventListener('abort', onAbort, { once: true })

    const isAborted = (): boolean => signal.aborted
    try {
      while (!isAborted()) {
        if (!state.dirty) {
          const stopped = await new Promise<boolean>((resolve) => { notifyNext = resolve })
          if (stopped || isAborted()) break
        }
        state.dirty = false
        yield this.snapshot()
      }
    } finally {
      this.listeners.delete(wake)
      signal.removeEventListener('abort', onAbort)
    }
  }

  /**
   * Update and persist user privacy-shield settings.
   * Restarts the warm sidecar when binary, ORT, or thread overrides change.
   * @param patch - partial settings update.
   * @returns refreshed {@link PrivacyShieldSnapshot}.
   */
  @Remote
  async updateSettings(patch: PrivacySettingsPatch): Promise<PrivacyShieldSnapshot> {
    try {
      const prev = this.settings
      this.settings = mergePrivacySettings(prev, patch)
      savePrivacySettings(this.settingsPath, this.settings)

      const engineConfigChanged = prev.customBinaryPath !== this.settings.customBinaryPath
        || prev.customOrtPath !== this.settings.customOrtPath
        || prev.threads !== this.settings.threads
      const modelConfigChanged = prev.customModelDir !== this.settings.customModelDir

      if (engineConfigChanged) {
        await this.supervisor.reset()
      }
      if (modelConfigChanged) {
        await this.modelInstaller.inspect()
      }
      this.emitChange()
      return this.snapshot()
    } catch (error) {
      throw toRemoteError(error)
    }
  }

  /**
   * Start or join the verified sequential Kestrel model download (`dl.moran.school` -> `huggingface.co`).
   * @returns snapshot reflecting current or final download status.
   */
  @Remote
  async startModelDownload(): Promise<PrivacyShieldSnapshot> {
    try {
      await this.modelInstaller.startDownload()
      return this.snapshot()
    } catch (error) {
      throw toRemoteError(error)
    }
  }

  /**
   * Cancel an active model download.
   * @returns settled snapshot.
   */
  @Remote
  async cancelModelDownload(): Promise<PrivacyShieldSnapshot> {
    try {
      await this.modelInstaller.cancelDownload()
      return this.snapshot()
    } catch (error) {
      throw toRemoteError(error)
    }
  }

  /**
   * Unload the active NER session and delete the locally managed model directory.
   * @returns refreshed snapshot.
   */
  @Remote
  async removeModel(): Promise<PrivacyShieldSnapshot> {
    try {
      await this.supervisor.unloadModel().catch(() => {
        // Ignore unload failures when sidecar is already stopped.
      })
      await this.modelInstaller.removeManagedModel()
      return this.snapshot()
    } catch (error) {
      throw toRemoteError(error)
    }
  }

  /**
   * Verify and atomically import an offline Kestrel model directory.
   * @param folderPath - absolute local folder containing the Kestrel files.
   * @param signal - cancellation signal.
   * @returns import outcome and updated snapshot.
   */
  @Remote
  async importOfflineModel(folderPath: string, signal: AbortSignal): Promise<PrivacyOfflineImportResult> {
    try {
      await this.supervisor.unloadModel().catch(() => {
        // Ignore unload failures when sidecar is not running.
      })
      const result = await this.modelInstaller.importOffline(folderPath, signal)
      return {
        ok: true,
        modelDir: this.modelInstaller.managedDir,
        verifiedFiles: result.verifiedFiles,
        status: this.snapshot(),
      }
    } catch (error) {
      throw toRemoteError(error)
    }
  }

  /**
   * Run a live end-to-end synthetic self-diagnostic (`engine.hello`, optional `engine.load`,
   * and synthetic PII/secret inspection) without touching real user data.
   * @param signal - cancellation signal.
   * @returns structured {@link PrivacyDiagnosticResult}.
   */
  @Remote
  async runDiagnostics(signal: AbortSignal): Promise<PrivacyDiagnosticResult> {
    const started = performance.now()
    let engineReachable = false
    let modelVerified = false
    let modelLoaded = false

    try {
      const modelStatus = await this.modelInstaller.inspect(signal)
      modelVerified = modelStatus.phase === 'ready' && modelStatus.modelDir !== undefined

      await this.supervisor.ensureStarted(signal)
      engineReachable = true

      if (modelVerified && modelStatus.modelDir !== undefined) {
        await this.supervisor.loadModel(modelStatus.modelDir, {
          modelName: this.modelInstaller.lock.modelName,
          threads: this.settings.threads,
          signal,
        })
        modelLoaded = true
      }

      // Synthetic diagnostic sample (impossible dummy phone number + synthetic token).
      const syntheticSample = modelLoaded
        ? '가상중학교 김하린 학생 연락처 010-0123-4567 키 sk-or-v1-' + 'ab'.repeat(32)
        : '연락처 010-0123-4567 키 sk-or-v1-' + 'ab'.repeat(32)

      const inspectRes = await this.supervisor.inspect({
        request_id: `diag-${String(Date.now())}`,
        profile: 'moran-desktop',
        direction: 'input',
        mode: 'server_only',
        scope: { tenant_id: 'diagnostic', user_id: 'diagnostic' },
        segments: [{ id: 'm0', role: 'user', text: syntheticSample }],
        require_ner: modelLoaded,
      }, { priority: 'gate', signal })

      const categories = Object.keys(inspectRes.findings_summary).sort()
      const hasCoreDetections = categories.includes('PHONE') && categories.includes('SECRET')
        && (!modelLoaded || categories.includes('PERSON'))
      const samplePassed = hasCoreDetections && inspectRes.raw_send_blocked
      const elapsedMs = Math.round(performance.now() - started)

      return {
        ok: samplePassed,
        engineReachable,
        modelVerified,
        modelLoaded,
        samplePassed,
        rawSendBlocked: inspectRes.raw_send_blocked,
        detectedCategories: categories,
        elapsedMs,
        message: modelLoaded
          ? '로컬 엔진과 Kestrel NER 모델이 정상 동작합니다.'
          : '로컬 규칙 엔진은 정상이나 Kestrel NER 모델이 아직 설치되지 않았습니다.',
      }
    } catch (error) {
      const elapsedMs = Math.round(performance.now() - started)
      const message = error instanceof Error ? error.message : String(error)
      return {
        ok: false,
        engineReachable,
        modelVerified,
        modelLoaded,
        samplePassed: false,
        rawSendBlocked: false,
        detectedCategories: [],
        elapsedMs,
        message,
      }
    }
  }

  /**
   * Ensure both the warm sidecar and verified Kestrel model are loaded (fail-closed).
   * @param signal - optional cancellation signal.
   */
  async ensureReady(signal?: AbortSignal): Promise<void> {
    const model = this.modelInstaller.snapshot().phase === 'ready'
      ? this.modelInstaller.snapshot()
      : await this.modelInstaller.inspect(signal)
    if (model.phase !== 'ready' || model.modelDir === undefined) {
      throw new PrivacyShieldError('MODEL_NOT_INSTALLED', 'Kestrel NER 모델이 설치되어 있지 않습니다(fail-closed).')
    }
    await this.supervisor.ensureStarted(signal)
    await this.supervisor.loadModel(model.modelDir, {
      modelName: this.modelInstaller.lock.modelName,
      threads: this.settings.threads,
      ...(signal === undefined ? {} : { signal }),
    })
  }

  /**
   * Fail-closed text inspection entry point for Host protection hooks.
   * @param params - inspection request payload.
   * @param options - priority class and cancellation signal.
   * @returns sanitized inspection response.
   */
  async inspectText(
    params: PrivacyInspectParams,
    options?: { readonly priority?: PrivacyRequestPriority; readonly signal?: AbortSignal },
  ): Promise<PrivacyInspectResponse> {
    if (params.require_ner !== false) {
      await this.ensureReady(options?.signal)
      try {
        return await this.supervisor.inspect(params, options)
      } catch (error) {
        if (error instanceof PrivacyShieldError && error.code === 'MODEL_NOT_LOADED') {
          await this.ensureReady(options?.signal)
          return await this.supervisor.inspect(params, options)
        }
        throw error
      }
    }
    await this.supervisor.ensureStarted(options?.signal)
    return await this.supervisor.inspect(params, options)
  }

  /**
   * Fail-closed detection-only scan entry point for draft previews.
   * @param params - scan request payload.
   * @param options - priority class and cancellation signal.
   * @returns findings and summary.
   */
  async scanText(
    params: PrivacyScanParams,
    options?: { readonly priority?: PrivacyRequestPriority; readonly signal?: AbortSignal },
  ): Promise<PrivacyScanResponse> {
    if (params.require_ner !== false) {
      await this.ensureReady(options?.signal)
      try {
        return await this.supervisor.scan(params, options)
      } catch (error) {
        if (error instanceof PrivacyShieldError && error.code === 'MODEL_NOT_LOADED') {
          await this.ensureReady(options?.signal)
          return await this.supervisor.scan(params, options)
        }
        throw error
      }
    }
    await this.supervisor.ensureStarted(options?.signal)
    return await this.supervisor.scan(params, options)
  }
}
