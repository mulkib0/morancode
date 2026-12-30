/**
 * Layered `rhwp` binary discovery, version/capability probing, self-diagnosis,
 * and SHA-256-verified on-demand installation for `@morancode/hwp`.
 * @module @morancode/hwp/binary
 */

import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import {
  accessSync, chmodSync, constants, existsSync, mkdirSync, mkdtempSync,
  readdirSync, renameSync, rmSync, statSync, writeFileSync, copyFileSync,
} from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { unzipSync } from 'fflate'
import { dshHomePath } from '@deepseek-ai/dsh-home-paths'
import { HwpKitError } from './errors.ts'
import { packageRootDir } from './package-root.ts'
import {
  RHWP_TARGET_VERSION,
  type HwpBinarySource,
  type HwpEngineCapabilities,
  type HwpEngineDiagnostic,
  type HwpEngineStatus,
  type HwpInstallState,
  type HwpPolicySettings,
} from './types.ts'

/** Resolved candidate binary location and its source tier. */
export interface ResolvedRhwpBinary {
  /** Resolution tier that matched. */
  readonly source: HwpBinarySource
  /** Absolute path to the executable binary. */
  readonly path: string
}

interface ProbeCacheEntry {
  readonly path: string
  readonly mtimeMs: number
  readonly version: string
  readonly capabilities: HwpEngineCapabilities
}

const DEFAULT_CAPABILITIES: HwpEngineCapabilities = {
  exportPng: false,
  importPdf: false,
  batchFill: false,
  securityInspect: false,
}

const GITHUB_RELEASE_BASE = `https://github.com/edwardkim/rhwp/releases/download/v${RHWP_TARGET_VERSION}`

function exeName(platform: NodeJS.Platform = process.platform): string {
  return platform === 'win32' ? 'rhwp.exe' : 'rhwp'
}

function isRunnableFile(filePath: string): boolean {
  try {
    if (!existsSync(filePath)) return false
    const st = statSync(filePath)
    if (!st.isFile()) return false
    if (process.platform !== 'win32') accessSync(filePath, constants.X_OK)
    return true
  } catch {
    // Unreadable or non-executable candidate is skipped during discovery.
    return false
  }
}

function compareSemver(a: string, b: string): number {
  const pa = a.replace(/^v/u, '').split('.').map(part => Number.parseInt(part, 10) || 0)
  const pb = b.replace(/^v/u, '').split('.').map(part => Number.parseInt(part, 10) || 0)
  const len = Math.max(pa.length, pb.length)
  for (let i = 0; i < len; i += 1) {
    const da = pa[i] ?? 0
    const db = pb[i] ?? 0
    if (da !== db) return da - db
  }
  return 0
}

function runQuick(binaryPath: string, args: readonly string[], timeoutMs = 10_000): Promise<string> {
  return new Promise((res, rej) => {
    const child = spawn(binaryPath, args, {
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    })
    const stdoutChunks: Buffer[] = []
    const stderrChunks: Buffer[] = []
    let settled = false
    const timer = setTimeout(() => {
      if (settled) return
      settled = true
      child.kill('SIGTERM')
      rej(new Error(`rhwp ${args[0] ?? ''} timed out`))
    }, timeoutMs)
    child.stdout.on('data', (chunk: Buffer) => { stdoutChunks.push(chunk) })
    child.stderr.on('data', (chunk: Buffer) => { stderrChunks.push(chunk) })
    child.on('error', (error) => {
      clearTimeout(timer)
      if (!settled) { settled = true; rej(error) }
    })
    child.on('close', (code) => {
      clearTimeout(timer)
      if (settled) return
      settled = true
      const stdout = Buffer.concat(stdoutChunks).toString('utf8').trim()
      const stderr = Buffer.concat(stderrChunks).toString('utf8').trim()
      if (code === 0) res(stdout)
      else rej(new Error(stderr || stdout || `rhwp exited with code ${String(code)}`))
    })
  })
}

