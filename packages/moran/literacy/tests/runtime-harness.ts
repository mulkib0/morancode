/**
 * 수업 대화 런타임 시험 조립. 에이전트 루프 · 세션 · projection · 시스템 프롬프트 · 도구 · 프리셋 목록 · 샌드박스 정책은
 * 실물을 올리고, 모델은 대본 어댑터(제공자 `moran`), 세션 컨트롤러 · 작업 공간 목록은 `ApiSessionAgentController`가
 * 하는 일(프리셋으로 조립한 에이전트 만들기 · 되찾기)과 세션 컨트롤러의 프롬프트 입장 정책(실물 `PromptAdmission`)만 하는
 * 얇은 대역이다. 웹 · 명령 실행 서비스는 수업 프리셋의 웹 · 명령 도구 행이 올라오도록 빈 대역으로 둔다(시험은 그 도구를
 * 실행하지 않는다). `moran-literacy`는 cordis.yml 행으로 Loader가 올린다.
 */

import { cp, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { Context } from '@deepseek-ai/cordis'
import Group from '@deepseek-ai/cordis-plugin-group'
import Include from '@deepseek-ai/cordis-plugin-include'
import Loader from '@deepseek-ai/cordis-plugin-loader'
import AgentLoop from '@deepseek-ai/dsh-agent-loop'
import { mountAgentLoopTestDependencies } from '@deepseek-ai/dsh-agent-loop-testkit'
import AgentPresets from '@deepseek-ai/dsh-agent-preset-registry'
import type { Agent } from '@deepseek-ai/dsh-agent'
import { createUserMessage } from '@deepseek-ai/dsh-llm'
import PermissionPresetService from '@deepseek-ai/dsh-permission-presets'
import type { SandboxMode } from '@deepseek-ai/dsh-sandbox'
import SandboxPolicy from '@deepseek-ai/dsh-sandbox-policy'
import SessionTitle from '@deepseek-ai/dsh-session-title'
import * as FirstPromptTitle from '@deepseek-ai/dsh-session-title-first-prompt-llm'
import { SessionId, type SessionEvent } from '@deepseek-ai/dsh-session'
import LocalSubprocessRuntime from '@deepseek-ai/dsh-subprocess-local'
import TokenMeter from '@deepseek-ai/dsh-token-meter'
import { defineTool } from '@deepseek-ai/dsh-tools'
import { MockAdapter } from '../../../core/agent-loop/tests/mock-adapter.ts'
import { PromptAdmission } from '../../../api/session-controller/src/prompt-admission.ts'
import type { LessonRuntime } from '../src/runtime/runtime.ts'
import { FIXTURE_ROOT, L1_ID, L2_ID, useCompositionBudget } from './support.ts'

// 이 하네스를 쓰는 시험 파일은 모두 Loader 조립을 올린다.
useCompositionBudget()

/** 시험 조립 하나. */
export interface RuntimeHarness {
  readonly ctx: Context
  readonly runtime: LessonRuntime
  readonly adapter: MockAdapter
  /** 임시 폴더(학생 루트 `student`, 선생님 루트 `teacher`). */
  readonly root: string
  readonly studentRoot: string
  readonly teacherRoot: string
  /** 만든 작업 공간 경로. */
  readonly workspaces: string[]
  /** 작업 공간 목록 대역의 보관함. `busy`에 넣은 세션은 일하는 중이라며 보관을 거절한다. */
  readonly archive: { readonly archived: string[]; readonly busy: Set<string> }
  /** 세션 컨트롤러 대역의 `session.prompt`: 등록된 입장 정책을 거친 뒤에만 학생 말을 받은편지함에 넣는다. */
  prompt(sessionId: string, text: string): Promise<{ accepted: true }>
  /** 세션 컨트롤러 대역이 만든 에이전트를 내린다(세션이 닫힌다). */
  disposeAgent(sessionId: string): Promise<void>
  /** 끝낼 때 부른다. */
  dispose(): Promise<void>
}

/** 조립 선택. */
export interface HarnessOptions {
  /** 모델 대본(제공자 `moran`). */
  readonly script?: ConstructorParameters<typeof MockAdapter>[0]
  /** `config.runtime`에 더할 칸. */
  readonly runtime?: Readonly<Record<string, unknown>>
  /** 학생 루트에 미리 받아 둘 수업. */
  readonly installed?: readonly string[]
  /** 세션 제목 서비스와 앱 기본 제목 생성 제공자(첫 말 LLM, `packages/bundle/base/cordis.patch.yml`의 설정)를 올릴지. */
  readonly title?: boolean
  /** 권한 프리셋 서비스(`danger-full-access` 기본값)를 함께 올릴지. 특정 기본 프리셋 이름을 직접 넘길 수도 있다. */
  readonly permissionPresets?: boolean | SandboxMode
  /** Loader를 올리기 전에 할 일(예: 사본 미리 두기). */
  readonly before?: (paths: { studentRoot: string; teacherRoot: string }) => Promise<void>
}

// 전역 도구: 수업 대화에서는 가려져야 한다.
const PROBE_TOOL = defineTool({
  name: 'global_probe',
  description: 'A global tool outside every preset.',
  parameters: {},
  output: { schema: { type: 'string' }, render: (_args, value) => [{ type: 'text', text: value }] },
  execute: () => Promise.resolve('probed'),
})

/**
 * 조립을 올린다.
 * @param options - 대본 · 설정 · 받아 둘 수업.
 * @returns 조립.
 */
export async function bootRuntime(options: HarnessOptions = {}): Promise<RuntimeHarness> {
  const root = realpathSync(await mkdtemp(join(tmpdir(), 'literacy-runtime-')))
  const studentRoot = join(root, 'student')
  const teacherRoot = join(root, 'teacher')
  await cp(FIXTURE_ROOT, teacherRoot, { recursive: true })
  for (const id of options.installed ?? [L1_ID]) await cp(join(FIXTURE_ROOT, id), join(studentRoot, id), { recursive: true })
  await options.before?.({ studentRoot, teacherRoot })
  await writeFile(join(root, 'package.json'), JSON.stringify({ type: 'module' }))

  const ctx = new Context()
  ctx.baseUrl = pathToFileURL(root).href + '/'
  await ctx.plugin(Loader)
  ctx.loader.builtins.include = Include
  ctx.loader.builtins.group = Group
  ctx.loader.internal = undefined
  await mountAgentLoopTestDependencies(ctx, { workingDirectory: true })
  await ctx.plugin(TokenMeter)
  await ctx.plugin(LocalSubprocessRuntime)
  await ctx.plugin(SandboxPolicy, { mode: 'danger-full-access', workspaceRoot: root, additionalWritableRoots: [] })
  await ctx.plugin(AgentLoop, { agents: [] })
  await ctx.plugin(AgentPresets, { default: 'standard' })
  ctx.provide('web', { searchReady: () => true, fetchReady: () => true } as never)
  const presetOption = options.permissionPresets
  const mountPermissions = presetOption !== undefined && presetOption !== false
  ctx.provide('shell', (mountPermissions ? { sandboxMode: 'danger-full-access' } : {}) as never)
  ctx.provide('shellEnv', {} as never)
  if (mountPermissions) {
    ctx.provide('approval', { config: { policy: 'never' } } as never)
    await ctx.plugin(PermissionPresetService, {
      presets: {
        'read-only': { sandbox: 'read-only', approval: 'ask' },
        'workspace-write': { sandbox: 'workspace-write', approval: 'ask' },
        'danger-full-access': { sandbox: 'danger-full-access', approval: 'never' },
      },
      ...(typeof presetOption === 'string' ? { defaultPreset: presetOption } : {}),
    })
  }
  const adapter = new MockAdapter(options.script ?? [])
  ctx.llm.registerAdapter(['moran'], adapter)
  if (options.title === true) {
    await ctx.plugin(SessionTitle, { fallbackMaxWords: 5, fallbackMaxBytes: 40, maxTitleBytes: 80 })
    await ctx.plugin(FirstPromptTitle, {
      targetWords: 5, targetCjkCharacters: 10, maxInputBytes: 4096, maxOutputTokens: 4096, timeoutMs: 60_000,
    })
  }
  ctx.tools.register(PROBE_TOOL)
  const workspaces: string[] = []
  const archive = { archived: [] as string[], busy: new Set<string>() }
  const handles = new Map<string, { dispose(): Promise<void> }>()
  const prompt = provideDesktopDoubles(ctx, workspaces, archive, handles)

  const plugin = pathToFileURL(resolve(import.meta.dirname, '../src/index.ts')).href
  const scopePlugin = pathToFileURL(resolve(import.meta.dirname, '../src/runtime/lesson-scope.ts')).href
  const configPath = join(root, 'cordis.yml')
  const runtime = { scopePlugin, ...options.runtime }
  await writeFile(configPath, [
    '- id: moran-literacy',
    `  name: '${plugin}'`,
    '  config:',
    `    moranHome: '${root}'`,
    `    lessonsRoot: '${teacherRoot}'`,
    `    studentLessonsRoot: '${studentRoot}'`,
    '    roleOverride: student',
    `    runtime: ${JSON.stringify(runtime)}`,
  ].join('\n') + '\n')
  await ctx.loader.create({ name: 'cordis:include', config: { path: pathToFileURL(configPath).href } })
  await ctx.loader.await()
  for (const entry of ctx.loader.entries()) await entry.fiber?.await()
  const lessonRuntime = await new Promise<LessonRuntime>((done, fail) => {
    const timer = setTimeout(() => { fail(new Error('lesson runtime did not load')) }, 10_000)
    ctx.inject(['lessonRuntime'], (child) => {
      clearTimeout(timer)
      done(child.lessonRuntime)
    })
  })
  return {
    ctx, runtime: lessonRuntime, adapter, root, studentRoot, teacherRoot, workspaces, archive, prompt,
    async disposeAgent(sessionId) { await handles.get(sessionId)?.dispose() },
    async dispose() {
      await ctx.fiber.dispose()
      await rm(root, { recursive: true, force: true })
    },
  }
}

/**
 * `ApiSessionAgentController.createAgent` · `resolveAgent`와 같은 일만 하는 대역과 작업 공간 목록 대역.
 * @returns `SessionCommandController.prompt`처럼 입장 정책을 거친 뒤에만 받은편지함에 넣는 프롬프트 함수.
 */
function provideDesktopDoubles(
  ctx: Context, workspaces: string[], archive: RuntimeHarness['archive'], handles: Map<string, { dispose(): Promise<void> }>,
): (sessionId: string, text: string) => Promise<{ accepted: true }> {
  let next = 0
  const byPath = new Map<string, { id: string; path: string; sessionIds: string[] }>()
  ctx.provide('workspaceRegistry', {
    archivedSessionIds: archive.archived,
    archiveSession: (sessionId: string) => {
      if (archive.busy.has(sessionId)) return Promise.reject(new Error(`session ${sessionId} is active`))
      archive.archived.push(sessionId)
      return Promise.resolve()
    },
    resolveByPath: (path: string) => Promise.resolve(byPath.get(path)),
    create: (path: string) => {
      const workspace = { id: `workspace-${byPath.size + 1}`, path, sessionIds: [] as string[] }
      byPath.set(path, workspace)
      workspaces.push(path)
      return Promise.resolve(workspace)
    },
  } as never)
  const admission = new PromptAdmission()
  ctx.provide('sessionController', {
    registerPromptAdmission: (policy: Parameters<PromptAdmission['add']>[0]) => ctx.effect(() => admission.add(policy)),
    create: async (request: { workspaceId: string; agentPreset: string }) => {
      const workspace = [...byPath.values()].find(item => item.id === request.workspaceId)
      const sessionId = SessionId(`lesson-${++next}`)
      const handle = await ctx.agents.create({
        sessionId,
        agentOptions: { provider: 'moran', model: 'basic' },
        meta: { cwd: workspace?.path ?? '/', agentPreset: request.agentPreset },
        setup: async (agentCtx: Context) => { await ctx.agentPresets.mount(agentCtx, request.agentPreset) },
      })
      handles.set(handle.agent.id, handle)
      workspace?.sessionIds.push(handle.agent.id)
      return { sessionId: handle.agent.id, agentPreset: request.agentPreset }
    },
    resolveAgent: (sessionId: string) => {
      const agent = ctx.agents.get(SessionId(sessionId))
      return Promise.resolve(agent === undefined ? { error: { code: 'session/not-found' } } : { agent })
    },
  } as never)
  return async (sessionId, text) => {
    await Promise.resolve()
    const agent = ctx.agents.get(SessionId(sessionId))
    if (agent === undefined) throw new Error(`no session ${sessionId}`)
    const source = { kind: 'user' as const }
    admission.check({ session: agent.session, source })
    agent.followup(createUserMessage({ content: [{ type: 'text', text }], source }))
    return { accepted: true }
  }
}

/**
 * 학생 말 하나를 보내고 에이전트가 쉴 때까지 기다린다. 입력창이 잠긴 수업 대화면 바로 실패한다(잠긴 동안 학생 말은 모델에
 * 닿지 않으므로 그런 시험은 헛돈다).
 * @param ctx - 조립.
 * @param agent - 에이전트.
 * @param text - 학생 말.
 * @returns 끝나면.
 */
export async function say(ctx: Context, agent: Agent, text: string): Promise<void> {
  const lock = ctx.get('lessonRuntime')?.stateOf(agent.session)?.composerLock ?? null
  if (lock !== null) throw new Error(`the lesson composer is locked (${lock}): call predictFirst() or resume the class first`)
  const idle = new Promise<void>((done) => {
    const dispose = ctx.on('agent/status', ({ agent: subject, status }) => {
      if (subject === agent && status === 'idle') {
        dispose()
        done()
      }
    })
  })
  agent.followup(createUserMessage({ content: [{ type: 'text', text }], source: { kind: 'user' } }))
  await idle
}

/**
 * 예측 먼저 잠금을 푼다: 활동 1을 시작하고 예측 카드를 낸다. 잠긴 동안 학생 말은 모델에 닿지 않으므로(입장 정책 · 단계 거절),
 * 학생 말을 보내는 시험은 이것부터 부른다.
 * @param runtime - 런타임.
 * @param sessionId - 수업 세션.
 * @param text - 예측 글.
 * @returns 끝나면.
 */
export async function predictFirst(runtime: LessonRuntime, sessionId: SessionId, text = '둘 다 신호를 넘긴다'): Promise<void> {
  await runtime.recordActivity({ sessionId, activity: 1, action: 'start' })
  await runtime.submitCard({ sessionId, activity: 1, card: { kind: 'prediction', text } })
}

/**
 * 세션 사건에서 종류 하나를 고른다.
 * @param agent - 에이전트.
 * @param type - 사건 종류.
 * @returns 그 종류의 사건, 순서대로.
 */
export function eventsOf<T extends SessionEvent['type']>(agent: Agent, type: T): Extract<SessionEvent, { type: T }>[] {
  return agent.session.snapshotEvents().filter((event): event is Extract<SessionEvent, { type: T }> => event.type === type)
}

export { L1_ID, L2_ID }
