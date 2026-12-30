/**
 * 반 수업 대화 다리 `ctx.literacyClassBridge`(Remote 네임스페이스 `literacyClassBridge`): 수업 대화 런타임(`lessonRuntime`)과
 * 반 서비스(`literacyClassroom`)를 잇는 Consumer다.
 *
 * - 묶기: `startClassLesson`이 서버 대화(`POST sessions`)를 열고, 받아 둔 수업 버전이 같은지 본 뒤 학생 수업 대화를 열어,
 *   로컬 세션 ↔ 서버 대화 · 배포 · 버전을 묶기 기록 파일(`store.ts`)에 남긴다. 학생으로 시험 · 로컬 수업 대화는 묶지 않는다.
 * - 모으기: 묶인 대화의 런타임 중계 사건(`literacy/relay`)과, 보는 범위가 `conversation`이면 대화 메시지를 기록 파일에 모은다.
 *   보는 범위가 받지 않는 사건은 모으지 않는다(`watchAccepts`).
 * - 중계: 묶인 대화가 열려 있는 동안(`agent/created` ~ `session/disposed`) 대화마다 중계 고리(`sync.ts`)를 돌린다.
 * @module @morancode/literacy/bridge/bridge
 */

import { Service, type Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-agent'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { Remote, RemoteError, TypertRemoteService } from '@deepseek-ai/dsh-typert-protocol'
import { classroomCall } from '../classroom/remote.ts'
import type { ClassSession, RelayEvent } from '../classroom/model.ts'
import { watchAccepts } from '../classroom/rules.ts'
import { requireClassroom } from '../classroom/service.ts'
import { readLessonDetail } from '../lessons.ts'
import { digestVersionFiles } from '../runtime/layout.ts'
import type { LessonSessionState } from '../runtime/model.ts'
import type { LessonRuntime } from '../runtime/runtime.ts'
import type { ClassLessonOpened, ClassSessionRequest, ClassSyncStatus, StartClassLessonRequest } from './api.ts'
import { messageOf } from './collect.ts'
import type { ClassBridgeSpec } from './config.ts'
import { CLASS_LINK_FORMAT, ClassLinkStore, type ClassLink } from './store.ts'
import { ClassSessionSync, type ClassSyncHost } from './sync.ts'

declare module '@deepseek-ai/cordis' {
  interface Context {
    /** 반 수업 대화 다리. */
    literacyClassBridge: ClassBridge
  }
}

/** 반 수업 대화 다리 서비스. */
export class ClassBridge extends TypertRemoteService {
  static inject = ['lessonRuntime', 'agents']

  private readonly store: ClassLinkStore
  private readonly syncs = new Map<SessionId, ClassSessionSync>()
  private readonly loading = new Map<SessionId, Promise<void>>()
  private readonly host: ClassSyncHost

  /**
   * @param ctx - Host 플러그인 컨텍스트.
   * @param spec - 푼 다리 설정.
   */
  constructor(ctx: Context, readonly spec: ClassBridgeSpec) {
    super(ctx, 'literacyClassBridge', { namespace: 'literacyClassBridge' })
    this.store = new ClassLinkStore(spec.linksDir)
    const runtime = (): LessonRuntime => this.ctx.lessonRuntime
    this.host = {
      classroom: () => requireClassroom(this.ctx),
      applyControl: (sessionId, action, controlId) => runtime().applyControl(sessionId, action, controlId),
      readState: sessionId => runtime().readLessonState({ sessionId }),
      store: this.store,
      warn: (message) => { this.ctx.logger('literacy').warn(message) },
      retryInitialMs: spec.retryInitialMs,
      retryMaxMs: spec.retryMaxMs,
    }
  }

  protected [Service.init](): void {
    const ctx = this.ctx
    ctx.on('literacy/relay', ({ sessionId, event }) => {
      this.collect(sessionId, link => watchAccepts(link.watch, event.type) ? event : undefined)
    })
    ctx.on('session/event', (session, event) => {
      this.collect(session.id, (link) => {
        if (link.watch !== 'conversation') return undefined
        // 묶인 세션은 늘 수업 대화다(묶기 전에 `literacy/lesson-bound`를 남긴다).
        return messageOf(ctx.lessonRuntime.stateOf(session) as LessonSessionState, event, session.id)
      })
    })
    ctx.on('agent/created', ({ agent }) => {
      this.attach(agent.session.id)
      return undefined
    })
    ctx.on('session/disposed', (session) => { void this.detach(session.id) })
    ctx.effect(() => async () => {
      await Promise.all([...this.syncs.values()].map(sync => sync.close()))
      this.syncs.clear()
    })
    for (const agent of ctx.agents.list()) this.attach(agent.session.id)
  }

  /**
   * 반에 배포된 수업으로 학생 대화를 연다: 서버 대화 시작(같은 `clientSessionId`면 같은 대화) → 받아 둔 수업 버전 확인 →
   * 학생 수업 대화 열기 → 묶기 기록 → 중계 시작.
   * @param request - 배포 · 수업 폴더 · 서버 대화 키 · digest.
   * @returns 연 수업 대화와 묶인 서버 대화.
   * @throws `RemoteError` `literacy/classroom`(반 서비스 실패, `details.code`), `literacy/class-version-mismatch`(받아 둔 버전이
   *   서버 대화 버전과 다름), 수업 대화 런타임의 `startLessonSession` 실패.
   */
  @Remote
  async startClassLesson(request: StartClassLessonRequest): Promise<ClassLessonOpened> {
    const { deploymentId, lessonId, clientSessionId } = request
    const classSession = await classroomCall(() => requireClassroom(this.ctx).startSession({ deploymentId, clientSessionId }))
    const installed = (await readLessonDetail(this.spec.studentLessonsRoot, lessonId)).bundle?.manifest.version
    if (installed !== undefined && installed !== classSession.versionLabel) {
      throw new RemoteError('literacy/class-version-mismatch', `lesson "${lessonId}" is ${installed} but the class session is bound to ${classSession.versionLabel}`, {
        lessonId, installed, expected: classSession.versionLabel, versionId: classSession.versionId,
      })
    }
    const version = await classroomCall(() => requireClassroom(this.ctx).downloadVersion(classSession.versionId))
    const serverDigest = digestVersionFiles(version.files)
    if (request.digest !== undefined && request.digest !== serverDigest) {
      throw new RemoteError('literacy/lesson-digest-mismatch', `lesson copy "${lessonId}" does not match the received digest`, {
        lessonId, expected: request.digest, actual: serverDigest,
      })
    }
    const opened = await this.ctx.lessonRuntime.startLessonSession({ lessonId, mode: 'student', digest: serverDigest })
    const link = linkOf(opened.sessionId, request, classSession)
    await this.store.write(link)
    await this.loading.get(opened.sessionId)
    this.ensure(link)
    return { ...opened, classSession }
  }

  /**
   * 묶인 대화의 중계 상태.
   * @param request - 로컬 세션.
   * @returns 상태. 묶이지 않은 세션이면 `null`.
   */
  @Remote
  async classSyncStatus(request: ClassSessionRequest): Promise<ClassSyncStatus | null> {
    const sync = this.syncs.get(request.sessionId)
    if (sync !== undefined) return sync.status()
    const link = await this.store.read(request.sessionId)
    return link === undefined ? null : { kind: 'idle', pending: link.pending.length }
  }

  /**
   * 멈춘 중계를 다시 시작한다(로그인 · 반을 고친 뒤). 대화가 닫혀 있으면 연다.
   * @param request - 로컬 세션.
   * @returns 다시 시작한 뒤의 상태.
   * @throws `RemoteError` `literacy/class-session-unbound`, 수업 대화 런타임의 `session-unavailable`.
   */
  @Remote
  async resumeClassSync(request: ClassSessionRequest): Promise<ClassSyncStatus> {
    const { sessionId } = request
    const link = this.syncs.get(sessionId)?.link ?? await this.store.read(sessionId)
    if (link === undefined) throw new RemoteError('literacy/class-session-unbound', `session "${sessionId}" is not bound to a class session`, { sessionId })
    await this.ctx.lessonRuntime.readLessonState({ sessionId })
    await this.loading.get(sessionId)
    const sync = this.ensure(link)
    sync.start()
    return sync.status()
  }

  /** 열린 세션의 묶기 기록을 읽어 중계를 시작한다. 묶이지 않은 세션은 건너뛴다. 기록을 읽지 못하면 경고로 남긴다. */
  private attach(sessionId: SessionId): void {
    const loading = this.store.read(sessionId).then((link) => {
      if (link !== undefined && this.ctx.agents.get(sessionId) !== undefined) this.ensure(link)
    }, (error: unknown) => {
      this.host.warn(`class session ${sessionId}: cannot read its link: ${String(error)}`)
    }).finally(() => { this.loading.delete(sessionId) })
    this.loading.set(sessionId, loading)
  }

  /** 세션의 고리를 만들고 시작한다. 이미 있으면 그것을 돌려준다. */
  private ensure(link: ClassLink): ClassSessionSync {
    let sync = this.syncs.get(link.sessionId)
    if (sync === undefined) {
      sync = new ClassSessionSync(link, this.host)
      this.syncs.set(link.sessionId, sync)
      sync.start()
    }
    return sync
  }

  private async detach(sessionId: SessionId): Promise<void> {
    const sync = this.syncs.get(sessionId)
    if (sync === undefined) return
    this.syncs.delete(sessionId)
    await sync.close()
  }

  /** 묶인 대화에 사건을 모은다. 기록을 읽는 중이면 다 읽은 뒤 모은다. */
  private collect(sessionId: SessionId, make: (link: ClassLink) => RelayEvent | undefined): void {
    const loading = this.loading.get(sessionId)
    if (loading !== undefined) {
      void loading.then(() => { this.collect(sessionId, make) })
      return
    }
    const sync = this.syncs.get(sessionId)
    if (sync === undefined) return
    const event = make(sync.link)
    if (event !== undefined) sync.enqueue(event)
  }
}

function linkOf(sessionId: SessionId, request: StartClassLessonRequest, classSession: ClassSession): ClassLink {
  return {
    format: CLASS_LINK_FORMAT,
    sessionId,
    lessonId: request.lessonId,
    classSessionId: classSession.id,
    deploymentId: classSession.deploymentId,
    versionId: classSession.versionId,
    versionLabel: classSession.versionLabel,
    watch: classSession.watch,
    controlCursor: null,
    activityOverride: null,
    pending: [],
  }
}

/** 반 서비스 실패 변환. 정의는 `classroom/remote.ts`에 있고, 배포 Remote가 이 경로로 가져다 쓴다. */
export { classroomCall }