function parseVersionString(output: string): string {
  const match = /v?(\d+\.\d+\.\d+(?:-[A-Za-z0-9.-]+)?)/u.exec(output)
  return match?.[1] ?? output.trim()
}

function parseCapabilities(raw: string): HwpEngineCapabilities {
  try {
    const parsed: unknown = JSON.parse(raw)
    if (typeof parsed !== 'object' || parsed === null) return DEFAULT_CAPABILITIES
    const record = parsed as Record<string, unknown>
    const commands = Array.isArray(record.commands) ? record.commands : []
    const byName = new Map<string, Record<string, unknown>>()
    for (const entry of commands) {
      if (typeof entry === 'object' && entry !== null) {
        const rec = entry as Record<string, unknown>
        if (typeof rec.name === 'string') {
          byName.set(rec.name, rec)
        }
      }
    }
    const pngCmd = byName.get('export-png')
    const pdfSupport = typeof record.pdfImportSupport === 'object' && record.pdfImportSupport !== null
      ? record.pdfImportSupport as Record<string, unknown>
      : undefined
    return {
      exportPng: pngCmd?.available === true,
      importPdf: pdfSupport?.enabled === true || byName.get('import-pdf')?.available === true,
      batchFill: byName.has('batch'),
      securityInspect: byName.has('inspect'),
    }
  } catch {
    // Non-JSON capabilities fallback keeps defaults safely.
    return DEFAULT_CAPABILITIES
  }
}

function releaseAssetName(platform: NodeJS.Platform, arch: string): string | undefined {
  if (platform === 'darwin' && arch === 'arm64') return `rhwp-v${RHWP_TARGET_VERSION}-macos-aarch64.tar.gz`
  if (platform === 'darwin' && arch === 'x64') return `rhwp-v${RHWP_TARGET_VERSION}-macos-x86_64.tar.gz`
  if (platform === 'linux' && arch === 'x64') return `rhwp-v${RHWP_TARGET_VERSION}-linux-x86_64.tar.gz`
  if (platform === 'linux' && arch === 'arm64') return `rhwp-v${RHWP_TARGET_VERSION}-linux-aarch64.tar.gz`
  if (platform === 'win32' && arch === 'x64') return `rhwp-v${RHWP_TARGET_VERSION}-windows-x86_64.zip`
  if (platform === 'win32' && arch === 'arm64') return `rhwp-v${RHWP_TARGET_VERSION}-windows-aarch64.zip`
  return undefined
}

function parseChecksumForAsset(sumsText: string, assetName: string): string | undefined {
  for (const line of sumsText.split(/\r?\n/u)) {
    const trimmed = line.trim()
    const match = /^([a-fA-F0-9]{64})\s+\*?(.+)$/u.exec(trimmed)
    if (!match) continue
    const [, hash, file] = match
    if (file?.trim() === assetName || file?.trim().endsWith(`/${assetName}`)) {
      return hash?.toLowerCase()
    }
  }
  return undefined
}

async function extractTarGz(archivePath: string, destDir: string): Promise<void> {
  await new Promise<void>((res, rej) => {
    const child = spawn('tar', ['-xzf', archivePath, '-C', destDir], {
      stdio: ['ignore', 'ignore', 'pipe'],
      windowsHide: true,
    })
    const errChunks: Buffer[] = []
    child.stderr.on('data', (chunk: Buffer) => { errChunks.push(chunk) })
    child.on('error', rej)
    child.on('close', (code) => {
      if (code === 0) res()
      else rej(new Error(Buffer.concat(errChunks).toString('utf8').trim() || `tar exited with code ${String(code)}`))
    })
  })
}

function findBinaryInDir(dir: string, targetName: string): string | undefined {
  const entries = readdirSync(dir, { withFileTypes: true })
  for (const entry of entries) {
    const full = join(dir, entry.name)
    if (entry.isFile() && entry.name === targetName) return full
    if (entry.isDirectory()) {
      const nested = findBinaryInDir(full, targetName)
      if (nested !== undefined) return nested
    }
  }
  return undefined
}

