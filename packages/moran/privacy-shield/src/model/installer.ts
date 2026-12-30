/**
 * On-demand Kestrel Edu NER model pack installer.
 * Enforces strict sequential origin fallback (`dl.moran.school` -> `huggingface.co`),
 * streaming SHA-256 verification with strict byte upper bounds, `.part` atomic writes,
 * directory-level atomic swap, offline folder import, and `MORAN_PRIVACY_BUNDLE_MODEL=1`
 * air-gapped bundled model discovery.
 * @module @morancode/privacy-shield/model/installer
 */

import { createHash, randomUUID } from 'node:crypto'
import { createWriteStream } from 'node:fs'
import { lstat, mkdir, rename, rm } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { PrivacyShieldError } from '../errors.ts'
import { packageRootDir } from '../package-root.ts'
import type {
  PrivacyModelLock,
  PrivacyModelLockFile,
  PrivacyModelSource,
  PrivacyModelStatus,
} from '../types.ts'
import { importOfflineModelFolder } from './offline-import.ts'
import { loadModelLock, verifyModelDirectory, verifyPinnedFile, writeVerifiedModelMetadata } from './verification.ts'

/** Custom fetch implementation signature for deterministic tests. */
export type ModelFetch = typeof fetch

/** Options configuring {@link ModelInstaller}. */
export interface ModelInstallerOptions {
  /** Managed directory where the verified model pack is stored. */
  readonly managedRoot: string
  /** Optional custom model lock override (tests). */
  readonly lock?: PrivacyModelLock
  /** Optional ordered origin URLs override (tests); defaults to `lock.origins` in exact order. */
  readonly origins?: readonly string[]
  /** Optional bundled model directory override (`MORAN_PRIVACY_BUNDLE_MODEL=1` / packaged resources). */
  readonly bundledDir?: string
  /** Optional custom model directory getter (manual setting). */
  readonly getCustomModelDir?: () => string | undefined
  /** Optional fetch implementation override for unit tests. */
  readonly fetchImpl?: ModelFetch
  /** Minimum interval in ms between progress callbacks (default 100ms). */
  readonly progressIntervalMs?: number
  /** Per-file download timeout in ms (default 120s). */
  readonly fileTimeoutMs?: number
}

/**
 * Resolve air-gapped bundled model directory when `MORAN_PRIVACY_BUNDLE_MODEL=1`
 * or `MORAN_PRIVACY_BUNDLED_MODEL_DIR` is active, or when packaged alongside the app.
 * @param lock - pinned model lock.
 * @param explicitBundledDir - optional explicit test override.
 * @returns candidate bundled directory path, or `undefined` when not configured/present.
 */
export function resolveBundledModelCandidates(
  lock: PrivacyModelLock,
  explicitBundledDir?: string,
): readonly string[] {
  const candidates: string[] = []
  if (explicitBundledDir !== undefined && explicitBundledDir.trim() !== '') {
    candidates.push(resolve(explicitBundledDir))
  }
  const envDir = process.env.MORAN_PRIVACY_BUNDLED_MODEL_DIR?.trim()
  if (envDir !== undefined && envDir !== '') {
    candidates.push(resolve(envDir))
  }
  const bundleFlag = process.env.MORAN_PRIVACY_BUNDLE_MODEL === '1'
  const resourcesPath = (process as NodeJS.Process & { resourcesPath?: string }).resourcesPath
  if (resourcesPath !== undefined && resourcesPath !== '') {
    candidates.push(join(resourcesPath, 'models', lock.modelName))
  }
  if (bundleFlag) {
    candidates.push(join(packageRootDir(), 'models', lock.modelName))
  }
  return [...new Set(candidates)]
}

/**
 * Manage Kestrel Edu NER model verification, sequential download, cancellation,
 * removal, bundled discovery, and offline folder import.
 */
