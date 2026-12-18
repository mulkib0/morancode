/**
 * `@morancode/world`의 Host와 Client가 Remote로 주고받는 값. Remote 메서드의 인자·반환 타입은 여기서 내놓는다.
 */

/** 튜토리얼 대화의 지금 걸음을 Host에 알리는 요청. */
export interface TutorialStepRequest {
  /** 튜토리얼 실습 대화. 이 대화에만 튜토리얼 지침이 붙는다. */
  readonly sessionId: string
  /** 지금 걸음 id. null이면 이 대화에서 튜토리얼 지침을 거둔다(멈춤·건너뛰기·초기화). */
  readonly step: string | null
  /** 실습 앱 파일(절대 경로). 아직 없으면 null. */
  readonly appPath: string | null
  /** 수업에 내장된 첫 카드와 장소의 선택값. 사진 파일과 직접 쓴 메모는 보내지 않는다. */
  readonly photo?: string
  readonly place?: number
  /** 실습 모드('live': 실제 파일·GitHub·Vercel·Supabase 연동, 'sim': 오프라인 모의 실습). */
  readonly mode?: 'live' | 'sim'
  /** 실제 프로젝트 폴더(`<workspace>/school-bio-atlas`) 절대 경로. */
  readonly projectDir?: string | null
  /** 연결된 GitHub 저장소 주소 또는 이름. */
  readonly githubRepo?: string | null
  /** 실제 Vercel 배포 URL. */
  readonly vercelUrl?: string | null
  /** 실제 Supabase 프로젝트 URL. */
  readonly supabaseUrl?: string | null
  /** 실제 Supabase 수업 반 id. */
  readonly classId?: string | null
}

/** 실습 프로젝트 작업 폴더를 가리키는 기본 요청. */
export interface TutorialSessionRequest {
  /** 튜토리얼 실습 대화 id. */
  readonly sessionId: string
  /** Client가 알고 있는 작업 폴더 절대 경로(아직 세션이 메모리에 없을 때 보완용). */
  readonly workspaceRoot?: string | null
}

/** 실습 프로젝트 폴더(`school-bio-atlas/`) 준비 결과. */
export interface TutorialProjectInfo {
  /** 프로젝트 폴더 절대 경로. */
  readonly projectDir: string
  /** 대표 앱 파일(`index.html`) 절대 경로. */
  readonly appPath: string
  /** `index.html`이 디스크에 있는지. */
  readonly exists: boolean
  /** 6개 예시 사진이 `assets/`에 준비되었는지. */
  readonly assetsReady: boolean
  /** 프로젝트 폴더 안의 파일 상대 경로 목록. */
  readonly files: readonly string[]
}

/** 실제 앱 파일 검사 요청. */
export interface TutorialInspectRequest extends TutorialSessionRequest {
  /** 지금 걸음 키. */
  readonly step: string
  /** 턴에서 감지한 앱 파일 경로(있을 때). */
  readonly appPath: string | null
  /** 승인된 PRD에서 기대하는 고정 메모 안내 문구 원문(있을 때 입력칸 위 표시 여부를 확인). */
  readonly expectedMemoPrompt?: string
}

/** 실제 앱 파일의 단계별 기능 점검 항목 하나. */
export interface TutorialAppCheck {
  /** 점검 항목 id. */
  readonly id: string
  /** 통과 여부. */
  readonly ok: boolean
  /** 항목 식별 설명. */
  readonly detail: string
}

/** 실제 앱 파일 검사 및 미리보기 패킹 결과. */
export interface TutorialAppInspection {
  /** 파일이 실제로 존재하는지. */
  readonly exists: boolean
  /** 프로젝트 폴더 절대 경로. */
  readonly projectDir: string
  /** 검사한 앱 파일 절대 경로. */
  readonly appPath: string
  /** 로컬 사진/스크립트/스타일을 인라인한 미리보기 HTML(파일이 없으면 null). */
  readonly packedHtml: string | null
  /** 파일 크기(바이트). */
  readonly byteSize: number
  /** 파일 수정 시각 기반 버전 토큰(ms). */
  readonly version: number | null
  /** HTML 원문의 SHA-256 해시(파일이 없으면 null). */
  readonly contentSha256?: string | null
  /** `PRD.md`가 `school-bio-atlas/` 안에 잘못 섞여 있는지. */
  readonly hasPrdLeakInApp?: boolean
  /** 기대한 메모 안내 문구가 `placeholder` 바깥에 실제로 보이는지. */
  readonly visibleMemoGuidanceMatched?: boolean
  /** 7장에서 관찰 건수와 서로 다른 생물 이름 수를 구분하고 해석 주의를 안내하는지. */
  readonly hasDistinctCounts?: boolean
  /** 비밀정보 유출 없이 현재 걸음의 필수 요구사항을 모두 만족했는지. */
  readonly ready: boolean
  /** 발견된 비밀정보·민감정보 목록. */
  readonly secretIssues: readonly string[]
  /** 걸음별 기능 점검 결과. */
  readonly checks: readonly TutorialAppCheck[]
  /** 부족한 요구사항 코드 목록. */
  readonly missingReasons: readonly string[]
}

