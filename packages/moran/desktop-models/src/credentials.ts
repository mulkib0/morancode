/**
 * MoRan CLI 자격 증명(`<MORAN_HOME>/credentials.json`) 읽기와 계정 대조.
 * 토큰은 이 모듈이 돌려주는 값으로만 다니고 `process.env`·로그·오류 메시지에 들어가지 않는다.
 * @module @morancode/desktop-models/credentials
 */

import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import { basename, dirname, isAbsolute, join, resolve } from 'node:path'

/** HTTP `Authorization: Bearer <token>` 헤더에 안전하게 실을 수 있는 인쇄 가능 ASCII(공백·CR·LF·제어문자 제외). */
const HEADER_SAFE_TOKEN_RE = /^[\x21-\x7E]+$/u

/** `credentials.json`의 `classroom`(데스크톱이 로그인할 때만 쓴다). */
export interface MoranStoredClassroom {
  /** 서버가 준 반 id. 지금 서버는 이름만 준다. */
  readonly id?: string
  /** 반 이름(앞뒤 공백 제거, 비어 있지 않다). */
  readonly name: string
}

/**
 * 게이트웨이 호출과 계정 서비스에 쓰는 자격 증명. CLI `credentials.ts`의 `MoranCredentials`에서 필요한 필드와
 * 데스크톱이 더한 선택 필드(`userId`, `classroom`). 선택 필드는 꼴이 맞지 않으면 없는 것으로 읽는다.
 */
export interface MoranCredentials {
  /** 요청 헤더에만 싣는 장기 CLI 토큰. */
  readonly token: string
  /** 토큰을 발급한 원점(`https://www.moran.school`). */
  readonly origin: string
  /** 파일에 적힌 `publicUrl` 원문. 계정 키 계산에 그대로 쓴다. */
  readonly publicUrl: string
  /** 파일의 아이디(앞뒤 공백 제거). 옛 파일에는 없을 수 있다. */
  readonly username?: string
  /** `teacher`·`student`일 때만 있다. */
  readonly role?: 'teacher' | 'student'
  /** 표시 이름(앞뒤 공백 제거). */
  readonly name?: string
  /** 학교 이름. */
  readonly organization?: string
  /** `/session`의 `user.id`. */
  readonly userId?: string
  /** 학생이 든 반. */
  readonly classroom?: MoranStoredClassroom
}

/** 이번 실행의 계정으로 읽은 결과. */
export type MoranAccountCredentials =
  | { readonly kind: 'ok'; readonly credentials: MoranCredentials }
  /** 파일이 없거나 쓸 수 없다. */
  | { readonly kind: 'signed-out' }
  /** 파일의 계정이 이 실행의 계정별 `DSH_HOME`과 다르다(실행 중 CLI가 다른 계정으로 로그인). */
  | { readonly kind: 'account-changed' }

function trimmed(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined
}

function classroomOf(value: unknown): MoranStoredClassroom | undefined {
  if (typeof value !== 'object' || value === null) return undefined
  const record = value as Record<string, unknown>
  const name = trimmed(record.name)
  if (name === undefined) return undefined
  const id = trimmed(record.id)
  return { ...id === undefined ? {} : { id }, name }
}

/**
 * CLI·셸과 같은 MoRan 홈. `MORAN_HOME` > `QWEN_HOME` > `~/.moran`이고 `~`와 상대 경로를 같은 방식으로 푼다.
 * @param env - 읽을 환경 변수.
 * @param home - 사용자 홈. 비어 있으면 임시 폴더 아래 `.moran`.
 * @returns 절대 경로.
 */
export function resolveMoranHome(env: Readonly<Record<string, string | undefined>>, home: string = homedir()): string {
  const configured = env.MORAN_HOME || env.QWEN_HOME
  if (configured) {
    let resolved = configured
    if (resolved === '~' || resolved.startsWith('~/') || resolved.startsWith('~\\')) {
      const segments = resolved === '~' ? [] : resolved.slice(2).split(/[/\\]+/).filter(Boolean)
      resolved = join(home, ...segments)
    }
    return isAbsolute(resolved) ? resolved : resolve(resolved)
  }
  return join(home || tmpdir(), '.moran')
}

function parseMoranCredentials(raw: string): MoranCredentials | undefined {
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    // JSON이 아니면 로그인하지 않은 것과 같다. 원인은 호출자가 "다시 로그인" 안내로 드러낸다.
    return undefined
  }
  if (typeof parsed !== 'object' || parsed === null) return undefined
  const record = parsed as Record<string, unknown>
  const token = record.token
  const publicUrl = record.publicUrl
  if (record.version !== 1 || typeof token !== 'string' || typeof publicUrl !== 'string') return undefined
  const cleanToken = token.trim()
  if (cleanToken === '' || !HEADER_SAFE_TOKEN_RE.test(cleanToken)) return undefined
  let origin: string
  try {
    const url = new URL(publicUrl)
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return undefined
    origin = url.origin
  } catch {
    // 주소가 아니면 토큰을 보낼 곳을 정할 수 없다.
    return undefined
  }
  const username = trimmed(record.username)
  const role = record.role === 'teacher' || record.role === 'student' ? record.role : undefined
  const name = trimmed(record.name)
  const organization = trimmed(record.organization)
  const userId = trimmed(record.userId)
  const classroom = classroomOf(record.classroom)
  return {
    token: cleanToken, origin, publicUrl,
    ...username === undefined ? {} : { username },
    ...role === undefined ? {} : { role },
    ...name === undefined ? {} : { name },
    ...organization === undefined ? {} : { organization },
    ...userId === undefined ? {} : { userId },
    ...classroom === undefined ? {} : { classroom },
  }
}

