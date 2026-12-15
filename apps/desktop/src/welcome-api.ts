/** Operations available to the isolated native welcome renderer. */

// MoRan: 환영 창은 DeepSeek 계정 대신 MoRan 기기 로그인 상태를 받는다. 타입은 아래 `WelcomeLoginView`.
import type { SignInAttemptId, SignInErrorCode } from '@deepseek-ai/dsh-deepseek-account/types'
import type { ProductEventMap } from '@deepseek-ai/dsh-client-product-analytics/types'
import type { TrainingProfile } from './moran/training-profile.ts'
import type { DesktopLocale } from './locale.ts'

/** Private native welcome channels, installed only while its window exists. */
export const WELCOME_IPC = {
  saveApiKey: 'dsh-welcome:save-api-key',
  analytics: 'dsh-welcome:analytics',
  analyticsEnabled: 'dsh-welcome:analytics-enabled',
  skip: 'dsh-welcome:skip',
  start: 'dsh-welcome:start',
  cancel: 'dsh-welcome:cancel',
  copyLink: 'dsh-welcome:copy-link',
  state: 'dsh-welcome:state',
  takeNotice: 'dsh-welcome:take-notice',
  // MoRan: 연수 코드로 시작(`moran/training-code.ts`).
  redeemTraining: 'dsh-welcome:redeem-training',
} as const

/** Credential writes return a safe outcome without exposing Host diagnostics. */
export type WelcomeSaveResult = { readonly ok: true } | { readonly ok: false }

/**
 * One-time notification retained by the main process until Welcome receives it.
 * MoRan: `training-expired`는 저장된 연수 코드 자격의 기간이 끝나 환영 창으로 온 실행이다.
 */
export type WelcomeNotice = 'session-expired' | 'training-expired'

/**
 * MoRan 연수 코드 실패 코드. 앞 넷은 서버 계약의 `error.code`이고(`invalid_code` 400, `code_closed` 410, `code_full` 409,
 * `rate_limited` 429), `network`는 서버에 닿지 못한 것, `server`는 그 밖의 응답, `storage`는 `credentials.json`을 쓰지 못한 것이다.
 */
export type MoranTrainingErrorCode =
  | 'invalid_code' | 'code_closed' | 'code_full' | 'rate_limited' | 'network' | 'server' | 'storage'

/** 연수 코드로 시작한 결과. 성공하면 main이 작업 창을 띄우고 환영 창을 닫는다. 토큰은 넣지 않는다. */
export type WelcomeTrainingResult = { readonly ok: true } | { readonly ok: false; readonly error: MoranTrainingErrorCode }

type WelcomeEventName = 'auth_page_view' | 'auth_page_click' | 'api_key_save_click'

/** Host-owned operations used by the welcome window. */
export interface WelcomeOperations {
  /** @param eventName - allowed welcome event. @param attributes - approved fields without credentials. */
  analytics?<K extends WelcomeEventName>(eventName: K, attributes: ProductEventMap[K]): Promise<void>
  /** @returns the Host's current effective collection policy. */
  analyticsEnabled(): Promise<boolean>
  /** @returns the pending notification, clearing it before another renderer can receive it. */
  takeNotice(): Promise<WelcomeNotice | undefined>
  /** @returns account state after starting a login attempt. */
  startSignIn(): Promise<WelcomeLoginView>
  /** @param id - attempt to cancel. @returns the settled state. */
  cancelSignIn(id: SignInAttemptId): Promise<WelcomeLoginView>
  /** @param id - current waiting attempt whose authorization URL is copied to the system clipboard. */
  copySignInLink(id: SignInAttemptId): Promise<void>

  /**
   * Store the official provider's key before entering the workspace.
   * @param value - validated, trimmed API key.
   * @returns whether the write completed, without private error details.
   */
  saveApiKey(value: string): Promise<WelcomeSaveResult>
  /**
   * Enter the workspace without writing an onboarding-completion setting.
   * MoRan: 로그인 없이 시작하기. 다음 실행도 로그인 없이 열리도록 표시를 저장한 뒤 끝난다(`moran/local-start.ts`).
   * @returns completion after the workspace opens.
   */
  skip(): Promise<void>
  /**
   * MoRan: 연수 코드로 시작한다. 코드를 서버에 내고 받은 자격을 `credentials.json`에 쓴 뒤 계정 모드로 연다.
   * 없으면(upstream 테스트의 API 목) 환영 창은 그 단추를 그리지 않는다.
   * @param code - 사용자가 넣은 글(대소문자·하이픈·공백은 main이 지운다).
   * @param profile - 이 기기에만 저장할 소속과 성명.
   * @returns 성공 또는 화면 문구를 고를 실패 코드.
   */
  redeemTrainingCode?(code: string, profile: TrainingProfile): Promise<WelcomeTrainingResult>
}

/** The renderer receives localized copy, login operations, and safe account snapshots. */
export type WelcomeApi = DesktopLocale & WelcomeOperations & {
  /** @param listener - safe account snapshot recipient. @returns subscription disposer. */
  onAccountState(listener: (state: WelcomeLoginView) => void): () => void
  // MoRan: MoRan 전용 문구는 셸 사전(locale.ts) 밖에 둔다. 없으면 렌더러가 로케일 id로 고른다(upstream 테스트의 API 목과 호환).
  readonly moran?: MoranWelcomeMessages
}

