/** Stage and verify Privacy Shield inside the materialized Desktop runtime. */
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { chmodSync, copyFileSync, lstatSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { basename, dirname, join, resolve } from 'node:path'
import { readAsar } from 'app-builder-lib/out/asar/asar.js'
import type { PrivacyEngineLock, PrivacyEngineLockFile, PrivacyInspectResponse } from '../../../packages/moran/privacy-shield/src/types.ts'
import { scrubWindowsSigningEnvironment } from './windows-sign.mjs'

// Keep the synchronous implementation in the builder's plain Node ESM entry point.
declare module './electron-builder-config.mjs' {
  /** Validate the optional model before copying its directory. */
  function resolvePrivacyEngineExtraResources(env: NodeJS.ProcessEnv, repoRoot?: string): { from: string; to: string }[]
}
export { resolvePrivacyEngineExtraResources } from './electron-builder-config.mjs'

type Target = { platform: NodeJS.Platform; arch: string }
type VendorOptions = {
  verifyVendorSigner?: (filePath: string, expectedSigner: string) => Promise<void> | void
}
const packagePath = 'node_modules/@morancode/privacy-shield'
const lockPath = 'runtime/engine-lock.json'

function directory(path: string): boolean {
  const stat = lstatSync(path, { throwIfNoEntry: false })
  if (!stat) return false
  if (!stat.isDirectory()) throw new Error(`Privacy Shield: invalid directory or symlink: ${path}`)
  return true
}

function paths(root: string, target: Target) {
  const key = `${target.platform}-${target.arch}`
  if (!['darwin-arm64', 'darwin-x64', 'win32-x64'].includes(key)) return
  let pkg = root
  for (const part of packagePath.split('/')) {
    pkg = join(pkg, part)
    if (!directory(pkg)) return
  }
  directory(join(pkg, 'bin'))
  return { key, pkg, bin: join(pkg, 'bin', key) }
}

function regular(path: string) {
  const stat = lstatSync(path)
  if (!stat.isFile()) throw new Error(`Privacy Shield: expected a regular file, no symlinks: ${path}`)
  return stat
}

function checkDestination(path: string) {
  if (regular(path).nlink !== 1) throw new Error(`Privacy Shield: shared binary destination: ${path}`)
}

function verifyWindowsVendorSigner(filePath: string, expectedSigner: string) {
  if (process.platform !== 'win32' || !process.env.SystemRoot) {
    throw new Error('Privacy Shield: Windows vendor verification requires a Windows host or an explicit verifier')
  }
  const powershell = join(process.env.SystemRoot, 'System32/WindowsPowerShell/v1.0/powershell.exe')
  const command = [
    '$ErrorActionPreference = "Stop"',
    '[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new()',
    'Import-Module "$PSHOME/Modules/Microsoft.PowerShell.Security/Microsoft.PowerShell.Security.psd1"',
    'Import-Module "$PSHOME/Modules/Microsoft.PowerShell.Utility/Microsoft.PowerShell.Utility.psd1"',
    '$s = Get-AuthenticodeSignature -LiteralPath $env:DSH_RUNTIME_VERIFY_FILE',
    '[pscustomobject]@{status=[string]$s.Status;subject=[string]$s.SignerCertificate.Subject} | ConvertTo-Json -Compress',
  ].join('\n')
  const result = spawnSync(powershell, ['-NoProfile', '-NonInteractive', '-Command', command], {
    shell: false, windowsHide: true, encoding: 'utf8', timeout: 60_000, maxBuffer: 64 * 1024,
    env: { ...scrubWindowsSigningEnvironment(process.env), DSH_RUNTIME_VERIFY_FILE: filePath },
  })
  if (result.error || result.status !== 0 || result.stderr) {
    throw new Error(`Privacy Shield: Authenticode inspection failed: ${filePath}`)
  }
  const signature: { status?: string; subject?: string } = JSON.parse(result.stdout)
  // Match a complete distinguished-name attribute, excluding commas inside quoted values.
  const attributes = signature.subject?.match(/(?:[^,"]|"[^"]*")+/gu)
  if (signature.status !== 'Valid' || !attributes?.some(value => value.trim() === expectedSigner)) {
    throw new Error(
      `Privacy Shield: expected a valid signature from ${expectedSigner} `
      + `(got ${signature.status ?? 'unknown'}: ${signature.subject || 'none'}): ${filePath}`,
    )
  }
}

function readPins(pkg: string, key: string) {
  directory(join(pkg, 'runtime'))
  const path = join(pkg, lockPath)
  if (regular(path).nlink !== 1) throw new Error('Privacy Shield: shared engine lock')
  const lock: PrivacyEngineLock = JSON.parse(readFileSync(path, 'utf8'))
  const files = lock.targets[key]?.files
  if (lock.schema !== 'moran-privacy-engine-lock/1' || !files?.some(file => file.role === 'engine')
    || files.some(file => !/^[\w-][\w.-]*$/u.test(file.filename) || typeof file.vendor_signed !== 'boolean')) {
    throw new Error(`Privacy Shield: invalid engine lock for ${key}`)
  }
  return { path, lock, files }
}

function measure(path: string, pin?: PrivacyEngineLockFile) {
  const bytes = regular(path).size
  if (pin && pin.bytes !== null && pin.bytes !== bytes) throw new Error(`Privacy Shield: size mismatch: ${path}`)
  const sha256 = createHash('sha256').update(readFileSync(path)).digest('hex')
  if (pin && pin.sha256 !== null && pin.sha256 !== sha256) throw new Error(`Privacy Shield: SHA-256 mismatch: ${path}`)
  return { bytes, sha256 }
}

/**
 * Copy the selected sidecar and its libraries and check their pre-signing pins.
 * @param dshRoot - Materialized runtime directory.
 * @param target - Desktop release platform and architecture.
 * @param env - Packaging environment with optional binary source and requirement.
 * @param options - Optional vendor certificate verifier for cross-platform tests.
 * @returns Whether binaries were staged and their installed paths.
 */
export async function stagePrivacyEngineRuntime(
  dshRoot: string, target: Target, env: NodeJS.ProcessEnv, options: VendorOptions = {},
) {
  const runtime = paths(dshRoot, target)
  const skipped = { staged: false, files: [] }
  if (!runtime) return skipped
  const { pkg, key, bin } = runtime
  const source = resolve(env.MORAN_PRIVACY_ENGINE_BIN_DIR || bin)
  const installed = directory(bin) && readdirSync(bin).length > 0
  if (!env.MORAN_PRIVACY_ENGINE_BIN_DIR && !installed) {
    if (env.MORAN_PRIVACY_REQUIRE_ENGINE_BIN === '1') throw new Error(`Privacy Shield: missing required engine for ${key}`)
    return skipped
  }
  if (!directory(source)) throw new Error(`Privacy Shield: missing binary source: ${source}`)
  const { files, lock, path } = readPins(pkg, key)
  mkdirSync(bin, { recursive: true })
  const staged = []
  let vendorPinsAdded = false
  for (const pin of files) {
    const input = join(source, pin.filename)
    const output = join(bin, pin.filename)
    regular(input)
    if (lstatSync(output, { throwIfNoEntry: false })) checkDestination(output)
    if (source !== resolve(bin)) copyFileSync(input, output)
    const actual = measure(output, pin)
    if (pin.vendor_signed && pin.signer && pin.sha256 === null) {
      await (options.verifyVendorSigner ?? verifyWindowsVendorSigner)(output, pin.signer)
    }
    // Remember even development CRT bytes so signing cannot silently replace vendor code.
    if (pin.vendor_signed && (pin.bytes === null || pin.sha256 === null)) {
      Object.assign(pin, actual)
      vendorPinsAdded = true
    }
    if (pin.role === 'engine' && process.platform !== 'win32') chmodSync(output, 0o755)
    staged.push(output)
  }
  if (vendorPinsAdded) writeFileSync(path, `${JSON.stringify(lock, null, 2)}\n`)
  return { staged: true, files: staged }
}

/**
 * Pin locally signed files and verify preserved vendor bytes before sealing Desktop.
 * @param dshRoot - Materialized runtime directory, independent of the source package.
 * @param target - Desktop release platform and architecture.
 * @param options - Optional verifier for the preserved vendor signatures.
 * @returns Whether a target directory was sealed.
 */
export async function sealPrivacyEngineRuntimeAfterSign(dshRoot: string, target: Target, options: VendorOptions = {}) {
  const runtime = paths(dshRoot, target)
  if (!runtime || !directory(runtime.bin)) return { sealed: false }
  const { lock, files, path } = readPins(runtime.pkg, runtime.key)
  for (const pin of files) {
    const file = join(runtime.bin, pin.filename)
    checkDestination(file)
    const actual = measure(file, pin.vendor_signed ? pin : undefined)
    if (pin.vendor_signed && pin.signer) {
      await (options.verifyVendorSigner ?? verifyWindowsVendorSigner)(file, pin.signer)
    }
    if (!pin.vendor_signed) Object.assign(pin, actual)
  }
  writeFileSync(path, `${JSON.stringify(lock, null, 2)}\n`)
  return { sealed: true }
}

/**
 * Exercise the model-free rules protocol against the physical packaged executable.
 * @param dshRoot - Prepared dsh directory or its path inside app.asar.
 * @param target - Desktop release platform and architecture.
 * @param env - Packaging environment, never passed through to the child.
 * @returns Whether the optional engine was absent.
 */
export async function smokePrivacyEngineBinary(dshRoot: string, target: Target, env: NodeJS.ProcessEnv) {
  const archive = basename(dirname(dshRoot)) === 'app.asar' ? dirname(dshRoot) : undefined
  const root = archive ? join(`${archive}.unpacked`, basename(dshRoot)) : dshRoot
  const runtime = paths(root, target)
  const filename = target.platform === 'win32' ? 'moran-privacy-engine.exe' : 'moran-privacy-engine'
  const binary = runtime && directory(runtime.bin) ? join(runtime.bin, filename) : undefined
  if (!binary || !lstatSync(binary, { throwIfNoEntry: false })) {
    if (env.MORAN_PRIVACY_REQUIRE_ENGINE_SMOKE === '1') throw new Error('Privacy Shield: missing required smoke executable')
    return { skipped: true }
  }
  regular(binary)
  // Ordinary Node cannot read archived files via fs. Only the native files live in .unpacked.
  const lock: PrivacyEngineLock = archive && lstatSync(archive, { throwIfNoEntry: false })?.isFile()
    ? JSON.parse((await (await readAsar(archive)).readFile(join('dsh', packagePath, lockPath))).toString('utf8'))
    : JSON.parse(readFileSync(join(root, packagePath, lockPath), 'utf8'))
  const protocol = 'moran-privacy/1'
  const sample = '990101-1234567'
  const requests = [
    { method: 'engine.hello', params: { protocol_version: protocol, offset_unit: 'utf16' } },
    { method: 'privacy.inspect', params: {
      request_id: 'smoke', profile: 'moran-desktop', direction: 'input', mode: 'server_only',
      scope: { tenant_id: 'smoke', user_id: 'smoke' }, offset_unit: 'utf16', require_ner: false,
      segments: [{ id: 'smoke', role: 'user', text: sample }],
    } },
    { method: 'engine.shutdown', params: {} },
  ]
  const child = spawnSync(binary, [], {
    shell: false, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'], encoding: 'utf8',
    env: { ORT_DISABLE_TELEMETRY: '1', SystemRoot: process.env.SystemRoot, WINDIR: process.env.WINDIR },
    input: requests.map((request, index) => JSON.stringify({ jsonrpc: '2.0', id: index + 1, ...request }) + '\n').join(''),
    timeout: 15_000, killSignal: 'SIGKILL', maxBuffer: 1024 * 1024,
  })
  if (child.error || child.status !== 0) throw new Error('Privacy Shield: smoke process failed or timed out')
  const lines = child.stdout.trim().split(/\r?\n/u)
  if (lines.length !== requests.length) throw new Error('Privacy Shield: missing or unexpected smoke response')
  const results = lines.map((line, index) => {
    try {
      const frame = JSON.parse(line)
      if (frame.jsonrpc === '2.0' && frame.id === index + 1 && frame.result && !frame.error) return frame.result
    } catch { /* Do not include potentially sensitive output in build logs. */ }
    throw new Error(`Privacy Shield: invalid ${requests[index]!.method} response`)
  })
  const [hello, inspection, shutdown] = results
  if (hello.protocol_version !== protocol || hello.offset_unit !== 'utf16'
    || !lock.spec_bundle_sha256 || hello.spec_bundle_sha256 !== lock.spec_bundle_sha256) {
    throw new Error('Privacy Shield: engine.hello mismatch')
  }
  const result: PrivacyInspectResponse = inspection
  const text = result.segments?.[0]?.text
  if (result.segments?.length !== 1 || typeof text !== 'string' || !text.includes('[REDACTED_') || text.includes(sample)
    || !Object.values(result.findings_summary ?? {}).some(count => count > 0)) {
    throw new Error('Privacy Shield: privacy.inspect failed to redact smoke sample')
  }
  if (shutdown.ok !== true) throw new Error('Privacy Shield: engine.shutdown failed')
  return { skipped: false }
}