/** Git 커밋 요약 한 건. */
export interface TutorialGitCommitSummary {
  /** 전체 SHA-1 해시. */
  readonly hash: string
  /** 짧은 해시. */
  readonly shortHash: string
  /** 커밋 메시지. */
  readonly message: string
  /** 커밋 시각(ISO). */
  readonly date: string
}

/** Git/GitHub CLI 및 저장소 상태. */
export interface TutorialGitStatus {
  /** `git` 설치 여부. */
  readonly gitInstalled: boolean
  /** `gh` 설치 여부. */
  readonly ghInstalled: boolean
  /** `gh` 로그인 여부. */
  readonly ghLoggedIn: boolean
  /** 로그인된 GitHub 사용자 아이디(토큰 제외). */
  readonly ghUser: string | null
  /** `school-bio-atlas/.git` 초기화 여부. */
  readonly repoInitialized: boolean
  /** 현재 브랜치 이름. */
  readonly branch: string | null
  /** `origin` 원격 저장소 URL. */
  readonly remoteUrl: string | null
  /** 미커밋 변경 존재 여부. */
  readonly dirty: boolean
  /** 최근 커밋 목록. */
  readonly commits: readonly TutorialGitCommitSummary[]
}

/** Vercel 팀 요약 정보. */
export interface TutorialVercelTeam {
  /** 팀 id 또는 슬러그. */
  readonly id: string
  /** 팀 표시 이름. */
  readonly name: string
}

/** Vercel CLI 및 프로젝트 연결 상태. */
export interface TutorialVercelStatus {
  /** `vercel` CLI 설치 여부. */
  readonly installed: boolean
  /** 로그인 여부. */
  readonly loggedIn: boolean
  /** 로그인된 Vercel 사용자 이름. */
  readonly username: string | null
  /** 접근 가능한 Vercel 팀 목록. */
  readonly teams: readonly TutorialVercelTeam[]
  /** `.vercel/project.json`에 연결된 프로젝트 id. */
  readonly linkedProjectId: string | null
  /** `.vercel/project.json`에 연결된 조직/팀 id. */
  readonly linkedOrgId: string | null
}

/** Supabase 조직 정보. */
export interface TutorialSupabaseOrg {
  /** 조직 id. */
  readonly id: string
  /** 조직 이름. */
  readonly name: string
}

/** Supabase 프로젝트 정보. */
export interface TutorialSupabaseProject {
  /** 20자리 프로젝트 참조 id. */
  readonly ref: string
  /** 프로젝트 이름. */
  readonly name: string
  /** 소속 조직 id. */
  readonly orgId: string
  /** 리전. */
  readonly region: string
}

/** Supabase CLI 및 대상 목록 상태. */
export interface TutorialSupabaseTargets {
  /** `supabase` CLI 설치 여부. */
  readonly installed: boolean
  /** 로그인 여부. */
  readonly loggedIn: boolean
  /** 조직 목록. */
  readonly orgs: readonly TutorialSupabaseOrg[]
  /** 기존 프로젝트 목록. */
  readonly projects: readonly TutorialSupabaseProject[]
  /** 조회 실패 메시지(있을 때). */
  readonly error?: string
}

/** Git, Vercel, Supabase 전체 환경 상태 스냅샷. */
export interface TutorialEnvStatus {
  /** 프로젝트 폴더 절대 경로. */
  readonly projectDir: string
  /** Git/GitHub 상태. */
  readonly git: TutorialGitStatus
  /** Vercel 상태. */
  readonly vercel: TutorialVercelStatus
  /** Supabase 상태. */
  readonly supabase: TutorialSupabaseTargets
}

