/**
 * 새 버전이 있으면 지원 기기에서 서명을 검증한 설치 파일을 준비하고, 그 밖에는 다운로드 페이지를 안내한다.
 * upstream 업데이트 코디네이터(electron-updater)와 강제 업데이트 정책 파일은 지우지 않고 부르지 않는다.
 */

import { gt, valid } from 'semver'
import type { UpdateDialogOptions } from '../update-dialog.ts'
import { MORAN_DOWNLOAD_PAGE_URL, moranLatestVersionUrl } from './config.ts'
import { formatMoranMessage, type MoranShellMessages } from './messages.ts'
import { moranDisplayVersion } from './version.ts'

/** 자동 확인 사이의 최소 간격(6시간). */
export const MORAN_UPDATE_CHECK_INTERVAL_MS = 6 * 60 * 60 * 1000

const FETCH_TIMEOUT_MS = 10_000

/**
 * @param latest - 서버의 `VERSION` 파일 내용.
 * @param current - `app.getVersion()`.
 * @returns latest가 올바른 semver이고 current보다 새것이면 그 버전, 아니면 undefined.
 */
export function newerMoranVersion(latest: string, current: string): string | undefined {
  const next = valid(latest.trim())
  const now = valid(current.trim())
  if (next === null || now === null) return undefined
  return gt(next, now) ? next : undefined
}

/** main.ts가 넘기는 것. */
export interface MoranUpdateNoticeOptions {
  readonly currentVersion: string
  show(options: UpdateDialogOptions): Promise<Electron.MessageBoxReturnValue>
  messages(): MoranShellMessages
  openExternal(url: string): Promise<void>
  /** 자동 확인을 켤지. 패키징 앱만 켠다(upstream 업데이트도 개발 실행에서는 꺼져 있다). */
  readonly prepare?: (version: string) => Promise<() => Promise<void>>
  readonly automatic: boolean
  readonly fetchImpl?: (input: string, init?: RequestInit) => Promise<Response>
  readonly now?: () => number
}

/** 시작·포커스 때의 자동 확인과 메뉴의 직접 확인. */
export interface MoranUpdateNotice {
  /** 자동 확인. 6시간 안에 다시 부르면 아무것도 하지 않고, 같은 새 버전은 한 실행에 한 번만 알린다. */
  check(): Promise<void>
  /** 메뉴 "업데이트 확인…": 결과를 늘 대화상자로 보인다. */
  prompt(): Promise<void>
}

/**
 * @param options - 지금 버전, 대화상자, 문구, 외부 열기.
 * @returns 알림 객체.
 */
export function createMoranUpdateNotice(options: MoranUpdateNoticeOptions): MoranUpdateNotice {
  const fetchImpl = options.fetchImpl ?? fetch
  const now = options.now ?? Date.now
  let lastAutomatic: number | undefined
  let announced: string | undefined
  let running: Promise<void> | undefined

  const latest = async (): Promise<string> => {
    const res = await fetchImpl(moranLatestVersionUrl(), { cache: 'no-store', signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) })
    if (!res.ok) throw new Error(`moran update: VERSION returned ${String(res.status)}`)
    return res.text()
  }
  const offer = async (version: string): Promise<void> => {
    const m = options.messages()
    if (options.prepare) {
      try {
        const launch = await options.prepare(version)
        const choice = await options.show({
          type: 'info', title: m.updateTitle,
          message: formatMoranMessage(m.updateAvailable, { version: moranDisplayVersion(version) }),
          detail: m.updateReady, buttons: [m.updateInstall, m.updateLater], defaultId: 1, cancelId: 1,
        })
        if (choice.response === 0) await launch()
        return
      } catch (error) {
        console.warn(error instanceof Error ? error.message : String(error))
        await options.show({ type: 'error', title: m.updateTitle, message: m.updateUnavailable, buttons: [m.ok], cancelId: 0 })
        return
      }
    }
    const result = await options.show({
      type: 'info', title: m.updateTitle,
      message: formatMoranMessage(m.updateAvailable, { version: moranDisplayVersion(version) }),
      detail: m.updateBody,
      buttons: [m.updateOpenDownload, m.updateLater], defaultId: 0, cancelId: 1,
    })
    if (result.response === 0) await options.openExternal(MORAN_DOWNLOAD_PAGE_URL)
  }
  const serial = (task: () => Promise<void>): Promise<void> => {
    running ??= task().finally(() => { running = undefined })
    return running
  }

  return {
    check: () => {
      if (!options.automatic) return Promise.resolve()
      if (lastAutomatic !== undefined && now() - lastAutomatic < MORAN_UPDATE_CHECK_INTERVAL_MS) return Promise.resolve()
      lastAutomatic = now()
      return serial(async () => {
        let version: string | undefined
        try {
          version = newerMoranVersion(await latest(), options.currentVersion)
        } catch (error) {
          // 자동 확인의 실패는 알리지 않는다. 다음 간격에 다시 묻는다.
          console.warn(error instanceof Error ? error.message : String(error))
          return
        }
        if (version === undefined || version === announced) return
        announced = version
        await offer(version)
      })
    },
    prompt: () => serial(async () => {
      const m = options.messages()
      let text: string
      try {
        text = await latest()
      } catch (error) {
        console.warn(error instanceof Error ? error.message : String(error))
        await options.show({ type: 'error', title: m.updateTitle, message: m.updateFailed, buttons: [m.ok], cancelId: 0 })
        return
      }
      const version = newerMoranVersion(text, options.currentVersion)
      if (version !== undefined) {
        announced = version
        await offer(version)
        return
      }
      await options.show({
        type: 'info', title: m.updateTitle, message: m.updateCurrent,
        detail: formatMoranMessage(m.updateCurrentVersion, { version: moranDisplayVersion(options.currentVersion) }),
        buttons: [m.ok], cancelId: 0,
      })
    }),
  }
}