export class ModelInstaller {
  /** Pinned model lock trust anchor. */
  readonly lock: PrivacyModelLock
  /** Absolute path to the locally managed model directory. */
  readonly managedDir: string
  private readonly origins: readonly string[]
  private readonly bundledDirOverride: string | undefined
  private readonly getCustomModelDir: (() => string | undefined) | undefined
  private readonly fetchImpl: ModelFetch
  private readonly progressIntervalMs: number
  private readonly fileTimeoutMs: number
  private readonly listeners = new Set<() => void>()

  private status: PrivacyModelStatus
  private activeDownload: { abort: AbortController; promise: Promise<PrivacyModelStatus> } | undefined
  private lastProgressAt = 0

  /**
   * @param options - storage paths, lock, and transport overrides.
   */
  constructor(options: ModelInstallerOptions) {
    this.lock = options.lock ?? loadModelLock()
    this.managedDir = join(resolve(options.managedRoot), this.lock.modelName)
    this.origins = options.origins ?? this.lock.origins
    this.bundledDirOverride = options.bundledDir
    this.getCustomModelDir = options.getCustomModelDir
    this.fetchImpl = options.fetchImpl ?? fetch
    this.progressIntervalMs = options.progressIntervalMs ?? 100
    this.fileTimeoutMs = options.fileTimeoutMs ?? 120_000
    this.status = this.initialStatus()
  }

  private initialStatus(): PrivacyModelStatus {
    const totalBytes = this.lock.files.reduce((sum, f) => sum + f.bytes, 0)
    return {
      phase: 'not_installed',
      modelName: this.lock.modelName,
      repo: this.lock.repo,
      revision: this.lock.revision,
      license: this.lock.license,
      source: 'none',
      coreBytes: this.lock.coreBytes,
      completedBytes: 0,
      totalBytes,
      percent: 0,
      bundledAvailable: false,
    }
  }

  /**
   * Return the latest immutable model status snapshot.
   * @returns current {@link PrivacyModelStatus}.
   */
  snapshot(): PrivacyModelStatus {
    return this.status
  }

  /**
   * Subscribe to model status updates.
   * @param listener - callback invoked when status changes.
   * @returns unsubscribe disposer.
   */
  subscribe(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }

  private publish(next: PrivacyModelStatus, throttle = false): void {
    this.status = next
    const now = performance.now()
    if (throttle && now - this.lastProgressAt < this.progressIntervalMs) return
    this.lastProgressAt = now
    for (const listener of this.listeners) listener()
  }

  /**
   * Inspect custom, bundled, and managed directories on disk without initiating downloads.
   * @param signal - optional cancellation signal.
   * @returns updated {@link PrivacyModelStatus}.
   */
  async inspect(signal?: AbortSignal): Promise<PrivacyModelStatus> {
    if (this.activeDownload !== undefined) return this.status
    const totalBytes = this.lock.files.reduce((sum, f) => sum + f.bytes, 0)
    const { message: _prevMsg, errorCode: _prevCode, ...baseStatus } = this.status
    this.publish({
      ...baseStatus,
      phase: 'checking',
    })

    const bundledCandidates = resolveBundledModelCandidates(this.lock, this.bundledDirOverride)
    let verifiedBundledDir: string | undefined
    for (const candidate of bundledCandidates) {
      const report = await verifyModelDirectory(candidate, this.lock, { requireAllFiles: false, signal })
      if (report.valid) {
        verifiedBundledDir = candidate
        break
      }
    }

    const customDir = this.getCustomModelDir?.()
    const checks: readonly { readonly dir: string; readonly source: PrivacyModelSource }[] = [
      ...(customDir !== undefined
        ? [{ dir: resolve(customDir), source: 'custom' as const }]
        : []),
      ...(verifiedBundledDir !== undefined
        ? [{ dir: verifiedBundledDir, source: 'bundled' as const }]
        : []),
      { dir: this.managedDir, source: 'managed' as const },
    ]

    for (const candidate of checks) {
      const report = await verifyModelDirectory(candidate.dir, this.lock, { requireAllFiles: false, signal })
      if (report.valid) {
        const next: PrivacyModelStatus = {
          ...this.initialStatus(),
          phase: 'ready',
          source: candidate.source,
          modelDir: candidate.dir,
          completedBytes: totalBytes,
          totalBytes,
          percent: 100,
          bundledAvailable: verifiedBundledDir !== undefined,
        }
        this.publish(next)
        return next
      }
    }

    const next: PrivacyModelStatus = {
      ...this.initialStatus(),
      phase: 'not_installed',
      source: 'none',
      bundledAvailable: verifiedBundledDir !== undefined,
    }
    this.publish(next)
    return next
  }

