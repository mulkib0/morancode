/**
 * Model lock loader and cryptographic integrity verification for Kestrel Edu NER.
 * Always treats the app-bundled `runtime/model-lock.json` as the sole trust anchor.
 * @module @morancode/privacy-shield/model/verification
 */

import { createHash } from 'node:crypto'
import { createReadStream, readFileSync } from 'node:fs'
import { lstat, mkdir, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { PrivacyShieldError } from '../errors.ts'
import { packageRootDir } from '../package-root.ts'
import type { PrivacyModelLock, PrivacyModelLockFile } from '../types.ts'

let cachedModelLock: PrivacyModelLock | undefined

/**
 * Load the app-bundled `runtime/model-lock.json` trust anchor.
 * @returns parsed immutable {@link PrivacyModelLock}.
 */
export function loadModelLock(): PrivacyModelLock {
  if (cachedModelLock !== undefined) return cachedModelLock
  const lockPath = join(packageRootDir(), 'runtime', 'model-lock.json')
  const parsed: unknown = JSON.parse(readFileSync(lockPath, 'utf8'))
  if (
    typeof parsed !== 'object'
    || parsed === null
    || !('schema' in parsed)
    || parsed.schema !== 'moran-privacy-model-lock/1'
  ) {
    throw new PrivacyShieldError('MODEL_INTEGRITY_FAILED', 'Invalid model-lock.json trust anchor')
  }
  const raw = parsed as PrivacyModelLock
  if (raw.files.length === 0 || raw.origins.length === 0) {
    throw new PrivacyShieldError('MODEL_INTEGRITY_FAILED', 'Invalid model-lock.json trust anchor')
  }
  cachedModelLock = raw
  return raw
}

/**
 * Compute streaming SHA-256 hex digest of a regular file without buffering it in memory.
 * @param filePath - absolute path to the file.
 * @param signal - optional cancellation signal.
 * @returns lowercase 64-char hex SHA-256 digest.
 */
export async function sha256File(filePath: string, signal?: AbortSignal): Promise<string> {
  signal?.throwIfAborted()
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(filePath, signal === undefined ? undefined : { signal })) {
    hash.update(chunk as Buffer)
  }
  return hash.digest('hex')
}

/**
 * Verify that a single pinned file exists as a non-symlink regular file matching exact byte size and SHA-256.
 * @param rootDir - base directory containing the model files.
 * @param entry - pinned file entry from `model-lock.json`.
 * @param signal - optional cancellation signal.
 * @returns `true` if exact regular file size and SHA-256 match, `false` if missing or mismatched.
 */
export async function verifyPinnedFile(
  rootDir: string,
  entry: PrivacyModelLockFile,
  signal?: AbortSignal,
): Promise<boolean> {
  signal?.throwIfAborted()
  const target = resolve(rootDir, entry.path)
  const resolvedRoot = resolve(rootDir)
  if (!target.startsWith(`${resolvedRoot}/`) && !target.startsWith(`${resolvedRoot}\\`)) {
    return false
  }
  try {
    const info = await lstat(target)
    if (info.isSymbolicLink() || !info.isFile()) return false
    if (info.size !== entry.bytes) return false
    const actual = await sha256File(target, signal)
    return actual === entry.sha256
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false
    throw error
  }
}

/** Result of verifying a model directory against `model-lock.json`. */
export interface ModelVerificationReport {
  readonly valid: boolean
  readonly verifiedFiles: readonly string[]
  readonly missingFiles: readonly string[]
  readonly mismatchedFiles: readonly string[]
}

/**
 * Verify all required files in a model directory against `model-lock.json`.
 * Never trusts any `manifest.json` inside the model directory.
 * @param modelDir - candidate model directory.
 * @param lock - pinned trust anchor.
 * @param options - verification options (`requireAllFiles` checks LICENSE/NOTICE/README too).
 * @returns structured {@link ModelVerificationReport}.
 */
