/**
 * MoRanCode 데스크톱 앱(이 포크)의 식별 정보와 앱 버전.
 *
 * 패키징 스크립트와 빌더 설정은 제품 이름, appId, 스킴, 산출물 이름, 앱 버전을 모두 여기서 읽는다.
 * 앱 버전은 dsh 패키지 버전(`apps/desktop/package.json`, 루트 `package.json`)과 따로 간다: dsh 쪽 검사는
 * 런타임 설명서의 dsh 버전을 보고, 앱 버전은 빌더 `extraMetadata.version`으로만 앱에 들어간다.
 */

import { MORAN_CHANGES } from './moran-changes.mjs'

/**
 * 패키징된 앱의 `app.getVersion()`과 산출물 이름: `1.0.<달라진 기능·수정 개수>`(`moran-changes.mjs`).
 * 새 버전 비교(semver)가 읽는 값이라 마지막 자리에 앞자리 0을 붙이지 않는다.
 */
export const MORAN_APP_VERSION = `1.0.${String(MORAN_CHANGES.length)}`

/**
 * 화면에 보이는 버전: 마지막 자리를 세 자리로 채운다(`1.0.51` → `1.0.051`). semver 꼴이 아니면 그대로 돌려준다.
 * `apps/desktop/src/moran/version.ts`의 `moranDisplayVersion`과 같은 규칙이다(`tests/moran-version.spec.ts`가 맞춰 본다).
 * @param {string} version - semver 앱 버전.
 * @returns {string} 화면용 버전.
 */
export function moranDisplayVersion(version) {
  const match = /^(\d+\.\d+\.)(\d+)(.*)$/.exec(version)
  if (match === null) return version
  const [, head = '', patch = '', rest = ''] = match
  return `${head}${patch.padStart(3, '0')}${rest}`
}

/** 사이드바·설정·About에 보이는 버전(`v`는 붙이지 않는다). */
export const MORAN_DISPLAY_VERSION = moranDisplayVersion(MORAN_APP_VERSION)

/** .app·.exe 이름, 설치 폴더 이름, NSIS 표시 이름, 바로가기 이름의 바탕. */
export const MORAN_PRODUCT_NAME = 'MoRanCode'

/**
 * 이름을 MoRanCode로 줄이기 전의 제품 이름(1.0.104까지 낸 판). 그때 깐 Windows 설치본은 폴더·실행 파일·바로가기가 이 이름이다.
 * 설치기는 이 이름의 설치본을 자기 것으로 알아보고 새 이름으로 옮긴다(`installer.nsh`의 `MORAN_LEGACY_PRODUCT_FILENAME`과 같아야 한다).
 */
export const MORAN_LEGACY_PRODUCT_NAME = 'MoRanCode Desktop'

/**
 * 패키징된 `package.json`의 `description`. Windows 제거기의 FileDescription, 바로가기 설명, 제거 항목의 Comments에 실린다.
 * 소개문 대신 제품 이름을 쓴다.
 */
export const MORAN_DESCRIPTION = MORAN_PRODUCT_NAME

/**
 * 설치 파일이 자기를 밝히는 이름: Windows 설치기의 FileDescription(작업 관리자·파일 속성)과 창 제목.
 * 설치기 쪽은 제품 이름에 ` Installer`를 붙여 같은 값을 만든다(`installer.nsh`의 `Caption`, `windows-directory-installer.mjs`의 `installerVersionKey`).
 */
export const MORAN_INSTALLER_NAME = `${MORAN_PRODUCT_NAME} Installer`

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
 * 제품 이름을 MoRanCode로 줄인 뒤에도 그대로 둔다: 바꾸면 이미 깐 사람의 설정·로그 폴더가 끊긴다.
 */
export const MORAN_PACKAGE_NAME = 'morancode-desktop'

/** 설치 파일 이름의 앞부분: `MoRanCode-Installer-<version>-<os>-<arch>`. 주소와 CI 경로에 실리므로 빈칸 대신 붙임표로 잇는다. */
export const MORAN_ARTIFACT_PREFIX = MORAN_INSTALLER_NAME.replaceAll(' ', '-')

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
 * @returns {string} `MoRanCode-Installer-<version>-<target><suffix>.<extension>`.
 */
export function moranArtifactName(version, target, suffix, extension) {
  return `${MORAN_ARTIFACT_PREFIX}-${version}-${target}${suffix}.${extension}`
}
