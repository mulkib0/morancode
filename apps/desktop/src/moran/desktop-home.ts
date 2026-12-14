/**
 * 데스크톱 전용 MoRanCode 홈(`DSH_HOME`)의 자리와, 옛 이름(`dsh`)에서 새 이름(`desktop`)으로 한 번 옮기기.
 * 계정 모드는 `<MORAN_HOME>/accounts/<key>/desktop`, 로컬 모드는 `<MORAN_HOME>/local/desktop`이다.
 *
 * 옛 대화 기록에는 내장 Python 같은 홈 안 절대 경로가 적혀 있어, 옮긴 뒤 옛 이름을 새 폴더를 가리키는 바로가기로 남긴다.
 * 새로 설치한 사용자에게는 바로가기를 만들지 않는다.
 */

import { lstatSync, renameSync, symlinkSync } from 'node:fs'
import { dirname, join } from 'node:path'
import type { MoranActiveAccount } from './account.ts'
import { moranAccountKey } from './device-flow.ts'

/** 홈 폴더 이름. */
export const MORAN_DESKTOP_HOME_NAME = 'desktop'

/** 2026-12-04 전에 쓰던 홈 폴더 이름. */
export const MORAN_LEGACY_HOME_NAME = 'dsh'

/** 한 계정(또는 로컬 모드)의 홈 자리. */
export interface MoranDesktopHomePaths {
  readonly home: string
  readonly legacy: string
}

/** 옮기기에 쓰는 파일 작업. 테스트가 실패를 흉내 낸다. */
export interface MoranHomeFileOperations {
  readonly rename: (from: string, to: string) => void
  readonly link: (target: string, path: string) => void
}

const FILE_OPERATIONS: MoranHomeFileOperations = {
  rename: renameSync,
  // Windows의 폴더 symlink는 권한이 필요해 junction을 쓴다. junction의 대상은 절대 경로여야 한다.
  link: (target, path) => {
    if (process.platform === 'win32') symlinkSync(target, path, 'junction')
    else symlinkSync(MORAN_DESKTOP_HOME_NAME, path, 'dir')
  },
}

/**
 * 홈 자리를 만드는 한곳.
 * @param moranHome - MoRan 홈 폴더.
 * @param start - 앱을 여는 계정, 또는 로컬 모드.
 * @returns 새 이름과 옛 이름의 절대 경로.
 */
export function moranDesktopHomePaths(moranHome: string, start: MoranActiveAccount | 'local'): MoranDesktopHomePaths {
  const parent = start === 'local' ? join(moranHome, 'local')
    : join(moranHome, 'accounts', moranAccountKey(start.publicUrl, start.info.username))
  return { home: join(parent, MORAN_DESKTOP_HOME_NAME), legacy: join(parent, MORAN_LEGACY_HOME_NAME) }
}

type HomeEntry = 'missing' | 'directory' | 'other'

function entryKind(path: string): HomeEntry {
  try {
    return lstatSync(path).isDirectory() ? 'directory' : 'other'
  } catch (error: unknown) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return 'missing'
    throw error
  }
}

/**
 * 지금 쓰이는 홈을 폴더를 바꾸지 않고 고른다(morancode 명령용). 옮기기가 실패한 실행이 쓰는 옛 홈도 찾는다.
 * @param paths - 홈 자리.
 * @returns 새 홈이 있거나 옛 홈도 없으면 새 홈, 옛 홈만 있으면 옛 홈.
 */
export function currentMoranDesktopHome(paths: MoranDesktopHomePaths): string {
  return entryKind(paths.home) === 'missing' && entryKind(paths.legacy) === 'directory' ? paths.legacy : paths.home
}

/**
 * 새 홈이 없고 옛 홈만 있으면 이름을 바꾸고, 이번 실행이 쓸 홈을 돌려준다. Host가 홈을 열기 전에 부른다.
 * 이름 바꾸기나 바로가기 만들기가 실패하면 옛 홈을 그대로 쓰고 다음 시작 때 다시 해 본다.
 * 되돌리기까지 실패하면 새 홈에 데이터가 있으므로 새 홈을 쓴다. 둘 다 있으면 새 홈을 쓰고 옛 것은 건드리지 않는다.
 * @param paths - 홈 자리.
 * @param log - 옮긴 결과 한 줄을 받는 로그.
 * @param operations - 파일 작업.
 * @returns `DSH_HOME`으로 쓸 절대 경로.
 */
export function openMoranDesktopHome(
  paths: MoranDesktopHomePaths,
  log: { readonly info: (line: string) => void; readonly warn: (line: string, error: unknown) => void } = console,
  operations: MoranHomeFileOperations = FILE_OPERATIONS,
): string {
  if (currentMoranDesktopHome(paths) === paths.home) return paths.home
  try {
    operations.rename(paths.legacy, paths.home)
  } catch (error: unknown) {
    log.warn(`MoRan 홈: ${paths.legacy} 이름을 바꾸지 못해 그대로 쓴다. 다음 시작 때 다시 해 본다.`, error)
    return paths.legacy
  }
  try {
    operations.link(paths.home, paths.legacy)
  } catch (error: unknown) {
    try {
      operations.rename(paths.home, paths.legacy)
    } catch (rollbackError: unknown) {
      log.warn(`MoRan 홈: ${paths.home}로 옮겼으나 옛 이름 바로가기를 만들지 못했다. 옛 대화에 적힌 경로는 열리지 않을 수 있다.`,
        new AggregateError([error, rollbackError], '바로가기 만들기와 되돌리기가 모두 실패했다'))
      return paths.home
    }
    log.warn(`MoRan 홈: 옛 이름 바로가기를 만들지 못해 ${paths.legacy}를 그대로 쓴다. 다음 시작 때 다시 해 본다.`, error)
    return paths.legacy
  }
  log.info(`MoRan 홈: ${paths.legacy} → ${paths.home}로 옮기고 옛 이름은 바로가기로 남겼다(${dirname(paths.home)}).`)
  return paths.home
}