/**
 * `credentials.json`을 읽는다. 호출마다 파일을 다시 읽어 실행 중 CLI 재로그인을 따라간다.
 * @param path - 파일 경로.
 * @returns 쓸 수 있는 자격 증명. 파일이 없거나 꼴이 맞지 않거나 토큰/주소가 안전하지 않으면 `undefined`.
 */
export async function readMoranCredentials(path: string): Promise<MoranCredentials | undefined> {
  try {
    return parseMoranCredentials(await readFile(path, 'utf8'))
  } catch {
    return undefined
  }
}

/**
 * `credentials.json`을 동기로 읽는다(`agent/created`처럼 동기 훅에서 계정 역할을 확인할 때 쓴다).
 * @param path - 파일 경로.
 * @returns 쓸 수 있는 자격 증명, 없으면 `undefined`.
 */
export function readMoranCredentialsSync(path: string): MoranCredentials | undefined {
  try {
    return parseMoranCredentials(readFileSync(path, 'utf8'))
  } catch {
    return undefined
  }
}

function classifyAccountCredentials(
  credentials: MoranCredentials | undefined,
  runtimeHome: string | undefined,
): MoranAccountCredentials {
  if (credentials === undefined) return { kind: 'signed-out' }
  const homeKey = accountKeyOfDesktopHome(runtimeHome)
  if (homeKey !== undefined
    && (credentials.username === undefined || moranAccountKey(credentials.publicUrl, credentials.username) !== homeKey)) {
    return { kind: 'account-changed' }
  }
  return { kind: 'ok', credentials }
}

/**
 * 이번 실행의 계정으로 `credentials.json`을 읽는다. 파일을 매번 다시 읽고, `DSH_HOME`이 계정별 홈 꼴이면 계정 키를 대조한다.
 * @param moranHome - MoRan 홈(`credentials.json`이 있는 곳).
 * @param runtimeHome - 이 실행의 `DSH_HOME`. 계정별 홈 꼴이 아니면(개발용 웹 Host) 대조를 건너뛴다.
 * @returns 읽은 자격 증명, 또는 로그인 없음·계정 바뀜.
 */
export async function readAccountCredentials(moranHome: string, runtimeHome: string | undefined): Promise<MoranAccountCredentials> {
  return classifyAccountCredentials(await readMoranCredentials(join(moranHome, 'credentials.json')), runtimeHome)
}

/**
 * {@link readAccountCredentials}의 동기판. 동기 세션 생성 훅에서 학생 계정 상한을 적용할 때 쓴다.
 * @param moranHome - MoRan 홈(`credentials.json`이 있는 곳).
 * @param runtimeHome - 이 실행의 `DSH_HOME`.
 * @returns 읽은 자격 증명, 또는 로그인 없음·계정 바뀜.
 */
export function readAccountCredentialsSync(moranHome: string, runtimeHome: string | undefined): MoranAccountCredentials {
  return classifyAccountCredentials(readMoranCredentialsSync(join(moranHome, 'credentials.json')), runtimeHome)
}

/**
 * CLI `account-dir.ts`·셸 `device-flow.ts`와 같은 계정 키.
 * @param publicUrl - `credentials.json`의 `publicUrl` 원문.
 * @param username - 아이디.
 * @returns sha256 hex 앞 16자.
 */
export function moranAccountKey(publicUrl: string, username: string): string {
  return createHash('sha256').update(`moran-account:${publicUrl}:${username}`).digest('hex').slice(0, 16)
}

/**
 * 셸이 정한 계정별 데이터 폴더(`<MORAN_HOME>/accounts/<key>/desktop`)에서 계정 키를 꺼낸다.
 * 셸이 폴더 이름을 옮기지 못한 실행에서는 옛 이름 `dsh`가 그대로 홈이다.
 * @param runtimeHome - 이 실행의 `DSH_HOME`.
 * @returns 키. 홈이 그 꼴이 아니면(개발용 웹 Host 등) `undefined`.
 */
export function accountKeyOfDesktopHome(runtimeHome: string | undefined): string | undefined {
  if (runtimeHome === undefined || runtimeHome === '') return undefined
  const home = resolve(runtimeHome)
  if (basename(home) !== 'desktop' && basename(home) !== 'dsh') return undefined
  const keyDir = dirname(home)
  const key = basename(keyDir)
  if (basename(dirname(keyDir)) !== 'accounts' || !/^[0-9a-f]{16}$/.test(key)) return undefined
  return key
}

/**
 * 토큰 문자열을 지운 글. 서버·네트워크 오류 글을 사용자에게 보이기 전에 거친다.
 * @param text - 보일 글.
 * @param token - 이번 요청의 토큰.
 * @returns 토큰이 있던 자리를 `[redacted]`로 바꾼 글.
 */
export function redactToken(text: string, token: string | undefined): string {
  return token === undefined || token === '' ? text : text.split(token).join('[redacted]')
}