/** 저장소 포함/제외 분류 결과 한 줄. */
export interface TutorialGitFileEntry {
  /** 프로젝트 폴더 기준 상대 경로. */
  readonly path: string
  /** 분류('app': 앱 코드, 'excluded': 제외 대상, 'secret': 비밀정보 감지). */
  readonly kind: 'app' | 'excluded' | 'secret'
  /** 분류 사유. */
  readonly reason: string
}

/** 프로젝트 내 파일 분류 결과. */
export interface TutorialGitFiles {
  /** 프로젝트 폴더 절대 경로. */
  readonly projectDir: string
  /** 파일 목록과 분류. */
  readonly entries: readonly TutorialGitFileEntry[]
}

/** Git 저장소 초기화 및 스테이징 요청. */
export interface TutorialGitPrepareRequest extends TutorialSessionRequest {
  /** 스테이징할 상대 파일 경로 목록(비어 있으면 안전한 앱 파일 자동 선택). */
  readonly files: readonly string[]
}

/** Git 스테이징 결과. */
export interface TutorialGitPrepareResult {
  /** 성공 여부. */
  readonly ok: boolean
  /** 실제 스테이징된 파일 목록. */
  readonly staged: readonly string[]
  /** 보안 정책으로 차단된 파일 목록. */
  readonly excluded: readonly string[]
  /** 오류 메시지(실패 시). */
  readonly error?: string
}

/** Git 커밋 및 원격 저장소 푸시 요청. */
export interface TutorialGitCommitRequest extends TutorialSessionRequest {
  /** 커밋 설명 메시지. */
  readonly message: string
  /** 붙일 태그(예: `atlas-v1`, `atlas-v2`). */
  readonly tag?: string
  /** 원격 저장소에 push할지 여부. */
  readonly push: boolean
  /** 원격 저장소가 없을 때 `gh repo create`로 새 저장소를 만들지 여부. */
  readonly createRemote: boolean
  /** 새 저장소 이름(기본 `school-bio-atlas`). */
  readonly repoName?: string
  /** 새 저장소 공개 범위(기본 `'private'`). */
  readonly visibility?: 'private' | 'public'
}

/** Git 커밋 및 푸시 결과. */
export interface TutorialGitCommitResult {
  /** 성공 여부. */
  readonly ok: boolean
  /** 생성 또는 유지된 커밋 해시. */
  readonly commitHash: string | null
  /** 짧은 커밋 해시. */
  readonly shortHash: string | null
  /** 커밋 메시지. */
  readonly message: string
  /** 원격 저장소 URL. */
  readonly remoteUrl: string | null
  /** 원격 push 완료 여부. */
  readonly pushed: boolean
  /** 커밋에 포함된 파일 목록. */
  readonly filesCommitted: readonly string[]
  /** 오류 메시지(실패 시). */
  readonly error?: string
}

/** 두 Git 버전 비교 요청. */
export interface TutorialGitCompareRequest extends TutorialSessionRequest {
  /** 이전 버전 ref(태그/해시). */
  readonly baseRef?: string
  /** 최신 버전 ref(태그/해시). */
  readonly headRef?: string
}

/** 두 Git 버전 비교 결과(실제 파일 본문과 unified diff). */
export interface TutorialGitCompareResult {
  /** 성공 여부. */
  readonly ok: boolean
  /** 실제 비교된 기준 ref. */
  readonly baseRef: string
  /** 실제 비교된 최신 ref. */
  readonly headRef: string
  /** 기준 버전의 패킹된 미리보기 HTML. */
  readonly baseHtml: string | null
  /** 최신 버전의 패킹된 미리보기 HTML. */
  readonly headHtml: string | null
  /** unified diff 텍스트. */
  readonly diff: string
  /** 오류 메시지(실패 시). */
  readonly error?: string
}

/** 실제 Vercel 프로덕션 배포 요청. */
export interface TutorialVercelDeployRequest extends TutorialSessionRequest {
  /** 공개 범위 안내 확인 여부(true 필수). */
  readonly confirmPublic: boolean
  /** 생성 또는 연결할 Vercel 프로젝트 이름(선택). */
  readonly projectName?: string
  /** 배포 대상 Vercel 팀/스코프 id(선택). */
  readonly team?: string
}

