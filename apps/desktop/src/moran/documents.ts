/**
 * Host에 OS 문서 폴더를 알려 준다. 기본 작업 폴더(`workspace-controller` 행)와 수업 루트(`@morancode/literacy`)가 같은 값을 읽어,
 * OneDrive처럼 문서 폴더를 옮긴 컴퓨터에서도 `<문서>/MoRanCode` 한 곳에 모인다.
 */

import { join } from 'node:path'

/** Host가 문서 폴더를 읽는 환경 변수. 격리 실행(검수 도구)은 이 값을 직접 정한다. */
export const MORAN_DOCUMENTS_ENV = 'MORAN_DOCUMENTS_DIR'

/** 1.0.107까지 수업 루트가 쓰던 문서 폴더(`<홈>/Documents`). 그 자리에 수업이 남아 있으면 `@morancode/literacy`가 계속 쓴다. */
export const MORAN_LEGACY_DOCUMENTS_ENV = 'MORAN_LEGACY_DOCUMENTS_DIR'

/**
 * Host에 넘길 환경에 문서 폴더를 넣는다. 이미 정한 실행(격리 실행)은 그대로 두고 옛 자리도 알리지 않는다.
 * @param environment - Host가 물려받을 환경.
 * @param documentsDirectory - OS 문서 폴더를 읽는 함수(Electron `app.getPath('documents')`). 던지면 넣지 않고 Host가 스스로 찾는다.
 * @param home - 사용자 홈.
 * @returns 변수를 넣은 새 환경.
 */
export function moranDocumentsEnvironment(
  environment: NodeJS.ProcessEnv, documentsDirectory: () => string, home: string,
): NodeJS.ProcessEnv {
  const { [MORAN_LEGACY_DOCUMENTS_ENV]: _inheritedLegacy, ...rest } = environment
  if (rest[MORAN_DOCUMENTS_ENV]) return rest
  let documents: string
  try {
    documents = documentsDirectory()
  } catch (error: unknown) {
    console.error('desktop: the system Documents folder is unavailable', error)
    return rest
  }
  return { ...rest, [MORAN_DOCUMENTS_ENV]: documents, [MORAN_LEGACY_DOCUMENTS_ENV]: join(home, 'Documents') }
}
