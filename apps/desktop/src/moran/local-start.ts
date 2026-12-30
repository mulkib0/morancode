/**
 * 로그인 없이 연 실행(로컬 모드)의 표시 파일과 Host 환경.
 *
 * 환영 창의 'API 키로 시작'을 고르면 `<MORAN_HOME>/desktop-local-start.json`을 쓴다. 다음 실행부터는
 * `credentials.json`이 쓸 수 있는 계정이 아닐 때 이 표시가 있으면 환영 창 없이 로컬 모드로 연다.
 * moran CLI와 같이 쓰는 `credentials.json`은 읽기만 하고 건드리지 않는다.
 *
 * 로컬 모드의 작업 기록은 `<MORAN_HOME>/local/desktop`에 따로 둔다(`desktop-home.ts`). 계정 폴더(`accounts/<key>/desktop`)와 섞이지 않고,
 * 나중에 로그인해도 로컬 기록은 계정 폴더로 옮겨지지 않는다(지워지지도 않는다).
 *
 * Host는 `MORAN_DESKTOP_LOCAL=1`로 로컬 모드를 안다: MoRan 레이어(`packages/moran/desktop-models/moran.patch.yml`)가
 * 이 변수로 `moran-models` 행을 끄고 제목 생성 모델을 비운다.
 */

import { chmodSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { resolveMoranHome } from './config.ts'
import { MORAN_NAME_ENVIRONMENT } from './product-names.ts'
import { moranUserAgent, MORAN_USER_AGENT_ENV } from './user-agent.ts'

/** 표시 파일 이름. */
export const MORAN_LOCAL_START_FILENAME = 'desktop-local-start.json'

/** Host가 로컬 모드를 읽는 환경 변수. 값은 `'1'`이고 계정 모드에서는 없다. */
export const MORAN_LOCAL_ENV = 'MORAN_DESKTOP_LOCAL'

/** Host가 활성 MoRan 계정의 역할을 읽는 환경 변수(`'teacher'` 또는 `'student'`). 로컬 모드에서는 없다. */
export const MORAN_ACCOUNT_ROLE_ENV = 'MORAN_ACCOUNT_ROLE'

/**
 * @param moranHome - MoRan 홈 폴더.
 * @returns 표시 파일 경로.
 */
export function moranLocalStartPath(moranHome: string = resolveMoranHome()): string {
  return join(moranHome, MORAN_LOCAL_START_FILENAME)
}

/**
 * 표시가 있는지 본다. 없는 파일, 읽지 못한 파일, 꼴이 다른 내용은 모두 "표시 없음"이다(던지지 않는다).
 * @param filePath - 표시 파일 경로.
 * @returns 로그인 없이 시작하기를 골랐으면 true.
 */
export function readMoranLocalStart(filePath: string = moranLocalStartPath()): boolean {
  try {
    const parsed: unknown = JSON.parse(readFileSync(filePath, 'utf8'))
    return typeof parsed === 'object' && parsed !== null && 'version' in parsed && parsed.version === 1
  } catch (_unreadable: unknown) {
    // 없는 파일과 깨진 파일은 둘 다 "표시 없음"이다.
    return false
  }
}

/**
 * 표시를 쓴다. 폴더는 `credentials.json`과 같이 0700, 파일은 0600이다.
 * @param filePath - 표시 파일 경로.
 * @param now - 고른 시각.
 */
export function writeMoranLocalStart(filePath: string = moranLocalStartPath(), now: Date = new Date()): void {
  mkdirSync(dirname(filePath), { recursive: true, mode: 0o700 })
  writeFileSync(filePath, `${JSON.stringify({ version: 1, startedAt: now.toISOString() }, null, 2)}\n`, { encoding: 'utf8', mode: 0o600 })
  // writeFileSync는 새로 만들 때만 mode를 적용한다.
  if (process.platform !== 'win32') chmodSync(filePath, 0o600)
}

/**
 * 표시를 지운다. 없는 파일은 그대로 둔다. 로컬 작업 기록(`local/desktop`)은 지우지 않는다.
 * @param filePath - 표시 파일 경로.
 */
export function clearMoranLocalStart(filePath: string = moranLocalStartPath()): void {
  rmSync(filePath, { force: true })
}

/**
 * Host에 넘길 환경에서 로컬 모드 변수를 이 실행의 모드로, 진단에 보이는 제품 이름과 User-Agent를 이 앱의 값으로 맞춘다. 로그인 셸에서 읽은 값이나
 * 앞선 실행이 남긴 값이 어긋나지 않게 Host를 띄울 때마다 덮는다.
 * @param environment - Host가 물려받을 환경.
 * @param local - 이 실행이 로컬 모드인지.
 * @param appVersion - 묶음에 들어간 앱 버전(`apps/desktop/tsdown.config.ts`). 묶지 않은 소스(테스트)에서는 없고, 그때는 User-Agent를 넣지 않는다.
 * @param role - 계정 모드의 활성 계정 역할(`teacher` 또는 `student`).
 * @returns 변수를 넣거나 뺀 새 환경.
 */
export function moranHostEnvironment(
  environment: NodeJS.ProcessEnv,
  local: boolean,
  appVersion: string | undefined = process.env.MORAN_APP_VERSION,
  role?: 'teacher' | 'student',
): NodeJS.ProcessEnv {
  const {
    [MORAN_LOCAL_ENV]: _inheritedLocal,
    [MORAN_USER_AGENT_ENV]: _inheritedUserAgent,
    [MORAN_ACCOUNT_ROLE_ENV]: _inheritedRole,
    ...rest
  } = environment
  return {
    ...rest,
    ...MORAN_NAME_ENVIRONMENT,
    ...local ? { [MORAN_LOCAL_ENV]: '1' } : {},
    ...!local && role !== undefined ? { [MORAN_ACCOUNT_ROLE_ENV]: role } : {},
    ...appVersion === undefined ? {} : { [MORAN_USER_AGENT_ENV]: moranUserAgent(appVersion) },
  }
}
