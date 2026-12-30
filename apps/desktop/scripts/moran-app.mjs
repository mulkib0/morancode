/**
 * MoRanCode Desktop 포크의 식별 정보와 앱 버전.
 *
 * 패키징 스크립트와 빌더 설정은 제품 이름, appId, 스킴, 산출물 이름, 앱 버전을 모두 여기서 읽는다.
 * 앱 버전은 dsh 패키지 버전(`apps/desktop/package.json`, 루트 `package.json`)과 따로 간다: dsh 쪽 검사는
 * 런타임 설명서의 dsh 버전을 보고, 앱 버전은 빌더 `extraMetadata.version`으로만 앱에 들어간다.
 */

import { moranDisplayVersion } from '../src/moran/version.ts'
import { MORAN_CHANGES } from './moran-changes.mjs'

/**
 * 패키징된 앱의 `app.getVersion()`과 산출물 이름: `1.0.<달라진 기능·수정 개수>`(`moran-changes.mjs`).
 * 새 버전 비교(semver)가 읽는 값이라 마지막 자리에 앞자리 0을 붙이지 않는다.
 */
export const MORAN_APP_VERSION = `1.0.${String(MORAN_CHANGES.length)}`

export { moranDisplayVersion }

/** 앱에 표시할 변경 번호(`R0147` 형식). */
export const MORAN_DISPLAY_VERSION = moranDisplayVersion(MORAN_APP_VERSION)

/** .app·.exe 이름, NSIS 표시 이름, 바로가기 이름의 바탕. */
export const MORAN_PRODUCT_NAME = 'MoRanCode Desktop'

/**
 * 패키징된 `package.json`의 `description`. Windows 설치기·제거기의 FileDescription, 바로가기 설명, 제거 항목의 Comments에 실린다.
 * 작업 관리자에 설치기 이름으로도 보이므로 소개문 대신 제품 이름을 쓴다.
 */
export const MORAN_DESCRIPTION = MORAN_PRODUCT_NAME

/** 웹 클라이언트 창 제목(`DSH_CLIENT_TITLE`). */
export const MORAN_CLIENT_TITLE = 'MoRanCode'

/** 서명·unsigned 빌드가 함께 쓰는 번들 id. 공식 앱(`com.deepseek.*`)과 겹치지 않는다. */
export const MORAN_APP_ID = 'school.moran.morancode'

/** 운영체제에 등록하는 URL 스킴(`morancode://`). 내부 문서 스킴 `dsh-app://`은 그대로 둔다. */
export const MORAN_URL_SCHEME = 'morancode'

/** 터미널 명령 관리가 설치하는 명령 이름. `src/moran/command-name.ts`의 `MORAN_COMMAND_NAME`과 같아야 한다. */
export const MORAN_COMMAND_NAME = 'morancode'

/** 발행자와 저작권 표기. 문구 정본 about 절("발행: MoRan", "© 2026 MoRan")을 따른다. */
export const MORAN_PUBLISHER = 'MoRan'

/**
 * 패키징된 `package.json`의 `name`. Electron은 이 값으로 userData·로그 폴더를 정하므로
 * 공식 앱의 `@deepseek-ai/dsh-desktop` 폴더와 겹치지 않는다.
 */
export const MORAN_PACKAGE_NAME = 'morancode-desktop'

/** 산출물 파일 이름의 앞부분: `morancode-desktop-<version>-<os>-<arch>`. */
export const MORAN_ARTIFACT_PREFIX = 'morancode-desktop'

/** macOS `NSMicrophoneUsageDescription`. */
export const MORAN_MICROPHONE_USAGE = `${MORAN_PRODUCT_NAME} uses your microphone to transcribe speech into message drafts.`

/** macOS 앱 번들 디렉터리 이름. */
export const MORAN_MACOS_APP = `${MORAN_PRODUCT_NAME}.app`

/** macOS 번들 안 실행 파일 이름. */
export const MORAN_MACOS_EXECUTABLE = MORAN_PRODUCT_NAME

/** Windows 실행 파일 이름. */
export const MORAN_WINDOWS_EXECUTABLE = `${MORAN_PRODUCT_NAME}.exe`

/**
 * 산출물 파일 이름.
 * @param {string} version - 앱 버전.
 * @param {string} target - `mac-arm64`처럼 운영체제와 아키텍처를 이은 이름.
 * @param {string} suffix - unsigned 표시처럼 산출물 종류가 붙이는 꼬리(`-unsigned` 또는 빈 문자열).
 * @param {string} extension - 확장자(점 없이).
 * @returns {string} `morancode-desktop-<version>-<target><suffix>.<extension>`.
 */
export function moranArtifactName(version, target, suffix, extension) {
  return `${MORAN_ARTIFACT_PREFIX}-${version}-${target}${suffix}.${extension}`
}
