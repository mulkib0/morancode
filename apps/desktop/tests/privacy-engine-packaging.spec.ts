import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import {
  chmodSync, copyFileSync, existsSync, linkSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync,
  type WriteStream,
} from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { finished } from 'node:stream/promises'
import { afterEach, expect, it, vi } from 'vitest'
import { loadEngineLock, resolveEngineBinary, verifyResolvedEngineBinary } from '../../../packages/moran/privacy-shield/src/engine/binary.ts'
import modelLock from '../../../packages/moran/privacy-shield/runtime/model-lock.json' with { type: 'json' }
import { createElectronBuilderConfig } from '../scripts/electron-builder-config.mjs'
import { signMacOSRuntime } from '../scripts/macos-runtime.ts'
import {
  resolvePrivacyEngineExtraResources, sealPrivacyEngineRuntimeAfterSign, smokePrivacyEngineBinary, stagePrivacyEngineRuntime,
} from '../scripts/privacy-engine-packaging.ts'
import { signMacOSRuntimeCode, verifyMacOSRuntimeCode } from '../scripts/verify-macos-signature.mjs'

vi.mock('node:child_process', async (original) => {
  const actual = await original<typeof import('node:child_process')>()
  return { ...actual, spawnSync: vi.fn(actual.spawnSync) }
})

vi.mock('../scripts/verify-macos-signature.mjs', async original => ({
  ...await original<typeof import('../scripts/verify-macos-signature.mjs')>(),
  signMacOSRuntimeCode: vi.fn(), verifyMacOSRuntimeCode: vi.fn(),
}))

const roots: string[] = []
const mac = { platform: 'darwin', arch: 'arm64' } as const
const win = { platform: 'win32', arch: 'x64' } as const
const engine = 'moran-privacy-engine'
const pkgPath = 'node_modules/@morancode/privacy-shield'

function scratch() {
  const path = mkdtempSync(join(tmpdir(), 'desktop-privacy-'))
  roots.push(path)
  return path
}

afterEach(() => {
  vi.resetAllMocks()
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
  for (const path of roots.splice(0)) rmSync(path, { recursive: true, force: true })
})

function put(path: string, data: string | Buffer) {
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, data)
}

function digest(data: string | Buffer) {
  return { bytes: Buffer.byteLength(data), sha256: createHash('sha256').update(data).digest('hex') }
}

function model() {
  const root = scratch()
  const pkg = join(root, 'packages/moran/privacy-shield')
  const dir = join(pkg, 'models', modelLock.modelName)
  const lock = join(pkg, 'runtime/model-lock.json')
  const files = modelLock.files.map((pin) => {
    if (pin.requiredOffline || pin.path === 'NOTICE') put(join(dir, pin.path), pin.path)
    return { ...pin, ...digest(pin.path) }
  })
  put(lock, JSON.stringify({ ...modelLock, files }))
  const verify = () => resolvePrivacyEngineExtraResources({ MORAN_PRIVACY_BUNDLE_MODEL: '1' }, root)
  return { root, dir, lock, files, verify }
}

it('keeps model packaging opt-in and unpacks the complete target directory', () => {
  const config = createElectronBuilderConfig({ DSH_DESKTOP_APP_ID: 'test.app', DSH_DESKTOP_UNSIGNED: '1' }, 'darwin', 'arm64')
  expect(config.asarUnpack).toEqual(expect.arrayContaining([
    '**/moran-privacy-engine', '**/moran-privacy-engine.exe', `**/${pkgPath}/bin/darwin-arm64/**/*`,
  ]))
  expect(resolvePrivacyEngineExtraResources({})).toEqual([])
  expect(resolvePrivacyEngineExtraResources({ MORAN_PRIVACY_BUNDLE_MODEL: '0' })).toEqual([])
  const { dir, root, verify } = model()
  const resources = [{ from: dir, to: `models/${modelLock.modelName}` }]
  expect(verify()).toEqual(resources)
  expect(resolvePrivacyEngineExtraResources({ MORAN_PRIVACY_BUNDLE_MODEL: '1', MORAN_PRIVACY_BUNDLED_MODEL_DIR: dir }, root))
    .toEqual(resources)
})

