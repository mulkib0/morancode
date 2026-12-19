import { createHash, verify } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { mkdir, open, rename, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { MORAN_DOWNLOAD_PAGE_URL } from './config.ts'

const publicKey = `-----BEGIN PUBLIC KEY-----
MCowBQYDK2VwAyEAoqnX4cgGgg2/nTHUTzAFMkovQrMa5sYKw6bce41wnr4=
-----END PUBLIC KEY-----`
const limit = 600 * 1024 * 1024

async function digest(path: string): Promise<string> {
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(path)) {
    if (!Buffer.isBuffer(chunk)) throw new Error('Expected binary update data')
    hash.update(chunk)
  }
  return hash.digest('hex')
}

/**
 * Download only the signed release for this installation. Recheck the cache after consent.
 * @param version - Newer release reported by VERSION.
 * @param directory - Private app update cache.
 * @param launch - Open the verified file with the system installer.
 * @param target - Platform-specific installer suffix.
 * @returns A deferred launch action.
 */
export async function prepareMoranUpdate(
  version: string, directory: string, launch: (path: string) => Promise<string>,
  target: 'win-x64.exe' | 'mac-arm64.dmg',
): Promise<() => Promise<void>> {
  if (!/^1\.0\.\d+$/u.test(version)) throw new Error('Invalid release')
  const name = `morancode-desktop-${version}-${target}`
  const url = new URL(`../v${version}/${name}`, MORAN_DOWNLOAD_PAGE_URL)
  const metadata = await fetch(`${url.href}.sig`, { redirect: 'error', signal: AbortSignal.timeout(15000) })
  if (!metadata.ok || Number(metadata.headers.get('content-length')) !== 153) throw new Error('Missing update signature')
  const [expected = '', signature = ''] = (await metadata.text()).split(' ')
  if (!/^[a-f0-9]{64}$/u.test(expected)
    || !verify(null, Buffer.from(`${expected}  ${name}\n`), publicKey, Buffer.from(signature, 'base64'))) {
    throw new Error('Invalid update signature')
  }
  await mkdir(directory, { recursive: true, mode: 0o700 })
  const path = join(directory, `installer.${target.endsWith('.exe') ? 'exe' : 'dmg'}`)
  if (await digest(path).catch(() => '') !== expected) {
    const response = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(900000) })
    if (!response.ok || !response.body) throw new Error('Update unavailable')
    const part = `${path}.part`
    await rm(part, { force: true })
    try {
      const file = await open(part, 'wx', 0o600)
      try {
        let bytes = 0
        for await (const chunk of response.body) {
          bytes += chunk.byteLength
          if (bytes > limit) throw new Error('Update too large')
          await file.writeFile(chunk)
        }
      } finally {
        await file.close()
      }
      if (await digest(part) !== expected) throw new Error('Update checksum mismatch')
      await rename(part, path)
    } finally {
      await rm(part, { force: true })
    }
  }
  return async () => {
    if (await digest(path) !== expected) throw new Error('Update changed')
    const error = await launch(path)
    if (error) throw new Error(error)
  }
}
