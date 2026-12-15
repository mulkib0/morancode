/** 작업 창 preload와 main이 같이 쓰는 MoRan 채널. 샌드박스 preload가 가져오므로 다른 모듈을 가져오지 않는다. */

/** 채널 이름. */
export const MORAN_IPC = {
  account: 'moran-desktop:account',
  updateProfile: 'moran-desktop:update-training-profile',
  signOut: 'moran-desktop:sign-out',
  switchAccount: 'moran-desktop:switch-account',
  reauthenticate: 'moran-desktop:reauthenticate',
  signIn: 'moran-desktop:sign-in',
  appVersion: 'moran-desktop:app-version',
  flushStorage: 'moran-desktop:flush-storage',
} as const

/** 로그아웃·계정 전환·로그인 대화상자의 결과. `restarting`이면 곧 앱이 다시 시작된다. */
export type MoranAccountActionResult = 'cancelled' | 'restarting'
