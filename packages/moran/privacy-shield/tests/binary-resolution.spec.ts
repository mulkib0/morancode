import { createHash } from 'node:crypto'
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import { loadEngineLock, resolveEngineBinary, toUnpackedAsarPath, verifyResolvedEngineBinary } from '../src/engine/binary.ts'
import { EngineSupervisor } from '../src/engine/supervisor.ts'

const roots: string[] = []
function root() {
  const path = mkdtempSync(join(tmpdir(), 'privacy-resolution-'))
  roots.push(path)
  vi.stubEnv('MORAN_PRIVACY_ENGINE_BIN', '')
  return path
}

afterEach(() => {
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
  for (const path of roots.splice(0)) rmSync(path, { recursive: true, force: true })
})

it.each([
  ['/Applications/Test.app/app.asar/dsh', '/Applications/Test.app/app.asar.unpacked/dsh'],
  ['C:\\App\\app.asar\\dsh', 'C:\\App\\app.asar.unpacked\\dsh'],
  ['/outer.asar/app.asar/nested.asar/a', '/outer.asar/app.asar.unpacked/nested.asar/a'],
  ['/app.asar.unpacked/dsh', '/app.asar.unpacked/dsh'],
  ['/myapp.asar/dsh', '/myapp.asar/dsh'],
])('resolves the physical path of %s', (input, expected) => {
  expect(toUnpackedAsarPath(input)).toBe(expected)
})

const target = { platform: 'darwin', arch: 'arm64' } as const
const key = 'darwin-arm64'
const engine = 'moran-privacy-engine'
const ort = 'libonnxruntime.1.31.1.dylib'

function binaries(pkg: string) {
  const bin = join(pkg, 'bin', key)
  mkdirSync(bin, { recursive: true })
  for (const file of [engine, ort]) writeFileSync(join(bin, file), file)
  return bin
}

it('prefers the physical sibling, then resourcesPath, and keeps ORT beside the engine', () => {
  const resources = root()
  const pkg = join(resources, 'app.asar', 'other')
  const physical = binaries(toUnpackedAsarPath(pkg))
  const fallback = binaries(join(resources, 'app.asar.unpacked/dsh/node_modules/@morancode/privacy-shield'))
  const virtual = binaries(pkg)
  const original = Object.getOwnPropertyDescriptor(process, 'resourcesPath')
  Object.defineProperty(process, 'resourcesPath', { configurable: true, value: resources })
  try {
    for (const dir of [physical, fallback, virtual]) {
      expect(resolveEngineBinary({ ...target, packageRoot: pkg })).toMatchObject({
        source: 'bundled', binaryPath: join(dir, engine),
        ...(dir === virtual ? {} : { ortPath: join(dir, ort) }),
      })
      rmSync(dir, { recursive: true })
    }
  } finally {
    if (original) Object.defineProperty(process, 'resourcesPath', original)
    else Reflect.deleteProperty(process, 'resourcesPath')
  }
})

it('loads the signed copy independently of the default cache and verifies every file', async () => {
  const pkg = root()
  const bin = binaries(pkg)
  const original = loadEngineLock()
  const files = original.targets[key]!.files.map(pin => ({
    ...pin, bytes: pin.filename.length, sha256: createHash('sha256').update(pin.filename).digest('hex'),
  }))
  mkdirSync(join(pkg, 'runtime'))
  writeFileSync(join(pkg, 'runtime/engine-lock.json'), JSON.stringify({
    ...original, targets: { [key]: { ...original.targets[key], files } },
  }))
  const engineLock = loadEngineLock(pkg)
  expect(loadEngineLock()).toBe(original)
  expect(engineLock.targets[key]!.files).toEqual(files)
  const binary = resolveEngineBinary({ ...target, packageRoot: pkg, engineLock })
  await expect(verifyResolvedEngineBinary(binary, undefined, { strictPins: true })).resolves.toBeUndefined()
  writeFileSync(join(bin, ort), 'x'.repeat(ort.length))
  await expect(verifyResolvedEngineBinary(binary)).rejects.toThrow('SHA-256')
  writeFileSync(join(bin, ort), 'x')
  await expect(verifyResolvedEngineBinary(binary)).rejects.toThrow('크기')
  rmSync(join(bin, ort))
  await expect(verifyResolvedEngineBinary(binary)).rejects.toThrow('누락')
})

function developmentLock(pin: { bytes: number | null; sha256: string | null }) {
  const engineLock = loadEngineLock()
  const entry = engineLock.targets[key]!
  const files = entry.files.map(file => ({ ...file, ...pin }))
  return { ...engineLock, targets: { [key]: { ...entry, files } } }
}

it.each([
  { bytes: null, sha256: '0'.repeat(64), mismatch: 'SHA-256' },
  { bytes: 1, sha256: null, mismatch: '크기' },
])('checks the available $mismatch pin even when the other is missing', async ({ bytes, sha256, mismatch }) => {
  const pkg = root()
  binaries(pkg)
  const binary = resolveEngineBinary({ ...target, packageRoot: pkg, engineLock: developmentLock({ bytes, sha256 }) })
  await expect(verifyResolvedEngineBinary(binary)).rejects.toThrow(mismatch)
  await expect(verifyResolvedEngineBinary(binary, undefined, { strictPins: true })).rejects.toThrow('검증값 누락')
})

it('accepts unpinned development files only outside strict mode', async () => {
  const pkg = root()
  binaries(pkg)
  const engineLock = developmentLock({ bytes: null, sha256: null })
  const binary = resolveEngineBinary({ ...target, packageRoot: pkg, engineLock })
  await expect(verifyResolvedEngineBinary(binary)).resolves.toBeUndefined()
  await expect(verifyResolvedEngineBinary(binary, undefined, { strictPins: true })).rejects.toThrow('검증값 누락')
})

it('rejects incomplete pins before spawning an unpacked Electron sidecar', async () => {
  const pkg = join(root(), 'app.asar', 'dsh', 'node_modules', '@morancode', 'privacy-shield')
  binaries(toUnpackedAsarPath(pkg))
  const supervisor = new EngineSupervisor({
    engineLock: developmentLock({ bytes: null, sha256: null }),
    resolveBinaryOptions: () => ({ ...target, packageRoot: pkg }),
  })
  const original = Object.getOwnPropertyDescriptor(process.versions, 'electron')
  Object.defineProperty(process.versions, 'electron', { configurable: true, value: 'test' })
  try {
    await expect(supervisor.ensureStarted()).rejects.toThrow('검증값 누락')
    expect(supervisor.currentGeneration).toBe(0)
  } finally {
    if (original) Object.defineProperty(process.versions, 'electron', original)
    else Reflect.deleteProperty(process.versions, 'electron')
    await supervisor.dispose()
  }
})

it.skipIf(process.platform === 'win32')('rejects even an unpinned engine symlink', async () => {
  const pkg = root()
  const bin = binaries(pkg)
  rmSync(join(bin, engine))
  symlinkSync(ort, join(bin, engine))
  await expect(verifyResolvedEngineBinary(resolveEngineBinary({ ...target, packageRoot: pkg }))).rejects.toThrow('일반 파일')
})