/** Optional overrides for {@link RhwpBinaryManager} (used mainly in tests). */
export interface RhwpBinaryManagerOptions {
  /** Override cache directory (defaults to `$DSH_HOME/rhwp`). */
  readonly cacheRoot?: string
  /** Override bundled sidecar binary paths to probe. */
  readonly bundledCandidates?: readonly string[]
  /** Override fetch implementation for download/checksum tests. */
  readonly fetchFn?: typeof fetch
  /** Override PATH directories searched during discovery. */
  readonly searchPaths?: readonly string[]
}

/**
 * Resolves, probes, diagnoses, and optionally installs the local `rhwp` binary.
 */
export class RhwpBinaryManager {
  private readonly cacheRoot: string
  private readonly fetchFn: typeof fetch
  private readonly bundledCandidates: readonly string[] | undefined
  private readonly searchPaths: readonly string[] | undefined
  private probeCache?: ProbeCacheEntry
  private installState: HwpInstallState = { state: 'idle', percent: 0 }

  /**
   * @param getSettings - callback returning current persisted policy settings.
   * @param options - optional cache, fetch, and candidate overrides.
   */
  constructor(
    private readonly getSettings: () => HwpPolicySettings,
    options: RhwpBinaryManagerOptions = {},
  ) {
    this.cacheRoot = options.cacheRoot ?? dshHomePath('rhwp')
    this.fetchFn = options.fetchFn ?? fetch
    this.bundledCandidates = options.bundledCandidates
    this.searchPaths = options.searchPaths
  }

  /**
   * Return the managed cache binary path for the target release version.
   * @returns absolute path under `$DSH_HOME/rhwp/bin/v<version>/rhwp(.exe)`.
   */
  getManagedBinaryPath(): string {
    return join(this.cacheRoot, 'bin', `v${RHWP_TARGET_VERSION}`, exeName())
  }

  /**
   * Return the current on-demand engine installation state.
   * @returns snapshot of install progress and verification status.
   */
  getInstallState(): HwpInstallState {
    return this.installState
  }

  /**
   * Discover the highest-priority runnable `rhwp` executable:
   * `manual` → `bundled` → `cache` → `path` (including `~/.local/bin/rhwp` on POSIX).
   * @returns resolved binary metadata or `undefined` if unavailable.
   */
  resolveBinary(): ResolvedRhwpBinary | undefined {
    const settings = this.getSettings()
    const name = exeName()

    // 1. User-configured manual override
    const manual = settings.binaryPath?.trim()
    if (manual !== undefined && manual.length > 0 && isRunnableFile(manual)) {
      return { source: 'manual', path: resolve(manual) }
    }

    // 2. Desktop bundled sidecar or explicit env override
    const resourcesPath = (process as NodeJS.Process & { resourcesPath?: string }).resourcesPath
    const defaultBundled = [
      process.env.MORAN_RHWP_PATH,
      resourcesPath ? join(resourcesPath, 'rhwp', name) : undefined,
      resourcesPath ? join(resourcesPath, 'app.asar.unpacked', 'dsh', 'node_modules', '@morancode', 'hwp', 'bin', name) : undefined,
      join(packageRootDir(), 'bin', name),
    ].filter((item): item is string => typeof item === 'string' && item.length > 0)
    for (const candidate of this.bundledCandidates ?? defaultBundled) {
      if (isRunnableFile(candidate)) return { source: 'bundled', path: resolve(candidate) }
    }

    // 3. Managed cache
    const cached = this.getManagedBinaryPath()
    if (isRunnableFile(cached)) return { source: 'cache', path: resolve(cached) }

    // 4. System PATH (+ ~/.local/bin fallback on POSIX)
    const delimiter = process.platform === 'win32' ? ';' : ':'
    const envPaths = this.searchPaths ?? [
      ...(process.env.PATH ?? '').split(delimiter).filter(Boolean),
      ...(process.platform === 'win32' ? [] : [join(homedir(), '.local', 'bin')]),
    ]
    for (const dir of envPaths) {
      const candidate = join(dir, name)
      if (isRunnableFile(candidate)) return { source: 'path', path: resolve(candidate) }
    }
    return undefined
  }

