/**
 * MoRan 셸 문구(ko·en). 셸 사전 `locale.ts`는 고치지 않고 MoRan이 새로 쓰는 문구만 여기 둔다.
 * 값은 문구 정본(morancode `.review/orchestration/dsh-rebrand-preview/work/copy.md`)을 그대로 옮겼다.
 * 정본에 없는 몇 줄(로그인 주소 라벨, 배지)은 옛 01 정본 화면 `v01-welcome-*.dc.html`의 글자를 따랐고,
 * 로그인 정보 삭제 실패 문구와 그 영어, 로그인 주소 라벨 영어는 Gemini 4 Neon Medium에게 받았다(work/p1-shell/copy-neon-shell.md).
 * 로그인 없이 시작하기(`local*`)와 로컬 모드의 로그인 확인(`signIn*`)도 Neon Medium에게 받았다(work/p6-restore-shell/copy-neon-1.md).
 * 학생 로그인을 연 뒤의 `teacherOnly`·`denied*`(제목·배지·본문)도 Neon Medium에게 받았다(ai-literacy/work/A0-account/copy-neon-1.md).
 * 연수 코드 문구(`training*`, `back`, 셸 `trainingExpired*`)는 Neon 사용 한도가 차서(2026-12-11) 직접 쓰고 humanize-ui-copy 검사를 거쳤다
 * (지시문: `.review/training-code/copy-neon-prompt.md`).
 */

import type { MoranWelcomeMessages } from '../welcome-api.ts'

/** 셸 대화상자·메뉴·업데이트 알림 문구. */
export interface MoranShellMessages {
  readonly signOutTitle: string
  readonly signOutBody: string
  readonly signOutConfirm: string
  readonly switchTitle: string
  readonly switchBody: string
  readonly switchConfirm: string
  readonly cancel: string
  readonly accountActionFailed: string
  readonly reauthTitle: string
  readonly reauthBody: string
  readonly reauthConfirm: string
  readonly signInTitle: string
  readonly signInBody: string
  readonly signInConfirm: string
  readonly signInFailed: string
  readonly aboutMenu: string
  readonly aboutTitle: string
  readonly aboutVersion: string
  readonly aboutPublisher: string
  readonly aboutCopyright: string
  readonly aboutNotices: string
  readonly ok: string
  readonly updateTitle: string
  readonly updateCurrent: string
  readonly updateCurrentVersion: string
  readonly updateAvailable: string
  readonly updateBody: string
  readonly updateFailed: string
  readonly updateOpenDownload: string
  readonly updateLater: string
  /** 연수 코드 기간이 끝나 모델 호출이 거절됐을 때의 다시 로그인 대화상자. */
  readonly trainingExpiredTitle: string
  readonly trainingExpiredBody: string
  readonly trainingExpiredConfirm: string
}

/** MoRan 셸이 쓰는 문구 한 벌. */
export interface MoranMessages {
  readonly id: 'ko' | 'en'
  readonly welcome: MoranWelcomeMessages
  readonly shell: MoranShellMessages
}