it('rejects modified optional notices, missing core files, undeclared files and traversal', () => {
  const { dir, verify, lock, files } = model()
  put(join(dir, 'NOTICE'), 'notice')
  expect(verify).toThrow('SHA-256')
  rmSync(join(dir, 'NOTICE'))
  put(join(dir, 'other'), 'unverified')
  expect(verify).toThrow('unexpected')
  rmSync(join(dir, 'other'))
  rmSync(join(dir, 'tokenizer.json'))
  expect(verify).toThrow('missing')
  files[0]!.path = '../elsewhere'
  put(lock, JSON.stringify({ ...modelLock, files }))
  expect(verify).toThrow('unsafe')
})

it.skipIf(process.platform === 'win32')('rejects symlinks to model files and nested directories', () => {
  const { dir, verify } = model()
  rmSync(join(dir, 'NOTICE'))
  symlinkSync('config.json', join(dir, 'NOTICE'))
  expect(verify).toThrow('symlink')
  rmSync(join(dir, 'NOTICE'))
  rmSync(join(dir, 'onnx'), { recursive: true })
  symlinkSync(scratch(), join(dir, 'onnx'))
  expect(verify).toThrow('symlink')
})

function fixture(target = mac as typeof mac | typeof win) {
  const root = join(scratch(), 'dsh')
  const pkg = join(root, pkgPath)
  const source = scratch()
  const key = `${target.platform}-${target.arch}`
  const bin = join(pkg, 'bin', key)
  const lock = loadEngineLock()
  const entry = lock.targets[key]!
  const files = entry.files.map((pin) => {
    const bytes = Buffer.from('cffaedfe00000000', 'hex')
    put(join(source, pin.filename), bytes)
    return pin.role === 'ort'
      ? { ...pin, ...digest(bytes) }
      : { ...pin, sha256: null, bytes: null }
  })
  const path = join(pkg, 'runtime/engine-lock.json')
  put(path, JSON.stringify({ ...lock, targets: { ...lock.targets, [key]: { ...entry, files } } }))
  const stage = (options?: Parameters<typeof stagePrivacyEngineRuntime>[3]) =>
    stagePrivacyEngineRuntime(root, target, { MORAN_PRIVACY_ENGINE_BIN_DIR: source }, options)
  return { root, source, pkg, bin, path, stage }
}

it('skips absent optional payloads and enforces required engine and smoke switches', async () => {
  const empty = scratch()
  expect(await stagePrivacyEngineRuntime(empty, mac, {})).toEqual({ staged: false, files: [] })
  expect(await sealPrivacyEngineRuntimeAfterSign(empty, mac)).toEqual({ sealed: false })
  expect(await smokePrivacyEngineBinary(empty, mac, {})).toEqual({ skipped: true })
  await expect(smokePrivacyEngineBinary(empty, mac, { MORAN_PRIVACY_REQUIRE_ENGINE_SMOKE: '1' })).rejects.toThrow('required')
  const { root } = fixture()
  await expect(stagePrivacyEngineRuntime(root, mac, { MORAN_PRIVACY_REQUIRE_ENGINE_BIN: '1' })).rejects.toThrow('required')
})

it('pins all 3 release targets with complete SHA-256 hashes and byte sizes in runtime/engine-lock.json', () => {
  const lock = loadEngineLock()
  expect(lock.schema).toBe('moran-privacy-engine-lock/1')
  expect(lock.spec_bundle_sha256).toMatch(/^[0-9a-f]{64}$/u)
  for (const key of ['darwin-arm64', 'darwin-x64', 'win32-x64'] as const) {
    const entry = lock.targets[key]
    expect(entry).toBeDefined()
    expect(entry!.archive.sha256).toMatch(/^[0-9a-f]{64}$/u)
    expect(entry!.archive.bytes).toBeGreaterThan(0)
    for (const file of entry!.files) {
      expect(file.sha256).toMatch(/^[0-9a-f]{64}$/u)
      expect(file.bytes).toBeGreaterThan(0)
    }
  }
})

