/**
 * 작업 창이 부르는 MoRan 계정 동작(`window.moran`): 계정 정보 읽기, 로그아웃, 계정 전환, 다시 로그인, 로그인, 앱 버전.
 * 로그아웃과 계정 전환은 같은 순서다: 확인 대화상자 → 서버 토큰 끊기(실패해도 진행) → `credentials.json` 삭제 → 앱 재시작.
 * `credentials.json`은 moran CLI와 같이 쓰므로 CLI도 함께 로그아웃된다.
 * 다시 로그인(모델 호출 401 뒤)은 서버가 이미 토큰을 거절했으므로 토큰 끊기를 건너뛴다. 연수 코드로 연 실행이고 그 기간이 지났으면
 * 대화상자는 기간이 끝났다는 문구다(서버의 401 `training_expired`와 같은 때). 그 사이 CLI가 다른 계정으로
 * 로그인해 `credentials.json`이 이 실행의 계정과 다르면 지우지 않고 재시작만 한다(새 계정으로 열린다).
 * 세 동작 모두 재시작 전에 로그인 없이 시작하기 표시(`local-start.ts`)도 지운다: 계정이 사라진 다음 실행이 로컬 모드가 아니라 환영 창으로 가야 한다.
 *
 * 로그인 없이 연 실행(로컬 모드)에서는 계정이 없으므로 위 세 동작은 아무것도 지우지 않고 `cancelled`로 끝난다.
 * 로컬 모드의 로그인은 반대로 간다: 확인 대화상자 → 표시 삭제 → 재시작(환영 창). 로컬 작업 기록(`<MORAN_HOME>/local/desktop`)은
 * 지우지 않고, 로그인한 계정의 폴더로 옮기지도 않는다.
 */

import { ipcMain, type IpcMainInvokeEvent } from 'electron'
import type { UpdateDialogOptions } from '../update-dialog.ts'
import type { MoranAccountInfo } from './account.ts'
import { clearMoranCredentials, moranCredentialsPath, readMoranCredentials } from './credentials.ts'
import { revokeMoranToken } from './device-flow.ts'
import { clearMoranLocalStart, moranLocalStartPath } from './local-start.ts'
import type { MoranShellMessages } from './messages.ts'
import { MORAN_IPC, type MoranAccountActionResult } from './ipc.ts'
import { moranDisplayVersion } from './version.ts'

/** main.ts가 넘기는 것. */
export interface MoranAccountActionsOptions {
  /** 작업 창의 맨 위 프레임이 아니면 던진다. */
  assertSender(event: IpcMainInvokeEvent): unknown
  /** 셸 대화상자(업데이트 대화상자와 같은 꼴). */
  show(options: UpdateDialogOptions): Promise<Electron.MessageBoxReturnValue>
  messages(): MoranShellMessages
  account(): MoranAccountInfo | null
  updateProfile(input: unknown): MoranAccountInfo | null
  /** 이 실행이 로그인 없이 연 로컬 모드인지(`moranLocalMode`). */
  localMode(): boolean
  /** 확인 없이 앱을 다시 시작한다. */
  restart(): void
  /** 실행 중인 앱의 semver 버전(`resolveMoranAppVersion`). 작업 창에는 화면용 세 자리로 넘긴다. */
  readonly appVersion: string
  /** 테스트가 바꿔 끼우는 `credentials.json` 경로. */
  readonly credentialsPath?: () => string
  /** 테스트가 바꿔 끼우는 로그인 없이 시작하기 표시 경로. */
  readonly localStartPath?: () => string
  /** 테스트가 바꿔 끼우는 지금 시각(밀리초). 연수 코드 기간을 견준다. */
  readonly now?: () => number
}

/**
 * 이 실행이 연수 코드로 열렸고 그 기간이 지났는지.
 * @param options - 계정과 시계.
 * @returns 기간이 지났으면 true. 연수 코드 실행이 아니거나 끝나는 때를 모르면 false.
 */
function trainingExpired(options: MoranAccountActionsOptions): boolean {
  const expiresAt = options.account()?.training?.expiresAt
  if (expiresAt === undefined || expiresAt === null) return false
  return Date.parse(expiresAt) <= (options.now?.() ?? Date.now())
}

/** 확인 대화상자를 거쳐 재시작으로 끝나는 계정 동작. */
export type MoranAccountActionKind = 'sign-out' | 'switch' | 'reauthenticate'

/**
 * @param options - 보낸 쪽 검사, 대화상자, 재시작.
 * @param kind - 대화상자 문구와 서버 토큰 끊기 여부.
 * @returns 사용자가 고른 결과. 로컬 모드에서는 대화상자 없이 `cancelled`.
 */
