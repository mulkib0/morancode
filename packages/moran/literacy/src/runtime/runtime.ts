/**
 * 수업 대화 런타임 `ctx.lessonRuntime`(Remote 네임스페이스 `literacyLesson`): 수업 사본으로 세션을 열어 수업 프리셋 · 모델 · 샌드박스 상한을 잠그고,
 * 수업 상태 사건을 남기며, 학생 말에서 알림을 감지한다. 지침 · 단계 · 활동 말은 사건에서 나온 글로만 모델에 들어간다.
 * @module @morancode/literacy/runtime/runtime
 */

import { join } from 'node:path'
import { Service, type Context } from '@deepseek-ai/cordis'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { Agent } from '@deepseek-ai/dsh-agent'
import type { PresetDefinition } from '@deepseek-ai/dsh-agent-preset-registry'
import type {} from '@deepseek-ai/dsh-api-session-controller'
import type { SandboxMode } from '@deepseek-ai/dsh-sandbox'
import type {} from '@deepseek-ai/dsh-sandbox-policy'
import type {} from '@deepseek-ai/dsh-permission-presets'
import type { Session, SessionEvent, SessionEventMap } from '@deepseek-ai/dsh-session'
import type { ProjectionHandle } from '@deepseek-ai/dsh-session-projection'
import type {} from '@deepseek-ai/dsh-session-title'
import type {} from '@deepseek-ai/dsh-workspace'
import { brandString } from '@deepseek-ai/dsh-brand'
import { scopeOf } from '@deepseek-ai/dsh-scope'
import type {} from '@deepseek-ai/dsh-tools'
import { Remote, RemoteError, TypertRemoteService } from '@deepseek-ai/dsh-typert-protocol'
import type { ZodType } from 'zod'
import type { ActivityKind, LessonBundle, LessonDiagnostic, LessonId, LessonToolId } from '../bundle/model.ts'
import { parseLesson } from '../bundle/parse.ts'
import { readLessonFiles } from '../bundle/read.ts'
import { readLessonDetail } from '../lessons.ts'
import { appliedControlsDefinition } from './applied-controls.ts'
import { alertCountersDefinition, answerDemandKey, type AlertCountersState } from './alert-counters.ts'
import { builtinDetector, type AlertDetector, type AlertSignal } from './alerts.ts'
import type { LessonActivityRequest, LessonCardRequest, LessonSessionOpened, LessonSessionRequest, LessonStageRequest, StartLessonSessionRequest } from './api.ts'
import { renderLessonContext } from './context.ts'
import { CopyKeeper } from './copies.ts'
import { copyFolderOnce, COPIES_DIR, digestLessonDir, lessonCopyDir, listCopyFolders, prepareWorkFolder, TEST_COPIES_DIR, TEST_WORK_DIR, testCopyDir, WORK_DIR } from './layout.ts'
import type { TeacherControlAction } from '../classroom/model.ts'
import type { LessonAlert, LessonBinding, LessonCardKind, LessonClassControl, LessonSessionState } from './model.ts'
import { relayEventOf } from './relay.ts'
import { buildLessonPreset, enabledTools, LESSON_PLAN_TOOL_NAMES, LESSON_PRESET_PREFIX, lessonToolOf } from './preset.ts'
import { lessonProjectionDefinition } from './projection.ts'
import { classControlActionSchema, lessonCardSchema } from './schema.ts'
import { lessonTitleOf, testTitleOf } from './title.ts'
import type {} from '../remote-errors.ts'

declare module '@deepseek-ai/cordis' {
  interface Context {
    /** 수업 대화 런타임. */
    lessonRuntime: LessonRuntime
  }
}

/** 활동 종류마다 받는 카드 종류. */
export const CARD_KINDS_BY_ACTIVITY: Readonly<Record<ActivityKind, readonly LessonCardKind[]>> = {
  'predict-first': ['prediction', 'comparison'],
  'refine-question': ['question-refine'],
  'verify-answer': ['verification'],
  'find-bias': ['comparison', 'question-refine'],
  'divide-work': ['work-division'],
  'criteria-and-plan': ['criteria-plan'],
  'review-agent-work': ['criteria-check'],
  'change-rules': ['reflection'],
  'reflect': ['reflection'],
}

/** 중계 대상이 될 수 있는 수업 사건. */
type RecordedType = 'literacy/activity' | 'literacy/stage' | 'literacy/card' | 'literacy/alert' | 'literacy/class-control'

/** 힌트 · 활동 옮기기를 뺀 지시 → 반 전체 적용 사건. */
const CONTROL_OF: Readonly<Record<'pause_ai' | 'resume_ai' | 'clear', LessonClassControl>> = {
  pause_ai: { kind: 'pause' },
  resume_ai: { kind: 'resume' },
  clear: { kind: 'clear' },
}

