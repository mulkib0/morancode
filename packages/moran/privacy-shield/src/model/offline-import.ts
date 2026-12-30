/**
 * Hardened offline model folder importer for air-gapped school deployments.
 * Rejects path traversal, symlinks, executable files, and SHA-256 mismatches
 * before atomically swapping into the managed model directory.
 * @module @morancode/privacy-shield/model/offline-import
 */

import { randomUUID } from 'node:crypto'
import { copyFile, lstat, mkdir, readdir, rename, rm } from 'node:fs/promises'
import { dirname, extname, join, relative, resolve } from 'node:path'
import { PrivacyShieldError } from '../errors.ts'
import type { PrivacyModelLock } from '../types.ts'
import { verifyModelDirectory, writeVerifiedModelMetadata } from './verification.ts'

const FORBIDDEN_EXTENSIONS = new Set([
  '.exe',
  '.dll',
  '.dylib',
  '.so',
  '.bat',
  '.cmd',
  '.ps1',
  '.sh',
  '.zsh',
  '.bash',
  '.msi',
  '.dmg',
  '.pkg',
  '.app',
  '.com',
  '.scr',
  '.vbs',
  '.js',
  '.mjs',
  '.cjs',
  '.py',
  '.node',
])

const MAX_SCAN_ENTRIES = 64

async function assertSafeOfflineDirectory(rootDir: string, signal?: AbortSignal): Promise<void> {
  const resolvedRoot = resolve(rootDir)
  let rootInfo
  try {
    rootInfo = await lstat(resolvedRoot)
  } catch (error) {
    throw new PrivacyShieldError('OFFLINE_IMPORT_INVALID', '오프라인 모델 폴더를 찾을 수 없습니다.', { cause: error })
  }
  if (rootInfo.isSymbolicLink() || !rootInfo.isDirectory()) {
    throw new PrivacyShieldError('OFFLINE_IMPORT_INVALID', '오프라인 모델 경로는 심볼릭 링크가 아닌 일반 폴더여야 합니다.')
  }

  let scanned = 0
  const walk = async (dir: string): Promise<void> => {
    signal?.throwIfAborted()
    const entries = await readdir(dir, { withFileTypes: true })
    for (const entry of entries) {
      scanned += 1
      if (scanned > MAX_SCAN_ENTRIES) {
        throw new PrivacyShieldError('OFFLINE_IMPORT_INVALID', '오프라인 모델 폴더에 허용된 항목 수를 초과했습니다.')
      }
      if (entry.name.includes('..') || entry.name.includes('/') || entry.name.includes('\\')) {
        throw new PrivacyShieldError('OFFLINE_IMPORT_INVALID', `허용되지 않은 파일 이름입니다: ${entry.name}`)
      }
      const fullPath = resolve(dir, entry.name)
      const relPath = relative(resolvedRoot, fullPath)
      if (relPath.startsWith('..') || relPath === '') {
        throw new PrivacyShieldError('OFFLINE_IMPORT_INVALID', '폴더 경계를 벗어나는 경로는 가져올 수 없습니다.')
      }
      const info = await lstat(fullPath)
      if (info.isSymbolicLink()) {
        throw new PrivacyShieldError('OFFLINE_IMPORT_INVALID', `심볼릭 링크는 가져올 수 없습니다: ${relPath}`)
      }
      if (info.isDirectory()) {
        await walk(fullPath)
        continue
      }
      if (!info.isFile()) {
        throw new PrivacyShieldError('OFFLINE_IMPORT_INVALID', `일반 파일이 아닌 항목은 가져올 수 없습니다: ${relPath}`)
      }
      const ext = extname(entry.name).toLowerCase()
      if (FORBIDDEN_EXTENSIONS.has(ext)) {
        throw new PrivacyShieldError('OFFLINE_IMPORT_INVALID', `실행 가능 파일이 포함된 폴더는 가져올 수 없습니다: ${entry.name}`)
      }
      if (process.platform !== 'win32' && (info.mode & 0o111) !== 0) {
        throw new PrivacyShieldError('OFFLINE_IMPORT_INVALID', `실행 권한이 부여된 파일은 가져올 수 없습니다: ${relPath}`)
      }
    }
  }
  await walk(resolvedRoot)
}

