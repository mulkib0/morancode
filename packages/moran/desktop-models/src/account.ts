/**
 * Host 계정 서비스 `moranAccount`: 이번 실행의 moran.school 계정 사실과, 그 계정 토큰을 실은 MoRan 서버 요청.
 * 토큰은 이 서비스 밖으로 내보내지 않는다. 소비자는 계정 사실만 받고, 서버 요청은 {@link MoranAccount.fetch}로 보낸다.
 * @module @morancode/desktop-models/account
 */

import { Service } from '@deepseek-ai/cordis'
import type { Context } from '@deepseek-ai/cordis'
import { HarnessError } from '@deepseek-ai/dsh-llm'
import { requestHeaders } from './adapter.ts'
import { readAccountCredentials } from './credentials.ts'
import type { MoranCredentials } from './credentials.ts'
import { MESSAGES } from './errors.ts'

declare module '@deepseek-ai/cordis' {
  interface Context {
    /** 이번 실행의 moran.school 계정. 로그인 없이 연 실행에는 없다(`ctx.get('moranAccount')`로 읽는다). */
    moranAccount: MoranAccount
  }
}

/** 학생이 든 반. */
export interface MoranAccountClassroom {
  /** 서버가 준 반 id. 지금 서버(`/api/cli/session`)는 보내지 않아 null이다. */
  readonly id: string | null
  /** 반 이름. */
  readonly name: string
}

/** 계정 사실. 토큰과 원점은 넣지 않는다. */
export interface MoranAccountSnapshot {
  /** moran.school 사용자 id. 데스크톱이 로그인하지 않은 파일(CLI가 쓴 것)에는 없어 null이다. */
  readonly userId: string | null
  /** 아이디. */
  readonly username: string
  /** 표시 이름. 서버가 주지 않았으면 null이다. */
  readonly name: string | null
  /** 역할. 앱은 이 둘만 연다. */
  readonly role: 'teacher' | 'student'
  /** 학교 이름. */
  readonly organization: string | null
  /** 학생이 든 반. 교사, 반이 없는 학생, CLI가 다시 로그인해 파일을 새로 쓴 경우에는 null이다. */
  readonly classroom: MoranAccountClassroom | null
}

/** {@link MoranAccount.fetch} 실패 코드. */
export type MoranAccountErrorCode =
  /** 로그인 정보가 없거나 쓸 수 없다. */
  | 'MORAN_SIGNED_OUT'
  /** 실행 중 다른 계정으로 로그인이 바뀌었다. 앱을 다시 시작해야 한다. */
  | 'MORAN_ACCOUNT_CHANGED'
  /** `path`가 같은 원점의 절대 경로(`/`로 시작)가 아니다. */
  | 'MORAN_INVALID_PATH'
  /** 서버에 닿지 못했다. 글에는 원점만 담는다. */
  | 'MORAN_NETWORK'

/** 계정 서비스 실패. 글은 사용자에게 보여도 되는 한국어이고 토큰을 담지 않는다. */
export class MoranAccountError extends HarnessError {
  declare readonly code: MoranAccountErrorCode

  /**
   * @param message - 보일 글.
   * @param code - 실패 종류.
   */
  constructor(message: string, code: MoranAccountErrorCode) {
    super(message, code)
    this.name = 'MoranAccountError'
  }
}

/** 서비스가 쓰는 바깥 사실. */
export interface MoranAccountOptions {
  /** MoRan 홈(`credentials.json`이 있는 곳). */
  readonly moranHome: string
  /** 이 실행의 `DSH_HOME`. 계정별 홈 꼴이면 파일의 계정과 대조한다. */
  readonly runtimeHome: string | undefined
  /** HTTP. 기본은 전역 `fetch`. */
  readonly fetch?: typeof fetch
}

/** 실패 코드별 글. */
const SIGNED_OUT_MESSAGES = {
  'signed-out': [MESSAGES.signedOut, 'MORAN_SIGNED_OUT'],
  'account-changed': [MESSAGES.accountChanged, 'MORAN_ACCOUNT_CHANGED'],
} as const satisfies Record<string, readonly [string, MoranAccountErrorCode]>

/**
 * 자격 증명에서 계정 사실을 꺼낸다.
 * @param credentials - 읽은 자격 증명.
 * @returns 아이디와 열 수 있는 역할이 있으면 계정 사실, 아니면 undefined.
 */
