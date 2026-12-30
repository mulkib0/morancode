/**
 * 반 서비스의 Client 쪽 Remote 네임스페이스 `literacyClassroom`. 허브 · 스튜디오 화면이 부를 메서드를 묶고, 몸은
 * `ctx.get('literacyClassroom')` 제공자에 넘긴다. 중계(`sync`)는 Host 런타임만 부르므로 여기 두지 않는다.
 *
 * 실패는 Remote 실패 `literacy/classroom`으로 바꾼다: 글은 한국어 문구, `details`는 코드 · HTTP 상태 · 파일 경로와 두 언어 문구.
 * 제공자가 없으면 `status()`는 `{ kind: 'unavailable' }`, 다른 메서드는 `classroom_unavailable` 실패다.
 * @module @morancode/literacy/classroom/remote
 */

import type { Context } from '@deepseek-ai/cordis'
import { Remote, RemoteError, TypertRemoteService } from '@deepseek-ai/dsh-typert-protocol'
import type { LessonId } from '../bundle/model.ts'
import { classroomErrorOf } from './errors.ts'
import { lessonFolderPath, readVersionFolder, writeVersionFolder } from './folders.ts'
import { CLASSROOM_ERROR_COPY } from './locales.ts'
import type {
  ClassDeployment,
  ClassLesson,
  ClassLessonId,
  ClassroomAvailability,
  ClassSession,
  ClassSessionId,
  ClassShare,
  ClassSubmission,
  ClassSubmissionDetail,
  ClassVersion,
  ClassVersionId,
  ControlRequest,
  ControlResult,
  DeploymentId,
  DeployRequest,
  DeployUpdate,
  ImportResult,
  Inbox,
  InboxItem,
  InstalledVersion,
  InstallRoot,
  LiveQuery,
  LiveView,
  PublishFolderRequest,
  ReflectionView,
  ReviewRequest,
  SessionMessages,
  SessionMessagesQuery,
  SessionStartRequest,
  ShareId,
  ShareList,
  ShareQuery,
  ShareRequest,
  SubmissionId,
} from './model.ts'
import { readClassroomAvailability, requireClassroom, type LiteracyClassroom } from './service.ts'
import type {} from '../remote-errors.ts'

declare module '@deepseek-ai/cordis' {
  interface Context {
    /** 반 서비스 Remote(`literacyClassroom` 네임스페이스). `LiteracyService`가 올린다. */
    literacyClassroomRemote: LiteracyClassroomRemote
  }
}

/** Remote 서비스가 파일을 읽고 쓰는 수업 루트. `LiteracyService`가 푼 설정에서 넘긴다. */
export interface ClassroomRemoteRoots {
  /** 선생님 수업 묶음 루트. */
  readonly lessonsRoot: string
  /** 학생 수업 폴더 루트. */
  readonly studentLessonsRoot: string
}

/** 반 서비스 Remote. `LiteracyService`가 자기 컨텍스트에 올린다. */
export class LiteracyClassroomRemote extends TypertRemoteService {
  /**
   * @param ctx - `LiteracyService`의 컨텍스트.
   * @param roots - 수업 루트.
   */
  constructor(ctx: Context, private readonly roots: ClassroomRemoteRoots) {
    super(ctx, 'literacyClassroomRemote', { namespace: 'literacyClassroom' })
  }

  /**
   * 반 서비스를 쓸 수 있는지 본다.
   * @returns 반 서비스를 쓸 수 있는지. 제공자가 없으면 `unavailable`.
   */
  @Remote
  async status(): Promise<ClassroomAvailability> {
    return await classroomCall(() => readClassroomAvailability(this.ctx.get('literacyClassroom')))
  }

  /**
   * 선생님 자기 수업 목록.
   * @returns 선생님 자기 수업.
   */
  @Remote
  async listLessons(): Promise<ClassLesson[]> {
    return await this.call(classroom => classroom.listLessons())
  }

  /**
   * 새 수업을 만든다.
   * @param title - 수업 이름.
   * @returns 새 수업.
   */
  @Remote
  async createLesson(title: string): Promise<ClassLesson> {
    return await this.call(classroom => classroom.createLesson(title))
  }