/** 런타임 설정(기본값을 푼 값). */
export interface LessonRuntimeSpec {
  /** 선생님 수업 묶음 루트. */
  readonly lessonsRoot: string
  /** 학생 수업 폴더 루트. */
  readonly studentLessonsRoot: string
  /** 수업 프리셋의 범위 플러그인 Loader 이름. */
  readonly scopePlugin: string
  /** 수업 모델의 제공자 id. */
  readonly modelProvider: string
  /** 학교가 고른 모델 목록. 수업의 `scope.yml` `model`은 이 안에 있어야 한다. */
  readonly allowedModels: readonly string[]
  /** 기본 규칙 감지기(한국어 · 영어)를 올릴지. */
  readonly builtinDetector: boolean
  /** 명령 실행 도구를 고를 플랫폼. */
  readonly platform: NodeJS.Platform
}

/** 입력창 잠금마다 거부 오류의 진단 글. 학생 화면 문구는 Client가 `details.reason`(`literacy/<잠금>`)으로 사전에서 고른다. */
const COMPOSER_LOCK_MESSAGES: Readonly<Record<NonNullable<LessonSessionState['composerLock']>, string>> = {
  'predict-first': 'this lesson activity asks for a prediction before the AI answers',
  'class-paused': 'the teacher paused the AI for this class',
}

/** 수업 에이전트 하나의 도구 가림. */
interface ToolConfinement {
  /** 프리셋이 등록한 모델 도구 이름 → 수업 도구(표에 있는 것만). 처음 가릴 때 한 번 읽는다. */
  readonly names: ReadonlyMap<string, LessonToolId>
  /** `scope.yml`에서 켠 수업 도구. */
  readonly enabled: readonly LessonToolId[]
  /** 프리셋이 등록한 계획 모드 도구 이름(`LESSON_PLAN_TOOL_NAMES` 중). 켜고 끄지 않고 늘 남긴다. */
  readonly fixed: readonly string[]
  /** 지금 걸린 가림을 푼다. */
  lift: () => void
}

/**
 * 수업 대화 런타임 서비스. Remote 메서드(`literacyLesson.*`)는 학생 화면이 부르고, Host 메서드(`applyHint` ·
 * `applyControl` · `registerDetector`)는 반 서비스 제공자 · 감지기 플러그인이 부른다.
 */
export class LessonRuntime extends TypertRemoteService {
  static inject = ['sessionProjections', 'agentPresets', 'sandboxPolicy', 'agents', 'tools', 'sessionController', 'workspaceRegistry']

  private projection!: ProjectionHandle<LessonSessionState | null>
  private alertCounters!: ProjectionHandle<AlertCountersState | null>
  private appliedControls!: ProjectionHandle<readonly string[]>
  private readonly presets = new Map<string, Promise<void>>()
  /** 수업 프리셋 id → `scope.yml`에서 켠 도구. */
  private readonly presetTools = new Map<string, readonly LessonToolId[]>()
  private readonly confined = new WeakMap<Agent, ToolConfinement>()
  private readonly detectors = new Map<string, AlertDetector>()
  private readonly copies = new CopyKeeper()
  /** 세션마다 걸린 오래 멈춤 타이머. 남은 시간은 `literacyAlertCounters`에서 다시 계산하므로 다시 켜도 이어진다. */
  private readonly idleTimers = new Map<Session, ReturnType<typeof setTimeout>>()

  /**
   * @param ctx - Host 플러그인 컨텍스트.
   * @param spec - 푼 런타임 설정.
   */
  constructor(ctx: Context, readonly spec: LessonRuntimeSpec) {
    super(ctx, 'lessonRuntime', { namespace: 'literacyLesson' })
  }

  protected async [Service.init](): Promise<void> {
    const ctx = this.ctx
    this.projection = await ctx.sessionProjections.register(lessonProjectionDefinition)
    this.alertCounters = await ctx.sessionProjections.register(alertCountersDefinition)
    this.appliedControls = await ctx.sessionProjections.register(appliedControlsDefinition)
    if (this.spec.builtinDetector) this.registerDetector(builtinDetector)
    ctx.on('session/event', (session, event) => { this.observe(session, event) })
    ctx.on('session/disposed', (session) => { this.stopIdle(session) })
    ctx.on('agent/created', ({ agent }) => {
      this.confine(agent)
      // 되살린 수업 대화: 오래 멈춤 타이머를 사건에 남은 마지막 학생 활동부터 다시 건다.
      if (this.stateOf(agent.session) !== null) this.armIdle(agent.session)
      return undefined
    })
    ctx.sessionController.registerPromptAdmission(({ session }) => {
      const lock = this.stateOf(session)?.composerLock ?? null
      return lock === null ? undefined : { reason: `literacy/${lock}`, message: COMPOSER_LOCK_MESSAGES[lock] }
    })
    // 입장 정책을 거치지 않고 학생 말을 넣는 길(`/plan <글>`의 steer 등)도 잠긴 동안에는 모델에 닿지 않게, 학생 말이 든 단계를
    // 거절한다. 그 턴은 모델 요청 없이 `blocked`로 끝나고 꺼낸 말은 기록되지 않는다. 의도한 거절이라 `next()`를 부르지 않는다.
    ctx.on('agent/pre-step', (payload, next) =>
      this.stateOf(payload.agent.session)?.composerLock != null && payload.messages.some(message => message.source.kind === 'user')
        ? Promise.resolve({ kind: 'reject' as const })
        : next())
    ctx.effect(() => () => {
      for (const timer of this.idleTimers.values()) clearTimeout(timer)
      this.idleTimers.clear()
    })
    await this.restorePresets()
    // 런타임만 다시 올라온 경우(에이전트는 살아 있음)에도 도구 가림과 타이머를 다시 건다.
    for (const agent of ctx.agents.list()) {
      this.confine(agent)
      if (this.stateOf(agent.session) !== null) this.armIdle(agent.session)
    }
  }

