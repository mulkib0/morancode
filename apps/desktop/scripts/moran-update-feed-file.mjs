/**
 * MoRanCode Desktop Windows 판의 자동 업데이트 피드 파일을 만든다. 서명한 설치 파일로만 낸다:
 * 피드를 싣는 설치본은 서명된 판뿐이고, 업데이터가 게시자 서명을 확인하므로 서명 없는 설치 파일은 받아도 설치되지 않는다.
 *
 * 설치본은 `https://dl.moran.school/releases/desktop/feeds/win-x64/<채널>.yml`을 읽어 새 버전을 알고(`moran-update-feed.mjs`),
 * 거기 적힌 주소에서 설치 파일을 받아 SHA-512를 맞춰 본 뒤 설치한다. 이 스크립트는 만든 설치 파일에서 그 채널 파일을 쓴다.
 * electron-builder가 산출물 폴더에 같이 쓰는 `<채널>.yml`은 설치 파일을 상대 주소로 적어, 판별 폴더에 둔 설치 파일을 가리키지 못하므로 쓰지 않는다.
 *
 * 출력 폴더는 R2 버킷(`morancode-dl` = `dl.moran.school`)의 키와 같은 모양이다:
 *
 * - `releases/desktop/v<버전>/morancode-desktop-<버전>-win-x64.exe.blockmap`: 차분 내려받기용 블록 지도. 설치 파일 옆에 둔다.
 *   업데이터는 새 판과 지금 판의 블록 지도를 견줘 달라진 블록만 받고, 어느 한쪽이 없으면 설치 파일을 통째로 받는다.
 * - `releases/desktop/feeds/win-x64/stable.yml`, `nightly.yml`: 채널 파일. 판을 한 줄기로만 내므로 두 채널에 같은 내용을 낸다
 *   (설정의 "업데이트 채널"을 어느 쪽으로 두어도 같은 판을 받는다).
 *
 * 올리는 순서: 설치 파일(`v<버전>/morancode-desktop-<버전>-win-x64.exe`) → 블록 지도 → 채널 파일(맨 끝).
 * 채널 파일이 올라간 때부터 설치본이 새 버전을 알리므로, 설치 파일이 그 주소에서 받아지는 것을 확인한 뒤에 올린다.
 * 채널 파일은 짧은 Cache-Control(`public, max-age=60`)로, 블록 지도는 설치 파일과 같이 `immutable`로 올린다.
 *
 * 쓰는 법: `node apps/desktop/scripts/moran-update-feed-file.mjs --installer <exe> --blockmap <exe.blockmap> --out <폴더>`
 */

