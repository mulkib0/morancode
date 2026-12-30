/** 채널 파일을 내는 채널. 순서는 올리는 순서다. */
export const MORAN_UPDATE_FEED_CHANNELS: readonly ['stable', 'nightly']

/** 이 스크립트가 피드를 만드는 대상. */
export const MORAN_UPDATE_FEED_TARGET: 'win-x64'

/** 판별 파일을 두는 R2 키 앞부분. */
export const MORAN_RELEASE_KEY_PREFIX: 'releases/desktop'

/**
 * @param version - 앱 버전.
 * @returns 공개 설치 파일 이름.
 */
export function moranWindowsInstallerName(version: string): string

/**
 * @param version - 앱 버전.
 * @returns 설치 파일의 R2 키. 블록 지도는 여기에 `.blockmap`을 붙인 키다.
 */
export function moranWindowsInstallerKey(version: string): string

/**
 * @param channel - 채널.
 * @returns 채널 파일의 R2 키.
 */
export function moranWindowsFeedKey(channel: 'stable' | 'nightly'): string

/**
 * @param release - 앱 버전, 설치 파일의 SHA-512(base64)·바이트 수, 낸 때.
 * @returns electron-updater가 읽는 YAML.
 */
export function moranWindowsFeedDocument(release: { version: string; sha512: string; size: number; releaseDate: Date }): string

/** 만든 피드: 쓴 파일(올리는 순서)과 설치 파일을 올릴 키. */
export interface MoranWindowsUpdateFeed {
  readonly version: string
  readonly installerKey: string
  readonly size: number
  readonly sha512: string
  readonly files: readonly { readonly key: string; readonly path: string }[]
}

/**
 * 설치 파일에서 채널 파일을 만들고 블록 지도를 공개 이름으로 옮겨, R2 키와 같은 모양으로 `out` 아래에 쓴다.
 * @param options - 설치 파일, 그 블록 지도, 출력 폴더. 버전은 기본이 이 체크아웃의 앱 버전.
 * @returns 만든 피드.
 */
export function writeMoranWindowsUpdateFeed(options: {
  installer: string
  blockmap: string
  out: string
  version?: string
  releaseDate?: Date
}): Promise<MoranWindowsUpdateFeed>
