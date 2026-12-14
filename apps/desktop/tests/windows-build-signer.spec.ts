// MoRan: 빌더 서명 앞의 서명 캐시(scripts/windows-build-signer.mjs).
import { expect, it, vi } from 'vitest'
import { createWindowsBuildSigner, windowsSigningIsMetered } from '../scripts/windows-build-signer.mjs'

const task = (path: string) => ({ path, hash: 'sha256', isNest: false })

it('treats both SSL.com eSigner signers as metered and the USB token as free', () => {
  expect(windowsSigningIsMetered(undefined)).toBe(false)
  expect(windowsSigningIsMetered('token')).toBe(false)
  expect(windowsSigningIsMetered('esigner-cka')).toBe(true)
  expect(windowsSigningIsMetered('esigner-codesigntool')).toBe(true)
  expect(() => windowsSigningIsMetered('pfx')).toThrow(/DSH_DESKTOP_WINDOWS_SIGNER/u)
})

it('verifies runtime copies, signs per-build outputs directly and sends everything else through one cache', async () => {
  const order: string[] = []
  const sign = vi.fn(async ({ path }: { path: string }) => { order.push(`sign:${path}`) })
  const cached = vi.fn(async ({ path }: { path: string }) => { order.push(`cache:${path}`) })
  const open = vi.fn(async () => cached)
  const signer = createWindowsBuildSigner({ sign, open,
    preserve: async path => path.startsWith('runtime/'),
    uncached: path => path === 'app.exe' || path === 'setup.exe' })
  await Promise.all(['runtime/python.exe', 'ffmpeg.dll', 'app.exe', 'elevate.exe', 'setup.exe'].map(path => signer(task(path))))
  expect(order).toEqual(['cache:ffmpeg.dll', 'sign:app.exe', 'cache:elevate.exe', 'sign:setup.exe'])
  expect(open).toHaveBeenCalledOnce()
})

it('does not open the cache until a file needs it', async () => {
  const open = vi.fn(async () => async () => {})
  const signer = createWindowsBuildSigner({ sign: async () => {}, open, preserve: async () => false, uncached: () => true })
  await signer(task('setup.exe'))
  expect(open).not.toHaveBeenCalled()
})

it.each(['preserve', 'sign', 'cache', 'open'])('stops every queued file after a %s failure', async (failure) => {
  const sign = vi.fn(async () => { if (failure === 'sign') throw new Error('sign failed') })
  const cached = vi.fn(async () => { if (failure === 'cache') throw new Error('cache failed') })
  const signer = createWindowsBuildSigner({ sign,
    open: async () => { if (failure === 'open') throw new Error('open failed'); return cached },
    preserve: async () => { if (failure === 'preserve') throw new Error('preserve failed'); return false },
    uncached: path => path === 'app.exe' })
  const first = signer(task(failure === 'sign' ? 'app.exe' : 'ffmpeg.dll'))
  const second = signer(task('app.exe'))
  await expect(first).rejects.toThrow(`${failure} failed`)
  await expect(second).rejects.toThrow(`${failure} failed`)
  expect(sign.mock.calls.length + cached.mock.calls.length).toBe(failure === 'preserve' || failure === 'open' ? 0 : 1)
})
