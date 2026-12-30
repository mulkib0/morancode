/**
 * 튜토리얼 진행 상태를 AI 런타임과 실제 프로젝트 작업(파일 준비·검사, Git/GitHub, Vercel, Supabase)에 잇는다.
 * Client(마을)가 Remote `worldTutorial.setStep`으로 실습 대화의 지금 걸음을 알리면, 그 대화의 모델 요청에만 튜토리얼
 * 지침(`client/tutorial/tutor.ts`)이 runtime context로 붙는다. 다른 대화와 다른 작업 폴더에는 아무것도 붙지 않는다.
 */
import type { Context } from '@deepseek-ai/cordis'
// Type-only: pulls the `AssembleContext.agent` merge.
import type {} from '@deepseek-ai/dsh-agent'
// Type-only: pulls `ctx.sessions` Context merge.
import type {} from '@deepseek-ai/dsh-session'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
// Type-only: pulls the `ctx.systemPrompt` Context merge.
import type {} from '@deepseek-ai/dsh-system-prompt'
// Type-only: pulls `ctx.workspaceRegistry` Context merge.
import type {} from '@deepseek-ai/dsh-workspace'
import { Remote, TypertRemoteService } from '@deepseek-ai/dsh-typert-protocol'
import { isStepKey } from './client/tutorial/course.ts'
import { readTutorInput, tutorContext, type TutorInput } from './client/tutorial/tutor.ts'
import {
  checkGitStatus,
  commitAndPush,
  compareGitVersions,
  inspectGitFiles,
  prepareGitRepo,
} from './tutorial-ops/git.ts'
import { inspectTutorialApp, prepareTutorialProject, resolveTutorialProjectDir } from './tutorial-ops/project.ts'
import { auditSupabaseProject, listSupabaseTargets, provisionSupabaseProject } from './tutorial-ops/supabase.ts'
import { checkVercelStatus, deployToVercel, verifyDeployedUrl } from './tutorial-ops/vercel.ts'
import type {
  TutorialAppInspection,
  TutorialEnvStatus,
  TutorialGitCommitRequest,
  TutorialGitCommitResult,
  TutorialGitCompareRequest,
  TutorialGitCompareResult,
  TutorialGitFiles,
  TutorialGitPrepareRequest,
  TutorialGitPrepareResult,
  TutorialInspectRequest,
  TutorialProjectInfo,
  TutorialSessionRequest,
  TutorialStepRequest,
  TutorialSupabaseAuditRequest,
  TutorialSupabaseAuditResult,
  TutorialSupabaseProvisionRequest,
  TutorialSupabaseProvisionResult,
  TutorialSupabaseTargets,
  TutorialUrlVerifyRequest,
  TutorialUrlVerifyResult,
  TutorialVercelDeployRequest,
  TutorialVercelDeployResult,
} from './types.ts'

declare module '@deepseek-ai/cordis' {
  interface Context {
    /** 모란월드 튜토리얼의 걸음별 AI 지침 및 실전 연동 서비스. */
    worldTutorial: WorldTutorial
  }
}

/** 튜토리얼 지침의 runtime context 이름. */
export const TUTORIAL_CONTEXT_NAME = 'moran-world:tutorial'

/** 작업 폴더·샌드박스 정책(100~120) 뒤, 수업 컨텍스트(150·160) 곁. */
export const TUTORIAL_CONTEXT_ORDER = 155

/** 기억해 두는 튜토리얼 대화 수. 계정 하나에 실습 대화는 보통 하나다. */
const SESSION_LIMIT = 32

/** 대화 id로 받는 글의 최대 길이. */
const SESSION_ID_LIMIT = 200

/** 튜토리얼 대화마다 지금 걸음을 쥐고, 그 대화의 모델 요청에 걸음별 지침과 실전 연동 Remote를 제공한다. */
export class WorldTutorial extends TypertRemoteService {
  static inject = ['systemPrompt']

  private readonly steps = new Map<string, TutorInput>()

  /**
   * @param ctx - Host 플러그인 컨텍스트. 이 fiber가 끝나면 context 등록도 풀린다.
   */
  constructor(ctx: Context) {
    super(ctx, 'worldTutorial', { namespace: 'worldTutorial' })
    ctx.systemPrompt.context({
      name: TUTORIAL_CONTEXT_NAME,
      order: TUTORIAL_CONTEXT_ORDER,
      // 지침 글 안의 중괄호·백틱은 글자 그대로다.
      interpolate: false,
      // runtime context를 줄인 프리셋에서도 튜토리얼 대화의 지침은 남긴다.
      required: true,
      text: context => this.contextText(context.agent?.session.id),
    })
  }