  /**
   * Return the resolved binary or throw a classified `unavailable` error.
   * @returns runnable binary path and source tier.
   */
  requireBinary(): ResolvedRhwpBinary {
    const found = this.resolveBinary()
    if (found === undefined) {
      throw new HwpKitError(
        'unavailable',
        'rhwp 실행 파일을 찾지 못했습니다. 플러그인 설정(한글 문서 › 엔진 상태)에서 설치하거나 경로를 직접 지정하세요.',
      )
    }
    return found
  }

  /**
   * Probe version and capability flags for the active binary, cached by path and mtime.
   * @returns full engine status snapshot including current policy settings.
   */
  async getStatus(): Promise<HwpEngineStatus> {
    const settings = this.getSettings()
    const found = this.resolveBinary()
    if (found === undefined) {
      return {
        available: false,
        source: 'none',
        targetVersion: RHWP_TARGET_VERSION,
        updateAvailable: false,
        capabilities: DEFAULT_CAPABILITIES,
        install: this.installState,
        settings,
      }
    }
    const probe = await this.probe(found.path)
    return {
      available: true,
      source: found.source,
      path: found.path,
      version: probe.version,
      targetVersion: RHWP_TARGET_VERSION,
      updateAvailable: compareSemver(probe.version, RHWP_TARGET_VERSION) < 0,
      capabilities: probe.capabilities,
      install: this.installState,
      settings,
    }
  }

  /**
   * Probe and cache version + capabilities for one executable path.
   * @param binaryPath - absolute executable path.
   * @returns cached or freshly probed version and capabilities.
   */
  async probe(binaryPath: string): Promise<{ version: string; capabilities: HwpEngineCapabilities }> {
    const st = statSync(binaryPath)
    if (this.probeCache && this.probeCache.path === binaryPath && this.probeCache.mtimeMs === st.mtimeMs) {
      return { version: this.probeCache.version, capabilities: this.probeCache.capabilities }
    }
    const versionRaw = await runQuick(binaryPath, ['--version'])
    const version = parseVersionString(versionRaw)
    let capabilities = DEFAULT_CAPABILITIES
    try {
      const capsRaw = await runQuick(binaryPath, ['capabilities'], 15_000)
      capabilities = parseCapabilities(capsRaw)
    } catch {
      // Older or custom binaries lacking capabilities still report version.
    }
    this.probeCache = { path: binaryPath, mtimeMs: st.mtimeMs, version, capabilities }
    return { version, capabilities }
  }