  /**
   * 선생님 수업 묶음 루트의 수업 폴더를 새 버전으로 올린다.
   * @param lessonId - 서버 수업.
   * @param folder - 수업 폴더 이름.
   * @param request - 올림 폭 · 바뀐 점 · 요약.
   * @returns 확정된 버전.
   */
  @Remote
  async publishLessonFolder(lessonId: ClassLessonId, folder: LessonId, request: PublishFolderRequest): Promise<ClassVersion> {
    return await this.call(async (classroom) => {
      const files = await readVersionFolder(lessonFolderPath(this.roots.lessonsRoot, folder))
      return await classroom.publishVersion(lessonId, { ...request, files })
    })
  }

  /**
   * 버전을 내려받아 수업 루트의 폴더에 둔다. 같은 이름의 폴더가 있으면 바꾼다.
   * @param versionId - 볼 수 있는 버전.
   * @param root - 선생님 · 학생 루트.
   * @param folder - 둘 폴더 이름.
   * @returns 둔 버전.
   */
  @Remote
  async installVersion(versionId: ClassVersionId, root: InstallRoot, folder: LessonId): Promise<InstalledVersion> {
    return await this.call(async (classroom) => {
      const target = lessonFolderPath(root === 'teacher' ? this.roots.lessonsRoot : this.roots.studentLessonsRoot, folder)
      const content = await classroom.downloadVersion(versionId)
      await writeVersionFolder(target, content.files)
      return { version: content.version, lessonTitle: content.lessonTitle, folder, files: content.files.length }
    })
  }

  /**
   * 반에 배포한다.
   * @param request - 버전 · 반 · 여는 때.
   * @returns 배포.
   */
  @Remote
  async deploy(request: DeployRequest): Promise<ClassDeployment> {
    return await this.call(classroom => classroom.deploy(request))
  }

  /**
   * 배포를 바꾼다.
   * @param deploymentId - 자기 배포.
   * @param update - 바꿀 칸.
   * @returns 바뀐 배포.
   */
  @Remote
  async updateDeployment(deploymentId: DeploymentId, update: DeployUpdate): Promise<ClassDeployment> {
    return await this.call(classroom => classroom.updateDeployment(deploymentId, update))
  }

  /**
   * 학생 받은 수업.
   * @returns 학생 받은 수업.
   */
  @Remote
  async inbox(): Promise<Inbox> {
    return await this.call(classroom => classroom.inbox())
  }

  /**
   * 수업 코드를 등록한다.
   * @param code - 수업 코드.
   * @returns 받은 수업 항목.
   */
  @Remote
  async redeemCode(code: string): Promise<InboxItem> {
    return await this.call(classroom => classroom.redeemCode(code))
  }

  /**
   * 받은 수업을 추가한다.
   * @param deploymentId - 받은 배포.
   * @returns 추가한 항목.
   */
  @Remote
  async addLesson(deploymentId: DeploymentId): Promise<InboxItem> {
    return await this.call(classroom => classroom.addLesson(deploymentId))
  }

  /**
   * 수업 대화를 시작한다.
   * @param request - 배포 · 대화 키.
   * @returns 시작한 대화.
   */
  @Remote
  async startSession(request: SessionStartRequest): Promise<ClassSession> {
    return await this.call(classroom => classroom.startSession(request))
  }

  /**
   * 반 전체 실시간 보기.
   * @param deploymentId - 자기 배포.
   * @param query - 반 · 알림 커서.
   * @returns 실시간 보기.
   */
  @Remote
  async live(deploymentId: DeploymentId, query: LiveQuery): Promise<LiveView> {
    return await this.call(classroom => classroom.live(deploymentId, query))
  }

  /**
   * 학생 한 명의 최근 대화.
   * @param sessionId - 대화.
   * @param query - 앞 커서 · 개수.
   * @returns 메시지와 이정표.
   */
  @Remote
  async sessionMessages(sessionId: ClassSessionId, query: SessionMessagesQuery): Promise<SessionMessages> {
    return await this.call(classroom => classroom.sessionMessages(sessionId, query))
  }

  /**
   * 힌트 · 반 전체 적용을 보낸다.
   * @param deploymentId - 자기 배포.
   * @param request - 지시.
   * @returns 지시와 상태.
   */
  @Remote
  async sendControl(deploymentId: DeploymentId, request: ControlRequest): Promise<ControlResult> {
    return await this.call(classroom => classroom.sendControl(deploymentId, request))
  }

