/**
 * About의 MoRan 표기와 오픈소스 고지 열기.
 * 앱 화면에는 기반 프로젝트를 적지 않는다(설치 페이지에 적는다). 고지 파일은 `p1-build`가
 * 패키징 앱의 `process.resourcesPath`에 같은 이름(`LICENSE`, `THIRD_PARTY_NOTICES.md`)으로 싣는다.
 */

import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { formatMoranMessage, type MoranShellMessages } from './messages.ts'
import { moranDisplayVersion } from './version.ts'

/** 앱에 싣는 고지 파일 이름. */
export const MORAN_NOTICE_FILES = ['LICENSE', 'THIRD_PARTY_NOTICES.md'] as const

/** About 패널에 쓰는 제품 이름. */
export const MORAN_APPLICATION_NAME = 'MoRanCode Desktop'

/**
 * 고지 파일이 있는 곳. 패키징 앱은 `resourcesPath`, 개발 실행은 저장소 루트(`apps/desktop`의 두 단계 위)다.
 * @param packaged - `app.isPackaged`.
 * @param resourcesPath - `process.resourcesPath`.
 * @param appPath - `app.getAppPath()`.
 * @returns 있는 파일의 절대 경로.
 */
export function moranNoticePaths(packaged: boolean, resourcesPath: string, appPath: string): string[] {
  const directory = packaged ? resourcesPath : join(appPath, '..', '..')
  return MORAN_NOTICE_FILES.map(name => join(directory, name)).filter(path => existsSync(path))
}

/**
 * About 본문(macOS 패널의 credits, Windows 대화상자의 detail).
 * @param messages - 셸 문구.
 * @param appVersion - 실행 중인 앱의 semver 버전. 변경 번호로 표시한다.
 * @returns 줄바꿈으로 이은 본문.
 */
export function moranAboutDetail(messages: MoranShellMessages, appVersion: string): string {
  return [
    formatMoranMessage(messages.aboutVersion, { version: moranDisplayVersion(appVersion) }),
    messages.aboutPublisher,
    messages.aboutCopyright,
  ].join('\n')
}

/**
 * macOS About 패널의 credits. 패널이 이름·버전·저작권을 따로 보이므로 발행자만 남는다.
 * @param messages - 셸 문구.
 * @returns credits 본문.
 */
export function moranAboutCredits(messages: MoranShellMessages): string {
  return messages.aboutPublisher
}