export async function verifyModelDirectory(
  modelDir: string,
  lock: PrivacyModelLock,
  options?: { readonly requireAllFiles?: boolean; readonly signal?: AbortSignal | undefined },
): Promise<ModelVerificationReport> {
  const signal = options?.signal
  const requireAll = options?.requireAllFiles === true
  const verifiedFiles: string[] = []
  const missingFiles: string[] = []
  const mismatchedFiles: string[] = []

  const resolvedRoot = resolve(modelDir)
  try {
    const dirStat = await lstat(resolvedRoot)
    if (dirStat.isSymbolicLink() || !dirStat.isDirectory()) {
      return { valid: false, verifiedFiles, missingFiles: lock.files.map(f => f.path), mismatchedFiles }
    }
  } catch {
    // Missing or inaccessible model directory fails verification cleanly.
    return { valid: false, verifiedFiles, missingFiles: lock.files.map(f => f.path), mismatchedFiles }
  }

  for (const entry of lock.files) {
    signal?.throwIfAborted()
    const target = resolve(resolvedRoot, entry.path)
    if (!target.startsWith(`${resolvedRoot}/`) && !target.startsWith(`${resolvedRoot}\\`)) {
      mismatchedFiles.push(entry.path)
      continue
    }
    let info
    try {
      info = await lstat(target)
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
        if (requireAll || entry.requiredOffline) missingFiles.push(entry.path)
        continue
      }
      throw error
    }
    if (info.isSymbolicLink() || !info.isFile()) {
      mismatchedFiles.push(entry.path)
      continue
    }
    if (info.size !== entry.bytes) {
      // Allow local documentation README variations on offline folders when not strictly required.
      if (!requireAll && !entry.requiredOffline && entry.role === 'docs') continue
      mismatchedFiles.push(entry.path)
      continue
    }
    const actual = await sha256File(target, signal)
    if (actual !== entry.sha256) {
      if (!requireAll && !entry.requiredOffline && entry.role === 'docs') continue
      mismatchedFiles.push(entry.path)
      continue
    }
    verifiedFiles.push(entry.path)
  }

  return {
    valid: missingFiles.length === 0 && mismatchedFiles.length === 0,
    verifiedFiles,
    missingFiles,
    mismatchedFiles,
  }
}

/**
 * Write a verified `manifest.json` (and fallback `README.md` if absent in an offline bundle)
 * so `moran-privacy-engine`'s `OnnxNer::load` finds its expected metadata layout.
 * @param targetDir - verified model staging or installation directory.
 * @param lock - pinned trust anchor.
 */
export async function writeVerifiedModelMetadata(targetDir: string, lock: PrivacyModelLock): Promise<void> {
  const sha256: Record<string, string> = {}
  for (const entry of lock.files) {
    if (entry.requiredOffline) {
      sha256[entry.path] = entry.sha256
    }
  }
  const manifest = {
    name: lock.modelName,
    repo: lock.repo,
    revision: lock.revision,
    license: lock.license,
    sha256,
  }
  const manifestPath = join(targetDir, 'manifest.json')
  await mkdir(dirname(manifestPath), { recursive: true })
  await writeFile(manifestPath, `${JSON.stringify(manifest, undefined, 2)}\n`, { encoding: 'utf8', mode: 0o644 })

  const readmePath = join(targetDir, 'README.md')
  try {
    await lstat(readmePath)
  } catch {
    // Offline model folders without README.md still require a regular README.md for OnnxNer pin layout.
    const fallbackReadme = [
      `# ${lock.modelName}`,
      '',
      `- Repository: ${lock.repo}`,
      `- Revision: ${lock.revision}`,
      `- License: ${lock.license}`,
      `- Base model: ${lock.baseModel}`,
      '',
    ].join('\n')
    await writeFile(readmePath, fallbackReadme, { encoding: 'utf8', mode: 0o644 })
  }
}
