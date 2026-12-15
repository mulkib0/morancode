/** Windows 판의 업데이트 피드 파일: 만든 채널 파일을 electron-updater가 그대로 읽고, 블록 지도가 판별 폴더의 설치 파일 옆에 놓인다. */
import { createHash } from 'node:crypto'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { gzipSync } from 'node:zlib'
import { GenericProvider } from 'electron-updater/out/providers/GenericProvider.js'
import { parseUpdateInfo } from 'electron-updater/out/providers/Provider.js'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { MORAN_APP_VERSION } from '../scripts/moran-app.mjs'
import { resolveMoranUpdateFeed } from '../scripts/moran-update-feed.mjs'
import {
  MORAN_UPDATE_FEED_CHANNELS, moranWindowsFeedDocument, moranWindowsFeedKey, moranWindowsInstallerKey, writeMoranWindowsUpdateFeed,
} from '../scripts/moran-update-feed-file.mjs'

const INSTALLER = Buffer.from('MoRanCode Desktop installer fixture')
const SHA512 = createHash('sha512').update(INSTALLER).digest('base64')
const blockmap = (sizes: number[]): Buffer => gzipSync(JSON.stringify({ version: '2', files: [{ name: 'file', offset: 0, checksums: sizes.map(() => 'x'), sizes }] }))

let directory: string
let installer: string
let map: string
beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), 'moran-feed-'))
  installer = join(directory, 'morancode-desktop-1.0.200-win-x64-unsigned.exe')
  map = `${installer}.blockmap`
  await writeFile(installer, INSTALLER)
  await writeFile(map, blockmap([20, INSTALLER.length - 20]))
})
afterEach(async () => { await rm(directory, { recursive: true, force: true }) })

describe('피드 파일의 자리', () => {
  it('채널 파일은 설치본에 실린 피드 주소 아래에, 설치 파일은 판별 폴더에 둔다', () => {
    const packaged = resolveMoranUpdateFeed({}, 'win32', 'x64', true)
    for (const channel of MORAN_UPDATE_FEED_CHANNELS) {
      expect(`https://dl.moran.school/${moranWindowsFeedKey(channel)}`).toBe(`${packaged!.publicUrl}${channel}.yml`)
    }
    expect(moranWindowsInstallerKey('1.0.200')).toBe('releases/desktop/v1.0.200/morancode-desktop-1.0.200-win-x64.exe')
  })

  it('semver가 아닌 버전과 모르는 채널은 거절한다', () => {
    expect(() => moranWindowsInstallerKey('1.0')).toThrow(/invalid app version/u)
    expect(() => moranWindowsInstallerKey('v1.0.200')).toThrow(/invalid app version/u)
    expect(() => moranWindowsFeedKey('beta' as 'stable')).toThrow(/unknown channel/u)
  })
})