  /**
   * 알림 감지기를 더한다. 같은 id는 바꾼다.
   * @param detector - 감지기.
   * @returns 감지기를 빼는 함수(부른 플러그인이 내려가면 저절로 빠진다).
   */
  registerDetector(detector: AlertDetector): () => Promise<void> {
    return this.ctx.effect(() => {
      this.detectors.set(detector.id, detector)
      return () => { if (this.detectors.get(detector.id) === detector) this.detectors.delete(detector.id) }
    })
  }

  /**
   * 보류·거부된 학생 말("고치기", 전송 차단 등)에서 위험 신호(`risk`)만 보존해 기록·중계한다.
   * 원문 이름이 알림 근거(`detail`)에 남지 않도록 `safeExcerptText`가 주어지면 그 본문에서 발췌를 뽑는다.
   * @param session - 학생 세션.
   * @param text - 위험 신호를 검사할 원래 학생 글.
   * @param safeExcerptText - 가명처리된 안전 본문. 생략하면 `detail`은 빈 문자열로 남긴다.
   * @returns 기록한 위험 신호 수.
   */
  inspectWithheld(session: Session, text: string, safeExcerptText?: string): number {
    const state = this.stateOf(session)
    if (state === null || text.trim() === '') return 0
    let raised = 0
    for (const detector of this.detectors.values()) {
      try {
        const riskSignals = detector.detect({ text, state }).filter(signal => signal.kind === 'risk')
        if (riskSignals.length === 0) continue
        const safeDetails = safeExcerptText === undefined
          ? []
          : detector.detect({ text: safeExcerptText, state })
            .filter(signal => signal.kind === 'risk')
            .map(signal => signal.detail)
        for (let index = 0; index < riskSignals.length; index++) {
          this.onSignal(session, detector.id, {
            kind: 'risk',
            detail: safeDetails[index] ?? '',
          })
          raised++
        }
      } catch (error: unknown) {
        this.ctx.logger('literacy').warn(`withheld alert detection failed: ${String(error)}`)
      }
    }
    return raised
  }

  /**
   * 세션의 수업 상태.
   * @param session - 세션.
   * @returns 수업 대화가 아니면 `null`.
   */
  stateOf(session: Session): LessonSessionState | null {
    return this.projection.stateOf(session)
  }

  /**
   * 수업 진행 runtime context 글(`lesson-scope` 행이 쓴다).
   * @param agent - 조립하는 에이전트. 진단 조립처럼 에이전트가 없으면 빈 글.
   * @returns 모델에 주는 글.
   */
  contextText(agent: Agent | undefined): string {
    return agent === undefined ? '' : renderLessonContext(this.stateOf(agent.session))
  }

  /**
   * 수업 프리셋으로 조립한 에이전트의 도구를 가린다. 에이전트 범위에 `ctx.tools.restrict({ allow })`를 걸어, 프리셋이
   * 등록한 도구 중 켠 수업 도구(`scope.yml`에서 켠 것과 선생님이 잠깐 켠 것)와 계획 모드 도구(`LESSON_PLAN_TOOL_NAMES`)의 이름만 남긴다. 프리셋 밖 전역 도구(MCP 서버,
   * 개발 도구 등)와 `LESSON_TOOL_NAMES`에 없는 프리셋 도구는 늘 가려진다. 실행기도 같은 보기로 도구를 찾으므로 가린 도구를
   * 불러도 `UNKNOWN_TOOL`이다. 가림은 에이전트와 함께 사라진다.
   * @param agent - 막 만든(또는 되살린) 에이전트.
   */
  private confine(agent: Agent): void {
    const preset = this.ctx.agentPresets.presetForSession(agent.session)
    const bound = this.stateOf(agent.session) !== null
    if (preset?.startsWith(LESSON_PRESET_PREFIX) !== true && !bound) return
    const global = new Set(this.ctx.tools.definitions())
    const names = new Map<string, LessonToolId>()
    const fixed: string[] = []
    for (const definition of this.ctx.tools.definitions(scopeOf(agent.ctx))) {
      if (global.has(definition)) continue
      const tool = lessonToolOf(definition.name)
      if (tool !== undefined) names.set(definition.name, tool)
      else if (LESSON_PLAN_TOOL_NAMES.includes(definition.name)) fixed.push(definition.name)
    }
    const enabled = preset == null ? [] : (this.presetTools.get(preset) ?? [])
    const confinement: ToolConfinement = { names, enabled, fixed, lift: () => {} }
    this.confined.set(agent, confinement)
    this.restrictTools(agent, confinement)
  }

