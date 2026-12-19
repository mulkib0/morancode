import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'
import { moranMessages } from '../src/moran/messages.ts'
import { createMoranUpdateNotice } from '../src/moran/update-notice.ts'
import { prepareMoranUpdate } from '../src/moran/verified-update.ts'

it.each([0, 1])('only opens after explicit consent (%i)', async (response) => {
  const launch = vi.fn(async () => {})
  const prepare = vi.fn(async () => launch)
  const openExternal = vi.fn(async () => {})
  const notice = createMoranUpdateNotice({
    automatic: true, currentVersion: '1.0.127', prepare, openExternal,
    messages: () => moranMessages('ko').shell,
    fetchImpl: async () => new Response('1.0.128'),
    show: async (options) => {
      expect(prepare).toHaveBeenCalledWith('1.0.128')
      expect(launch).not.toHaveBeenCalled()
      expect(options.defaultId).toBe(1)
      return { response, checkboxChecked: false }
    },
  })
  await notice.check()
  expect(launch).toHaveBeenCalledTimes(response === 0 ? 1 : 0)
  expect(openExternal).not.toHaveBeenCalled()
})

it('rejects forged metadata before fetching the installer', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'verified-update-'))
  const request = vi.fn(async () => new Response(`${'a'.repeat(64)} ${'A'.repeat(88)}`, { headers: { 'content-length': '153' } }))
  vi.stubGlobal('fetch', request)
  try {
    await expect(prepareMoranUpdate('1.0.128', directory, async () => '', 'win-x64.exe')).rejects.toThrow('Invalid update signature')
    expect(request).toHaveBeenCalledTimes(1)
  } finally {
    vi.unstubAllGlobals()
    await rm(directory, { recursive: true })
  }
})