/**
 * MoRan 기기 로그인 실패 코드. `role-denied`는 교사 · 학생이 아닌 계정(`MORAN_ALLOWED_ROLES` 밖), `access-denied`는 브라우저에서 거절,
 * `storage`는 `credentials.json`을 쓰지 못한 것이다.
 */
export type MoranLoginErrorCode =
  | 'role-denied' | 'access-denied' | 'classroom-inactive' | 'rate-limited' | 'outdated' | 'network' | 'server' | 'storage'

/**
 * 환영 창이 받는 로그인 시도. DeepSeek `SignInAttemptView`도 이 꼴에 들어맞아 upstream 환영 흐름이 그대로 컴파일된다.
 * 토큰과 `device_code`는 넣지 않는다. `userCode`와 `verificationUrl`은 브라우저에 보이는 값과 같아 비밀이 아니다.
 */
export interface WelcomeLoginAttempt {
  readonly id: SignInAttemptId
  readonly phase: 'initializing' | 'waiting-browser' | 'exchanging' | 'committing' | 'succeeded' | 'cancelled' | 'expired' | 'failed'
  /** 브라우저에 보이는 기기 코드(예: `WDJB-MJHT`). */
  readonly userCode?: string
  /** 코드를 담은 로그인 주소(`…/cli/connect?code=…`). */
  readonly verificationUrl?: string
  readonly expiresAt?: number
  readonly errorCode?: MoranLoginErrorCode | SignInErrorCode
}

/** 환영 창이 받는 로그인 상태 한 장. */
export interface WelcomeLoginView {
  readonly status: 'signed-out' | 'signed-in' | 'credential-stored'
  readonly attempt: WelcomeLoginAttempt | null
}

/** 환영 창의 MoRan 문구. 값은 `src/moran/messages.ts`(ko·en)에 있다. */
export interface MoranWelcomeMessages {
  readonly windowTitle: string
  readonly brand: string
  readonly badge: string
  readonly title: string
  readonly subtitle: string
  readonly signIn: string
  readonly teacherOnly: string
  readonly cliHelp: string
  readonly waitingTitle: string
  readonly codeLabel: string
  readonly waitingBody: string
  readonly opening: string
  readonly completing: string
  readonly copyHelp: string
  readonly addressLabel: string
  readonly copyLink: string
  readonly copied: string
  readonly copyFailed: string
  readonly cancel: string
  readonly deniedBadge: string
  readonly deniedTitle: string
  readonly deniedBody: string
  readonly deniedAction: string
  readonly expiredBadge: string
  readonly expiredTitle: string
  readonly expiredBody: string
  readonly failedTitle: string
  readonly failedBody: string
  readonly retry: string
  /** 로그인 없이 시작하기 단추. */
  readonly localStart: string
  /** 그 단추 아래 도움말: 키는 앱이 열린 뒤 설정의 모델 탭에서 넣는다. */
  readonly localHelp: string
  /** 로그인 없이 시작하기를 고른 뒤 작업 창이 뜰 때까지의 상태 제목. */
  readonly localOpening: string
  /** 시작 표시를 저장하지 못했을 때 토스트. */
  readonly localFailed: string
  /** 연수 코드로 시작 단추. */
  readonly trainingStart: string
  /** 그 단추 아래 도움말. */
  readonly trainingHelp: string
  /** 코드 입력 화면 제목이자 입력 칸의 이름. */
  readonly trainingTitle: string
  /** 빈 입력 칸의 코드 꼴(`ABC-123`). 칸이 투명해 화면 낭독기에만 들린다. */
  readonly trainingPlaceholder: string
  /** 코드를 내는 단추. */
  readonly trainingSubmit: string
  readonly profileTitle: string
  readonly profileHelp: string
  readonly affiliation: string
  readonly participant: string
  readonly profileBack: string
  readonly profileSave: string
  readonly teacher: string
  readonly teacherName: string
  /** 코드를 확인하는 동안의 단추 글. */
  readonly trainingChecking: string
  /** 첫 화면으로 돌아가는 단추(코드 입력 화면, 로그인 실패 화면). */
  readonly back: string
  /** 실패 코드별 한 줄(`MoranTrainingErrorCode`). */
  readonly trainingErrors: Readonly<Record<MoranTrainingErrorCode, string>>
  /** 저장된 연수 코드 자격의 기간이 끝나 환영 창으로 왔을 때 토스트. */
  readonly trainingExpired: string
}

/** Authentication facts supplied at cold start or after a completed sign-out. */
export interface WelcomeAuthentication {
  readonly loggedIn: boolean
  readonly hasApiKey: boolean
}

/**
 * Decide whether a startup or sign-out requires the welcome entry.
 * @param authentication - current account and independently stored API-key facts.
 * @returns true only when neither authentication route is configured.
 */
export function needsWelcome(authentication: WelcomeAuthentication): boolean {
  return !authentication.loggedIn && !authentication.hasApiKey
}