  /**
   * 대화 하나의 튜토리얼 지침. 튜토리얼 대화가 아니면 빈 글(빈 context는 요청에 실리지 않는다).
   * @param sessionId - 모델 요청을 만드는 대화. 에이전트 없이 조립하면 undefined.
   * @returns 모델이 읽는 글.
   */
  contextText(sessionId: string | undefined): string {
    const input = sessionId === undefined ? undefined : this.steps.get(sessionId)
    return input === undefined ? '' : tutorContext(input)
  }

  /**
   * 실습 대화의 지금 걸음을 남기거나 거둔다. 다음 모델 요청부터 바뀐 지침이 실린다.
   * @param request - 대화, 걸음 id, 실습 파일, 실전 연동 컨텍스트.
   * @returns 지침이 붙어 있으면 true, 거뒀거나 모르는 걸음이면 false.
   */
  @Remote
  setStep(request: TutorialStepRequest): Promise<boolean> {
    return Promise.resolve(this.keep(request))
  }

  /**
   * 실습 작업 폴더 안에 `school-bio-atlas/`와 6개 예시 사진·`.gitignore`를 준비한다.
   * @param request - 실습 세션 및 작업 폴더.
   * @returns 프로젝트 폴더 정보.
   */
  @Remote
  async prepareProject(request: TutorialSessionRequest): Promise<TutorialProjectInfo> {
    const workspaceRoot = await this.resolveWorkspaceRoot(request)
    return await prepareTutorialProject(workspaceRoot)
  }

  /**
   * `school-bio-atlas/index.html`을 읽어 비밀정보·현재 걸음 요구사항을 검사하고 미리보기용 HTML을 반환한다.
   * @param request - 실습 세션, 걸음, 검사 대상 경로.
   * @returns 검사 결과 및 패킹된 HTML.
   */
  @Remote
  async inspectApp(request: TutorialInspectRequest): Promise<TutorialAppInspection> {
    const workspaceRoot = await this.resolveWorkspaceRoot(request)
    const step = isStepKey(request.step) ? request.step : 'ask'
    return await inspectTutorialApp(workspaceRoot, request.appPath, step, request.expectedMemoPrompt)
  }

  /**
   * Git/GitHub, Vercel, Supabase CLI 설치 및 인증 상태(비민감 메타데이터만)를 조회한다.
   * @param request - 실습 세션 및 작업 폴더.
   * @returns 환경 상태 스냅샷.
   */
  @Remote
  async checkEnvironment(request: TutorialSessionRequest): Promise<TutorialEnvStatus> {
    const projectDir = await this.resolveProjectDir(request)
    const [git, vercel, supabase] = await Promise.all([
      checkGitStatus(projectDir),
      checkVercelStatus(projectDir),
      listSupabaseTargets(projectDir),
    ])
    return { projectDir, git, vercel, supabase }
  }

  /**
   * `school-bio-atlas/` 안 파일을 앱 코드·제외 대상·비밀정보 위험으로 분류한다.
   * @param request - 실습 세션 및 작업 폴더.
   * @returns 파일 분류 결과.
   */
  @Remote
  async gitInspectFiles(request: TutorialSessionRequest): Promise<TutorialGitFiles> {
    const projectDir = await this.resolveProjectDir(request)
    return await inspectGitFiles(projectDir)
  }

  /**
   * `school-bio-atlas/`에 Git 저장소를 초기화하고 선택한 안전한 파일만 스테이징한다.
   * @param request - 실습 세션과 스테이징 대상 파일.
   * @returns 스테이징 결과.
   */
  @Remote
  async gitPrepareRepo(request: TutorialGitPrepareRequest): Promise<TutorialGitPrepareResult> {
    const projectDir = await this.resolveProjectDir(request)
    return await prepareGitRepo(projectDir, request.files)
  }

  /**
   * 스테이징된 안전한 앱 파일을 커밋하고 선택에 따라 GitHub 비공개 저장소 생성·push까지 수행한다.
   * @param request - 커밋 메시지와 원격 push 설정.
   * @returns 커밋 해시 및 원격 저장소 반영 결과.
   */
  @Remote
  async gitCommitAndPush(request: TutorialGitCommitRequest): Promise<TutorialGitCommitResult> {
    const projectDir = await this.resolveProjectDir(request)
    return await commitAndPush(projectDir, request)
  }

  /**
   * 워킹 트리를 바꾸지 않고 두 커밋 버전의 HTML 미리보기와 코드 diff를 조회한다.
   * @param request - 비교할 기준·최신 ref.
   * @returns 두 버전 HTML과 unified diff.
   */
  @Remote
  async gitCompareVersions(request: TutorialGitCompareRequest): Promise<TutorialGitCompareResult> {
    const projectDir = await this.resolveProjectDir(request)
    return await compareGitVersions(projectDir, request.baseRef, request.headRef)
  }