  /**
   * 켠 수업 도구로 가림을 다시 건다. 새 가림을 먼저 걸고 옛 가림을 풀어, 그 사이에도 도구가 넓게 보이지 않는다. 바뀐 도구 목록은
   * 다음 모델 요청의 `request/header`에 남는다. 이미 시작한 단계에서 끈 도구는 그 자리에서 불릴 수 없다.
   * @param agent - 수업 에이전트.
   * @param confinement - 그 에이전트의 가림.
   */
  private restrictTools(agent: Agent, confinement: ToolConfinement): void {
    const grants = this.stateOf(agent.session)?.classControl.toolGrants ?? []
    const on = new Set<string>([...confinement.enabled, ...grants])
    const allow = [...[...confinement.names].filter(([, tool]) => on.has(tool)).map(([name]) => name), ...confinement.fixed]
    const previous = confinement.lift
    confinement.lift = agent.ctx.tools.restrict({ allow })
    previous()
  }

  /**
   * 수업 대화를 연다: 사본 → 수업 프리셋 → 수업 폴더 · 작업 공간 → 새 세션 → `literacy/lesson-bound` →
   * 프리셋 · 모델 · 샌드박스 상한 잠금. 잠금은 첫 턴 전에 끝난다. 그 뒤 사본에 대화를 묶어 적고 묶인 대화가 없는 사본을
   * 지우며(`copies.ts`), 시험 대화면 같은 수업의 이전 시험 대화를 보관함으로 옮긴다. 이 둘의 실패는 대화 열기를 막지 않는다.
   * @param request - 수업 · 방식 · 버전 · digest.
   * @returns 연 세션.
   * @throws `RemoteError` `literacy/value-invalid`(제목), `literacy/lesson-not-found` · `lesson-id-invalid`(수업 폴더),
   *   `lesson-digest-mismatch` · `lesson-invalid` · `model-not-allowed` · `session-unavailable`.
   */
  @Remote
  async startLessonSession(request: StartLessonSessionRequest): Promise<LessonSessionOpened> {
    const { lessonId, mode } = request
    const checked = testTitleOf(mode, request.title)
    if ('issues' in checked) throw new RemoteError('literacy/value-invalid', 'invalid lesson session title', { issues: checked.issues })
    const copy = mode === 'student' ? await this.studentCopy(lessonId, request.digest) : await this.testCopy(lessonId)
    const release = this.copies.hold(copy.dir)
    try {
      return await this.openOnCopy(request, copy.dir, checked.title)
    } finally {
      release()
    }
  }

  private async openOnCopy(
    request: StartLessonSessionRequest, copyDir: string, testTitle: string | undefined,
  ): Promise<LessonSessionOpened> {
    const { lessonId, mode } = request
    const digest = await digestLessonDir(copyDir)
    if (request.digest !== undefined && request.digest !== digest) {
      throw new RemoteError('literacy/lesson-digest-mismatch', `lesson copy "${lessonId}" does not match the received digest`, { lessonId, expected: request.digest, actual: digest })
    }
    const bundle = await this.readBundle(lessonId, copyDir)
    if (!this.spec.allowedModels.includes(bundle.scope.model)) {
      throw new RemoteError('literacy/model-not-allowed', `lesson model "${bundle.scope.model}" is not in the school's model list`, {
        model: bundle.scope.model, allowed: this.spec.allowedModels,
      })
    }
    const preset = buildLessonPreset({ lessonId, bundle, digest, scopePlugin: this.spec.scopePlugin, platform: this.spec.platform })
    await this.ensurePreset(preset, enabledTools(bundle))
    const cwd = mode === 'student' ? join(this.spec.studentLessonsRoot, WORK_DIR, lessonId) : join(this.spec.lessonsRoot, TEST_WORK_DIR, lessonId)
    await prepareWorkFolder(copyDir, cwd)
    const registry = this.ctx.workspaceRegistry
    const existing = await registry.resolveByPath(cwd)
    // 학생 대화의 차시 번호: 이 수업 작업 공간의 앞선 대화 수 + 1. 시험 대화는 이전 시험을 보관하므로 늘 1차시다.
    const period = mode === 'student' && existing !== undefined ? existing.sessionIds.length + 1 : 1
    const workspace = existing ?? await registry.create(cwd, bundle.manifest.name)
    const { sessionId } = await this.ctx.sessionController.create({ workspaceId: workspace.id, agentPreset: preset.id })
    const agent = await this.agentOf(sessionId)
    const binding = bindingOf({ lessonId, bundle, digest, mode, preset, provider: this.spec.modelProvider })
    agent.session.append('literacy/lesson-bound', binding)
    await this.ctx.agentPresets.lock(agent, preset.id)
    agent.model.lock(binding.locks.model)
    const ceiling: SandboxMode = binding.locks.ceiling
    this.ctx.sandboxPolicy.setCeiling(agent.session, ceiling)
    // 기본 권한이 전체 권한(danger-full-access)일 때 상한만 걸면 approval/policy가 never로 남아 프리셋이 custom으로 풀린다.
    // 상한 적용 뒤 실제 샌드박스 모드에 맞는 프리셋을 맞춰 승인 정책을 일치시키되, 상한보다 더 좁은 사용자 기본값(read-only 등)은 넓히지 않는다.
    const permissions = this.ctx.get('permissionPresets')
    const effectiveMode = this.ctx.sandboxPolicy.resolve({ session: agent.session }).mode
    if (permissions?.names.includes(effectiveMode)) {
      permissions.set(agent.session, effectiveMode)
    } else {
      agent.session.append('approval/policy', { policy: 'ask' })
    }
    // 명시 제목은 첫 말 전에 고정해야 자동 제목 생성(학생 말을 싣는 모델 요청)이 시작되지 않는다.
    this.ctx.get('sessionTitle')?.rename(agent.session, testTitle ?? lessonTitleOf(bundle.manifest, period))
    this.armIdle(agent.session)
    await this.copies.bindAndSweep(copyDir, sessionId).then(
      (removed) => { for (const dir of removed) this.ctx.logger('literacy').debug(`removed unbound lesson copy ${dir}`) },
      (error: unknown) => { this.ctx.logger('literacy').warn(`lesson copy cleanup failed: ${String(error)}`) },
    )
    if (mode === 'test') await this.archiveEarlierTests(workspace.sessionIds, sessionId)
    return { sessionId, cwd, workspaceId: workspace.id, agentPreset: preset.id, version: binding.version, digest }
  }