it('signs both macOS files with the same identity and no entitlements, then seals only the materialized lock', async () => {
  vi.stubEnv('MORAN_PRIVACY_ENGINE_BIN', '')
  const repoEngineShaBefore = loadEngineLock().targets['darwin-arm64']!.files[0]!.sha256
  const { root, source, pkg, stage, bin } = fixture()
  const identity = { signingIdentity: 'Example (TEAMID1234)', teamId: 'TEAMID1234' }
  const staged = await stage()
  expect(staged.files).toEqual([join(bin, engine), join(bin, 'libonnxruntime.1.31.1.dylib')])
  if (process.platform !== 'win32') expect(statSync(join(bin, engine)).mode & 0o777).toBe(0o755)
  expect(await stagePrivacyEngineRuntime(root, mac, {})).toEqual(staged)
  vi.mocked(signMacOSRuntimeCode).mockImplementation(async (file) => { writeFileSync(file, 'signed-by-team') })
  expect(await signMacOSRuntime(root, 'test.app', identity, 'arm64')).toBe(2)
  for (const file of staged.files) {
    expect(signMacOSRuntimeCode).toHaveBeenCalledWith(file, expect.any(String), identity, undefined)
    expect(verifyMacOSRuntimeCode).toHaveBeenCalledWith(file, identity)
  }
  expect(await sealPrivacyEngineRuntimeAfterSign(root, mac)).toEqual({ sealed: true })
  const engineLock = loadEngineLock(pkg)
  const resolved = resolveEngineBinary({ ...mac, packageRoot: pkg, engineLock })
  await expect(verifyResolvedEngineBinary(resolved, undefined, { strictPins: true })).resolves.toBeUndefined()
  expect(readFileSync(join(source, engine))).toEqual(Buffer.from('cffaedfe00000000', 'hex'))
  expect(loadEngineLock().targets['darwin-arm64']!.files[0]!.sha256).toBe(repoEngineShaBefore)
  expect(engineLock.targets['darwin-arm64']!.files[0]!.sha256).not.toBe(repoEngineShaBefore)
})

it('checks ORT before signing and preserves the Windows lock on vendor tampering', async () => {
  const { source, stage, bin, root, path } = fixture(win)
  const options = { verifyVendorSigner: vi.fn() }
  const ort = join(source, 'onnxruntime.dll')
  const original = readFileSync(ort)
  writeFileSync(ort, 'replaced')
  await expect(stage(options)).rejects.toThrow('SHA-256')
  writeFileSync(ort, original)
  await stage(options)
  const before = readFileSync(path)
  writeFileSync(join(bin, 'moran-privacy-engine.exe'), 'signed')
  writeFileSync(join(bin, 'onnxruntime.dll'), 'modified')
  await expect(sealPrivacyEngineRuntimeAfterSign(root, win, options)).rejects.toThrow('SHA-256')
  expect(readFileSync(path)).toEqual(before)
  writeFileSync(join(bin, 'onnxruntime.dll'), original)
  expect(await sealPrivacyEngineRuntimeAfterSign(root, win, options)).toEqual({ sealed: true })
})

it('authenticates all four CRT files before pinning and all Microsoft DLLs again before sealing', async () => {
  const { root, stage, bin, path } = fixture(win)
  const ortSigner = 'CN=Microsoft Corporation'
  const crtSigner = 'O=Microsoft Corporation'
  const crt = ['msvcp140.dll', 'msvcp140_1.dll', 'vcruntime140.dll', 'vcruntime140_1.dll']
  let allowedSigners = new Set<string>()
  const verifyVendorSigner = vi.fn(async (file: string, expected: string) => {
    if (!allowedSigners.has(expected)) throw new Error(`Unexpected publisher CN=Untrusted: ${file}`)
  })
  const original = readFileSync(path)
  await expect(stage({ verifyVendorSigner })).rejects.toThrow('CN=Untrusted')
  expect(readFileSync(path)).toEqual(original)
  allowedSigners = new Set([crtSigner])
  verifyVendorSigner.mockClear()
  await stage({ verifyVendorSigner })
  expect(verifyVendorSigner.mock.calls).toEqual(crt.map(name => [join(bin, name), crtSigner]))
  const staged = readFileSync(path)
  allowedSigners = new Set()
  await expect(sealPrivacyEngineRuntimeAfterSign(root, win, { verifyVendorSigner })).rejects.toThrow('CN=Untrusted')
  expect(readFileSync(path)).toEqual(staged)
  allowedSigners = new Set([ortSigner, crtSigner])
  verifyVendorSigner.mockClear()
  expect(await sealPrivacyEngineRuntimeAfterSign(root, win, { verifyVendorSigner })).toEqual({ sealed: true })
  expect(verifyVendorSigner.mock.calls).toEqual([
    [join(bin, 'onnxruntime.dll'), ortSigner],
    ...crt.map(name => [join(bin, name), crtSigner]),
  ])
})

