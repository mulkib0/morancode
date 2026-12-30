/** 패키징된 앱의 `app.getVersion()`과 산출물 이름: `1.0.<달라진 기능·수정 개수>`(semver, 앞자리 0 없음). */
export const MORAN_APP_VERSION: string

export { moranDisplayVersion } from '../src/moran/version.ts'

/** 앱에 표시할 변경 번호(`R0147` 형식). */
export const MORAN_DISPLAY_VERSION: string

/** .app·.exe 이름, NSIS 표시 이름, 바로가기 이름의 바탕. */
export const MORAN_PRODUCT_NAME: 'MoRanCode Desktop'

/** 패키징된 `package.json`의 `description`(Windows 설치기·바로가기 설명). */
export const MORAN_DESCRIPTION: 'MoRanCode Desktop'

/** 웹 클라이언트 창 제목(`DSH_CLIENT_TITLE`). */
export const MORAN_CLIENT_TITLE: 'MoRanCode'

/** 서명·unsigned 빌드가 함께 쓰는 번들 id. */
export const MORAN_APP_ID: 'school.moran.morancode'

/** 운영체제에 등록하는 URL 스킴. */
export const MORAN_URL_SCHEME: 'morancode'

/** 터미널 명령 관리가 설치하는 명령 이름. */
export const MORAN_COMMAND_NAME: 'morancode'

/** 발행자와 저작권 표기. */
export const MORAN_PUBLISHER: 'MoRan'

/** 패키징된 `package.json`의 `name`(userData·로그 폴더 이름). */
export const MORAN_PACKAGE_NAME: 'morancode-desktop'

/** 산출물 파일 이름의 앞부분. */
export const MORAN_ARTIFACT_PREFIX: 'morancode-desktop'

/** macOS `NSMicrophoneUsageDescription`. */
export const MORAN_MICROPHONE_USAGE: string

/** macOS 앱 번들 디렉터리 이름. */
export const MORAN_MACOS_APP: 'MoRanCode Desktop.app'

/** macOS 번들 안 실행 파일 이름. */
export const MORAN_MACOS_EXECUTABLE: 'MoRanCode Desktop'

/** Windows 실행 파일 이름. */
export const MORAN_WINDOWS_EXECUTABLE: 'MoRanCode Desktop.exe'

/**
 * 산출물 파일 이름.
 * @param version - 앱 버전.
 * @param target - `mac-arm64`처럼 운영체제와 아키텍처를 이은 이름.
 * @param suffix - unsigned 표시처럼 산출물 종류가 붙이는 꼬리.
 * @param extension - 확장자(점 없이).
 * @returns `morancode-desktop-<version>-<target><suffix>.<extension>`.
 */
export function moranArtifactName(version: string, target: string, suffix: string, extension: string): string
