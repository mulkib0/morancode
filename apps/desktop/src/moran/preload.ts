/**
 * 작업 창 preload의 `window.moran`(계정 정보, 로그아웃·계정 전환·다시 로그인·로그인, 앱 버전). `dsh-app://app/` 맨 위 프레임에서만 노출한다.
 * 계정 정보에는 토큰과 원점을 넣지 않는다. main 쪽 처리기가 보낸 창·프레임을 다시 검사한다.
 */

import { contextBridge, ipcRenderer } from 'electron'
import type { TrainingProfile } from './training-profile.ts'
import type { MoranAccountInfo } from './account.ts'
import { MORAN_IPC, type MoranAccountActionResult } from './ipc.ts'

/** 웹 클라이언트가 보는 API. */
export interface MoranDesktopApi {
  /** 이 실행의 계정. 로그인 없이 연 실행(로컬 모드)에서는 null이다. */
  account(): Promise<MoranAccountInfo | null>
  /** 저장에 성공하면 새 계정을 구독자에게 알린다. */
  updateProfile(profile: TrainingProfile): Promise<boolean>
  /** 프로필 변경 알림을 받는다. */
  onAccountChanged(listener: (account: MoranAccountInfo) => void): () => void
  /** 로컬 모드에서는 아무것도 지우지 않고 `cancelled`. */
  signOut(): Promise<MoranAccountActionResult>
  /** 로컬 모드에서는 아무것도 지우지 않고 `cancelled`. */
  switchAccount(): Promise<MoranAccountActionResult>
  /** 모델 호출이 401을 받은 뒤: 확인 대화상자 → 이 컴퓨터의 로그인 정보 삭제 → 재시작(환영 창). 로컬 모드에서는 `cancelled`. */
  reauthenticate(): Promise<MoranAccountActionResult>
  /** 로컬 모드에서만: 확인 대화상자 → 로그인 없이 시작하기 표시 삭제 → 재시작(환영 창). 계정 모드에서는 `cancelled`. */
  signIn(): Promise<MoranAccountActionResult>
  /** 화면용 앱 버전(main의 `app.getVersion()`, 마지막 자리 세 자리: `1.0.051`). */
  appVersion(): Promise<string>
  /** 이 창의 localStorage 등 아직 디스크에 안 쓴 저장소를 지금 쓴다(강제 종료에도 남아야 하는 변경 뒤에 부른다). */
  flushStorage(): Promise<void>
}

/** 작업 창 문서일 때만 `window.moran`을 단다. */
export function installMoranPreload(): void {
  if (location.protocol !== 'dsh-app:' || location.hostname !== 'app' || !process.isMainFrame) return
  const listeners = new Set<(account: MoranAccountInfo) => void>()
  const api: MoranDesktopApi = {
    onAccountChanged: (listener) => {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
    updateProfile: async (profile) => {
      const account = await ipcRenderer.invoke(MORAN_IPC.updateProfile, profile) as MoranAccountInfo | null
      if (account === null) return false
      for (const listener of listeners) listener(account)
      return true
    },
    account: () => ipcRenderer.invoke(MORAN_IPC.account) as Promise<MoranAccountInfo | null>,
    signOut: () => ipcRenderer.invoke(MORAN_IPC.signOut) as Promise<MoranAccountActionResult>,
    switchAccount: () => ipcRenderer.invoke(MORAN_IPC.switchAccount) as Promise<MoranAccountActionResult>,
    reauthenticate: () => ipcRenderer.invoke(MORAN_IPC.reauthenticate) as Promise<MoranAccountActionResult>,
    signIn: () => ipcRenderer.invoke(MORAN_IPC.signIn) as Promise<MoranAccountActionResult>,
    appVersion: () => ipcRenderer.invoke(MORAN_IPC.appVersion) as Promise<string>,
    flushStorage: () => ipcRenderer.invoke(MORAN_IPC.flushStorage) as Promise<void>,
  }
  contextBridge.exposeInMainWorld('moran', api)
}