/**
 * Validate and atomically import an offline Kestrel model directory into `targetDir`.
 * @param sourceDir - user-selected offline directory.
 * @param targetDir - managed model installation directory.
 * @param lock - pinned `runtime/model-lock.json` trust anchor.
 * @param signal - optional cancellation signal.
 * @returns list of verified relative file paths copied into `targetDir`.
 */
export async function importOfflineModelFolder(
  sourceDir: string,
  targetDir: string,
  lock: PrivacyModelLock,
  signal?: AbortSignal,
): Promise<readonly string[]> {
  if (sourceDir.trim() === '') {
    throw new PrivacyShieldError('OFFLINE_IMPORT_INVALID', '오프라인 모델 폴더 경로를 입력해 주세요.')
  }
  const resolvedSource = resolve(sourceDir)
  const resolvedTarget = resolve(targetDir)
  await assertSafeOfflineDirectory(resolvedSource, signal)

  const report = await verifyModelDirectory(resolvedSource, lock, { requireAllFiles: false, signal })
  if (!report.valid) {
    const details = [
      report.missingFiles.length > 0 ? `누락: ${report.missingFiles.join(', ')}` : '',
      report.mismatchedFiles.length > 0 ? `해시 불일치: ${report.mismatchedFiles.join(', ')}` : '',
    ].filter(Boolean).join(' / ')
    throw new PrivacyShieldError(
      'MODEL_INTEGRITY_FAILED',
      `오프라인 모델 폴더 검증에 실패했습니다(${details || '무결성 오류'}).`,
      { details: { missingFiles: report.missingFiles, mismatchedFiles: report.mismatchedFiles } },
    )
  }

  const parentDir = dirname(resolvedTarget)
  await mkdir(parentDir, { recursive: true })
  const stagingDir = join(parentDir, `.import-${randomUUID()}`)
  const backupDir = join(parentDir, `.backup-${randomUUID()}`)
  const swapState: { backupPath?: string } = {}

  try {
    await mkdir(stagingDir, { recursive: true })
    const copied: string[] = []
    for (const entry of lock.files) {
      signal?.throwIfAborted()
      const src = resolve(resolvedSource, entry.path)
      let exists = false
      try {
        const info = await lstat(src)
        exists = info.isFile() && !info.isSymbolicLink()
      } catch {
        // Optional notice/docs files may be absent in offline exports.
        exists = false
      }
      if (!exists) continue
      const dest = resolve(stagingDir, entry.path)
      await mkdir(dirname(dest), { recursive: true })
      await copyFile(src, dest)
      copied.push(entry.path)
    }

    await writeVerifiedModelMetadata(stagingDir, lock)
    const stagedReport = await verifyModelDirectory(stagingDir, lock, { requireAllFiles: false, signal })
    if (!stagedReport.valid) {
      throw new PrivacyShieldError('MODEL_INTEGRITY_FAILED', '스테이징 모델 재검증에 실패했습니다.')
    }
    signal?.throwIfAborted()

    try {
      await lstat(resolvedTarget)
      await rename(resolvedTarget, backupDir)
      swapState.backupPath = backupDir
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
    }

    await rename(stagingDir, resolvedTarget)
    if (swapState.backupPath !== undefined) {
      await rm(swapState.backupPath, { recursive: true, force: true })
    }
    return copied
  } catch (error) {
    if (swapState.backupPath !== undefined) {
      try {
        await rename(swapState.backupPath, resolvedTarget)
      } catch {
        // Ignore rollback failure when backup is already absent.
      }
    }
    await rm(stagingDir, { recursive: true, force: true })
    if (error instanceof PrivacyShieldError) throw error
    if (signal?.aborted) {
      throw new PrivacyShieldError('MODEL_CANCELLED', '오프라인 모델 가져오기가 취소되었습니다.', { cause: error })
    }
    throw new PrivacyShieldError('OFFLINE_IMPORT_INVALID', '오프라인 모델 복사 중 오류가 발생했습니다.', { cause: error })
  }
}
