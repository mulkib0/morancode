/**
 * @param version - MoRanCode의 내부 앱 버전(`1.0.<변경 개수>`).
 * @returns 화면에 표시할 변경 번호(`1.0.147` → `R0147`). 다른 버전 체계는 그대로 둔다.
 */
export function moranDisplayVersion(version: string): string {
  // 시험판의 식별자가 정식 버전과 같아지지 않도록 변경 목록으로 매긴 버전만 바꾼다.
  const revision = /^1\.0\.(\d+)$/u.exec(version)?.[1]
  return revision === undefined ? version : `R${revision.padStart(4, '0')}`
}

/**
 * 실행 중인 앱의 semver 버전. 개발 실행의 `app.getVersion()`은 `apps/desktop/package.json`의 dsh 버전(`0.2.2-rc.5`)이라
 * 빌드가 main 묶음에 넣은 `MORAN_APP_VERSION`(`apps/desktop/tsdown.config.ts`)을 쓴다. 패키징 앱은 빌더가 같은 값을 넣은 `app.getVersion()`이다.
 * @param packaged - `app.isPackaged`.
 * @param appVersion - `app.getVersion()`.
 * @param buildVersion - 묶음에 들어간 `process.env.MORAN_APP_VERSION`. 묶지 않은 소스(테스트)에서는 없다.
 * @returns 앱 버전.
 */
export function resolveMoranAppVersion(packaged: boolean, appVersion: string, buildVersion: string | undefined): string {
  if (packaged || buildVersion === undefined) return appVersion
  return buildVersion
}