  /**
   * 제출은 Host의 `LessonSubmit.submitLesson`이 세션 로그와 교사 보기 정책(`teacherView`)을 검증해 직접 호출한다.
   * 클라이언트가 임의 번들로 대화 기록을 누락·위조할 수 없도록 원시 `submit`은 `@Remote`로 노출하지 않는다.
   */

  /**
   * 학생 자기 제출.
   * @returns 학생 자기 제출.
   */
  @Remote
  async mySubmissions(): Promise<ClassSubmission[]> {
    return await this.call(classroom => classroom.mySubmissions())
  }

  /**
   * 배포의 제출 목록.
   * @param deploymentId - 자기 배포.
   * @returns 제출 목록.
   */
  @Remote
  async deploymentSubmissions(deploymentId: DeploymentId): Promise<ClassSubmission[]> {
    return await this.call(classroom => classroom.deploymentSubmissions(deploymentId))
  }

  /**
   * 제출 하나 전체.
   * @param submissionId - 제출.
   * @returns 제출 전체.
   */
  @Remote
  async submission(submissionId: SubmissionId): Promise<ClassSubmissionDetail> {
    return await this.call(classroom => classroom.submission(submissionId))
  }

  /**
   * 피드백을 돌려준다.
   * @param submissionId - 제출.
   * @param request - 수준 · 한 줄.
   * @returns 제출 요약.
   */
  @Remote
  async review(submissionId: SubmissionId, request: ReviewRequest): Promise<ClassSubmission> {
    return await this.call(classroom => classroom.review(submissionId, request))
  }

  /**
   * 수업 돌아보기 집계.
   * @param deploymentId - 자기 배포.
   * @returns 돌아보기 집계.
   */
  @Remote
  async reflection(deploymentId: DeploymentId): Promise<ReflectionView> {
    return await this.call(classroom => classroom.reflection(deploymentId))
  }

  /**
   * 수업 버전을 나눈다.
   * @param request - 버전 · 범위 · 고쳐 쓰기.
   * @returns 나눔.
   */
  @Remote
  async share(request: ShareRequest): Promise<ClassShare> {
    return await this.call(classroom => classroom.share(request))
  }

  /**
   * 나눈 수업 목록.
   * @param query - 범위 · 커서.
   * @returns 한 쪽.
   */
  @Remote
  async listShares(query: ShareQuery): Promise<ShareList> {
    return await this.call(classroom => classroom.listShares(query))
  }

  /**
   * 나눔을 거둔다.
   * @param shareId - 자기 나눔.
   */
  @Remote
  async withdrawShare(shareId: ShareId): Promise<void> {
    await this.call(classroom => classroom.withdrawShare(shareId))
  }

  /**
   * 나눈 수업을 내 새 수업으로 가져온다.
   * @param shareId - 나눔.
   * @returns 새 수업 · 버전 id.
   */
  @Remote
  async importShare(shareId: ShareId): Promise<ImportResult> {
    return await this.call(classroom => classroom.importShare(shareId))
  }

  private async call<T>(run: (classroom: LiteracyClassroom) => Promise<T>): Promise<T> {
    return await classroomCall(() => run(requireClassroom(this.ctx)))
  }
}

/**
 * 반 서비스 호출의 실패를 Remote 실패 `literacy/classroom`(`details`: `code` · `status` · `path` · `copy`)으로 바꾼다. 그 밖의 실패는 그대로 던진다.
 * Remote `literacyClassroom`과 다리 · 배포 · 내기 Remote가 같은 꼴로 실패를 알리도록 이 함수 하나를 쓴다.
 * @param run - 반 서비스 호출.
 * @returns 호출 결과.
 */
export async function classroomCall<T>(run: () => Promise<T>): Promise<T> {
  try {
    return await run()
  } catch (error) {
    const failure = classroomErrorOf(error)
    if (failure === undefined) throw error
    const { code, status, path } = failure
    throw new RemoteError('literacy/classroom', failure.message, { code, status, path, copy: CLASSROOM_ERROR_COPY[code] })
  }
}