export async function runMoranSignOut(
  options: MoranAccountActionsOptions, kind: MoranAccountActionKind,
): Promise<MoranAccountActionResult> {
  // 로컬 모드에는 지울 계정이 없다. CLI가 그 사이 로그인했더라도 이 실행의 것이 아니므로 건드리지 않는다.
  if (options.localMode()) return 'cancelled'
  const m = options.messages()
  const copy = {
    'sign-out': { title: m.signOutTitle, detail: m.signOutBody, confirm: m.signOutConfirm },
    'switch': { title: m.switchTitle, detail: m.switchBody, confirm: m.switchConfirm },
    'reauthenticate': trainingExpired(options)
      ? { title: m.trainingExpiredTitle, detail: m.trainingExpiredBody, confirm: m.trainingExpiredConfirm }
      : { title: m.reauthTitle, detail: m.reauthBody, confirm: m.reauthConfirm },
  }[kind]
  const { title } = copy
  const result = await options.show({
    type: kind === 'reauthenticate' ? 'warning' : 'question', title, message: title,
    detail: copy.detail,
    buttons: [copy.confirm, m.cancel],
    defaultId: 0, cancelId: 1,
  })
  if (result.response !== 0) return 'cancelled'
  const path = options.credentialsPath?.() ?? moranCredentialsPath()
  const localPath = options.localStartPath?.() ?? moranLocalStartPath()
  const stored = readMoranCredentials(path)
  if (kind === 'reauthenticate') {
    const running = options.account()?.username
    if (stored === undefined || (running !== undefined && stored.username?.trim() !== running)) {
      try {
        clearMoranLocalStart(localPath)
      } catch (error) {
        // 표시가 남으면 다음 실행이 로컬 모드로 열린다. 거기서 로그인을 다시 고를 수 있어 재시작은 막지 않는다.
        console.error('moran reauthenticate: could not delete the local-start marker', error instanceof Error ? error.message : String(error))
      }
      options.restart()
      return 'restarting'
    }
  } else if (stored !== undefined) {
    await revokeMoranToken({ publicUrl: stored.publicUrl, token: stored.token })
  }
  try {
    clearMoranCredentials(path)
    clearMoranLocalStart(localPath)
  } catch (error) {
    console.error('moran sign-out: could not delete credentials', error instanceof Error ? error.message : String(error))
    await options.show({ type: 'error', title, message: m.accountActionFailed, buttons: [m.cancel], cancelId: 0 })
    return 'cancelled'
  }
  options.restart()
  return 'restarting'
}

/**
 * 로컬 모드에서 계정으로 로그인하러 간다: 확인 대화상자 → 로그인 없이 시작하기 표시 삭제 → 재시작(환영 창).
 * @param options - 보낸 쪽 검사, 대화상자, 재시작.
 * @returns 사용자가 고른 결과. 계정 모드에서는 대화상자 없이 `cancelled`.
 */
export async function runMoranSignIn(options: MoranAccountActionsOptions): Promise<MoranAccountActionResult> {
  if (!options.localMode()) return 'cancelled'
  const m = options.messages()
  const title = m.signInTitle
  const result = await options.show({
    type: 'question', title, message: title, detail: m.signInBody,
    buttons: [m.signInConfirm, m.cancel], defaultId: 0, cancelId: 1,
  })
  if (result.response !== 0) return 'cancelled'
  try {
    clearMoranLocalStart(options.localStartPath?.() ?? moranLocalStartPath())
  } catch (error) {
    console.error('moran sign-in: could not delete the local-start marker', error instanceof Error ? error.message : String(error))
    await options.show({ type: 'error', title, message: m.signInFailed, buttons: [m.cancel], cancelId: 0 })
    return 'cancelled'
  }
  options.restart()
  return 'restarting'
}

/**
 * 작업 창용 IPC 처리기를 단다.
 * @param options - 보낸 쪽 검사, 대화상자, 재시작.
 * @returns 처리기를 떼는 함수.
 */
export function installMoranAccountActions(options: MoranAccountActionsOptions): () => void {
  let running: Promise<MoranAccountActionResult> | undefined
  const once = (kind: MoranAccountActionKind | 'sign-in'): Promise<MoranAccountActionResult> => {
    // 두 번 눌러도 대화상자는 하나만 뜬다.
    running ??= (kind === 'sign-in' ? runMoranSignIn(options) : runMoranSignOut(options, kind)).finally(() => { running = undefined })
    return running
  }
  ipcMain.handle(MORAN_IPC.account, (event) => { options.assertSender(event); return options.account() })
  ipcMain.handle(MORAN_IPC.updateProfile, (event, input: unknown) => {
    options.assertSender(event)
    return running === undefined ? options.updateProfile(input) : null
  })
  ipcMain.handle(MORAN_IPC.signOut, (event) => { options.assertSender(event); return once('sign-out') })
  ipcMain.handle(MORAN_IPC.switchAccount, (event) => { options.assertSender(event); return once('switch') })
  ipcMain.handle(MORAN_IPC.reauthenticate, (event) => { options.assertSender(event); return once('reauthenticate') })
  ipcMain.handle(MORAN_IPC.signIn, (event) => { options.assertSender(event); return once('sign-in') })
  ipcMain.handle(MORAN_IPC.appVersion, (event) => { options.assertSender(event); return moranDisplayVersion(options.appVersion) })
  // 마을의 전시·첫걸음처럼 강제 종료에도 남아야 하는 변경 뒤: Chromium이 늦게 쓰는 DOMStorage를 지금 디스크에 쓴다.
  ipcMain.handle(MORAN_IPC.flushStorage, (event) => { options.assertSender(event); event.sender.session.flushStorageData() })
  return () => {
    for (const channel of Object.values(MORAN_IPC)) ipcMain.removeHandler(channel)
  }
}
