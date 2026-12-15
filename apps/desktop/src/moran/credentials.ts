/**
 * @license
 * Copyright 2026 MoRan (dorm-edu)
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * moran CLI와 같이 쓰는 `<MORAN_HOME>/credentials.json` 읽기·쓰기.
 * 원본: morancode `packages/cli/src/moran/credentials.ts`. 파일 꼴과 권한(폴더 0700, 파일 0600)은 원본과 같다.
 * `@morancode/core`의 `Storage` 대신 `resolveMoranHome`을 쓰고, CLI 전용인 `MORAN_CLI_TOKEN` 덮어쓰기는 뺐다.
 */

import { chmodSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { resolveMoranHome } from './config.ts'

/** `/session`이 준 학생의 반. 서버가 `id`를 주지 않으면 이름만 있다. */
export interface MoranClassroom {
  readonly id?: string
  readonly name: string
}

/**
 * 원본과 같은 꼴에 데스크톱이 더한 선택 필드(`userId`, `classroom`, `kind`, `expiresAt`). 토큰은 이 파일 밖으로 나가지 않는다(렌더러·로그·명령줄 금지).
 * `version`은 1 그대로다: CLI는 모르는 필드를 읽지 않고, CLI가 다시 로그인하며 파일을 새로 쓰면 이 필드들이 빠진다.
 */
export interface MoranCredentials {
  readonly version: 1
  readonly token: string
  /** 토큰을 발급한 원점(`https://www.moran.school`). */
  readonly publicUrl: string
  readonly username?: string
  readonly role?: 'student' | 'teacher'
  readonly name?: string
  /** `/session`이 준 학교 이름. */
  readonly organization?: string
  /** `/session`의 `user.id`. 데스크톱이 로그인할 때만 쓴다. */
  readonly userId?: string
  /** `/session`의 `classroom`. 반에 든 학생일 때만 있다. 데스크톱이 로그인할 때만 쓴다. */
  readonly classroom?: MoranClassroom
  /** 연수 코드로 받은 자격이면 `training`(`training-redeem.ts`). 기기 로그인에는 없다. */
  readonly kind?: 'training'
  /** 참여자가 입력한 소속. organization은 연수명으로 유지한다. */
  readonly trainingAffiliation?: string
  /** 연수 코드 자격이 끝나는 때(ISO 8601). `kind`가 `training`일 때만 쓴다. */
  readonly expiresAt?: string
  readonly savedAt: string
}

/** 원본과 같은 파일 이름. */
export const MORAN_CREDENTIALS_FILENAME = 'credentials.json'

/**
 * @param moranHome - MoRan 홈 폴더.
 * @returns `credentials.json` 경로.
 */
export function moranCredentialsPath(moranHome: string = resolveMoranHome()): string {
  return join(moranHome, MORAN_CREDENTIALS_FILENAME)
}

function isMoranCredentials(value: unknown): value is MoranCredentials {
  if (typeof value !== 'object' || value === null) return false
  const record = value as Record<string, unknown>
  return record.version === 1 && typeof record.token === 'string' && record.token.trim().length > 0
    && typeof record.publicUrl === 'string'
}

/**
 * 파일·서버에서 온 반 값을 고른다.
 * @param value - `classroom` 원문.
 * @returns 이름이 빈 글자가 아닌 반. `id`는 문자열이나 숫자일 때만 문자열로 둔다. 그 밖에는 undefined.
 */
export function moranClassroomOf(value: unknown): MoranClassroom | undefined {
  if (typeof value !== 'object' || value === null) return undefined
  const record = value as Record<string, unknown>
  if (typeof record.name !== 'string' || record.name.trim() === '') return undefined
  const id = typeof record.id === 'string' && record.id !== '' ? record.id
    : typeof record.id === 'number' && Number.isFinite(record.id) ? String(record.id) : undefined
  return { ...(id === undefined ? {} : { id }), name: record.name.trim() }
}

/**
 * 파일이 없거나, 읽을 수 없거나, 꼴이 맞지 않으면 undefined. 원본과 같이 던지지 않는다.
 * 꼴이 맞지 않는 선택 필드 `userId`·`classroom`·`kind`·`expiresAt`은 빼고 돌려준다. `expiresAt`은 `kind`가 `training`일 때만 남긴다.
 * @param filePath - `credentials.json` 경로.
 * @returns 저장된 로그인.
 */
export function readMoranCredentials(filePath: string = moranCredentialsPath()): MoranCredentials | undefined {
  let parsed: unknown
  try {
    parsed = JSON.parse(readFileSync(filePath, 'utf8'))
  } catch (_unreadable: unknown) {
    // 없는 파일과 깨진 파일은 둘 다 "로그인 없음"이다.
    return undefined
  }
  if (!isMoranCredentials(parsed)) return undefined
  const { userId, classroom, kind, expiresAt, trainingAffiliation, ...rest } = parsed
  const checkedClassroom = moranClassroomOf(classroom)
  const training = kind === 'training'
  const expires = training && typeof expiresAt === 'string' ? Date.parse(expiresAt) : Number.NaN
  return {
    ...rest,
    ...(typeof userId === 'string' && userId !== '' ? { userId } : {}),
    ...(checkedClassroom === undefined ? {} : { classroom: checkedClassroom }),
    ...(training ? { kind } : {}),
    ...(training && typeof trainingAffiliation === 'string' && trainingAffiliation.trim() ? { trainingAffiliation: trainingAffiliation.trim() } : {}),
    ...(Number.isFinite(expires) ? { expiresAt: new Date(expires).toISOString() } : {}),
  }
}

/**
 * 원본과 같이 폴더를 0700으로 만들고 파일을 0600으로 쓴다. 이미 있던 파일도 0600으로 좁힌다.
 * @param credentials - `version`·`savedAt`을 뺀 값.
 * @param filePath - `credentials.json` 경로.
 * @param now - 저장 시각.
 * @returns 실제로 쓴 값.
 */
export function writeMoranCredentials(
  credentials: Omit<MoranCredentials, 'version' | 'savedAt'>,
  filePath: string = moranCredentialsPath(),
  now: Date = new Date(),
): MoranCredentials {
  const record: MoranCredentials = { version: 1, ...credentials, savedAt: now.toISOString() }
  mkdirSync(dirname(filePath), { recursive: true, mode: 0o700 })
  writeFileSync(filePath, `${JSON.stringify(record, null, 2)}\n`, { encoding: 'utf8', mode: 0o600 })
  // writeFileSync는 새로 만들 때만 mode를 적용한다.
  if (process.platform !== 'win32') chmodSync(filePath, 0o600)
  return record
}

/**
 * 로그인을 지운다. 없는 파일은 그대로 둔다.
 * @param filePath - `credentials.json` 경로.
 */
export function clearMoranCredentials(filePath: string = moranCredentialsPath()): void {
  rmSync(filePath, { force: true })
}