  /**
   * Run a live temporary round-trip check (`scaffold` → `info` → `export-svg` → optional `export-png`).
   * @returns diagnostic result including timing and capability checks.
   */
  async diagnose(): Promise<HwpEngineDiagnostic> {
    const started = Date.now()
    const found = this.resolveBinary()
    if (found === undefined) {
      return {
        ok: false,
        source: 'none',
        svgOk: false,
        pngOk: false,
        durationMs: Date.now() - started,
        message: 'rhwp 실행 파일을 찾지 못했습니다. 플러그인 설정에서 설치하거나 수동 경로를 지정하세요.',
      }
    }
    const tmpDir = mkdtempSync(join(tmpdir(), 'morancode-hwp-diag-'))
    try {
      const probe = await this.probe(found.path)
      const specPath = join(tmpDir, 'spec.json')
      const docPath = join(tmpDir, 'diag.hwpx')
      const svgDir = join(tmpDir, 'svg')
      mkdirSync(svgDir, { recursive: true })
      writeFileSync(specPath, JSON.stringify({
        version: '1',
        title: 'MoRanCode 진단',
        blocks: [{ type: 'paragraph', text: '정상 동작 진단 문서입니다.' }],
      }), 'utf8')
      await runQuick(found.path, ['scaffold', specPath, '-o', docPath, '--json'], 20_000)
      await runQuick(found.path, ['info', docPath, '--json'], 20_000)
      await runQuick(found.path, ['export-svg', docPath, '-p', '0', '-o', svgDir, '--json'], 20_000)
      const svgOk = readdirSync(svgDir).some(file => file.endsWith('.svg'))
      let pngOk = false
      if (probe.capabilities.exportPng) {
        const pngDir = join(tmpDir, 'png')
        mkdirSync(pngDir, { recursive: true })
        try {
          await runQuick(found.path, ['export-png', docPath, '-p', '0', '-o', pngDir, '--json'], 20_000)
          pngOk = readdirSync(pngDir).some(file => file.endsWith('.png'))
        } catch {
          // Optional native-skia PNG check may fail on builds without skia fonts.
          pngOk = false
        }
      }
      const durationMs = Date.now() - started
      return {
        ok: svgOk,
        version: probe.version,
        source: found.source,
        path: found.path,
        svgOk,
        pngOk,
        durationMs,
        message: svgOk
          ? `정상 동작 확인 · rhwp v${probe.version} · SVG ${pngOk ? '및 PNG ' : ''}렌더링 통과 (${String(durationMs)}ms)`
          : 'SVG 렌더링 결과를 찾지 못했습니다.',
      }
    } catch (error) {
      return {
        ok: false,
        source: found.source,
        path: found.path,
        svgOk: false,
        pngOk: false,
        durationMs: Date.now() - started,
        message: `진단 실패: ${error instanceof Error ? error.message : String(error)}`,
      }
    } finally {
      rmSync(tmpDir, { recursive: true, force: true })
    }
  }

  /**
   * Clear any cached binary probe metadata (for example after changing settings).
   */
  clearProbeCache(): void {
    delete this.probeCache
  }