  /**
   * 시험 작업 공간에는 가장 최근 시험 대화 하나만 남긴다: 같은 수업의 이전 시험 대화를 보관함으로 옮긴다(지우지 않으므로 보관함에서 다시 꺼낼 수 있다).
   * 아직 일하는 대화는 레지스트리가 거절하므로 그대로 두고, 보관 실패는 새 시험 대화를 막지 않는다.
   */
  private async archiveEarlierTests(sessionIds: readonly SessionId[], keep: SessionId): Promise<void> {
    const registry = this.ctx.workspaceRegistry
    for (const id of sessionIds) {
      if (id === keep || registry.archivedSessionIds.includes(id)) continue
      try {
        await registry.archiveSession(id)
      } catch (error) {
        // WorkspaceActiveSessionError(아직 턴이 도는 시험 대화) 등: 다음 시험 때 다시 옮긴다.
        this.ctx.logger('literacy').debug(`kept test session ${id}: ${String(error)}`)
      }
    }
  }

  /**
   * 활동을 시작하거나 마친다.
   * @param request - 세션 · 활동 번호 · 동작.
   * @returns 바뀐 상태.
   * @throws `RemoteError` `literacy/activity-unknown`, `literacy/not-lesson-session`, `literacy/session-unavailable`.
   */
  @Remote
  async recordActivity(request: LessonActivityRequest): Promise<LessonSessionState> {
    const { session, state } = await this.lessonSession(request.sessionId)
    requireActivity(state, request.activity)
    this.record(session, 'literacy/activity', { activity: request.activity, action: request.action })
    return this.current(session)
  }

  /**
   * 생각 단계를 옮긴다.
   * @param request - 세션 · 단계 번호.
   * @returns 바뀐 상태.
   * @throws `RemoteError` `literacy/stage-unknown`, `literacy/not-lesson-session`, `literacy/session-unavailable`.
   */
  @Remote
  async moveStage(request: LessonStageRequest): Promise<LessonSessionState> {
    const { session, state } = await this.lessonSession(request.sessionId)
    const count = state.binding.stages.length
    if (!Number.isInteger(request.stage) || request.stage < 0 || request.stage >= count) {
      throw new RemoteError('literacy/stage-unknown', `no stage ${request.stage}`, { stage: request.stage, count })
    }
    this.record(session, 'literacy/stage', { stage: request.stage })
    return this.current(session)
  }

  /**
   * 학생 카드 값을 남긴다.
   * @param request - 세션 · 활동 번호 · 카드.
   * @returns 바뀐 상태.
   * @throws `RemoteError` `literacy/value-invalid`(꼴), `literacy/card-kind-mismatch`, `literacy/activity-unknown`.
   */
  @Remote
  async submitCard(request: LessonCardRequest): Promise<LessonSessionState> {
    const card = parseValue(lessonCardSchema, request.card)
    const { session, state } = await this.lessonSession(request.sessionId)
    const activity = requireActivity(state, request.activity)
    if (!CARD_KINDS_BY_ACTIVITY[activity.kind].includes(card.kind)) {
      throw new RemoteError('literacy/card-kind-mismatch', `activity ${activity.order} (${activity.kind}) takes no "${card.kind}" card`, {
        activity: activity.order, activityKind: activity.kind, card: card.kind,
      })
    }
    this.record(session, 'literacy/card', { activity: request.activity, card })
    this.armIdle(session)
    return this.current(session)
  }

