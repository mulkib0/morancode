/**
 * MoRanCode Desktop의 자동 업데이트 피드 주소(패키징 때 한 번 정한다).
 *
 * 빌드에 피드가 정해지면 electron-builder가 그 주소를 `app-update.yml`에 적어 싣고, 설치본은 그 파일이 있을 때만
 * 스스로 업데이트를 내려받아 설치한다(`src/moran/auto-update.ts`). 피드가 없는 설치본은 새 버전 알림만 띄운다.
 *
 * - Windows: 서명 여부와 무관하게 늘 피드를 싣는다. 값이 없으면 {@link MORAN_UPDATE_FEED_DEFAULT_URL}을 쓴다.
 *   서명된 빌드는 `app-update.yml`에 게시자 이름도 실려 받은 설치 파일의 서명을 확인하고, 서명 없는 빌드는 피드의 SHA-512만 확인한다.
 * - macOS: 서명된 빌드에 `MORAN_DESKTOP_UPDATE_FEED_URL`을 줄 때만 싣는다. ad-hoc 서명(`DSH_DESKTOP_UNSIGNED=1`)인 앱은
 *   Squirrel.Mac이 설치를 거부하므로 피드 없이 빌드된다.
 *
 * upstream의 `download.deepseek.com` 피드(`desktop-auto-update-environment.mjs`의 배포 환경)는 쓰지 않는다.
 * 호스트는 `dl.moran.school`만 받는다: 업데이터는 받은 파일을 설치하므로 오타가 다른 호스트를 가리키면 안 된다.
 * 피드 파일(`<채널>.yml`)은 `moran-update-feed-file.mjs`가 만들고, 올리는 자리와 순서도 거기에 적혀 있다.
 */

import { resolveDesktopAutoUpdateTarget, resolveDesktopUpdateChannel } from './desktop-auto-update-environment.mjs'

/** 피드 바탕 주소를 주는 패키징 환경 변수. 예: `https://dl.moran.school/releases/desktop/feeds`. */
export const MORAN_UPDATE_FEED_ENV = 'MORAN_DESKTOP_UPDATE_FEED_URL'

/** 피드를 둘 수 있는 유일한 호스트. */
export const MORAN_UPDATE_FEED_HOST = 'dl.moran.school'

/** Windows 빌드가 값 없이 쓰는 피드 바탕 주소. 그 아래 `<대상>/<채널>.yml`을 읽는다. */
export const MORAN_UPDATE_FEED_DEFAULT_URL = `https://${MORAN_UPDATE_FEED_HOST}/releases/desktop/feeds`

/**
 * @param {NodeJS.ProcessEnv} env - 패키징 환경.
 * @param {NodeJS.Platform} platform - 대상 플랫폼.
 * @param {string} arch - 대상 아키텍처.
 * @param {boolean} unsigned - 서명 없는 빌드인지.
 * @returns {{ publicUrl: string, channel: 'nightly' | 'stable' } | undefined} 피드를 싣는 빌드면 `<바탕 주소>/<대상>/`과 채널, 아니면 undefined(피드 없음).
 * @throws {Error} 값이 `https://dl.moran.school` 아래의 주소가 아닐 때.
 */
export function resolveMoranUpdateFeed(env, platform, arch, unsigned) {
  const configured = env[MORAN_UPDATE_FEED_ENV]?.trim()
  const windows = platform === 'win32'
  if (!windows && (unsigned || configured === undefined || configured === '')) return undefined
  const raw = configured === undefined || configured === '' ? MORAN_UPDATE_FEED_DEFAULT_URL : configured
  let parsed
  try {
    parsed = new URL(raw)
  } catch {
    throw new Error(`moran update feed: ${MORAN_UPDATE_FEED_ENV} must be an absolute HTTPS URL on ${MORAN_UPDATE_FEED_HOST}`)
  }
  if (parsed.protocol !== 'https:' || parsed.hostname !== MORAN_UPDATE_FEED_HOST || parsed.port !== ''
    || parsed.username !== '' || parsed.password !== '' || parsed.search !== '' || parsed.hash !== '') {
    throw new Error(`moran update feed: ${MORAN_UPDATE_FEED_ENV} must be an HTTPS URL on ${MORAN_UPDATE_FEED_HOST} without a port, credentials, query, or fragment`)
  }
  const base = parsed.pathname.replace(/\/+$/u, '')
  return {
    publicUrl: `${parsed.origin}${base}/${resolveDesktopAutoUpdateTarget(platform, arch)}/`,
    channel: resolveDesktopUpdateChannel(env),
  }
}