it.each([
  ['NotTrusted', 'CN=Microsoft Windows Software Compatibility Publisher, O=Microsoft Corporation, C=US', false],
  ['Valid', 'CN=Untrusted', false],
  ['Valid', 'CN=Microsoft Corporation, O=Microsoft Corporation Ltd, C=US', false],
  ['Valid', 'CN=Untrusted, O="Other, O=Microsoft Corporation, Inc."', false],
  ['Valid', 'CN=Microsoft Corporation, O=Microsoft Corporation, C=US', true],
  ['Valid', 'CN=Microsoft Windows Software Compatibility Publisher, O=Microsoft Corporation, L=Redmond, S=Washington, C=US', true],
  ['Valid', 'CN=Microsoft Windows, O=Microsoft Corporation, L=Redmond, S=Washington, C=US', true],
] as const)('checks Authenticode status %s and full subject attributes in %s', async (status, subject, accepted) => {
  const { stage, bin } = fixture(win)
  vi.stubGlobal('process', { ...process, platform: 'win32', env: { SystemRoot: 'C:\\Windows' } })
  const stdout = JSON.stringify({ status, subject })
  vi.mocked(spawnSync).mockReturnValue({ pid: 1, output: [null, stdout, ''], stdout, stderr: '', status: 0, signal: null })
  if (accepted) await expect(stage()).resolves.toMatchObject({ staged: true })
  else await expect(stage()).rejects.toThrow('expected a valid signature')
  const [powershell, args, options] = vi.mocked(spawnSync).mock.calls[0]!
  expect(powershell).toContain('powershell.exe')
  expect(args).toContainEqual(expect.stringContaining('Get-AuthenticodeSignature -LiteralPath'))
  expect(options).toMatchObject({ shell: false, env: { DSH_RUNTIME_VERIFY_FILE: join(bin, 'msvcp140.dll') } })
})

it.each([engine, 'libonnxruntime.1.31.1.dylib'])('refuses a shared %s swapped in after staging', async (name) => {
  const { root, source, bin, path, stage } = fixture()
  await stage()
  const before = readFileSync(path)
  rmSync(join(bin, name))
  linkSync(join(source, name), join(bin, name))
  await expect(sealPrivacyEngineRuntimeAfterSign(root, mac)).rejects.toThrow('shared binary destination')
  expect(readFileSync(path)).toEqual(before)
})

it('seals privacy-engine lock hashes outside the signed-macOS block so unsigned builds pass strict verification', async () => {
  const prepareScript = readFileSync(new URL('../scripts/prepare-dsh.ts', import.meta.url), 'utf8')
  const signedBlockStart = prepareScript.indexOf("if (process.platform === 'darwin' && process.env.DSH_DESKTOP_UNSIGNED !== '1')")
  expect(signedBlockStart).toBeGreaterThan(-1)
  const blockOpen = prepareScript.indexOf('{', signedBlockStart)
  let depth = 0
  let signedBlockEnd = -1
  for (let i = blockOpen; i < prepareScript.length; i++) {
    if (prepareScript[i] === '{') depth++
    else if (prepareScript[i] === '}') {
      depth--
      if (depth === 0) {
        signedBlockEnd = i
        break
      }
    }
  }
  const sealCall = prepareScript.indexOf('sealPrivacyEngineRuntimeAfterSign(DSH_OUTPUT_ROOT, target)')
  const manifestsCall = prepareScript.indexOf('prepareRuntimeManifests(DSH_OUTPUT_ROOT)')
  expect(signedBlockEnd).toBeGreaterThan(blockOpen)
  expect(sealCall).toBeGreaterThan(signedBlockEnd)
  expect(manifestsCall).toBeGreaterThan(sealCall)

  // Verify the actual unsigned seal pipeline satisfies strict Electron runtime pin verification.
  vi.stubEnv('MORAN_PRIVACY_ENGINE_BIN', '')
  vi.stubEnv('MORAN_PRIVACY_ORT_DYLIB', '')
  const { root, stage, pkg } = fixture(mac)
  await stage()
  const { loadEngineLock, resolveEngineBinary, verifyResolvedEngineBinary } = await import('../../../packages/moran/privacy-shield/src/engine/binary.ts')
  const unsealed = resolveEngineBinary({ platform: 'darwin', arch: 'arm64', packageRoot: pkg, engineLock: loadEngineLock(pkg) })
  expect(unsealed.source).toBe('bundled')
  await expect(verifyResolvedEngineBinary(unsealed, undefined, { strictPins: true })).rejects.toThrow('검증값 누락')
  expect(await sealPrivacyEngineRuntimeAfterSign(root, mac)).toEqual({ sealed: true })
  const sealed = resolveEngineBinary({ platform: 'darwin', arch: 'arm64', packageRoot: pkg, engineLock: loadEngineLock(pkg) })
  expect(sealed.source).toBe('bundled')
  await expect(verifyResolvedEngineBinary(sealed, undefined, { strictPins: true })).resolves.toBeUndefined()
})