  /**
   * 학생의 도움 요청 알림을 남긴다.
   * @param request - 세션.
   * @returns 바뀐 상태.
   * @throws `RemoteError` `literacy/help-disabled`(수업이 껐을 때).
   */
  @Remote
  async requestHelp(request: LessonSessionRequest): Promise<LessonSessionState> {
    const { sessionId } = request
    const { session, state } = await this.lessonSession(sessionId)
    if (!state.binding.scope.alerts.helpRequest) throw new RemoteError('literacy/help-disabled', 'this lesson turned help requests off', { sessionId })
    this.raise(session, { kind: 'help', activity: state.activity, detector: 'student', detail: '' })
    return this.current(session)
  }

  /**
   * 반 서비스가 받은 선생님 지시(서버 계약 `TeacherControlAction`) 하나를 학생 세션에 남긴다. 힌트는 `literacy/hint`로,
   * 나머지는 `literacy/class-control`로 남고, 다음 단계부터 모델이 본다. 멈춤 · 재개 · 도구 켜고 끄기 · 끝내기는 다시 받아도 상태가 같고,
   * 힌트 · 함께 넘어가기는 `controlId`를 주면 그 id를 사건에 남겨, 같은 id를 다시 받으면 아무것도 남기지 않는다.
   * @param sessionId - 학생 세션.
   * @param action - 지시.
   * @param controlId - 반 서비스 지시 id. 지시가 반 서비스에서 오지 않았으면 생략한다.
   * @returns 바뀐 상태.
   * @throws `RemoteError` `literacy/value-invalid`(꼴, 빈 힌트), `literacy/activity-unknown`(수업에 없는 활동 id).
   */
  async applyControl(sessionId: SessionId, action: TeacherControlAction, controlId?: string): Promise<LessonSessionState> {
    const value = parseValue(classControlActionSchema, action)
    const { agent, session, state } = await this.lessonSession(sessionId)
    if (controlId !== undefined && this.appliedControls.stateOf(session).includes(controlId)) return state
    const marked = controlId === undefined ? {} : { controlId }
    switch (value.type) {
      case 'hint': {
        const text = value.text.trim()
        if (text === '') throw new RemoteError('literacy/value-invalid', 'empty hint', { issues: ['text: empty'] })
        session.append('literacy/hint', { text, ...marked })
        break
      }
      case 'goto_activity': {
        const found = state.binding.activities.find(activity => activity.id === value.activityId)
        if (found === undefined) throw new RemoteError('literacy/activity-unknown', `no activity "${value.activityId}"`, { activity: value.activityId, count: state.binding.activities.length })
        this.record(session, 'literacy/class-control', { kind: 'goto-activity', activity: found.order, ...marked })
        break
      }
      case 'tool_on':
      case 'tool_off':
        this.record(session, 'literacy/class-control', { kind: value.type === 'tool_on' ? 'tool-on' : 'tool-off', tool: value.tool })
        this.retool(agent)
        break
      default:
        this.record(session, 'literacy/class-control', CONTROL_OF[value.type])
        if (value.type === 'clear') this.retool(agent)
    }
    return this.current(session)
  }

  /**
   * 세션의 수업 상태를 읽는다(필요하면 세션을 되살린다).
   * @param request - 세션.
   * @returns 상태.
   * @throws `RemoteError` `literacy/not-lesson-session`, `literacy/session-unavailable`.
   */
  @Remote
  async readLessonState(request: LessonSessionRequest): Promise<LessonSessionState> {
    return (await this.lessonSession(request.sessionId)).state
  }

  /**
   * 받은 수업 폴더에서 버전 고정 사본을 뜬다. 같은 버전의 사본이 이미 있으면 그 사본을 쓰되, 받은 폴더와 내용이 다르면
   * (같은 버전 번호로 다른 내용) 거부한다.
   */
  private async studentCopy(lessonId: LessonId, expectedDigest?: string): Promise<{ dir: string }> {
    const detail = await readLessonDetail(this.spec.studentLessonsRoot, lessonId)
    if (detail.bundle === null) throw lessonInvalid(lessonId, detail.diagnostics)
    const version = detail.bundle.manifest.version
    const dir = lessonCopyDir(this.spec.studentLessonsRoot, lessonId, version)
    const source = join(this.spec.studentLessonsRoot, lessonId)
    if (expectedDigest !== undefined) {
      const sourceDigest = await digestLessonDir(source)
      if (sourceDigest !== expectedDigest) {
        throw new RemoteError('literacy/lesson-digest-mismatch', `lesson copy "${lessonId}" does not match the received digest`, {
          lessonId, expected: expectedDigest, actual: sourceDigest,
        })
      }
    }
    if (!await copyFolderOnce(source, dir)) {
      const [expected, actual] = await Promise.all([digestLessonDir(source), digestLessonDir(dir)])
      if (expected !== actual) {
        throw new RemoteError('literacy/lesson-digest-mismatch', `lesson "${lessonId}" ${version} differs from its pinned copy`, { lessonId, expected, actual })
      }
    }
    return { dir }
  }

