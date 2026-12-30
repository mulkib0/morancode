/**
 * 튜토리얼이 화면 조각에 넘기는 값과 동작의 모양. 마을 탐험(광장 위 안내)과 나란히 실습(실습 대화·안내·도감 미리보기·실전 연동),
 * 사이드바, 대화상자가 모두 같은 저장소 하나와 같은 동작 묶음을 받는다.
 */
import type { ObservableSnapshot } from '@deepseek-ai/dsh-client-store'
import type { HocShare, InjectFace, PropsLocale, PropsRuntime, SlotMap } from '@deepseek-ai/dsh-client-ui-slots'
// Type-only: pulls the conversation and right-sidebar SlotMap entries.
import type {} from '@deepseek-ai/dsh-client-ui-conversation/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar-right/client'
import type { AtlasProgress } from './atlas.ts'
import type { StepKey } from './course.ts'
import type { LiveIntegrationState, SimInterviewState, TutorialMode, TutorialState, TutorialTrack } from './state.ts'
import type { PreviewTelemetryEvent, TutorialLive } from './talk.ts'

/** 튜토리얼 대화상자: 전체 여정, 힌트, 완료 기준, 초기화 확인, 장 돌아보기. */
export type TutorialDialogKind = 'journey' | 'hint' | 'check' | 'reset' | 'end' | 'demo' | 'design' | 'help'

/** 화면 조각이 읽는 저장소: 저장되는 진행 상태(`tutorial`)와 저장되지 않는 지금 형편(`live`). */
// 주입 값의 hooks 칸은 색인 서명이 있는 모양이어야 해서 interface가 아니라 type으로 둔다.
export type TutorialHooks = {
  readonly tutorial: ObservableSnapshot<TutorialState>
  readonly live: ObservableSnapshot<TutorialLive>
}

