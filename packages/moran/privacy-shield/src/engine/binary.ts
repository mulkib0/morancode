/**
 * Sidecar binary and ONNX Runtime dynamic library discovery with SHA-256 verification.
 * Resolves bundled `bin/<platform>-<arch>/` assets inside `dsh`, dev env overrides,
 * or explicit manual settings paths.
 * @module @morancode/privacy-shield/engine/binary
 */

import { existsSync, readFileSync } from 'node:fs'
import { lstat } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { PrivacyShieldError } from '../errors.ts'
import { sha256File } from '../model/verification.ts'
import { packageRootDir } from '../package-root.ts'
import type {
  PrivacyEngineBinarySource,
  PrivacyEngineLock,
  PrivacyEngineLockFile,
  PrivacyEngineTargetLock,
  PrivacyPlatformTarget,
} from '../types.ts'

let cachedEngineLock: PrivacyEngineLock | undefined

/**
 * Load the app-bundled `runtime/engine-lock.json` lock file.
 * @param packageRoot - Read this materialized package without using the process cache.
 * @returns parsed {@link PrivacyEngineLock}.
 */
export function loadEngineLock(packageRoot?: string): PrivacyEngineLock {
  if (packageRoot === undefined && cachedEngineLock !== undefined) return cachedEngineLock
  const lockPath = join(packageRoot ?? packageRootDir(), 'runtime', 'engine-lock.json')
  const parsed: unknown = JSON.parse(readFileSync(lockPath, 'utf8'))
  if (typeof parsed !== 'object' || parsed === null || !('schema' in parsed) || parsed.schema !== 'moran-privacy-engine-lock/1') {
    throw new PrivacyShieldError('ENGINE_SPEC_MISMATCH', 'Invalid engine-lock.json schema')
  }
  const raw = parsed as PrivacyEngineLock
  if (packageRoot === undefined) cachedEngineLock = raw
  return raw
}

/**
 * Return the current desktop runtime target key (`darwin-arm64`, `darwin-x64`, or `win32-x64`).
 * @param platform - Node `process.platform` override.
 * @param arch - Node `process.arch` override.
 * @returns supported {@link PrivacyPlatformTarget}, or `undefined` on unsupported platforms.
 */
export function currentPlatformTarget(
  platform: NodeJS.Platform = process.platform,
  arch: string = process.arch,
): PrivacyPlatformTarget | undefined {
  const key = `${platform}-${arch}`
  if (key === 'darwin-arm64' || key === 'darwin-x64' || key === 'win32-x64') return key
  return undefined
}

/**
 * Convert an Electron archive path to its physical executable path.
 * @param path - Absolute path under the installed application.
 * @returns The unpacked path, or the original path outside app.asar.
 */
export function toUnpackedAsarPath(path: string): string {
  return path.replace(/([\\/])app\.asar(?=[\\/])/u, '$1app.asar.unpacked')
}

/** Resolved executable and ONNX Runtime library locations. */
export interface ResolvedEngineBinary {
  readonly available: boolean
  readonly source: PrivacyEngineBinarySource
  readonly binaryPath?: string
  readonly ortPath?: string
  readonly targetLock?: PrivacyEngineTargetLock
}

/** Options controlling binary resolution order. */
export interface ResolveEngineBinaryOptions {
  readonly manualBinaryPath?: string
  readonly manualOrtPath?: string
  readonly overrideBinaryPath?: string
  readonly overrideOrtPath?: string
  readonly engineLock?: PrivacyEngineLock
  readonly platform?: NodeJS.Platform
  readonly arch?: string
  readonly packageRoot?: string
}

function findOrtBeside(binaryPath: string, expectedFileName?: string): string | undefined {
  const dir = dirname(binaryPath)
  const names = [
    ...(expectedFileName === undefined ? [] : [expectedFileName]),
    'libonnxruntime.1.31.1.dylib',
    'libonnxruntime.1.23.2.dylib',
    'libonnxruntime.dylib',
    'onnxruntime.dll',
    'libonnxruntime.so',
  ]
  for (const name of names) {
    const candidate = join(dir, name)
    if (existsSync(candidate)) return candidate
  }
  return undefined
}

/**
 * Resolve the `moran-privacy-engine` binary and companion ONNX Runtime dylib/dll.
 * Discovery order:
 * 1. Explicit test/runtime override (`overrideBinaryPath`)
 * 2. Manual user setting (`manualBinaryPath`)
 * 3. Development environment override (`MORAN_PRIVACY_ENGINE_BIN` / `MORAN_PRIVACY_ORT_DYLIB`)
 * 4. Packaged app-local runtime (`<packageRoot>/bin/<target>/`)
 * @param options - resolution hints and platform overrides.
 * @returns resolved binary metadata.
 */