  private async testCopy(lessonId: LessonId): Promise<{ dir: string }> {
    await readLessonDetail(this.spec.lessonsRoot, lessonId)
    const draft = join(this.spec.lessonsRoot, lessonId)
    const dir = testCopyDir(this.spec.lessonsRoot, lessonId, await digestLessonDir(draft))
    await copyFolderOnce(draft, dir)
    return { dir }
  }

  private async readBundle(lessonId: string, dir: string): Promise<LessonBundle> {
    const result = parseLesson(await readLessonFiles(dir))
    if (result.bundle === undefined) throw lessonInvalid(lessonId, result.diagnostics)
    return result.bundle
  }

  /** 프리셋을 한 번만 등록하고, 이 서비스가 내려가면 뺀다. 켠 도구는 에이전트를 가릴 때 쓴다. */
  private async ensurePreset(definition: PresetDefinition, enabled: readonly LessonToolId[]): Promise<void> {
    this.presetTools.set(definition.id, enabled)
    let ready = this.presets.get(definition.id)
    if (ready === undefined) {
      ready = this.ctx.agentPresets.register(definition).then((unregister) => {
        this.ctx.effect(() => () => { void unregister() })
      })
      this.presets.set(definition.id, ready)
      ready.catch(() => { this.presets.delete(definition.id) })
    }
    await ready
  }

  /** 다시 켠 뒤 수업 세션을 되살릴 수 있게, 받은 사본 · 시험 사본의 프리셋을 다시 등록한다. 읽을 수 없는 사본은 건너뛴다. */
  private async restorePresets(): Promise<void> {
    const folders = [
      ...await listCopyFolders(join(this.spec.studentLessonsRoot, COPIES_DIR)),
      ...await listCopyFolders(join(this.spec.lessonsRoot, TEST_COPIES_DIR)),
    ]
    for (const { lessonId, dir } of folders) {
      const bundle = parseLesson(await readLessonFiles(dir)).bundle
      if (bundle === undefined) {
        this.ctx.logger('literacy').warn(`skipping unreadable lesson copy ${dir}`)
        continue
      }
      const id = brandString<LessonId>(lessonId)
      const digest = await digestLessonDir(dir)
      const { scopePlugin, platform } = this.spec
      await this.ensurePreset(buildLessonPreset({ lessonId: id, bundle, digest, scopePlugin, platform }), enabledTools(bundle))
    }
  }

  private async agentOf(sessionId: SessionId): Promise<Agent> {
    const result = await this.ctx.sessionController.resolveAgent(sessionId)
    if ('error' in result) {
      throw new RemoteError('literacy/session-unavailable', `session "${sessionId}" is unavailable`, { sessionId, reason: result.error.code })
    }
    return result.agent
  }

  private async lessonSession(sessionId: SessionId): Promise<{ agent: Agent; session: Session; state: LessonSessionState }> {
    const agent = await this.agentOf(sessionId)
    const state = this.stateOf(agent.session)
    if (state === null) throw new RemoteError('literacy/not-lesson-session', `session "${sessionId}" is not a lesson session`, { sessionId })
    return { agent, session: agent.session, state }
  }

  /** 선생님이 도구를 켜고 끈 뒤 가림을 다시 건다. 수업 프리셋으로 조립하지 않은 에이전트는 가림이 없다. */
  private retool(agent: Agent): void {
    const confinement = this.confined.get(agent)
    if (confinement !== undefined) this.restrictTools(agent, confinement)
  }

  private current(session: Session): LessonSessionState {
    return this.stateOf(session) as LessonSessionState
  }

  /** 수업 대화의 알림 셈. `literacy/lesson-bound`가 두 projection을 함께 열므로 수업 대화면 늘 있다. */
  private countersOf(session: Session): AlertCountersState {
    return this.alertCounters.stateOf(session) as AlertCountersState
  }

  /** 알림 사건을 남기고 중계한다. */
  private raise(session: Session, alert: LessonAlert): void {
    this.record(session, 'literacy/alert', alert)
  }

  /** 수업 사건을 남기고, 올릴 것이면 중계 사건을 낸다(시험 대화는 내지 않는다). */
  private record<T extends RecordedType>(session: Session, type: T, data: SessionEventMap[T]): void {
    const event = session.append<RecordedType>(type, data)
    const state = this.current(session)
    if (state.binding.excluded) return
    const relayed = relayEventOf(state, event, session.id)
    if (relayed === undefined) return
    this.ctx.emit('literacy/relay', { sessionId: session.id, lessonId: state.binding.lessonId, version: state.binding.version, event: relayed })
  }

