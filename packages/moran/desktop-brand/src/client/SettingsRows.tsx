/** 설정 일반 칸의 정보 줄: MoRanCode 앱 버전. */
import type { MoranAppVersionRowProps } from './contract.ts'
import css from './SettingsRows.module.css'

/**
 * upstream `current-version` 줄을 가리고 앱 버전을 보인다(문구는 `settings` 이름공간의 `general.currentVersion`).
 * @param props - `settings` 사전과 주입된 버전.
 * @returns 버전 한 줄.
 */
export function MoranAppVersionRow({ t, appVersion }: MoranAppVersionRowProps) {
  return <div className={css.row}>{t('general.currentVersion', { version: appVersion })}</div>
}