describe('피드 만들기', () => {
  it('R2 키와 같은 모양으로 블록 지도와 두 채널 파일을 올리는 순서대로 쓴다', async () => {
    const out = join(directory, 'out')
    const feed = await writeMoranWindowsUpdateFeed({ installer, blockmap: map, out, version: '1.0.200', releaseDate: new Date('2026-12-15T00:00:00Z') })
    expect(feed).toMatchObject({ version: '1.0.200', size: INSTALLER.length, sha512: SHA512,
      installerKey: 'releases/desktop/v1.0.200/morancode-desktop-1.0.200-win-x64.exe' })
    expect(feed.files.map(file => file.key)).toEqual([
      'releases/desktop/v1.0.200/morancode-desktop-1.0.200-win-x64.exe.blockmap',
      'releases/desktop/feeds/win-x64/stable.yml',
      'releases/desktop/feeds/win-x64/nightly.yml',
    ])
    expect(await readFile(join(out, 'releases/desktop/v1.0.200/morancode-desktop-1.0.200-win-x64.exe.blockmap'))).toEqual(await readFile(map))
    const stable = await readFile(join(out, 'releases/desktop/feeds/win-x64/stable.yml'), 'utf8')
    expect(await readFile(join(out, 'releases/desktop/feeds/win-x64/nightly.yml'), 'utf8')).toBe(stable)
    expect(stable).toBe(moranWindowsFeedDocument({ version: '1.0.200', sha512: SHA512, size: INSTALLER.length, releaseDate: new Date('2026-12-15T00:00:00Z') }))
  })

  it('버전을 주지 않으면 이 체크아웃의 앱 버전으로 낸다', async () => {
    const feed = await writeMoranWindowsUpdateFeed({ installer, blockmap: map, out: join(directory, 'out') })
    expect(feed.version).toBe(MORAN_APP_VERSION)
  })

  it('다른 설치 파일의 블록 지도와 읽을 수 없는 블록 지도는 아무것도 쓰기 전에 거절한다', async () => {
    const out = join(directory, 'out')
    await writeFile(map, blockmap([INSTALLER.length + 1]))
    await expect(writeMoranWindowsUpdateFeed({ installer, blockmap: map, out, version: '1.0.200' })).rejects.toThrow(/blockmap covers/u)
    await writeFile(map, 'not gzip')
    await expect(writeMoranWindowsUpdateFeed({ installer, blockmap: map, out, version: '1.0.200' })).rejects.toThrow(/blockmap is not readable/u)
    await expect(readFile(join(out, 'releases/desktop/feeds/win-x64/stable.yml'))).rejects.toThrow(/ENOENT/u)
  })

  it('SHA-512나 크기가 틀린 채널 파일은 만들지 않는다', () => {
    const release = { version: '1.0.200', sha512: SHA512, size: 1, releaseDate: new Date(0) }
    expect(() => moranWindowsFeedDocument({ ...release, sha512: 'abc' })).toThrow(/sha512/u)
    expect(() => moranWindowsFeedDocument({ ...release, size: 0 })).toThrow(/size/u)
  })
})

describe('electron-updater가 읽는 채널 파일', () => {
  it('설치본의 피드 주소에서 받은 채널 파일이 판별 폴더의 설치 파일과 두 판의 블록 지도를 가리킨다', async () => {
    const packaged = resolveMoranUpdateFeed({}, 'win32', 'x64', true)!
    const document = moranWindowsFeedDocument({ version: '1.0.200', sha512: SHA512, size: INSTALLER.length, releaseDate: new Date('2026-12-15T00:00:00Z') })
    const info = parseUpdateInfo(document, 'stable.yml', new URL('stable.yml', packaged.publicUrl))
    expect(info.version).toBe('1.0.200')
    // 설치본과 같은 generic 공급자로 주소를 푼다. 네트워크는 쓰지 않는다.
    const provider = new GenericProvider({ provider: 'generic', url: packaged.publicUrl, channel: packaged.channel },
      { channel: 'stable', isAddNoCacheQuery: true } as never, { isUseMultipleRangeRequest: true, platform: 'win32', executor: undefined as never })
    const [file] = provider.resolveFiles(info)
    expect(file!.url.href).toBe('https://dl.moran.school/releases/desktop/v1.0.200/morancode-desktop-1.0.200-win-x64.exe')
    expect(file!.info).toMatchObject({ sha512: SHA512, size: INSTALLER.length })
    // 지금 판(1.0.199)과 새 판의 블록 지도: 주소 속 버전만 바꿔 읽으므로 판마다 설치 파일 옆에 블록 지도를 올려 둔다.
    expect((await provider.getBlockMapFiles(file!.url, '1.0.199', info.version)).map(url => url.href)).toEqual([
      'https://dl.moran.school/releases/desktop/v1.0.199/morancode-desktop-1.0.199-win-x64.exe.blockmap',
      'https://dl.moran.school/releases/desktop/v1.0.200/morancode-desktop-1.0.200-win-x64.exe.blockmap',
    ])
  })
})
