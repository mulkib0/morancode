/**
 * 이 설치본이 스스로 업데이트를 내려받아 설치할 수 있는지.
 *
 * 피드를 싣는 빌드(Windows 전부, 피드 주소를 준 서명된 macOS. `scripts/moran-update-feed.mjs`)는 electron-builder가
 * `app-update.yml`을 리소스 폴더에 싣는다. 그 파일이 있으면 upstream 업데이트 흐름(확인 → 내려받기 → 설치하고 다시 시작)을 쓰고,
 * 없으면(서명 없는 macOS 빌드, 피드 없이 만든 빌드, 개발 실행) 새 버전 알림(`update-notice.ts`)만 쓴다.
 * 기준은 upstream `DesktopUpdateCoordinator`의 기본 `enabled`와 같다. 강제 업데이트 정책과는 무관하다.
 */

import { existsSync } from 'node:fs'
import { join } from 'node:path'

/** electron-builder가 피드 주소를 적어 싣는 파일. */
export const MORAN_UPDATE_FEED_FILENAME = 'app-update.yml'

/**
 * @param isPackaged - `app.isPackaged`.
 * @param resourcesPath - `process.resourcesPath`.
 * @param exists - 파일이 있는지 보는 함수(테스트가 바꿔 끼운다).
 * @returns 패키징한 앱이고 업데이트 피드 파일이 실려 있으면 true.
 */
export function moranHasUpdateFeed(
  isPackaged: boolean, resourcesPath: string, exists: (path: string) => boolean = existsSync,
): boolean {
  return isPackaged && exists(join(resourcesPath, MORAN_UPDATE_FEED_FILENAME))
}
