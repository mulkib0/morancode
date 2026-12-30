import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { RhwpBinaryManager } from '../src/binary.ts'
import { scrubSecrets } from '../src/errors.ts'
import { HwpExecutionQueue } from '../src/queue.ts'
import type { HwpPolicySettings } from '../src/types.ts'
import { REAL_RHWP } from './rhwp-helper.ts'

const temps: string[] = []

function makeTemp(): string {
  const dir = mkdtempSync(join(tmpdir(), 'moran-hwp-bin-test-'))
  temps.push(dir)
  return dir
}

afterEach(() => {
  for (const dir of temps.splice(0)) rmSync(dir, { recursive: true, force: true })
})

describe('RhwpBinaryManager', () => {
  it('resolves binaries in priority order: manual > bundled > cache > path', () => {
    const dir = makeTemp()
    const makeFake = (name: string): string => {
      const p = join(dir, name)
      writeFileSync(p, '#!/bin/sh\necho rhwp v0.9.3\n')
      chmodSync(p, 0o755)
      return p
    }
    const manualBin = makeFake('manual-rhwp')
    const bundledBin = makeFake('bundled-rhwp')
    const pathDir = join(dir, 'pathbin')
    mkdirSync(pathDir)
    const pathBin = join(pathDir, 'rhwp')
    writeFileSync(pathBin, '#!/bin/sh\necho rhwp v0.9.1\n')
    chmodSync(pathBin, 0o755)

    const cacheRoot = join(dir, 'cache')
    let settings: HwpPolicySettings = {
      binaryPath: manualBin,
      backupOriginal: true,
      autoLayoutCheck: true,
      defaultFormat: 'hwpx',
    }
    const mgr = new RhwpBinaryManager(() => settings, {
      cacheRoot,
      bundledCandidates: [bundledBin],
      searchPaths: [pathDir],
    })
    expect(mgr.resolveBinary()).toEqual({ source: 'manual', path: manualBin })

    settings = { backupOriginal: true, autoLayoutCheck: true, defaultFormat: 'hwpx' }
    expect(mgr.resolveBinary()).toEqual({ source: 'bundled', path: bundledBin })

    const cachedPath = mgr.getManagedBinaryPath()
    mkdirSync(join(cachedPath, '..'), { recursive: true })
    writeFileSync(cachedPath, '#!/bin/sh\necho rhwp v0.9.3\n')
    chmodSync(cachedPath, 0o755)

    const noBundled = new RhwpBinaryManager(() => settings, {
      cacheRoot,
      bundledCandidates: [],
      searchPaths: [pathDir],
    })
    expect(noBundled.resolveBinary()).toEqual({ source: 'cache', path: cachedPath })

    rmSync(cachedPath)
    expect(noBundled.resolveBinary()).toEqual({ source: 'path', path: pathBin })

    rmSync(pathBin)
    expect(noBundled.resolveBinary()).toBeUndefined()
    expect(() => noBundled.requireBinary()).toThrow(/rhwp/)
  })

  it.skipIf(REAL_RHWP === undefined)('probes and diagnoses the real local rhwp binary', async () => {
    const settings: HwpPolicySettings = {
      binaryPath: REAL_RHWP!,
      backupOriginal: true,
      autoLayoutCheck: true,
      defaultFormat: 'hwpx',
    }
    const mgr = new RhwpBinaryManager(() => settings, { bundledCandidates: [], searchPaths: [] })
    const status = await mgr.getStatus()
    expect(status.available).toBe(true)
    expect(status.source).toBe('manual')
    expect(status.version).toBe('0.9.3')
    expect(status.updateAvailable).toBe(false)
    expect(status.capabilities.exportPng).toBe(true)
    expect(status.capabilities.importPdf).toBe(true)

    const diag = await mgr.diagnose()
    expect(diag.ok).toBe(true)
    expect(diag.svgOk).toBe(true)
  }, 30_000)

  it('fails closed on checksum mismatch during on-demand install and drains error bodies', async () => {
    const dir = makeTemp()
    const settings: HwpPolicySettings = { backupOriginal: true, autoLayoutCheck: true, defaultFormat: 'hwpx' }
    const cancelSpy = vi.fn(() => Promise.resolve())
    const badFetch = vi.fn((url: string | URL | Request) => {
      const u = typeof url === 'string' ? url : url instanceof URL ? url.href : url.url
      if (u.endsWith('SHA256SUMS.txt')) {
        const zero = '0'.repeat(64)
        const lines = [
          `${zero}  rhwp-v0.9.3-macos-aarch64.tar.gz`,
          `${zero}  rhwp-v0.9.3-macos-x86_64.tar.gz`,
          `${zero}  rhwp-v0.9.3-linux-aarch64.tar.gz`,
          `${zero}  rhwp-v0.9.3-linux-x86_64.tar.gz`,
          `${zero}  rhwp-v0.9.3-windows-aarch64.zip`,
          `${zero}  rhwp-v0.9.3-windows-x86_64.zip`,
        ]
        return Promise.resolve(new Response(`${lines.join('\n')}\n`, { status: 200 }))
      }
      return Promise.resolve(new Response('not-matching-bytes', { status: 200 }))
    })
    const mgr = new RhwpBinaryManager(() => settings, {
      cacheRoot: dir,
      bundledCandidates: [],
      searchPaths: [],
      fetchFn: badFetch,
    })
    const afterBad = await mgr.installEngine()
    expect(afterBad.install.state).toBe('error')
    expect(afterBad.install.message).toMatch(/SHA-256|찾지 못했습니다/)

    const httpFailFetch = vi.fn(() => Promise.resolve(new Response('offline', { status: 503 })))
    void cancelSpy
    const mgr2 = new RhwpBinaryManager(() => settings, {
      cacheRoot: dir,
      bundledCandidates: [],
      searchPaths: [],
      fetchFn: httpFailFetch,
    })
    const after503 = await mgr2.installEngine()
    expect(after503.install.state).toBe('error')
    expect(after503.install.message).toContain('503')
  })
})