/** 화면 조각이 부르는 동작. */
export interface TutorialActions {
  /** 시작하거나 이어 간다(마을 화면으로 간다). */
  readonly start: () => void
  /** 잠시 멈춘다(평소 화면으로 돌아간다). */
  readonly pause: () => void
  /** 건너뛴다. */
  readonly skip: () => void
  /** 처음부터 다시 한다. */
  readonly reset: () => void
  /** 상단 두 칸: 마을 탐험, 나란히 실습. */
  readonly setMode: (mode: TutorialMode) => void
  /** 실전 연동(`live`)과 오프라인 모의 연습(`sim`)을 전환한다. */
  readonly setTrack: (track: TutorialTrack) => void
  /** 목적지 건물로 걸어간다(모모의 단추, 가장자리 안내). */
  readonly goToSite: () => void
  /** 실습 화면으로 들어가 실습 대화를 연다(장을 마친 뒤면 돌아보기를 연다). */
  readonly enterStudio: () => void
  /** 마을의 모모 안내창을 접거나 편다. */
  readonly foldTalk: (folded: boolean) => void
  /** 대화상자를 연다. */
  readonly openDialog: (kind: TutorialDialogKind) => void
  /** 걸음으로 옮긴다(전체 여정, 이전 걸음). */
  readonly jump: (index: number) => void
  /** 사이드바의 장 한 줄: 현재 보기를 유지하고 다른 장이면 그 장의 안 끝낸 첫 걸음으로 옮긴다. */
  readonly openChapter: (chapter: number) => void
  /** 모의 도감에서 직접 해 본 일과 그 결과를 저장한다. */
  readonly practice: (change: Partial<AtlasProgress>, passed?: boolean) => void
  /** 실전 연동 걸음(실제 앱 확인, 기기 비교, 지도 탐색 등)을 검증하고 통과 표시한다. */
  readonly verifyLiveStep: (change?: Partial<AtlasProgress>) => void
  /** 현재 걸음의 부탁을 다시 쓴다. */
  readonly retry: () => void
  /** 실습 대화나 도감으로 전환한다. */
  readonly showChat: (show: boolean) => void
  /** 쓰던 문장과 커서를 남긴다. */
  readonly saveDraft: (key: StepKey, draft: string, caret?: readonly [number, number]) => void
  /** 실습 앱을 미리보기로 연다. */
  readonly openApp: () => void
  /** 실습 앱을 OS 기본 브라우저로 연다(미리보기가 스크립트를 실행하지 않을 때). */
  readonly openInBrowser: () => void
  /** 통과한 걸음만 마치고 다음 걸음 또는 장 돌아보기를 연다. */
  readonly confirmStep: () => void
  /** 실습 앱을 내 전시관에 건다. */
  readonly exhibit: () => void
  /** 막힌 까닭 표시를 걷는다(보낸 문장을 다시 넣은 뒤). */
  readonly clearTrouble: () => void
  /** 장 돌아보기에서 다음 장으로(마을로 돌아가 다음 목적지로 금빛 길을 잇는다). */
  readonly nextChapter: () => void
  /** 전시관을 연다. */
  readonly openGallery: () => void
  /** 실제 프로젝트 파일 검사와 미리보기를 새로 읽는다. */
  readonly refreshPreview: () => void
  /** Git/Vercel/Supabase CLI 인증 및 연결 상태를 새로 조회한다. */
  readonly refreshEnv: () => void
  /** `school-bio-atlas/` 안 파일의 포함/제외 분류를 조회한다. */
  readonly gitInspect: () => void
  /** Git 저장소 초기화 및 안전한 파일만 스테이징한다. */
  readonly gitPrepare: (files: readonly string[]) => void
  /** 실제 Git 커밋 및(선택 시) GitHub 비공개 저장소 생성·push를 실행한다. */
  readonly gitCommit: (
    message: string,
    options?: {
      readonly tag?: string
      readonly push?: boolean
      readonly createRemote?: boolean
      readonly repoName?: string
      readonly visibility?: 'private' | 'public'
    },
  ) => void
  /** 두 Git 커밋 버전의 HTML 미리보기와 코드 diff를 조회한다. */
  readonly gitCompare: (baseRef?: string, headRef?: string) => void
  /** 실제 Vercel 프로덕션 배포와 공개 접근 확인을 실행한다. */
  readonly vercelDeploy: (options: { readonly confirmPublic: boolean; readonly projectName?: string; readonly team?: string }) => void
  /** 배포된 URL이 로그인 없이 학생에게 열리는지 다시 확인한다. */
  readonly vercelVerify: (url: string) => void
  /** 선택한 Supabase 프로젝트에 스키마·RLS·비공개 Storage·실습 계정을 구성한다. */
  readonly supabaseProvision: (options: { readonly projectRef: string; readonly classTitle?: string }) => void
  /** 실제 Supabase DB/Storage 상태 및 RLS 정책을 감사한다. */
  readonly supabaseAudit: () => void
  /** 실전 단계에서 필요한 작업(예: Supabase 연결)을 실제 AI 대화에 요청한다. */
  readonly sendCoachPrompt: (text: string) => void
  /** 실제 앱 미리보기 iframe 안에서 일어난 클릭/입력 이벤트를 기록한다. */
  readonly recordPreviewEvent: (event: PreviewTelemetryEvent) => void
  /** 실전 연동 상태 필드를 부분 갱신한다. */
  readonly updateLive: (patch: Partial<LiveIntegrationState>) => void
  /** 18걸음(왜 묻는지 알아보기)을 통과 표시한다. */
  readonly completeIntroSkill: () => void
  /** 오프라인 모의 연습 인터뷰(`simInterview`) 상태를 부분 갱신하고 선택적으로 걸음을 통과 처리한다. */
  readonly updateSimInterview: (patch: Partial<SimInterviewState>, passKey?: StepKey) => void
  /** 실제 `@morancode/interview` 플러그인·디스크 PRD 상태를 다시 조회한다. */
  readonly refreshInterview: () => void
  /** 플러그인 목록에서 `@morancode/interview`를 켜거나 끈다(19걸음 실전 전용). */
  readonly toggleInterviewPlugin: (on: boolean) => void
  /** 실전 대화에서 5장 또는 7장 확장 인터뷰를 시작·재개한다. */
  readonly startLiveInterview: (options?: {
    readonly chapterScope?: string
    readonly extendApproved?: boolean
    readonly initialGoal?: string
  }) => void
  /** `@morancode/interview`의 PRD 검토·수정·비교·전송 모달을 연다. */
  readonly openLiveInterviewReview: (tab?: 'preview' | 'edit' | 'diff' | 'implement') => void
  /** 현재 디스크 `school-bio-atlas-plan/PRD.md`를 사용자 권한으로 명시 승인한다. */
  readonly approveLivePrd: () => void
  /** 승인된 설계를 코드 수정 없이 '여기서 마치기'로 완료 경험한다. */
  readonly finishLiveDesignOnly: () => void
  /** 승인 완료된 PRD를 확인하고 6장으로 넘긴다(23걸음 통과). */
  readonly handoffLivePrdToCh6: () => void
  /** 디스크 해시 검증 후 승인된 PRD 전체 본문·유지·제외·완료 기준을 실제 구현 요청으로 보낸다. */
  readonly sendApprovedPrdImplementation: (options?: {
    readonly selectedRequirementIds?: readonly string[]
    readonly note?: string
  }) => void
  /** v2→v3 이전 안내 배너를 닫는다. */
  readonly dismissV2Notice: () => void
}

/** 튜토리얼 화면 조각이 공통으로 받는 값. */
export interface TutorialInjected extends TutorialActions {
  readonly hooks: TutorialHooks
}

/** 열린 튜토리얼 대화상자까지 받는 값. */
export interface TutorialDialogInjected extends TutorialActions {
  readonly hooks: TutorialHooks & { readonly tutorialDialog: ObservableSnapshot<TutorialDialogKind | null> }
  readonly closeDialog: () => void
}

/** 실습 대화의 전체 화면. */
export type CoachProps =
  PropsRuntime<'conversation.session.frame'>
  & HocShare<SlotMap['conversation.session.frame']>
  & InjectFace<TutorialInjected & { hooks: TutorialHooks & { block: ObservableSnapshot<{ reason: string } | undefined> } }>
  & PropsLocale<'moran-world'>

/** `shell.overlay` 자리 튜토리얼 대화상자의 props. */
export type TutorialDialogProps =
  PropsRuntime<'shell.overlay'>
  & InjectFace<TutorialDialogInjected>
  & PropsLocale<'moran-world'>

/** `sidebar.extra` 자리 튜토리얼 섹션의 props. */
export type TutorialGuideProps =
  PropsRuntime<'sidebar.extra'>
  & Pick<InjectFace<TutorialInjected>, 'useTutorial' | 'start' | 'openDialog' | 'openChapter'>
  & PropsLocale<'moran-world'>
