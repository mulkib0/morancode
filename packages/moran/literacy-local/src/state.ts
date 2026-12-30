/**
 * 로컬 반 상태 파일. 루트에 `state.json`(서버 DB 표에 해당) 하나와 `blobs/<sha256>`(자료 묶음 사본)을 둔다.
 * 여러 실행(선생님 · 학생)이 같은 루트를 쓰므로 바꾸기는 잠금 폴더(`state.lock`) 안에서 읽고 → 고치고 → 임시 파일에 쓴 뒤
 * 이름을 바꿔 한 번에 넣는다. 읽기만 하는 쪽도 같은 잠금을 거쳐 반쯤 쓴 상태를 보지 않는다.
 * @module @morancode/literacy-local/state
 */

import { mkdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import type {
  ClassAlert,
  TeacherControlAction,
  TeacherControlScope,
  ClassFeedback,
  ClassLessonSummary,
  ClassMilestone,
  ClassMessageRole,
  ClassVersionStatus,
  LiteracyRole,
  ShareAudience,
  SubmissionBundle,
} from '@morancode/literacy'
import { LiteracyClassroomError } from '@morancode/literacy'

/** 상태 파일 형식 번호. */
export const LOCAL_STATE_VERSION = 1

/** 한 번이라도 이 루트를 쓴 사용자. */
export interface LocalUser {
  id: string
  name: string
  username: string
  role: LiteracyRole
  /** 학생 출석 번호(처음 들어온 차례). 선생님은 `null`. */
  number: number | null
}

/** 수업. */
export interface LocalLesson {
  id: string
  ownerId: string
  title: string
  createdAt: string
  updatedAt: string
  forkedFrom: { shareId: string; title: string; authorName: string } | null
}

/** 버전 파일 기록. 글은 본문을 품고, 자료는 `blobs/<sha256>`을 가리킨다. */
export type LocalVersionFile =
  | { path: string; kind: 'text'; bytes: number; sha256: string; content: string }
  | { path: string; kind: 'blob'; bytes: number; sha256: string; contentType: string }

/** 버전. */
export interface LocalVersion {
  id: string
  lessonId: string
  label: string
  changes: string
  status: ClassVersionStatus
  createdAt: string
  readyAt: string | null
  summary: ClassLessonSummary
  totalBytes: number
  files: LocalVersionFile[]
}

/** 배포. */
export interface LocalDeployment {
  id: string
  lessonId: string
  ownerId: string
  versionId: string
  classroomIds: string[]
  code: string
  opensAt: string | null
  closedAt: string | null
  createdAt: string
}

/** 학생이 받은 배포 기록: 코드 등록과 '수업 추가'. 반 배포로 받고 아직 손대지 않았으면 기록이 없다. */
export interface LocalInboxEntry {
  deploymentId: string
  studentId: string
  via: 'classroom' | 'code'
  addedAt: string | null
  addedVersionId: string | null
}

/** 수업 대화. */
export interface LocalSession {
  id: string
  deploymentId: string
  studentId: string
  clientSessionId: string
  versionId: string
  startedAt: string
  stage: number | null
  activityId: string | null
  stageSince: string | null
  lastSeenAt: string | null
}

/** 저장한 중계 사건. */
export type LocalEvent = { id: string; sessionId: string; studentId: string; clientEventId: string; at: string } & (
  | { type: 'stage'; stage: number; activityId: string | null }
  | { type: 'milestone'; milestone: ClassMilestone }
  | { type: 'alert'; alert: ClassAlert }
  | { type: 'message'; role: ClassMessageRole; text: string }
)

/** 저장한 지시. */
export type LocalControl = {
  id: string
  deploymentId: string
  createdAt: string
  expiresAt: string
  scope: TeacherControlScope
} & TeacherControlAction

/** 제출. */
export interface LocalSubmission {
  id: string
  sessionId: string
  deploymentId: string
  studentId: string
  submittedAt: string
  bundle: SubmissionBundle
  feedback: ClassFeedback | null
}

/** 나눔. */
export interface LocalShare {
  id: string
  versionId: string
  ownerId: string
  audience: ShareAudience
  allowRemix: boolean
  sharedAt: string
}

/** 상태 파일 전체. */
export interface LocalState {
  version: typeof LOCAL_STATE_VERSION
  /** 지시 · 사건 커서의 다음 값. */
  nextCursor: number
  organization: { id: string; name: string }
  classroom: { id: string; name: string }
  users: LocalUser[]
  lessons: LocalLesson[]
  versions: LocalVersion[]
  deployments: LocalDeployment[]
  inbox: LocalInboxEntry[]
  /** 학생 id → 코드 등록을 시도한 때. */
  redeemAttempts: Record<string, string[]>
  sessions: LocalSession[]
  events: LocalEvent[]
  controls: LocalControl[]
  submissions: LocalSubmission[]
  shares: LocalShare[]
}

/**
 * 새 루트의 상태.
 * @param organization - 로컬 학교.
 * @param classroom - 로컬 반.
 * @returns 빈 상태.
 */
export function emptyLocalState(organization: { id: string; name: string }, classroom: { id: string; name: string }): LocalState {
  return {
    version: LOCAL_STATE_VERSION, nextCursor: 1, organization, classroom, users: [], lessons: [], versions: [], deployments: [],
    inbox: [], redeemAttempts: {}, sessions: [], events: [], controls: [], submissions: [], shares: [],
  }
}

/** 상태 파일 하나를 맡는다. 같은 루트를 쓰는 다른 실행과 잠금으로 차례를 지킨다. */
export class LocalStateFile {
  private readonly statePath: string
  private readonly lockPath: string
  private readonly blobDir: string

  /**
   * @param root - 반 상태 루트.
   * @param lockTimeoutMs - 잠금 대기 상한. 그보다 오래된 잠금은 지운다.
   * @param initial - 상태 파일이 없을 때 만들 상태.
   */
  constructor(root: string, private readonly lockTimeoutMs: number, private readonly initial: () => LocalState) {
    this.statePath = join(root, 'state.json')
    this.lockPath = join(root, 'state.lock')
    this.blobDir = join(root, 'blobs')
  }

  /**
   * 잠금 안에서 상태를 읽고 고친다. `change`가 던지면 아무것도 쓰지 않는다.
   * @param change - 상태를 고치고 결과를 돌려준다. 상태를 그대로 두면 쓰지 않는다.
   * @returns `change`의 결과.
   * @throws {LiteracyClassroomError} `backend_unavailable` 잠금을 얻지 못했거나 상태 파일 형식이 다를 때.
   */
  async transact<T>(change: (state: LocalState) => T): Promise<T> {
    await this.lock()
    try {
      const state = await this.read()
      const before = JSON.stringify(state)
      const result = change(state)
      const after = JSON.stringify(state)
      if (after !== before) {
        const temp = `${this.statePath}.${process.pid}.tmp`
        await writeFile(temp, after)
        await rename(temp, this.statePath)
      }
      return result
    } finally {
      await rm(this.lockPath, { recursive: true, force: true })
    }
  }

  /**
   * 자료를 `blobs/<sha256>`에 둔다. 같은 해시가 이미 있으면 그대로 둔다.
   * @param sha256 - 잰 해시.
   * @param data - 바이트.
   */
  async putBlob(sha256: string, data: Uint8Array): Promise<void> {
    await mkdir(this.blobDir, { recursive: true })
    const path = join(this.blobDir, sha256)
    const temp = `${path}.${process.pid}.tmp`
    await writeFile(temp, data)
    await rename(temp, path)
  }

  /**
   * 자료를 읽는다.
   * @param sha256 - 해시.
   * @returns 바이트. 없으면 `undefined`.
   */
  async getBlob(sha256: string): Promise<Uint8Array | undefined> {
    try {
      return new Uint8Array(await readFile(join(this.blobDir, sha256)))
    } catch (_missing: unknown) {
      // 사본이 없으면 호출자가 계약 코드(upload_missing · download_integrity)로 알린다.
      return undefined
    }
  }

  private async read(): Promise<LocalState> {
    let text: string
    try {
      text = await readFile(this.statePath, 'utf8')
    } catch (error: unknown) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
        // 처음 쓰는 루트다.
        return this.initial()
      }
      throw new LiteracyClassroomError('backend_unavailable')
    }
    let parsed: unknown
    try {
      parsed = JSON.parse(text)
    } catch {
      throw new LiteracyClassroomError('backend_unavailable')
    }
    if (typeof parsed !== 'object' || parsed === null || (parsed as { version?: unknown }).version !== LOCAL_STATE_VERSION) {
      throw new LiteracyClassroomError('backend_unavailable')
    }
    return parsed as LocalState
  }

  private async lock(): Promise<void> {
    const deadline = Date.now() + this.lockTimeoutMs
    await mkdir(join(this.lockPath, '..'), { recursive: true })
    for (;;) {
      try {
        await mkdir(this.lockPath)
        return
      } catch (_held: unknown) {
        // 다른 실행이 잡고 있다. 남은 잠금(끝나지 못한 실행)이면 지우고, 아니면 잠깐 기다린다.
      }
      if (Date.now() > deadline) throw new LiteracyClassroomError('backend_unavailable')
      const held = await stat(this.lockPath).then(info => info.mtimeMs, (_gone: unknown) => Date.now())
      if (Date.now() - held > this.lockTimeoutMs) await rm(this.lockPath, { recursive: true, force: true })
      else await sleep(10)
    }
  }
}