const ko: MoranMessages = {
  id: 'ko',
  welcome: {
    windowTitle: 'MoRanCode',
    brand: 'MoRanCode',
    // 로그인 없이 API 키로도 열리므로 역할 안내는 로그인 안내(deniedBadge, 아래 줄)에만 남긴다.
    badge: '알파',
    title: 'MoRanCode Desktop에 오신 것을 환영해요',
    subtitle: '수업과 업무를 돕는 AI 작업 도구예요',
    signIn: 'MoRan 계정으로 로그인',
    teacherOnly: '교사 계정과 moran.school 학생 반 계정으로 로그인할 수 있어요.',
    cliHelp: 'moran CLI로 이미 로그인했다면 바로 열려요.',
    waitingTitle: '브라우저에서 로그인을 완료하세요',
    codeLabel: '기기 코드',
    waitingBody: '브라우저에 보이는 코드가 위 코드와 같은지 확인한 뒤 승인하세요.',
    opening: '로그인 페이지를 여는 중이에요…',
    completing: '로그인을 마무리하는 중이에요…',
    copyHelp: '브라우저가 자동으로 열리지 않나요? 로그인 링크를 복사해 브라우저에 붙여 넣으세요.',
    addressLabel: '로그인 주소',
    copyLink: '링크 복사',
    copied: '복사했어요',
    copyFailed: '복사하지 못했어요. 다시 시도하세요.',
    cancel: '취소',
    deniedBadge: '교사·학생 전용',
    deniedTitle: '교사·학생 계정으로만 로그인할 수 있어요',
    deniedBody: 'MoRanCode Desktop은 교사·학생 계정만 쓸 수 있어요. 다른 계정으로 다시 로그인해 주세요.',
    deniedAction: '다른 계정으로 로그인',
    expiredBadge: '시간 초과',
    expiredTitle: '로그인 시간이 지났어요',
    expiredBody: '계속하려면 다시 로그인하세요.',
    failedTitle: '로그인하지 못했어요',
    failedBody: '잠시 후 다시 시도하세요.',
    retry: '다시 로그인',
    localStart: 'API 키로 시작',
    localHelp: '설정의 모델 탭에서 API 키를 넣으세요.',
    localOpening: 'MoRanCode를 여는 중이에요…',
    localFailed: '시작 설정을 저장하지 못했어요. 다시 시도하세요.',
    trainingStart: '연수 코드로 시작',
    trainingHelp: '가입 없이 30일 동안 쓸 수 있어요.',
    trainingTitle: '연수 코드를 넣으세요',
    trainingPlaceholder: 'ABC-123',
    trainingSubmit: '다음',
    profileTitle: '소속과 성명을 알려주세요',
    profileHelp: '모란 마을과 프로필에 이 이름을 써요. 이 기기에서 다음에도 그대로 쓸 수 있어요.',
    affiliation: '소속',
    participant: '성명',
    profileBack: '이전',
    profileSave: '저장하고 시작',
    teacher: '선생님',
    teacherName: '{name} 선생님',
    trainingChecking: '확인하는 중…',
    back: '처음으로',
    trainingErrors: {
      invalid_code: '없는 코드예요. 다시 확인하세요.',
      code_closed: '코드 입력이 마감됐어요. 연수 담당자에게 물어보세요.',
      code_full: '정원이 다 찼어요. 연수 담당자에게 물어보세요.',
      rate_limited: '시도가 너무 많아요. 잠시 후 다시 시도하세요.',
      network: 'MoRan 서버에 연결하지 못했어요. 인터넷 연결을 확인하세요.',
      server: '시작하지 못했어요. 잠시 후 다시 시도하세요.',
      storage: '로그인 정보를 저장하지 못했어요. 다시 시도하세요.',
    },
    trainingExpired: '연수 코드 기간이 끝났어요. 새 코드를 넣거나 로그인하세요.',
  },
  shell: {
    signOutTitle: '로그아웃할까요?',
    signOutBody: '로그아웃하면 앱이 다시 시작돼요. 작업 기록은 지워지지 않아요.',
    signOutConfirm: '로그아웃',
    switchTitle: '계정을 전환할까요?',
    switchBody: '계정을 바꾸면 앱이 다시 시작돼요. 작업 기록은 지워지지 않아요.',
    switchConfirm: '전환',
    cancel: '취소',
    accountActionFailed: '이 컴퓨터의 로그인 정보를 지우지 못했으니 다시 시도하세요.',
    reauthTitle: '다시 로그인해야 해요',
    reauthBody: 'MoRan 로그인 정보가 더 이상 유효하지 않아요. 다시 로그인하면 앱이 다시 시작되지만 작업 기록은 지워지지 않아요.',
    reauthConfirm: '다시 로그인',
    signInTitle: 'MoRan 계정으로 로그인할까요?',
    signInBody: '앱이 다시 시작되고 로그인 화면이 열려요. 로그인 없이 쓴 작업 기록은 지워지지 않지만 MoRan 계정의 작업 기록과 따로 보관돼요.',
    signInConfirm: '다시 시작하고 로그인',
    signInFailed: '로그인 화면으로 넘어갈 준비를 하지 못했어요. 다시 시도하세요.',
    aboutMenu: 'MoRanCode Desktop 정보',
    aboutTitle: 'MoRanCode Desktop',
    aboutVersion: '버전 {version}',
    aboutPublisher: '발행: MoRan (moran.school)',
    aboutCopyright: '© 2026 MoRan',
    aboutNotices: '오픈소스 고지 보기',
    ok: '확인',
    updateTitle: '업데이트 확인',
    updateCurrent: '최신 버전을 쓰고 있어요.',
    updateCurrentVersion: '현재 버전: {version}',
    updateAvailable: '새 버전이 나왔어요: {version}',
    updateBody: '다운로드 페이지(dl.moran.school)에서 새 설치 파일을 받아 직접 설치하세요.',
    updateFailed: '업데이트를 확인하지 못했어요. 인터넷 연결을 확인한 뒤 다시 시도하세요.',
    updateOpenDownload: '다운로드 페이지 열기',
    updateLater: '나중에',
    trainingExpiredTitle: '연수 코드 기간이 끝났어요',
    trainingExpiredBody: '앱을 다시 시작하면 첫 화면에서 새 코드를 넣거나 로그인할 수 있어요. 작업 기록은 지워지지 않아요.',
    trainingExpiredConfirm: '다시 시작',
  },
}