  /**
   * Start or join a verified download using strict sequential fallback:
   * 1) `dl.moran.school` -> 2) `huggingface.co`.
   * @returns final {@link PrivacyModelStatus} once download finishes or fails.
   */
  startDownload(): Promise<PrivacyModelStatus> {
    if (this.activeDownload !== undefined) return this.activeDownload.promise
    const abort = new AbortController()
    const promise = this.executeDownload(abort.signal).finally(() => {
      if (this.activeDownload?.abort === abort) {
        this.activeDownload = undefined
      }
    })
    this.activeDownload = { abort, promise }
    return promise
  }

  /**
   * Cancel an in-progress model download and wait for cleanup to complete.
   * @returns settled {@link PrivacyModelStatus}.
   */
  async cancelDownload(): Promise<PrivacyModelStatus> {
    const active = this.activeDownload
    if (active === undefined) return this.status
    active.abort.abort(new PrivacyShieldError('MODEL_CANCELLED', '모델 다운로드를 취소했습니다.'))
    return await active.promise
  }

  /**
   * Remove the locally managed model directory (does not touch bundled or custom paths).
   * @returns updated {@link PrivacyModelStatus}.
   */
  async removeManagedModel(): Promise<PrivacyModelStatus> {
    if (this.activeDownload !== undefined) {
      await this.cancelDownload()
    }
    await rm(this.managedDir, { recursive: true, force: true })
    return await this.inspect()
  }

  /**
   * Import and verify a model pack from an offline folder into the managed directory.
   * @param sourceDir - user-provided offline folder path.
   * @param signal - optional cancellation signal.
   * @returns verified files list and updated status.
   */
  async importOffline(
    sourceDir: string,
    signal?: AbortSignal,
  ): Promise<{ readonly verifiedFiles: readonly string[]; readonly status: PrivacyModelStatus }> {
    if (this.activeDownload !== undefined) {
      throw new PrivacyShieldError('MODEL_DOWNLOAD_FAILED', '진행 중인 모델 다운로드를 먼저 취소해 주세요.')
    }
    const { message: _prevMsg, errorCode: _prevCode, ...baseStatus } = this.status
    this.publish({
      ...baseStatus,
      phase: 'importing',
    })
    try {
      const verifiedFiles = await importOfflineModelFolder(sourceDir, this.managedDir, this.lock, signal)
      const totalBytes = this.lock.files.reduce((sum, f) => sum + f.bytes, 0)
      const next: PrivacyModelStatus = {
        ...this.initialStatus(),
        phase: 'ready',
        source: 'offline_imported',
        modelDir: this.managedDir,
        completedBytes: totalBytes,
        totalBytes,
        percent: 100,
        bundledAvailable: this.status.bundledAvailable,
      }
      this.publish(next)
      return { verifiedFiles, status: next }
    } catch (error) {
      const code = error instanceof PrivacyShieldError ? error.code : 'OFFLINE_IMPORT_INVALID'
      const message = error instanceof Error ? error.message : String(error)
      this.publish({
        ...this.status,
        phase: code === 'MODEL_CANCELLED' ? 'cancelled' : 'failed',
        errorCode: code,
        message,
      })
      throw error
    }
  }