export function resolveEngineBinary(options: ResolveEngineBinaryOptions = {}): ResolvedEngineBinary {
  const lock = options.engineLock ?? loadEngineLock()
  const target = currentPlatformTarget(options.platform, options.arch)
  const targetLock = target === undefined ? undefined : lock.targets[target]
  const expectedEngine = targetLock?.files.find(f => f.role === 'engine')
  const expectedOrt = targetLock?.files.find(f => f.role === 'ort')

  const resolveOrt = (binaryPath: string): string | undefined => {
    if (options.overrideOrtPath !== undefined && existsSync(options.overrideOrtPath)) {
      return resolve(options.overrideOrtPath)
    }
    if (options.manualOrtPath !== undefined && existsSync(options.manualOrtPath)) {
      return resolve(options.manualOrtPath)
    }
    const envOrt = process.env.MORAN_PRIVACY_ORT_DYLIB?.trim()
    if (envOrt !== undefined && envOrt !== '' && existsSync(envOrt)) {
      return resolve(envOrt)
    }
    return findOrtBeside(binaryPath, expectedOrt?.filename)
  }

  if (options.overrideBinaryPath !== undefined && options.overrideBinaryPath.trim() !== '') {
    const abs = resolve(options.overrideBinaryPath)
    if (existsSync(abs)) {
      const ortPath = resolveOrt(abs)
      return {
        available: true,
        source: 'manual',
        binaryPath: abs,
        ...(ortPath === undefined ? {} : { ortPath }),
        ...(targetLock === undefined ? {} : { targetLock }),
      }
    }
  }

  if (options.manualBinaryPath !== undefined && options.manualBinaryPath.trim() !== '') {
    const abs = resolve(options.manualBinaryPath)
    if (existsSync(abs)) {
      const ortPath = resolveOrt(abs)
      return {
        available: true,
        source: 'manual',
        binaryPath: abs,
        ...(ortPath === undefined ? {} : { ortPath }),
        ...(targetLock === undefined ? {} : { targetLock }),
      }
    }
  }

  const envBin = process.env.MORAN_PRIVACY_ENGINE_BIN?.trim()
  if (envBin !== undefined && envBin !== '') {
    const abs = resolve(envBin)
    if (existsSync(abs)) {
      const ortPath = resolveOrt(abs)
      return {
        available: true,
        source: 'env',
        binaryPath: abs,
        ...(ortPath === undefined ? {} : { ortPath }),
        ...(targetLock === undefined ? {} : { targetLock }),
      }
    }
  }

  if (target !== undefined && expectedEngine !== undefined) {
    const root = options.packageRoot ?? packageRootDir()
    const local = join(root, 'bin', target, expectedEngine.filename)
    const resources = 'resourcesPath' in process ? process.resourcesPath : undefined
    const candidates = [toUnpackedAsarPath(local)]
    if (typeof resources === 'string' && resources !== '') {
      candidates.push(join(resources, 'app.asar.unpacked', 'dsh', 'node_modules', '@morancode',
        'privacy-shield', 'bin', target, expectedEngine.filename))
    }
    candidates.push(local)
    const bundledBin = candidates.find(candidate => existsSync(candidate))
    if (bundledBin !== undefined) {
      const ortPath = findOrtBeside(toUnpackedAsarPath(bundledBin), expectedOrt?.filename)
      return {
        available: true,
        source: 'bundled',
        binaryPath: bundledBin,
        ...(ortPath === undefined ? {} : { ortPath }),
        ...(targetLock === undefined ? {} : { targetLock }),
      }
    }
  }

  return {
    available: false,
    source: 'missing',
    ...(targetLock === undefined ? {} : { targetLock }),
  }
}

async function verifyPinnedBinaryFile(
  filePath: string,
  pin: PrivacyEngineLockFile,
  strictPins: boolean,
  signal?: AbortSignal,
): Promise<void> {
  const info = await lstat(filePath)
  if (info.isSymbolicLink() || !info.isFile()) {
    throw new PrivacyShieldError('ENGINE_SPEC_MISMATCH', `엔진 런타임 파일이 일반 파일이 아닙니다: ${pin.filename}`)
  }
  if (strictPins && (pin.bytes === null || pin.sha256 === null)) {
    throw new PrivacyShieldError('ENGINE_SPEC_MISMATCH', `엔진 런타임 검증값 누락: ${pin.filename}`)
  }
  if (pin.bytes !== null && info.size !== pin.bytes) {
    throw new PrivacyShieldError('ENGINE_SPEC_MISMATCH', `엔진 런타임 크기 불일치: ${pin.filename}`)
  }
  if (pin.sha256 !== null && await sha256File(filePath, signal) !== pin.sha256) {
    throw new PrivacyShieldError('ENGINE_SPEC_MISMATCH', `엔진 런타임 SHA-256 불일치: ${pin.filename}`)
  }
}

/**
 * Verify pinned SHA-256 hashes for bundled sidecar binaries and ORT libraries prior to execution.
 * Manual and dev-env overrides skip lock-pin verification on the engine executable while still checking file presence.
 * @param resolved - resolved binary descriptor.
 * @param signal - optional cancellation signal.
 * @param options - Reject unresolved development pins when strictPins is true.
 */
export async function verifyResolvedEngineBinary(
  resolved: ResolvedEngineBinary,
  signal?: AbortSignal,
  options: { strictPins?: boolean } = {},
): Promise<void> {
  if (!resolved.available || resolved.binaryPath === undefined) {
    throw new PrivacyShieldError('ENGINE_UNAVAILABLE', 'moran-privacy-engine 바이너리를 찾을 수 없습니다.')
  }
  if (resolved.source !== 'bundled') {
    const info = await lstat(resolved.binaryPath)
    if (!info.isFile()) {
      throw new PrivacyShieldError('ENGINE_UNAVAILABLE', '지정된 엔진 경로가 실행 파일이 아닙니다.')
    }
    return
  }

  const binDir = dirname(resolved.binaryPath)
  if (!resolved.targetLock?.files.some(pin => pin.role === 'engine' && join(binDir, pin.filename) === resolved.binaryPath)) {
    throw new PrivacyShieldError('ENGINE_SPEC_MISMATCH', '번들된 엔진의 검증 정보가 없습니다.')
  }
  for (const pin of resolved.targetLock.files) {
    signal?.throwIfAborted()
    const filePath = join(binDir, pin.filename)
    if (!existsSync(filePath)) {
      throw new PrivacyShieldError('ENGINE_UNAVAILABLE', `번들된 런타임 파일이 누락되었습니다: ${pin.filename}`)
    }
    await verifyPinnedBinaryFile(filePath, pin, options.strictPins === true, signal)
  }
}