/** 실제 Vercel 배포 및 공개 접근 확인 결과. */
export interface TutorialVercelDeployResult {
  /** 배포 및 공개 접근이 모두 정상 확인되었는지. */
  readonly ok: boolean
  /** Vercel 배포 명령 자체가 완료되었는지. */
  readonly deployed: boolean
  /** 실제 프로덕션 URL(`https://...`). */
  readonly url: string | null
  /** 인증 없이 학생이 실제로 접근 가능한지. */
  readonly publiclyReachable: boolean
  /** Deployment Protection 또는 SSO 로그인 화면에 막혔는지. */
  readonly protectionBlocked: boolean
  /** 응답 HTML의 `<title>` 값. */
  readonly title: string | null
  /** 오류 또는 차단 안내 메시지. */
  readonly error?: string
}

/** 배포 URL 공개 접근 확인 요청. */
export interface TutorialUrlVerifyRequest {
  /** 확인할 URL. */
  readonly url: string
}

/** 배포 URL 공개 접근 확인 결과. */
export interface TutorialUrlVerifyResult {
  /** 공개 접근 가능 여부. */
  readonly ok: boolean
  /** 요청한 URL. */
  readonly url: string
  /** HTTP 응답 코드. */
  readonly statusCode: number | null
  /** 로그인 없이 정상 HTML이 열리는지. */
  readonly publiclyReachable: boolean
  /** Deployment Protection/인증 벽에 막혔는지. */
  readonly protectionBlocked: boolean
  /** 페이지 `<title>`. */
  readonly title: string | null
  /** 최종 도달 URL. */
  readonly finalUrl: string
  /** 오류 사유(있을 때). */
  readonly error?: string
}

/** Supabase 프로젝트 DB 스키마·RLS·Storage·수업 계정 구성 요청. */
export interface TutorialSupabaseProvisionRequest extends TutorialSessionRequest {
  /** 연결할 20자리 Supabase 프로젝트 ref. */
  readonly projectRef: string
  /** 재사용할 기존 반 UUID(선택). */
  readonly classId?: string
  /** 수업 도감 제목(선택). */
  readonly classTitle?: string
}

/** Supabase 프로젝트 프로비저닝 결과. */
export interface TutorialSupabaseProvisionResult {
  /** 성공 여부. */
  readonly ok: boolean
  /** 대상 프로젝트 ref. */
  readonly projectRef: string
  /** 프로젝트 API URL(`https://<ref>.supabase.co`). */
  readonly supabaseUrl: string
  /** 생성 또는 갱신된 반 UUID. */
  readonly classId: string
  /** 생성된 `supabase/schema.sql` 경로. */
  readonly schemaPath: string
  /** 생성된 브라우저 안전 설정 파일(`supabase-config.js`) 경로. */
  readonly configPath: string
  /** 실습용 교사 이메일. */
  readonly teacherEmail: string
  /** 실습용 1모둠 학생 이메일. */
  readonly team1Email: string
  /** 실습용 2모둠 학생 이메일. */
  readonly team2Email: string
  /** 실습용 교사 임시 비밀번호(앱 디스크·저장소에는 저장하지 않음). */
  readonly teacherPassword: string
  /** 실습용 1모둠 임시 비밀번호(앱 디스크·저장소에는 저장하지 않음). */
  readonly team1Password: string
  /** 실습용 2모둠 임시 비밀번호(앱 디스크·저장소에는 저장하지 않음). */
  readonly team2Password: string
  /** 오류 메시지(실패 시). */
  readonly error?: string
}

/** 실제 Supabase DB/Storage 상태 및 RLS 감사 요청. */
export interface TutorialSupabaseAuditRequest extends TutorialSessionRequest {
  /** 대상 Supabase 프로젝트 ref. */
  readonly projectRef: string
  /** 감사할 반 UUID. */
  readonly classId: string
}

/** 실제 Supabase DB/Storage 감사 결과. */
export interface TutorialSupabaseAuditResult {
  /** 조회 성공 여부. */
  readonly ok: boolean
  /** 전체 관찰 기록 수. */
  readonly total: number
  /** 검토 대기(`pending`) 수. */
  readonly pending: number
  /** 승인 공개(`approved`) 수. */
  readonly approved: number
  /** 반려(`rejected`) 수. */
  readonly rejected: number
  /** 비공개 `atlas-photos` Storage 객체 수. */
  readonly storagePhotos: number
  /** 3개 테이블 모두 RLS가 켜져 있는지. */
  readonly rlsActive: boolean
  /** `atlas-photos` 버킷이 비공개(`public=false`)인지. */
  readonly bucketPrivate: boolean
  /** 1모둠 제출 건수. */
  readonly team1Count: number
  /** 2모둠 제출 건수. */
  readonly team2Count: number
  /** 오류 메시지(실패 시). */
  readonly error?: string
}