  /**
   * `school-bio-atlas/`를 실제 Vercel 프로덕션에 배포하고 비인증 접근 가능 여부를 확인한다.
   * @param request - 공개 확인 여부 및 프로젝트·팀 옵션.
   * @returns 배포 URL 및 접근 확인 결과.
   */
  @Remote
  async vercelDeploy(request: TutorialVercelDeployRequest): Promise<TutorialVercelDeployResult> {
    const projectDir = await this.resolveProjectDir(request)
    return await deployToVercel(projectDir, request)
  }

  /**
   * 배포된 URL이 로그인/Deployment Protection 없이 학생에게 열리는지 확인한다.
   * @param request - 확인할 URL.
   * @returns 접근 가능 여부와 HTTP 상태.
   */
  @Remote
  async vercelVerifyUrl(request: TutorialUrlVerifyRequest): Promise<TutorialUrlVerifyResult> {
    return await verifyDeployedUrl(request.url)
  }

  /**
   * 로그인된 Supabase 조직·프로젝트 목록을 조회한다(읽기 전용).
   * @param request - 실습 세션 및 작업 폴더.
   * @returns 조직과 프로젝트 목록.
   */
  @Remote
  async supabaseListTargets(request: TutorialSessionRequest): Promise<TutorialSupabaseTargets> {
    const projectDir = await this.resolveProjectDir(request)
    return await listSupabaseTargets(projectDir)
  }

  /**
   * 선택한 Supabase 프로젝트에 생물도감 테이블·RLS·비공개 Storage·실습 계정을 구성하고 `supabase-config.js`를 쓴다.
   * @param request - 대상 프로젝트 ref 및 반 설정.
   * @returns 프로비저닝 결과와 임시 실습 계정 정보.
   */
  @Remote
  async supabaseProvision(request: TutorialSupabaseProvisionRequest): Promise<TutorialSupabaseProvisionResult> {
    const projectDir = await this.resolveProjectDir(request)
    return await provisionSupabaseProject(projectDir, request)
  }

  /**
   * 실제 Supabase DB의 제출·승인 건수, Storage 사진 수, RLS·버킷 비공개 상태를 조회한다.
   * @param request - 대상 프로젝트 ref 및 반 UUID.
   * @returns 감사 결과.
   */
  @Remote
  async supabaseAudit(request: TutorialSupabaseAuditRequest): Promise<TutorialSupabaseAuditResult> {
    const projectDir = await this.resolveProjectDir(request)
    return await auditSupabaseProject(projectDir, request)
  }

  private async resolveWorkspaceRoot(request: TutorialSessionRequest): Promise<string> {
    const sessionId = typeof request.sessionId === 'string' ? request.sessionId : ''
    const sessions = this.ctx.get('sessions')
    const liveCwd = sessionId === '' || sessions === undefined ? undefined : sessions.get(sessionId as SessionId)?.header.cwd
    if (typeof liveCwd === 'string' && liveCwd !== '') return liveCwd
    if (typeof request.workspaceRoot === 'string' && request.workspaceRoot !== '') {
      const registry = this.ctx.get('workspaceRegistry')
      if (registry !== undefined) {
        const matched = await registry.resolveByPath(request.workspaceRoot)
        if (matched !== undefined) return matched.path
      }
    }
    throw new Error('Could not resolve an authorized tutorial workspace directory.')
  }

  private async resolveProjectDir(request: TutorialSessionRequest): Promise<string> {
    const workspaceRoot = await this.resolveWorkspaceRoot(request)
    return await resolveTutorialProjectDir(workspaceRoot)
  }

  private keep(request: TutorialStepRequest): boolean {
    const sessionId = typeof request.sessionId === 'string' ? request.sessionId : ''
    if (sessionId === '' || sessionId.length > SESSION_ID_LIMIT) return false
    const input = request.step === null
      ? null
      : readTutorInput(request.step, request.appPath, request.photo, request.place, {
        mode: request.mode,
        projectDir: request.projectDir,
        githubRepo: request.githubRepo,
        vercelUrl: request.vercelUrl,
        supabaseUrl: request.supabaseUrl,
        classId: request.classId,
      })
    if (input === null) {
      this.steps.delete(sessionId)
      return false
    }
    // 다시 넣어 가장 최근 것으로 둔다.
    this.steps.delete(sessionId)
    this.steps.set(sessionId, input)
    for (const oldest of this.steps.keys()) {
      if (this.steps.size <= SESSION_LIMIT) break
      this.steps.delete(oldest)
    }
    return true
  }
}