function snapshotOf(credentials: MoranCredentials): MoranAccountSnapshot | undefined {
  if (credentials.username === undefined || credentials.role === undefined) return undefined
  return {
    userId: credentials.userId ?? null,
    username: credentials.username,
    name: credentials.name ?? null,
    role: credentials.role,
    organization: credentials.organization ?? null,
    classroom: credentials.classroom === undefined ? null : { id: credentials.classroom.id ?? null, name: credentials.classroom.name },
  }
}

/**
 * `moranAccount` Service Provider. 호출마다 `credentials.json`을 다시 읽어 실행 중 CLI 재로그인을 따라간다.
 * 계정 전환은 앱 재시작으로만 일어나므로 바뀜 알림은 두지 않는다. CLI가 실행 중 다른 계정으로 로그인하면
 * {@link MoranAccount.current}는 undefined, {@link MoranAccount.fetch}는 `MORAN_ACCOUNT_CHANGED`가 된다.
 */
export class MoranAccount extends Service {
  private readonly fetchImpl: typeof fetch

  /**
   * @param ctx - 서비스를 올리는 컨텍스트. 그 fiber와 함께 내려간다.
   * @param options - MoRan 홈·`DSH_HOME`·HTTP.
   */
  constructor(ctx: Context, private readonly options: MoranAccountOptions) {
    super(ctx, 'moranAccount')
    this.fetchImpl = options.fetch ?? ((input, init) => globalThis.fetch(input, init))
  }

  /**
   * 이번 실행의 계정 사실.
   * @returns 계정 사실. 로그인 정보가 없거나, 아이디·역할(`teacher`·`student`)이 없거나, 이 실행의 계정과 다르면 undefined.
   */
  async current(): Promise<MoranAccountSnapshot | undefined> {
    const read = await readAccountCredentials(this.options.moranHome, this.options.runtimeHome)
    return read.kind === 'ok' ? snapshotOf(read.credentials) : undefined
  }

  /**
   * 이번 실행 계정의 원점으로 요청을 보낸다. 토큰은 `authorization` 헤더에만 싣고, 호출자가 준 `authorization`과
   * 귀속 헤더는 덮어쓴다. 응답은 상태와 상관없이 그대로 돌려준다(401·403 처리는 호출자 몫).
   * 리다이렉트는 `init.redirect`를 따른다. 다른 원점으로 가는 리다이렉트에서는 `fetch`가 `authorization`을 지운다.
   * @param path - 원점 뒤의 절대 경로와 검색어(`/api/cli/session`). 다른 원점을 가리키면 거절한다.
   * @param init - 요청 선택값.
   * @returns 서버 응답.
   * @throws {MoranAccountError} 로그인 없음·계정 바뀜·잘못된 경로·연결 실패. `init.signal`로 취소하면 `fetch`의 취소 오류를 그대로 던진다.
   */
  async fetch(path: string, init: RequestInit = {}): Promise<Response> {
    const read = await readAccountCredentials(this.options.moranHome, this.options.runtimeHome)
    if (read.kind !== 'ok') {
      const [message, code] = SIGNED_OUT_MESSAGES[read.kind]
      throw new MoranAccountError(message, code)
    }
    const { token, origin } = read.credentials
    const url = path.startsWith('/') && !path.startsWith('//') ? URL.parse(path, origin) ?? undefined : undefined
    if (url?.origin !== origin) throw new MoranAccountError(`MoRan 서버 경로가 아니에요: ${path}`, 'MORAN_INVALID_PATH')
    let headers: Headers
    try {
      headers = new Headers(init.headers)
      for (const [key, value] of Object.entries(requestHeaders(token))) headers.set(key, value)
    } catch {
      // 잘못된 헤더 값 예외(TypeError)에 원문 Bearer 토큰이 포함될 수 있어 절대 밖으로 흘리지 않는다.
      throw new MoranAccountError(MESSAGES.signedOut, 'MORAN_SIGNED_OUT')
    }
    try {
      return await this.fetchImpl(url.href, { ...init, headers })
    } catch (error) {
      if (init.signal?.aborted === true) throw error
      // 원인 객체에는 요청 정보가 남을 수 있어 붙이지 않는다.
      throw new MoranAccountError(MESSAGES.network(origin), 'MORAN_NETWORK')
    }
  }
}