it.skipIf(process.platform === 'win32')('refuses linked source and destination binaries', async () => {
  const { source, stage, bin } = fixture()
  put(join(bin, 'other'), 'untouched')
  symlinkSync('other', join(bin, engine))
  await expect(stage()).rejects.toThrow('symlink')
  expect(readFileSync(join(bin, 'other'), 'utf8')).toBe('untouched')
  rmSync(join(bin, engine))
  rmSync(join(source, engine))
  symlinkSync(join(bin, 'other'), join(source, engine))
  await expect(stage()).rejects.toThrow('symlink')
})

it.skipIf(process.platform === 'win32')('runs a mock sidecar with a clean environment and rejects bad protocol or raw output', async () => {
  const { root, bin } = fixture()
  vi.stubEnv('PRIVACY_SMOKE_CANARY', 'must-not-reach-child')
  const run = (spec: string, text: string) => {
    const file = join(bin, engine)
    put(file, `#!${process.execPath}
if (process.env.PRIVACY_SMOKE_CANARY) process.exit(2)
const results = {
  'engine.hello': { protocol_version: 'moran-privacy/1', offset_unit: 'utf16', spec_bundle_sha256: ${JSON.stringify(spec)} },
  'privacy.inspect': { findings_summary: { RRN: 1 }, segments: [{ text: ${JSON.stringify(text)} }] },
  'engine.shutdown': { ok: true }
}
require('node:readline').createInterface({ input: process.stdin }).on('line', line => {
  const { id, method } = JSON.parse(line)
  console.log(JSON.stringify({ jsonrpc: '2.0', id, result: results[method] }))
})`)
    chmodSync(file, 0o755)
    return smokePrivacyEngineBinary(root, mac, {})
  }
  const spec = loadEngineLock().spec_bundle_sha256
  expect(await run(spec, '[REDACTED_RRN]')).toEqual({ skipped: false })
  await expect(run('wrong', '[REDACTED_RRN]')).rejects.toThrow('hello')
  await expect(run(spec, '[REDACTED_RRN] 990101-1234567')).rejects.toThrow('inspect')
})

const realEngine = process.env.MORAN_PRIVACY_ENGINE_BIN || '/Users/mulkib/Desktop/repo/alias/crates/target/release/moran-privacy-engine'
it.skipIf(!existsSync(realEngine))('checks the real engine with an archived lock and unpacked executable', async () => {
  const { root, bin } = fixture()
  mkdirSync(bin, { recursive: true })
  copyFileSync(realEngine, join(bin, engine))
  const require = createRequire(import.meta.url)
  const builderRequire = createRequire(require.resolve('app-builder-lib/package.json'))
  const { createPackageWithOptions } = builderRequire('@electron/asar') as {
    createPackageWithOptions: (src: string, dest: string, options: { unpack: string }) => Promise<WriteStream>
  }
  const archive = join(scratch(), 'app.asar')
  await finished(await createPackageWithOptions(dirname(root), archive, { unpack: '**/moran-privacy-engine' }), { cleanup: true })
  expect(await smokePrivacyEngineBinary(join(archive, 'dsh'), mac, { MORAN_PRIVACY_REQUIRE_ENGINE_SMOKE: '1' }))
    .toEqual({ skipped: false })
})