  private async executeDownload(signal: AbortSignal): Promise<PrivacyModelStatus> {
    const totalBytes = this.lock.files.reduce((sum, f) => sum + f.bytes, 0)
    const parentDir = dirname(this.managedDir)
    await mkdir(parentDir, { recursive: true })
    const stagingDir = join(parentDir, `.download-${randomUUID()}`)
    const backupDir = join(parentDir, `.backup-${randomUUID()}`)
    const swapState: { backupPath?: string } = {}

    try {
      await mkdir(stagingDir, { recursive: true })
      let finishedBytes = 0

      for (const file of this.lock.files) {
        signal.throwIfAborted()
        await this.downloadFileSequential(file, stagingDir, signal, (fileBytes, origin) => {
          const completed = finishedBytes + fileBytes
          const percent = totalBytes > 0 ? Math.min(99, Math.floor((completed / totalBytes) * 100)) : 0
          const { message: _prevMsg, errorCode: _prevCode, ...baseStatus } = this.status
          this.publish({
            ...baseStatus,
            phase: 'downloading',
            completedBytes: completed,
            totalBytes,
            percent,
            currentFile: file.path,
            activeOrigin: origin,
          }, fileBytes < file.bytes)
        })
        finishedBytes += file.bytes
      }

      const { currentFile: _prevFile, ...verifyingBase } = this.status
      this.publish({
        ...verifyingBase,
        phase: 'verifying',
        completedBytes: totalBytes,
        totalBytes,
        percent: 99,
      })

      await writeVerifiedModelMetadata(stagingDir, this.lock)
      const verified = await verifyModelDirectory(stagingDir, this.lock, { requireAllFiles: true, signal })
      if (!verified.valid) {
        throw new PrivacyShieldError('MODEL_INTEGRITY_FAILED', '다운로드된 모델 무결성 검증에 실패했습니다.', {
          details: { missingFiles: verified.missingFiles, mismatchedFiles: verified.mismatchedFiles },
        })
      }
      signal.throwIfAborted()

      try {
        await lstat(this.managedDir)
        await rename(this.managedDir, backupDir)
        swapState.backupPath = backupDir
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
      }

      await rename(stagingDir, this.managedDir)
      if (swapState.backupPath !== undefined) {
        await rm(swapState.backupPath, { recursive: true, force: true })
      }

      const ready: PrivacyModelStatus = {
        ...this.initialStatus(),
        phase: 'ready',
        source: 'managed',
        modelDir: this.managedDir,
        completedBytes: totalBytes,
        totalBytes,
        percent: 100,
        bundledAvailable: this.status.bundledAvailable,
      }
      this.publish(ready)
      return ready
    } catch (error) {
      if (swapState.backupPath !== undefined) {
        try {
          await rename(swapState.backupPath, this.managedDir)
        } catch {
          // Ignore rollback failure when backup is already absent.
        }
      }
      await rm(stagingDir, { recursive: true, force: true })

      const isCancelled = signal.aborted
        || (error instanceof PrivacyShieldError && error.code === 'MODEL_CANCELLED')
      const code = isCancelled
        ? 'MODEL_CANCELLED'
        : error instanceof PrivacyShieldError
          ? error.code
          : 'MODEL_DOWNLOAD_FAILED'
      const message = error instanceof Error ? error.message : String(error)
      const { currentFile: _prevFile, ...failedBase } = this.status
      const failed: PrivacyModelStatus = {
        ...failedBase,
        phase: isCancelled ? 'cancelled' : 'failed',
        errorCode: code,
        message,
      }
      this.publish(failed)
      return failed
    }
  }