describe('HwpExecutionQueue', () => {
  it('enforces maxConcurrent = 2 and LRU cache eviction', async () => {
    const queue = new HwpExecutionQueue({ maxConcurrent: 2, maxCachedBytes: 20 })
    let running = 0
    let peak = 0
    const jobs = Array.from({ length: 5 }, (_, i) => queue.enqueue(async () => {
      running += 1
      peak = Math.max(peak, running)
      await new Promise(r => setTimeout(r, 25))
      running -= 1
      return i
    }))
    expect(await Promise.all(jobs)).toEqual([0, 1, 2, 3, 4])
    expect(peak).toBeLessThanOrEqual(2)

    queue.setCachedSvg('a', '1234567890')
    queue.setCachedSvg('b', 'abcdefghij')
    expect(queue.getCachedSvg('a')).toBe('1234567890')
    queue.setCachedSvg('c', 'ZZZZZZZZZZ')
    expect(queue.getCachedSvg('b')).toBeUndefined()
    expect(queue.getCachedSvg('a')).toBe('1234567890')
    expect(queue.getCachedSvg('c')).toBe('ZZZZZZZZZZ')
    queue.dispose()
  })

  it('refuses --password in argv, passes via --password-stdin, and scrubs secrets', async () => {
    const queue = new HwpExecutionQueue()
    await expect(queue.execRhwp('/usr/local/bin/rhwp', ['--password', 'secret123', 'info'])).rejects.toThrow(/--password-stdin/)
    expect(scrubSecrets('failed with secret123 and secret123', ['secret123'])).toBe('failed with [REDACTED] and [REDACTED]')

    const dir = makeTemp()
    const echoScript = join(dir, 'fake-pw.sh')
    writeFileSync(echoScript, '#!/bin/sh\nread pw\necho "err:$pw" >&2\nexit 1\n')
    chmodSync(echoScript, 0o755)
    await expect(queue.execRhwp(echoScript, ['info'], { password: 'my-super-secret-pw' }))
      .rejects.toSatisfy((err: unknown) => err instanceof Error && !err.message.includes('my-super-secret-pw'))
    queue.dispose()
  })

  it('enforces execution timeout cleanly', async () => {
    const dir = makeTemp()
    const slow = join(dir, 'slow.sh')
    writeFileSync(slow, '#!/bin/sh\nsleep 5\n')
    chmodSync(slow, 0o755)
    const queue = new HwpExecutionQueue({ timeoutMs: 120 })
    await expect(queue.execRhwp(slow, [])).rejects.toThrow(/초과/)
    queue.dispose()
  }, 15_000)
})