  /**
   * Download `rhwp` v0.9.3 from GitHub Releases, verify SHA-256 against `SHA256SUMS.txt`,
   * and install it into `$DSH_HOME/rhwp/bin/v0.9.3/`.
   * @param signal - optional cancellation signal.
   * @returns updated engine status after installation attempt.
   */
  async installEngine(signal?: AbortSignal): Promise<HwpEngineStatus> {
    const assetName = releaseAssetName(process.platform, process.arch)
    if (assetName === undefined) {
      this.installState = {
        state: 'error',
        percent: 0,
        message: `지원하지 않는 플랫폼입니다(${process.platform}-${process.arch}). 수동 경로를 지정하세요.`,
      }
      return this.getStatus()
    }
    const tmpDir = mkdtempSync(join(tmpdir(), 'morancode-rhwp-install-'))
    try {
      this.installState = { state: 'downloading', percent: 5, version: RHWP_TARGET_VERSION, message: '체크섬 목록을 가져오는 중…' }
      const sumsRes = await this.fetchFn(`${GITHUB_RELEASE_BASE}/SHA256SUMS.txt`, signal !== undefined ? { signal } : undefined)
      if (!sumsRes.ok) {
        const body = await sumsRes.text().catch(() => '')
        throw new Error(`체크섬 목록 다운로드 실패 (HTTP ${String(sumsRes.status)})${body ? `: ${body.slice(0, 120)}` : ''}`)
      }
      const sumsText = await sumsRes.text()
      const expectedHash = parseChecksumForAsset(sumsText, assetName)
      if (expectedHash === undefined) {
        throw new Error(`SHA256SUMS.txt에서 ${assetName} 항목을 찾지 못했습니다.`)
      }

      this.installState = { state: 'downloading', percent: 15, version: RHWP_TARGET_VERSION, message: `${assetName} 다운로드 중…` }
      const binRes = await this.fetchFn(`${GITHUB_RELEASE_BASE}/${assetName}`, signal !== undefined ? { signal } : undefined)
      if (!binRes.ok) {
        await binRes.body?.cancel().catch(() => { /* ignore body cancel errors */ })
        throw new Error(`엔진 다운로드 실패 (HTTP ${String(binRes.status)})`)
      }
      const total = Number.parseInt(binRes.headers.get('content-length') ?? '0', 10)
      const reader = binRes.body?.getReader()
      const chunks: Uint8Array[] = []
      let received = 0
      if (reader !== undefined) {
        for (;;) {
          const { done, value } = await reader.read()
          if (done) break
          chunks.push(value)
          received += value.byteLength
          if (total > 0) {
            const pct = Math.min(88, 15 + Math.floor((received / total) * 73))
            this.installState = { state: 'downloading', percent: pct, version: RHWP_TARGET_VERSION, message: `${assetName} 다운로드 중… (${String(pct)}%)` }
          }
        }
      } else {
        chunks.push(new Uint8Array(await binRes.arrayBuffer()))
      }
      const archiveBytes = Buffer.concat(chunks.map(c => Buffer.from(c)))

      this.installState = { state: 'verifying', percent: 92, version: RHWP_TARGET_VERSION, message: 'SHA-256 무결성 검증 중…' }
      const actualHash = createHash('sha256').update(archiveBytes).digest('hex')
      if (actualHash !== expectedHash) {
        throw new Error(`SHA-256 불일치: 기대 ${expectedHash.slice(0, 12)}…, 실제 ${actualHash.slice(0, 12)}…`)
      }

      const archivePath = join(tmpDir, assetName)
      const extractDir = join(tmpDir, 'extract')
      mkdirSync(extractDir, { recursive: true })
      writeFileSync(archivePath, archiveBytes)

      if (assetName.endsWith('.zip')) {
        const files = unzipSync(new Uint8Array(archiveBytes))
        for (const [entryName, data] of Object.entries(files)) {
          if (entryName.endsWith('/')) continue
          const target = join(extractDir, entryName.replaceAll('\\', '/'))
          const normalized = resolve(target)
          if (!normalized.startsWith(resolve(extractDir))) {
            throw new Error(`압축 경로 이탈 감지: ${entryName}`)
          }
          mkdirSync(resolve(normalized, '..'), { recursive: true })
          writeFileSync(normalized, data)
        }
      } else {
        await extractTarGz(archivePath, extractDir)
      }

      const targetName = exeName()
      const extractedBin = findBinaryInDir(extractDir, targetName)
      if (extractedBin === undefined) {
        throw new Error(`압축 파일 안에서 ${targetName} 실행 파일을 찾지 못했습니다.`)
      }

      const installPath = this.getManagedBinaryPath()
      const stagedPath = `${installPath}.tmp-${String(process.pid)}`
      mkdirSync(resolve(installPath, '..'), { recursive: true })
      copyFileSync(extractedBin, stagedPath)
      if (process.platform !== 'win32') chmodSync(stagedPath, 0o755)
      // Replace the inode atomically so macOS does not SIGKILL an overwritten Mach-O binary.
      renameSync(stagedPath, installPath)
      this.clearProbeCache()
      const probe = await this.probe(installPath)
      this.installState = {
        state: 'installed',
        percent: 100,
        version: probe.version,
        checksumVerified: true,
        message: `SHA-256 일치 · rhwp v${probe.version} 관리 캐시에 설치 완료`,
      }
      return await this.getStatus()
    } catch (error) {
      this.installState = {
        state: 'error',
        percent: 0,
        message: `설치 실패: ${error instanceof Error ? error.message : String(error)}`,
      }
      return await this.getStatus()
    } finally {
      rmSync(tmpDir, { recursive: true, force: true })
    }
  }
}