import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { copyFile, mkdir, readFile, stat, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { gunzipSync } from 'node:zlib'
import { dump } from 'js-yaml'
import { valid } from 'semver'
import { MORAN_APP_VERSION, moranArtifactName } from './moran-app.mjs'
import { MORAN_UPDATE_FEED_DEFAULT_URL, MORAN_UPDATE_FEED_HOST } from './moran-update-feed.mjs'

/** 채널 파일을 내는 채널. 순서는 올리는 순서다. */
export const MORAN_UPDATE_FEED_CHANNELS = ['stable', 'nightly']

/** 이 스크립트가 피드를 만드는 대상. */
export const MORAN_UPDATE_FEED_TARGET = 'win-x64'

/** 판별 파일을 두는 R2 키 앞부분. 그 아래 `v<버전>/`에 설치 파일과 블록 지도가 있다. */
export const MORAN_RELEASE_KEY_PREFIX = 'releases/desktop'

function assertVersion(version) {
  if (valid(version) !== version) throw new Error(`moran update feed: invalid app version ${JSON.stringify(version)}`)
}

/**
 * @param {string} version - 앱 버전.
 * @returns {string} 공개 설치 파일 이름(`morancode-desktop-<버전>-win-x64.exe`).
 */
export function moranWindowsInstallerName(version) {
  assertVersion(version)
  return moranArtifactName(version, MORAN_UPDATE_FEED_TARGET, '', 'exe')
}

/**
 * @param {string} version - 앱 버전.
 * @returns {string} 설치 파일의 R2 키. 블록 지도는 여기에 `.blockmap`을 붙인 키다.
 */
export function moranWindowsInstallerKey(version) {
  return `${MORAN_RELEASE_KEY_PREFIX}/v${version}/${moranWindowsInstallerName(version)}`
}

/**
 * @param {'stable' | 'nightly'} channel - 채널.
 * @returns {string} 채널 파일의 R2 키. 설치본에 실린 기본 피드 주소와 같은 자리다.
 */
export function moranWindowsFeedKey(channel) {
  if (!MORAN_UPDATE_FEED_CHANNELS.includes(channel)) throw new Error(`moran update feed: unknown channel ${JSON.stringify(channel)}`)
  const base = new URL(MORAN_UPDATE_FEED_DEFAULT_URL).pathname.replace(/^\/+|\/+$/gu, '')
  return `${base}/${MORAN_UPDATE_FEED_TARGET}/${channel}.yml`
}

/**
 * 채널 파일의 내용. 설치 파일 주소를 절대 주소로 적어, 피드 폴더와 판별 폴더가 달라도 업데이터가 그대로 받는다.
 * @param {{ version: string, sha512: string, size: number, releaseDate: Date }} release - 앱 버전, 설치 파일의 SHA-512(base64)·바이트 수, 낸 때.
 * @returns {string} electron-updater가 읽는 YAML.
 */
export function moranWindowsFeedDocument(release) {
  const { version, sha512, size, releaseDate } = release
  if (!/^[A-Za-z0-9+/]{86}==$/u.test(sha512)) throw new Error('moran update feed: sha512 must be a base64 SHA-512 digest')
  if (!Number.isSafeInteger(size) || size <= 0) throw new Error('moran update feed: installer size must be a positive integer')
  const url = `https://${MORAN_UPDATE_FEED_HOST}/${moranWindowsInstallerKey(version)}`
  return dump({ version, files: [{ url, sha512, size }], path: url, sha512, releaseDate: releaseDate.toISOString() }, { lineWidth: -1 })
}

async function fileDigest(path) {
  const hash = createHash('sha512')
  for await (const chunk of createReadStream(path)) hash.update(chunk)
  return hash.digest('base64')
}

/**
 * 블록 지도가 이 설치 파일의 것인지 본다: 블록 크기의 합이 설치 파일 크기와 같아야 한다.
 * 다른 판의 블록 지도를 올리면 차분 내려받기가 번번이 깨진 파일을 만들고 통째 받기로 돌아간다.
 * @param {Buffer} blockmap - gzip으로 묶인 블록 지도.
 * @param {number} size - 설치 파일 바이트 수.
 */
function assertBlockmapCovers(blockmap, size) {
  let covered
  try {
    const { files } = JSON.parse(gunzipSync(blockmap).toString('utf8'))
    covered = files.length === 1 ? files[0].sizes.reduce((sum, length) => sum + length, 0) : undefined
  } catch (error) {
    throw new Error(`moran update feed: blockmap is not readable: ${error instanceof Error ? error.message : String(error)}`)
  }
  if (covered !== size) throw new Error(`moran update feed: blockmap covers ${String(covered)} bytes but the installer has ${String(size)}`)
}

/**
 * 설치 파일에서 채널 파일을 만들고 블록 지도를 공개 이름으로 옮겨, R2 키와 같은 모양으로 `out` 아래에 쓴다.
 * @param {{ installer: string, blockmap: string, out: string, version?: string, releaseDate?: Date }} options - 설치 파일, 그 블록 지도, 출력 폴더. 버전은 기본이 이 체크아웃의 앱 버전.
 * @returns {Promise<{ version: string, installerKey: string, size: number, sha512: string, files: { key: string, path: string }[] }>} 쓴 파일(올리는 순서)과 설치 파일을 올릴 키.
 */
export async function writeMoranWindowsUpdateFeed(options) {
  const { installer, blockmap, out, version = MORAN_APP_VERSION, releaseDate = new Date() } = options
  const installerKey = moranWindowsInstallerKey(version)
  const details = await stat(installer)
  if (!details.isFile()) throw new Error(`moran update feed: ${installer} is not a file`)
  assertBlockmapCovers(await readFile(blockmap), details.size)
  const sha512 = await fileDigest(installer)
  const document = moranWindowsFeedDocument({ version, sha512, size: details.size, releaseDate })
  const files = []
  const place = async (key, write) => {
    const path = join(out, ...key.split('/'))
    await mkdir(dirname(path), { recursive: true })
    await write(path)
    files.push({ key, path })
  }
  await place(`${installerKey}.blockmap`, path => copyFile(blockmap, path))
  for (const channel of MORAN_UPDATE_FEED_CHANNELS) await place(moranWindowsFeedKey(channel), path => writeFile(path, document))
  return { version, installerKey, size: details.size, sha512, files }
}

if (process.argv[1] !== undefined && resolve(process.argv[1]) === import.meta.filename) {
  const { values } = parseArgs({ options: { installer: { type: 'string' }, blockmap: { type: 'string' }, out: { type: 'string' } } })
  if (values.installer === undefined || values.blockmap === undefined || values.out === undefined) {
    throw new Error('usage: moran-update-feed-file.mjs --installer <exe> --blockmap <exe.blockmap> --out <directory>')
  }
  const feed = await writeMoranWindowsUpdateFeed({ installer: values.installer, blockmap: values.blockmap, out: values.out })
  process.stdout.write(`moran update feed: ${feed.version}, installer ${feed.installerKey} (${String(feed.size)} bytes)\n`)
  for (const file of feed.files) process.stdout.write(`  ${file.key}\n`)
}