  /**
   * 학생 말을 감지기에 돌린다. 사건 발행 중에 로그를 다시 쓰지 않게 다음 마이크로태스크에서 감지하고 알림을 남긴다.
   * 감지기 오류는 이 말의 알림만 잃고 기록(경고 로그)으로 남는다.
   */
  private observe(session: Session, event: SessionEvent): void {
    if (event.type !== 'user/message' || event.data.source.kind !== 'user') return
    const state = this.stateOf(session)
    if (state === null) return
    const text = event.data.content.filter(block => block.type === 'text').map(block => block.text).join('\n')
    this.armIdle(session)
    queueMicrotask(() => {
      try {
        for (const detector of this.detectors.values()) {
          for (const signal of detector.detect({ text, state })) this.onSignal(session, detector.id, signal)
        }
      } catch (error: unknown) {
        this.ctx.logger('literacy').warn(`alert detection failed: ${String(error)}`)
      }
    })
  }

  private onSignal(session: Session, detector: string, signal: AlertSignal): void {
    const state = this.current(session)
    const activity = state.activity
    if (signal.kind === 'risk') {
      this.raise(session, { kind: 'risk', activity, detector, detail: signal.detail })
      return
    }
    const threshold = state.binding.scope.alerts.repeatedAnswer
    if (threshold === null) return
    session.append('literacy/answer-demand', { activity, detector })
    const count = this.countersOf(session).answerDemands[answerDemandKey(activity)]
    if (count === threshold) this.raise(session, { kind: 'repeated-answer', activity, detector, detail: String(count) })
  }

  /**
   * 오래 멈춤 타이머를 다시 건다. 학생이 마지막으로 움직인 시각(`literacyAlertCounters`)부터 재므로, 학생이 말하거나 카드를
   * 남기면 처음부터 세고, 다시 켠 뒤에는 남은 시간만 기다린다. 그 멈춤에 알림을 이미 냈으면 걸지 않는다.
   */
  private armIdle(session: Session): void {
    const minutes = this.current(session).binding.scope.alerts.idleMinutes
    this.stopIdle(session)
    const counters = this.countersOf(session)
    if (minutes === null || counters.idleRaised) return
    const delay = Math.max(0, counters.lastStudentAt + minutes * 60_000 - Date.now())
    const timer = setTimeout(() => {
      this.idleTimers.delete(session)
      const state = this.current(session)
      if (state.classControl.paused) return
      this.raise(session, { kind: 'idle', activity: state.activity, detector: 'idle-timer', detail: String(minutes) })
    }, delay)
    this.idleTimers.set(session, timer)
  }

  private stopIdle(session: Session): void {
    const timer = this.idleTimers.get(session)
    if (timer === undefined) return
    clearTimeout(timer)
    this.idleTimers.delete(session)
  }
}

function lessonInvalid(lessonId: string, diagnostics: readonly LessonDiagnostic[]): RemoteError<'literacy/lesson-invalid'> {
  return new RemoteError('literacy/lesson-invalid', `lesson "${lessonId}" has errors`, { lessonId, diagnostics })
}

function requireActivity(state: LessonSessionState, activity: number): LessonBinding['activities'][number] {
  const found = Number.isInteger(activity) ? state.binding.activities[activity - 1] : undefined
  if (found === undefined) {
    throw new RemoteError('literacy/activity-unknown', `no activity ${activity}`, { activity, count: state.binding.activities.length })
  }
  return found
}

function parseValue<T>(schema: ZodType<T>, value: unknown): T {
  const result = schema.safeParse(value)
  if (!result.success) {
    throw new RemoteError('literacy/value-invalid', 'invalid lesson value', {
      issues: result.error.issues.map(issue => `${issue.path.map(String).join('.')}: ${issue.message}`),
    })
  }
  return result.data
}

/** `literacy/lesson-bound` 값을 만든다. */
function bindingOf(input: {
  lessonId: LessonId
  bundle: LessonBundle
  digest: string
  mode: LessonBinding['mode']
  preset: PresetDefinition
  provider: string
}): LessonBinding {
  const { bundle } = input
  const { manifest, scope } = bundle
  return {
    lessonId: input.lessonId,
    version: manifest.version,
    digest: input.digest,
    mode: input.mode,
    excluded: input.mode === 'test',
    name: manifest.name,
    grade: manifest.grade,
    subject: manifest.subject,
    rules: bundle.agents.rules,
    stages: bundle.stages,
    activities: bundle.activities.map(activity => ({
      order: activity.order,
      id: activity.file.slice(activity.file.lastIndexOf('/') + 1).replace(/\.md$/, ''),
      name: activity.name,
      description: activity.description,
      kind: activity.kind,
      domains: activity.domains,
      stage: bundle.stages.indexOf(activity.stage),
      card: activity.card,
      prompt: activity.prompt,
    })),
    materials: bundle.materials,
    scope,
    locks: {
      agentPreset: input.preset.id,
      model: { provider: input.provider, model: scope.model },
      ceiling: scope.permission,
      tools: enabledTools(bundle),
    },
  }
}