const en: MoranMessages = {
  id: 'en',
  welcome: {
    windowTitle: 'MoRanCode',
    brand: 'MoRanCode',
    badge: 'Alpha',
    title: 'Welcome to MoRanCode Desktop',
    subtitle: 'Your AI workspace for teaching and school work',
    signIn: 'Sign in with MoRan',
    teacherOnly: 'Teacher accounts and moran.school student class accounts can sign in.',
    cliHelp: 'If you already signed in with the moran CLI, the app opens right away.',
    waitingTitle: 'Complete sign in in your browser',
    codeLabel: 'Device code',
    waitingBody: 'Check that the code in your browser matches the code above, then approve.',
    opening: 'Opening sign in…',
    completing: 'Completing sign in…',
    copyHelp: "Browser didn't open automatically? Copy the sign-in link and open it in your browser.",
    addressLabel: 'Sign-in URL',
    copyLink: 'Copy sign-in link',
    copied: 'Copied',
    copyFailed: 'Could not copy. Try again.',
    cancel: 'Cancel',
    deniedBadge: 'Teachers and students only',
    deniedTitle: 'Teacher and student accounts only',
    deniedBody: 'MoRanCode Desktop is only available for teacher and student accounts. Try signing in with another account.',
    deniedAction: 'Sign in with another account',
    expiredBadge: 'Timed out',
    expiredTitle: 'Sign in timed out',
    expiredBody: 'Sign in again to continue.',
    failedTitle: 'Could not complete sign in',
    failedBody: 'Please try again.',
    retry: 'Sign in again',
    localStart: 'Start with an API key',
    localHelp: 'Add your API key in the Models tab of Settings.',
    localOpening: 'Opening MoRanCode…',
    localFailed: "Couldn't save the startup setting. Try again.",
    trainingStart: 'Start with a training code',
    trainingHelp: 'Use it for 30 days, no account needed.',
    trainingTitle: 'Enter your training code',
    trainingPlaceholder: 'ABC-123',
    trainingSubmit: 'Next',
    profileTitle: 'Enter your school and name',
    profileHelp: 'Your name appears in MoRan Village and your profile. We’ll remember it on this device.',
    affiliation: 'School or organization',
    participant: 'Full name',
    profileBack: 'Back',
    profileSave: 'Save and start',
    teacher: 'Teacher',
    teacherName: 'Teacher {name}',
    trainingChecking: 'Checking…',
    back: 'Back',
    trainingErrors: {
      invalid_code: "That code doesn't exist. Check it and try again.",
      code_closed: 'This code is closed. Ask your training coordinator.',
      code_full: 'This code is full. Ask your training coordinator.',
      rate_limited: 'Too many attempts. Try again in a moment.',
      network: "Couldn't reach the MoRan server. Check your internet connection.",
      server: "Couldn't start. Try again in a moment.",
      storage: "Couldn't save the sign-in info. Try again.",
    },
    trainingExpired: 'Your training code has expired. Enter a new code or sign in.',
  },
  shell: {
    signOutTitle: 'Sign out?',
    signOutBody: 'Signing out will restart the app. Your data will not be deleted.',
    signOutConfirm: 'Sign out',
    switchTitle: 'Switch account?',
    switchBody: 'Switching accounts will restart the app. Your data will not be deleted.',
    switchConfirm: 'Switch',
    cancel: 'Cancel',
    accountActionFailed: "Couldn't remove the sign-in info on this computer, so try again.",
    reauthTitle: 'Sign in to MoRan again',
    reauthBody: 'Your MoRan sign-in is no longer valid. Signing in again will restart the app, and your work history will not be deleted.',
    reauthConfirm: 'Sign in again',
    signInTitle: 'Sign in with MoRan?',
    signInBody: "The app will restart and open the sign-in screen. Work history created without signing in won't be deleted, but it stays separate from your MoRan work history.",
    signInConfirm: 'Restart and sign in',
    signInFailed: "Couldn't prepare the sign-in screen. Try again.",
    aboutMenu: 'About MoRanCode Desktop',
    aboutTitle: 'MoRanCode Desktop',
    aboutVersion: 'Version {version}',
    aboutPublisher: 'Published by MoRan (moran.school)',
    aboutCopyright: '© 2026 MoRan',
    aboutNotices: 'View open-source notices',
    ok: 'OK',
    updateTitle: 'Check for Updates',
    updateCurrent: "You're up to date.",
    updateCurrentVersion: 'Current version: {version}',
    updateAvailable: 'New version available: {version}',
    updateBody: 'Download the new installer from dl.moran.school and install it manually.',
    updateFailed: 'Could not check for updates. Check your connection and try again.',
    updateOpenDownload: 'Open download page',
    updateLater: 'Later',
    trainingExpiredTitle: 'Your training code has expired',
    trainingExpiredBody: "Restart the app to enter a new code or sign in. Your work history won't be deleted.",
    trainingExpiredConfirm: 'Restart',
  },
}

/**
 * 셸 로케일 id로 MoRan 문구를 고른다. 영어(`en…`)만 영어이고 그 밖에는 한국어가 기본이다.
 * @param localeId - 셸 로케일 id(`ko`, `en`, `zh-CN` 등).
 * @returns 문구 한 벌.
 */
export function moranMessages(localeId: string): MoranMessages {
  return localeId === 'en' || localeId.startsWith('en-') ? en : ko
}

/**
 * `{name}` 자리를 채운다.
 * @param template - 문구.
 * @param values - 채울 값.
 * @returns 채운 문구.
 */
export function formatMoranMessage(template: string, values: Readonly<Record<string, string>>): string {
  return template.replace(/\{(\w+)\}/g, (match, key: string) => values[key] ?? match)
}
