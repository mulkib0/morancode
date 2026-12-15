/** 패키징된 앱의 `app.getVersion()`과 산출물 이름: `1.0.<달라진 기능·수정 개수>`(semver, 앞자리 0 없음). */
export const MORAN_APP_VERSION: string

/**
 * 화면에 보이는 버전: 마지막 자리를 세 자리로 채운다(`1.0.51` → `1.0.051`). semver 꼴이 아니면 그대로.
 * @param version - semver 앱 버전.
 * @returns 화면용 버전.
 */
export function moranDisplayVersion(version: string): string

/** 사이드바·설정·About에 보이는 버전(`v`는 붙이지 않는다). */
export const MORAN_DISPLAY_VERSION: string

/** .app·.exe 이름, 설치 폴더 이름, NSIS 표시 이름, 바로가기 이름의 바탕. */
export const MORAN_PRODUCT_NAME: 'MoRanCode'

/** 이름을 MoRanCode로 줄이기 전의 제품 이름(그때 깐 Windows 설치본의 폴더·실행 파일·바로가기 이름). */
export const MORAN_LEGACY_PRODUCT_NAME: 'MoRanCode Desktop'

/** 패키징된 `package.json`의 `description`(Windows 제거기·바로가기 설명). */
export const MORAN_DESCRIPTION: 'MoRanCode'

/** 설치 파일이 자기를 밝히는 이름(Windows 설치기의 FileDescription과 창 제목). */
export const MORAN_INSTALLER_NAME: 'MoRanCode Installer'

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

/** 설치 파일 이름의 앞부분. */
export const MORAN_ARTIFACT_PREFIX: string

/** macOS `NSMicrophoneUsageDescription`. */
export const MORAN_MICROPHONE_USAGE: string

/** macOS 앱 번들 디렉터리 이름. */
export const MORAN_MACOS_APP: 'MoRanCode.app'

/** macOS 번들 안 실행 파일 이름. */
export const MORAN_MACOS_EXECUTABLE: 'MoRanCode'

/** Windows 실행 파일 이름. */
export const MORAN_WINDOWS_EXECUTABLE: 'MoRanCode.exe'

/**
 * 산출물 파일 이름.
 * @param version - 앱 버전.
 * @param target - `mac-arm64`처럼 운영체제와 아키텍처를 이은 이름.
 * @param suffix - unsigned 표시처럼 산출물 종류가 붙이는 꼬리.
 * @param extension - 확장자(점 없이).
 * @returns `MoRanCode-Installer-<version>-<target><suffix>.<extension>`.
 */
export function moranArtifactName(version: string, target: string, suffix: string, extension: string): string