  /**
   * Download a single pinned file by trying `this.origins` strictly in order (no parallel HEAD race).
   */
  private async downloadFileSequential(
    file: PrivacyModelLockFile,
    stagingDir: string,
    signal: AbortSignal,
    onProgress: (completedBytes: number, origin: string) => void,
  ): Promise<void> {
    if (await verifyPinnedFile(stagingDir, file, signal)) return
    let lastError: unknown

    for (let idx = 0; idx < this.origins.length; idx += 1) {
      signal.throwIfAborted()
      const origin = this.origins[idx]
      if (origin === undefined) continue
      const baseOrigin = origin.replace(/\/+$/u, '')
      const url = `${baseOrigin}/${file.path}`
      const originLabel = new URL(url).origin
      try {
        await this.downloadSingleFile(file, url, originLabel, stagingDir, signal, onProgress)
        return
      } catch (error) {
        lastError = error
        if (signal.aborted) {
          throw new PrivacyShieldError('MODEL_CANCELLED', '모델 다운로드를 취소했습니다.', { cause: error })
        }
        if (idx === this.origins.length - 1) {
          if (error instanceof PrivacyShieldError) throw error
          throw new PrivacyShieldError(
            'MODEL_DOWNLOAD_FAILED',
            `모델 파일(${file.path}) 다운로드에 실패했습니다.`,
            { details: { path: file.path, triedOrigins: this.origins.length }, cause: error },
          )
        }
      }
    }

    throw new PrivacyShieldError('MODEL_DOWNLOAD_FAILED', `모델 파일(${file.path}) 다운로드에 실패했습니다.`, { cause: lastError })
  }

  private async downloadSingleFile(
    file: PrivacyModelLockFile,
    url: string,
    originLabel: string,
    stagingDir: string,
    signal: AbortSignal,
    onProgress: (completedBytes: number, origin: string) => void,
  ): Promise<void> {
    const dest = resolve(stagingDir, file.path)
    await mkdir(dirname(dest), { recursive: true })
    const partial = `${dest}.${randomUUID()}.part`
    const fileAbort = AbortSignal.any([signal, AbortSignal.timeout(this.fileTimeoutMs)])

    try {
      onProgress(0, originLabel)
      const response = await this.fetchImpl(url, { signal: fileAbort })
      if (!response.ok || response.body === null) {
        await response.body?.cancel()
        throw new PrivacyShieldError('MODEL_DOWNLOAD_FAILED', `HTTP ${String(response.status)} (${originLabel})`, {
          details: { status: response.status, origin: originLabel, path: file.path },
        })
      }

      const contentLengthHeader = response.headers.get('content-length')
      if (contentLengthHeader !== null) {
        const declared = Number(contentLengthHeader)
        if (Number.isFinite(declared) && declared > file.bytes) {
          await response.body.cancel()
          throw new PrivacyShieldError('MODEL_INTEGRITY_FAILED', `파일 크기 상한 초과: ${file.path}`)
        }
      }

      const hash = createHash('sha256')
      let completedBytes = 0
      const verifier = new Transform({
        transform(chunk: Buffer, _encoding, callback) {
          completedBytes += chunk.length
          if (completedBytes > file.bytes) {
            callback(new PrivacyShieldError('MODEL_INTEGRITY_FAILED', `스트림 크기 상한 초과: ${file.path}`))
            return
          }
          hash.update(chunk)
          onProgress(completedBytes, originLabel)
          callback(null, chunk)
        },
      })

      await pipeline(
        response.body,
        verifier,
        createWriteStream(partial, { flags: 'wx', mode: 0o600 }),
        { signal: fileAbort },
      )

      if (completedBytes !== file.bytes) {
        throw new PrivacyShieldError('MODEL_INTEGRITY_FAILED', `파일 크기 불일치: ${file.path}`)
      }
      const digest = hash.digest('hex')
      if (digest !== file.sha256) {
        throw new PrivacyShieldError('MODEL_INTEGRITY_FAILED', `SHA-256 불일치: ${file.path}`)
      }
      signal.throwIfAborted()
      await rename(partial, dest)
    } finally {
      await rm(partial, { force: true })
    }
  }
}
