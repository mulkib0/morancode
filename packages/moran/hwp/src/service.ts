/**
 * Host Cordis services and Typert Remote namespaces (`hwpKit`, `hwpPresets`) for `@morancode/hwp`.
 * Mounts bundled progressive skills, lazy standard-mode tools, `/hwp` slash command,
 * read-only `ctx.tools.guard`, and the dedicated `hwp` agent preset.
 * @module @morancode/hwp/service
 */

import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { Service, type Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-agent'
import type {} from '@deepseek-ai/dsh-agent-preset-registry'
import type {} from '@deepseek-ai/dsh-api-session-controller'
import type {} from '@deepseek-ai/dsh-api-workspace-files'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { CommandDefinitionId } from '@deepseek-ai/dsh-commands'
import type {} from '@deepseek-ai/dsh-fs'
import { dshHomePath } from '@deepseek-ai/dsh-home-paths'
import { createUserMessage } from '@deepseek-ai/dsh-llm'
import type { Session } from '@deepseek-ai/dsh-session'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { SkillCandidate, SkillDefinition } from '@deepseek-ai/dsh-skill'
import type {} from '@deepseek-ai/dsh-tools'
import { Remote, RemoteError, TypertRemoteService } from '@deepseek-ai/dsh-typert-protocol'
import { RhwpBinaryManager, type RhwpBinaryManagerOptions } from './binary.ts'
import { HwpKitError, formatErrorMessage } from './errors.ts'
import { packageRootDir } from './package-root.ts'
import { buildHwpAgentPreset } from './presets/agent-preset.ts'
import { HwpPresetStore, type HwpPresetStoreOptions } from './presets/store.ts'
import { HwpExecutionQueue, type HwpQueueLimits } from './queue.ts'
import { RhwpRunner } from './runner.ts'
import { assertNewCopyTarget, assertReadableHostPath, assertWritableHostPath, isSessionReadOnly, sha256File } from './security.ts'
import { HwpToolActivation } from './tools/activation.ts'
import { registerHwpTools } from './tools/index.ts'
import type {
  HwpBatchFillRequest,
  HwpBatchFillResult,
  HwpBatchPreviewResult,
  HwpDirectEditModel,
  HwpDirectEditRequest,
  HwpDirectEditResult,
  HwpDocumentInspectResult,
  HwpEngineDiagnostic,
  HwpEngineStatus,
  HwpExportRequest,
  HwpExportResult,
  HwpFormat,
  HwpPageSvgResult,
  HwpPolicySettings,
  HwpPolicySettingsPatch,
  HwpProtectionSource, HwpStagedCopyRequest, HwpStagedCopyResult,
  HwpPresetAnalysis,
  HwpPresetDetail,
  HwpPresetRegisterRequest,
  HwpPresetScope,
  HwpPresetSummary,
} from './types.ts'

declare module '@deepseek-ai/cordis' {
  interface Context {
    /** Shared Host HWP engine service backed by local `rhwp`. */
    hwpKit: HwpKitService
  }
}

/** Optional configuration accepted by {@link HwpKitService}. */
export interface HwpKitConfig {
  /** Override root directory for persisted settings, cache, and profile presets. */
  readonly stateRoot?: string
  /** Override binary manager options (primarily for unit tests). */
  readonly binaryOptions?: RhwpBinaryManagerOptions
  /** Override execution queue bounds. */
  readonly queueLimits?: Partial<HwpQueueLimits>
  /** Override preset storage directories (primarily for unit tests). */
  readonly presetOptions?: HwpPresetStoreOptions
}

const DEFAULT_SETTINGS: HwpPolicySettings = {
  backupOriginal: true,
  autoLayoutCheck: true,
  defaultFormat: 'hwpx',
}

const HWP_BUNDLED_SKILL_RANK = 600
const WRITE_TOOL_NAMES = new Set(['hwp_plan_edit', 'hwp_edit', 'hwp_create', 'hwp_convert'])
const PRESET_WRITE_ACTIONS = new Set(['register_from_file', 'rename', 'delete'])

interface ParsedSkillFile {
  readonly name: string
  readonly description: string
  readonly whenToUse?: string
  readonly content: string
  readonly path: string
  readonly dir: string
}

function loadBundledSkills(): ParsedSkillFile[] {
  const skillsRoot = join(packageRootDir(), 'skills')
  const names = ['hwp', 'hwp-form', 'hwp-author', 'hwp-report', 'hwp-qa']
  const list: ParsedSkillFile[] = []
  for (const name of names) {
    const skillPath = join(skillsRoot, name, 'SKILL.md')
    if (!existsSync(skillPath)) continue
    try {
      const raw = readFileSync(skillPath, 'utf8')
      const fm = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/u.exec(raw)
      const body = fm ? raw.slice(fm[0].length).trim() : raw.trim()
      let description = `${name} 한글 문서 작업 스킬`
      let whenToUse: string | undefined
      if (fm?.[1]) {
        const descMatch = /^description:\s*"?(.+?)"?\s*$/mu.exec(fm[1])
        if (descMatch?.[1]) description = descMatch[1].trim()
        const whenMatch = /^whenToUse:\s*"?(.+?)"?\s*$/mu.exec(fm[1])
        if (whenMatch?.[1]) whenToUse = whenMatch[1].trim()
      }
      list.push({
        name,
        description,
        ...(whenToUse === undefined ? {} : { whenToUse }),
        content: body,
        path: skillPath,
        dir: dirname(skillPath),
      })
    } catch {
      // Unreadable skill file is skipped without blocking service startup.
    }
  }
  return list
}

function detectFormatFromPath(filePath: string): HwpFormat {
  const lower = filePath.toLowerCase()
  if (lower.endsWith('.hwp')) return 'hwp'
  if (lower.endsWith('.hml')) return 'hml'
  return 'hwpx'
}

function toRemoteError(
  error: unknown,
  secrets: readonly (string | undefined)[] = [],
): RemoteError<'hwp/failed'> {
  if (error instanceof RemoteError) return error as RemoteError<'hwp/failed'>
  if (error instanceof HwpKitError) {
    return new RemoteError('hwp/failed', formatErrorMessage(error, secrets), {
      code: error.code,
    }, { cause: error })
  }
  return new RemoteError('hwp/failed', formatErrorMessage(error, secrets), { code: 'command-failed' }, { cause: error })
}

function sessionOf(ctx: Context, sessionId: string | undefined): Session | undefined {
  if (!sessionId) return undefined
  const sessions = ctx.get('sessions')
  if (sessions === undefined) return undefined
  return sessions.get(sessionId as SessionId)
}

function sessionCwdOf(ctx: Context, sessionId: string | undefined): string | undefined {
  const session = sessionOf(ctx, sessionId)
  if (session?.header.cwd) return session.header.cwd
  return undefined
}

/** Registers the dedicated `hwp` agent preset when `agentPresets` is present. */
class HwpAgentPresetMount {
  static inject = ['agentPresets']

  constructor(private readonly ctx: Context) {}

  async* [Service.init](): AsyncGenerator<() => Promise<void>, void, unknown> {
    yield await this.ctx.agentPresets.register(buildHwpAgentPreset())
  }
}

/**
 * Remote namespace `hwpPresets` exposing 3-tier template listing, inspection,
 * automatic file/upload analysis, registration, renaming, and deletion.
 */
export class HwpPresetsRemote extends TypertRemoteService {
  /**
   * @param ctx - Host plugin context.
   * @param kit - owning {@link HwpKitService}.
   */
  constructor(ctx: Context, private readonly kit: HwpKitService) {
    super(ctx, 'hwpPresets')
  }

  /**
   * List resolved presets using `workspace > profile > builtin` precedence.
   * @param sessionId - optional Session id supplying the active workspace root.
   * @param scope - optional scope filter.
   * @returns sorted preset summary list.
   */
  @Remote
  list(sessionId?: string, scope?: HwpPresetScope): readonly HwpPresetSummary[] {
    const ws = sessionCwdOf(this.ctx, sessionId)
    return this.kit.presets.list(ws, scope)
  }

  /**
   * Retrieve one preset detail by id or name.
   * @param idOrName - preset slug id or display name.
   * @param sessionId - optional Session id supplying the active workspace root.
   * @returns full preset detail.
   */
  @Remote
  get(idOrName: string, sessionId?: string): HwpPresetDetail {
    const ws = sessionCwdOf(this.ctx, sessionId)
    const detail = this.kit.presets.get(idOrName, ws)
    if (detail === undefined) {
      throw new RemoteError('hwp/failed', `서식 "${idOrName}"을(를) 찾지 못했습니다.`, { code: 'invalid-document' })
    }
    return detail
  }

  /**
   * Analyze an existing `.hwp`/`.hwpx` file in the workspace and stage it for registration.
   * @param sessionId - owning Session id.
   * @param path - workspace-relative or absolute path.
   * @param signal - cancellation signal.
   * @returns extracted schema facts and staging token.
   */
  @Remote
  async analyzeFile(sessionId: string, path: string, signal: AbortSignal): Promise<HwpPresetAnalysis> {
    try {
      const cwd = sessionCwdOf(this.ctx, sessionId) ?? process.cwd()
      const target = await assertReadableHostPath(this.ctx, path, { cwd, signal })
      return await this.kit.presets.analyzeFile(this.kit.runner, target.hostPath, undefined, signal)
    } catch (error) {
      throw toRemoteError(error)
    }
  }

  /**
   * Analyze uploaded `.hwp`/`.hwpx` bytes from the browser UI and stage them for registration.
   * @param fileName - uploaded filename.
   * @param base64Data - base64-encoded file contents (<= 50 MiB).
   * @param signal - cancellation signal.
   * @returns extracted schema facts and staging token.
   */
  @Remote
  async analyzeUpload(fileName: string, base64Data: string, signal: AbortSignal): Promise<HwpPresetAnalysis> {
    try {
      const bytes = Buffer.from(base64Data, 'base64')
      if (bytes.byteLength > 50 * 1024 * 1024) {
        throw new HwpKitError('input-too-large', '입력 파일이 50 MiB 한도를 초과했습니다.')
      }
      return await this.kit.presets.analyzeUpload(this.kit.runner, fileName, new Uint8Array(bytes), signal)
    } catch (error) {
      throw toRemoteError(error)
    }
  }

  /**
   * Persist a previously analyzed staged template into `profile` or `workspace` scope.
   * @param request - staging token, display name, scope, and optional metadata.
   * @param signal - cancellation signal.
   * @returns saved preset summary.
   */
  @Remote
  async registerPreset(request: HwpPresetRegisterRequest, signal: AbortSignal): Promise<HwpPresetSummary> {
    try {
      const session = sessionOf(this.ctx, request.sessionId)
      if (request.scope === 'workspace' && isSessionReadOnly(this.ctx, session)) {
        throw new HwpKitError('permission-denied', '읽기 전용 세션에서는 작업 폴더 서식을 저장할 수 없습니다.')
      }
      const ws = request.scope === 'workspace' ? sessionCwdOf(this.ctx, request.sessionId) : undefined
      return await this.kit.presets.registerStaged(this.kit.runner, {
        stagingToken: request.stagingToken,
        name: request.name,
        scope: request.scope,
        ...(ws === undefined ? {} : { workspaceRoot: ws }),
        ...(request.category === undefined ? {} : { category: request.category }),
        ...(request.description === undefined ? {} : { description: request.description }),
        signal,
      })
    } catch (error) {
      throw toRemoteError(error)
    }
  }

  /**
   * Rename a user preset in `profile` or `workspace` scope.
   * @param id - preset id.
   * @param scope - storage tier (`builtin` is rejected).
   * @param name - new display name.
   * @param sessionId - optional Session id for workspace presets.
   * @returns updated preset summary.
   */
  @Remote
  renamePreset(id: string, scope: HwpPresetScope, name: string, sessionId?: string): HwpPresetSummary {
    try {
      const session = sessionOf(this.ctx, sessionId)
      if (scope === 'workspace' && isSessionReadOnly(this.ctx, session)) {
        throw new HwpKitError('permission-denied', '읽기 전용 세션에서는 작업 폴더 서식을 수정할 수 없습니다.')
      }
      return this.kit.presets.rename(id, scope, name, sessionCwdOf(this.ctx, sessionId))
    } catch (error) {
      throw toRemoteError(error)
    }
  }

  /**
   * Delete a user preset from `profile` or `workspace` scope.
   * @param id - preset id.
   * @param scope - storage tier (`builtin` is rejected).
   * @param sessionId - optional Session id for workspace presets.
   */
  @Remote
  deletePreset(id: string, scope: HwpPresetScope, sessionId?: string): void {
    try {
      const session = sessionOf(this.ctx, sessionId)
      if (scope === 'workspace' && isSessionReadOnly(this.ctx, session)) {
        throw new HwpKitError('permission-denied', '읽기 전용 세션에서는 작업 폴더 서식을 삭제할 수 없습니다.')
      }
      this.kit.presets.delete(id, scope, sessionCwdOf(this.ctx, sessionId))
    } catch (error) {
      throw toRemoteError(error)
    }
  }
}

/**
 * Main Cordis Host service owning the `rhwp` binary manager, bounded execution queue,
 * preset store, progressive skills, `/hwp` slash command, read-only guard, and `hwpKit` Remote.
 */
export class HwpKitService extends TypertRemoteService {
  static inject = ['tools', 'skills', 'fs']

  /** Generation token replaced whenever settings or engine configuration changes. */
  generation: string = randomUUID()
  /** Binary discovery, probing, diagnostics, and verified install manager. */
  readonly binary: RhwpBinaryManager
  /** Bounded execution queue and 64 MiB LRU SVG cache. */
  readonly queue: HwpExecutionQueue
  /** Three-tier document template store. */
  readonly presets: HwpPresetStore
  /** High-level `rhwp` operations wrapper. */
  runner: RhwpRunner
  /** Lazy standard-mode activation state shared across tools and `/hwp`. */
  readonly activation: HwpToolActivation = new HwpToolActivation()

  private readonly settingsPath: string
  private settings: HwpPolicySettings
  private readonly presetsRemote: HwpPresetsRemote

  /**
   * @param ctx - Host plugin context.
   * @param config - optional test/deployment overrides.
   */
  constructor(ctx: Context, config: HwpKitConfig = {}) {
    super(ctx, 'hwpKit')
    const stateRoot = config.stateRoot ?? dshHomePath('hwp')
    this.settingsPath = join(stateRoot, 'settings.json')
    this.settings = this.loadSettings()
    this.binary = new RhwpBinaryManager(
      () => this.settings,
      {
        cacheRoot: config.binaryOptions?.cacheRoot ?? dshHomePath('rhwp'),
        ...config.binaryOptions,
      },
    )
    this.queue = new HwpExecutionQueue(config.queueLimits)
    this.presets = new HwpPresetStore({
      profileRoot: config.presetOptions?.profileRoot ?? join(stateRoot, 'presets'),
      ...config.presetOptions,
    })
    this.runner = new RhwpRunner(this.binary, this.queue, this.generation)
    this.presetsRemote = new HwpPresetsRemote(ctx, this)
    void this.presetsRemote
  }

  private loadSettings(): HwpPolicySettings {
    try {
      if (!existsSync(this.settingsPath)) return { ...DEFAULT_SETTINGS }
      const raw = JSON.parse(readFileSync(this.settingsPath, 'utf8')) as Partial<HwpPolicySettings>
      return {
        backupOriginal: typeof raw.backupOriginal === 'boolean' ? raw.backupOriginal : DEFAULT_SETTINGS.backupOriginal,
        autoLayoutCheck: typeof raw.autoLayoutCheck === 'boolean' ? raw.autoLayoutCheck : DEFAULT_SETTINGS.autoLayoutCheck,
        defaultFormat: raw.defaultFormat === 'hwp' ? 'hwp' : 'hwpx',
        ...(typeof raw.binaryPath === 'string' && raw.binaryPath.trim() !== '' ? { binaryPath: raw.binaryPath.trim() } : {}),
      }
    } catch {
      // Unreadable or corrupted settings file falls back cleanly to safe defaults.
      return { ...DEFAULT_SETTINGS }
    }
  }

  private saveSettings(next: HwpPolicySettings): void {
    mkdirSync(dirname(this.settingsPath), { recursive: true })
    writeFileSync(this.settingsPath, `${JSON.stringify(next, null, 2)}\n`, 'utf8')
    this.settings = next
    this.generation = randomUUID()
    this.queue.clearCache()
    this.binary.clearProbeCache()
    this.runner = new RhwpRunner(this.binary, this.queue, this.generation)
  }

  /**
   * Read the active plugin policy settings snapshot.
   * @returns current {@link HwpPolicySettings}.
   */
  getSettings(): HwpPolicySettings {
    return this.settings
  }

  protected [Service.init](): Promise<void> {
    // 1. Register bundled progressive skills (`hwp`, `hwp-form`, `hwp-author`, `hwp-report`, `hwp-qa`).
    const bundledSkills = loadBundledSkills()
    if (bundledSkills.length > 0) {
      const candidates: SkillCandidate[] = bundledSkills.map(skill => ({
        name: skill.name,
        description: skill.description,
        ...(skill.whenToUse === undefined ? {} : { whenToUse: skill.whenToUse }),
        invocation: { modelInvocable: true, userInvocable: skill.name === 'hwp' },
        source: 'bundled',
        provider: 'moran-hwp',
        resourceBase: { kind: 'directory', path: skill.dir },
        rank: HWP_BUNDLED_SKILL_RANK,
        locator: skill.path,
        path: skill.path,
      }))
      const byLocator = new Map<string, SkillDefinition>(
        bundledSkills.map((skill, idx) => [skill.path, { ...(candidates[idx] as SkillCandidate), content: skill.content }]),
      )
      this.ctx.effect(() => this.ctx.skills.registerProvider(() => ({
        name: 'moran-hwp',
        list: () => Promise.resolve(candidates),
        get: requested => Promise.resolve(typeof requested.locator === 'string' ? byLocator.get(requested.locator) : undefined),
      })), 'hwp: skill provider')
    }

    // 2. Register lazy standard-mode HWP tools + listeners.
    this.activation.attachListeners(this.ctx)
    registerHwpTools(this.ctx, this.activation)

    // 3. Enforce read-only policy before executing any mutating HWP tool.
    this.ctx.effect(() => this.ctx.tools.guard((exec) => {
      if (!isSessionReadOnly(this.ctx, exec.agent?.session)) return undefined
      if (WRITE_TOOL_NAMES.has(exec.name)) {
        return `읽기 전용 권한 모드에서는 "${exec.name}" 도구를 실행할 수 없습니다. 조회·검사(hwp_inspect, hwp_render, hwp_verify)만 사용할 수 있습니다.`
      }
      if (exec.name === 'hwp_preset' && typeof exec.arguments === 'object' && exec.arguments !== null) {
        const action = (exec.arguments as { action?: unknown }).action
        if (typeof action === 'string' && PRESET_WRITE_ACTIONS.has(action)) {
          return `읽기 전용 권한 모드에서는 서식 변경(${action})을 실행할 수 없습니다.`
        }
      }
      return undefined
    }), 'hwp: read-only sandbox guard')

    // 4. Register `/hwp` slash command (immediate activation + check / preset add / preset drafting shortcuts).
    this.ctx.inject(['commands'], (cmdCtx) => {
      cmdCtx.commands.register({
        definitionId: brandString<CommandDefinitionId>('@morancode/hwp'),
        name: 'hwp',
        description: '한글 문서 도구 8개를 활성화하거나 서식 작성·문서 진단·서식 등록을 시작합니다.',
        input: { hint: '[check <파일> | preset add <파일> | <서식명> [주제]]' },
        handler: ({ agent, rawInput }) => {
          this.activation.activate(agent)
          const trimmed = rawInput.trim()
          if (trimmed === '') {
            return {
              kind: 'success',
              text: '한글 문서 도구 8개가 활성화되었습니다. 다음 요청부터 .hwp/.hwpx/.hml 읽기·편집·변환·검증을 사용할 수 있습니다.',
            }
          }
          const checkMatch = /^check\s+(.+)$/iu.exec(trimmed)
          let prompt: string
          let summary: string
          if (checkMatch?.[1]) {
            const file = checkMatch[1].trim()
            prompt = `hwp-qa 스킬을 참고해 "${file}" 문서를 읽기 전용으로 품질·레이아웃·보안(은닉 텍스트·프롬프트 주입) 진단하고 결과를 요약해 주세요. 원본은 수정하지 마세요.`
            summary = `"${file}" 문서의 읽기 전용 품질·보안 진단을 시작합니다.`
          } else {
            const presetAddMatch = /^preset\s+add\s+(.+)$/iu.exec(trimmed)
            if (presetAddMatch?.[1]) {
              const file = presetAddMatch[1].trim()
              prompt = `hwp-author 스킬을 참고해 "${file}" 파일을 분석하고 hwp_preset(action: "register_from_file")로 재사용 서식으로 등록할지 확인하거나 등록해 주세요.`
              summary = `"${file}" 파일의 서식 분석·등록을 시작합니다.`
            } else {
              const cwd = agent.session.header.cwd
              const allPresets = this.presets.list(cwd)
              const matchedPreset = allPresets
                .filter(p => trimmed.startsWith(p.name) || trimmed.startsWith(p.id))
                .sort((a, b) => b.name.length - a.name.length)[0]
              if (matchedPreset !== undefined) {
                const topic = trimmed.startsWith(matchedPreset.name)
                  ? trimmed.slice(matchedPreset.name.length).trim()
                  : trimmed.slice(matchedPreset.id.length).trim()
                prompt = `hwp-author 및 hwp-form 스킬을 참고해 "${matchedPreset.name}" 서식(id: ${matchedPreset.id}, scope: ${matchedPreset.scope})으로 ${topic ? `"${topic}" ` : ''}한글 문서를 작성하고 hwp_verify로 검증한 뒤 present로 전달해 주세요.`
                summary = `"${matchedPreset.name}" 서식으로 한글 문서 작성을 시작합니다.`
              } else {
                prompt = `hwp 스킬을 참고해 다음 한글 문서 요청을 처리해 주세요: ${trimmed}`
                summary = '한글 문서 도구 8개를 활성화하고 요청을 전달했습니다.'
              }
            }
          }
          agent.followup(createUserMessage({
            content: [{ type: 'text', text: prompt }],
            source: { kind: 'user' },
          }))
          return { kind: 'success', text: summary }
        },
      })
    })

    // 5. Register dedicated `hwp` agent preset when the preset registry is mounted.
    this.ctx.plugin(HwpAgentPresetMount)

    // 6. Clean up queue, cache, and staged preset files on disposal.
    this.ctx.effect(() => () => {
      this.queue.dispose()
      this.presets.dispose()
    }, 'hwp: dispose resources')

    return Promise.resolve()
  }

  /**
   * Return the current renderer generation token.
   * @returns opaque generation string.
   */
  @Remote('generation')
  getGeneration(): string {
    return this.generation
  }

  /**
   * Probe local `rhwp` status, capabilities, installation state, and persisted policy settings.
   * @returns full {@link HwpEngineStatus} snapshot.
   */
  @Remote
  async getEngineStatus(): Promise<HwpEngineStatus> {
    return await this.binary.getStatus()
  }

  /**
   * Run a live temporary round-trip diagnostic (`scaffold` → `info` → `export-svg` → optional `export-png`).
   * @returns {@link HwpEngineDiagnostic} result.
   */
  @Remote
  async diagnoseEngine(): Promise<HwpEngineDiagnostic> {
    return await this.binary.diagnose()
  }

  /**
   * Download `rhwp` v0.9.3 from GitHub Releases and verify SHA-256 into the managed cache.
   * @param signal - cancellation signal.
   * @returns updated {@link HwpEngineStatus}.
   */
  @Remote
  async installEngine(signal: AbortSignal): Promise<HwpEngineStatus> {
    const status = await this.binary.installEngine(signal)
    this.generation = randomUUID()
    this.queue.clearCache()
    this.runner = new RhwpRunner(this.binary, this.queue, this.generation)
    return status
  }

  /**
   * Update and persist plugin policy settings (`binaryPath`, `backupOriginal`, `autoLayoutCheck`, `defaultFormat`).
   * @param patch - partial settings update.
   * @returns refreshed {@link HwpEngineStatus}.
   */
  @Remote
  async updateSettings(patch: HwpPolicySettingsPatch): Promise<HwpEngineStatus> {
    const nextPath = patch.binaryPath === undefined
      ? this.settings.binaryPath
      : patch.binaryPath.trim() === ''
        ? undefined
        : patch.binaryPath.trim()
    const next: HwpPolicySettings = {
      backupOriginal: patch.backupOriginal ?? this.settings.backupOriginal,
      autoLayoutCheck: patch.autoLayoutCheck ?? this.settings.autoLayoutCheck,
      defaultFormat: patch.defaultFormat ?? this.settings.defaultFormat,
      ...(nextPath === undefined ? {} : { binaryPath: nextPath }),
    }
    this.saveSettings(next)
    return await this.binary.getStatus()
  }

  /**
   * Inspect a workspace document for the right-sidebar preview header and security/anomaly banners.
   * @param sessionId - owning Session id.
   * @param path - workspace-relative or absolute path.
   * @param signal - cancellation signal.
   * @param password - optional in-memory password (never logged or persisted).
   * @returns document inspection metadata.
   */
  @Remote
  async inspectDocument(
    sessionId: string,
    path: string,
    password: string | undefined,
    signal: AbortSignal,
  ): Promise<HwpDocumentInspectResult> {
    try {
      const cwd = sessionCwdOf(this.ctx, sessionId) ?? process.cwd()
      const session = sessionOf(this.ctx, sessionId)
      const target = await assertReadableHostPath(this.ctx, path, { cwd, signal })
      const readOnly = isSessionReadOnly(this.ctx, session)
      const info = await this.runner.inspect(target.hostPath, 'info', { password, signal })
      const [fieldsEnv, tablesEnv, chartsEnv, textEnv, security] = await Promise.all([
        this.runner.inspect(target.hostPath, 'fields', { password, signal }).catch(() => ({ fieldCount: 0 })),
        this.runner.inspect(target.hostPath, 'tables', { password, signal }).catch(() => ({ tableCount: 0 })),
        this.runner.inspect(target.hostPath, 'charts', { password, signal }).catch(() => ({ count: 0 })),
        this.runner.inspect(target.hostPath, 'text', { password, signal }).catch(() => ({ pages: [] })),
        this.runner.scanSecurity(target.hostPath, { password, signal }),
      ])
      const anomalies = this.settings.autoLayoutCheck
        ? await this.runner.checkLayoutAnomalies(target.hostPath, { password, signal })
        : []
      const pagesArr = Array.isArray(textEnv.pages) ? textEnv.pages : []
      const allText = pagesArr
        .map((p: unknown): string => {
          if (typeof p === 'object' && p !== null && 'text' in p && typeof p.text === 'string') {
            return p.text
          }
          return ''
        })
        .join('\n')
      const checkboxCount = (allText.match(/□/gu) ?? []).length
      const fonts = Array.isArray(info.fonts)
        ? [...new Set(info.fonts.filter((f): f is string => typeof f === 'string' && f.trim() !== ''))]
        : []
      const title = typeof info.title === 'string' && info.title.trim() !== '' ? info.title.trim() : undefined

      return {
        absolutePath: target.hostPath,
        format: detectFormatFromPath(target.hostPath),
        sha256: target.sha256,
        version: target.info.version,
        sizeBytes: target.info.size ?? 0,
        pageCount: typeof info.pageCount === 'number' && info.pageCount > 0 ? info.pageCount : 1,
        paraCount: typeof info.paraCount === 'number' ? info.paraCount : 0,
        ...(title === undefined ? {} : { title }),
        fonts,
        fieldCount: typeof fieldsEnv.fieldCount === 'number' ? fieldsEnv.fieldCount : 0,
        tableCount: typeof tablesEnv.tableCount === 'number' ? tablesEnv.tableCount : 0,
        chartCount: typeof chartsEnv.count === 'number' ? chartsEnv.count : 0,
        checkboxCount,
        readOnly,
        passwordProtected: false,
        anomalies,
        security,
        generation: this.generation,
      }
    } catch (error) {
      throw toRemoteError(error, [password])
    }
  }

  /**
   * Render one page as cached SVG markup for lazy right-sidebar viewing.
   * @param sessionId - owning Session id.
   * @param path - workspace-relative or absolute path.
   * @param pageIndex - zero-based page index.
   * @param signal - cancellation signal.
   * @param password - optional in-memory password.
   * @returns SVG markup and matching source version/hash.
   */
  @Remote
  async renderPageSvg(
    sessionId: string,
    path: string,
    pageIndex: number,
    password: string | undefined,
    signal: AbortSignal,
  ): Promise<HwpPageSvgResult> {
    try {
      const cwd = sessionCwdOf(this.ctx, sessionId) ?? process.cwd()
      const target = await assertReadableHostPath(this.ctx, path, { cwd, signal })
      const res = await this.runner.renderPageSvg(target.hostPath, pageIndex, { password, signal })
      return {
        pageIndex,
        pageCount: res.pageCount,
        svg: res.svg,
        sha256: res.sha256,
        version: target.info.version,
      }
    } catch (error) {
      throw toRemoteError(error, [password])
    }
  }

  /**
   * Authorize and extract the complete document for Host privacy inspection.
   * @param sessionId - owning session.
   * @param path - document path.
   * @param options - transient password and cancellation.
   * @returns Host-only source snapshot.
   */
  async extractProtectionSourceForHost(
    sessionId: string, path: string, options: { readonly password?: string; readonly signal: AbortSignal },
  ): Promise<HwpProtectionSource> {
    const cwd = sessionCwdOf(this.ctx, sessionId) ?? process.cwd()
    const target = await assertReadableHostPath(this.ctx, path, { cwd, signal: options.signal })
    const source = await this.runner.extractProtectionSource(target.hostPath, {
      ...options, version: target.info.version, readOnly: isSessionReadOnly(this.ctx, sessionOf(this.ctx, sessionId)),
    })
    if (source.sourceSha256 !== target.sha256) throw new HwpKitError('source-changed', '원본이 변경되었습니다.')
    return source
  }

  /**
   * Authorize a new document and require Host verification before publication.
   * @param request - reviewed source and Host-generated plan.
   * @param verifyStagedCopy - residual inspection callback.
   * @param signal - cancellation.
   * @returns new file metadata.
   */
  async createProtectedCopyForHost(
    request: HwpStagedCopyRequest, verifyStagedCopy: (staged: HwpProtectionSource) => Promise<void>, signal: AbortSignal,
  ): Promise<HwpStagedCopyResult> {
    const cwd = sessionCwdOf(this.ctx, request.sessionId) ?? process.cwd()
    const target = await assertReadableHostPath(this.ctx, request.sourcePath, { cwd, signal })
    const session = sessionOf(this.ctx, request.sessionId)
    const policy = this.ctx.get('sandboxPolicy')?.resolve(session ? { session } : {})
    const workspaceRoot = policy?.workspaceRoot ?? cwd
    const output = assertWritableHostPath(this.ctx, session, cwd, request.outputPath)
    assertNewCopyTarget(target.hostPath, resolve(workspaceRoot, request.outputPath), request.expectedSourceSha256)
    return this.runner.stagePlanEdit(target.hostPath, output, {
      expectedSourceSha256: request.expectedSourceSha256, steps: request.steps,
      ...(request.buildNextSteps === undefined ? {} : { buildNextSteps: request.buildNextSteps }),
      verifyStagedCopy, workspaceRoot, additionalRoots: policy?.additionalWritableRoots ?? [],
      password: request.password, signal,
    })
  }

  /**
   * Extract direct-edit controls (fields, table cells, checkboxes, paragraphs) for the sidebar editor.
   * @param sessionId - owning Session id.
   * @param path - workspace-relative or absolute path.
   * @param signal - cancellation signal.
   * @param password - optional in-memory password.
   * @returns direct-edit view model.
   */
  @Remote
  async getDirectEditModel(
    sessionId: string,
    path: string,
    password: string | undefined,
    signal: AbortSignal,
  ): Promise<HwpDirectEditModel> {
    try {
      const cwd = sessionCwdOf(this.ctx, sessionId) ?? process.cwd()
      const session = sessionOf(this.ctx, sessionId)
      const target = await assertReadableHostPath(this.ctx, path, { cwd, signal })
      return await this.runner.getDirectEditModel(target.hostPath, {
        version: target.info.version,
        readOnly: isSessionReadOnly(this.ctx, session),
        password,
        signal,
      })
    } catch (error) {
      throw toRemoteError(error, [password])
    }
  }

  /**
   * Commit edits from the direct-edit sidebar viewer via atomic CAS validation and backup.
   * @param request - fields, cells, text replacements, checkbox ticks, and expected SHA-256.
   * @param signal - cancellation signal.
   * @returns commit outcome and refreshed anomaly list.
   */
  @Remote
  async applyDirectEdit(request: HwpDirectEditRequest, signal: AbortSignal): Promise<HwpDirectEditResult> {
    try {
      const cwd = sessionCwdOf(this.ctx, request.sessionId) ?? process.cwd()
      const session = sessionOf(this.ctx, request.sessionId)
      const writable = assertWritableHostPath(this.ctx, session, cwd, request.path)
      return await this.runner.applyDirectEdit(writable, {
        expectedSha256: request.expectedSha256,
        fieldValues: request.fieldValues,
        cellUpdates: request.cellUpdates,
        textReplacements: request.textReplacements,
        checkBoxes: request.checkBoxes,
        backupOriginal: this.settings.backupOriginal,
        autoLayoutCheck: this.settings.autoLayoutCheck,
        password: request.password,
        signal,
      })
    } catch (error) {
      throw toRemoteError(error, [request.password])
    }
  }

  /**
   * Export or convert a document from the preview toolbar into the session workspace.
   * @param request - export operation, indices, destination path, and optional password.
   * @param signal - cancellation signal.
   * @returns written file path, byte size, and format label.
   */
  @Remote
  async exportDocument(request: HwpExportRequest, signal: AbortSignal): Promise<HwpExportResult> {
    try {
      const cwd = sessionCwdOf(this.ctx, request.sessionId) ?? process.cwd()
      const session = sessionOf(this.ctx, request.sessionId)
      const inputTarget = await assertReadableHostPath(this.ctx, request.path, { cwd, signal })
      const outputPath = assertWritableHostPath(this.ctx, session, cwd, request.outputPath)
      const csvTarget = request.csvPath !== undefined
        ? await assertReadableHostPath(this.ctx, request.csvPath, { cwd, signal })
        : undefined
      const res = await this.runner.convertDocument(inputTarget.hostPath, outputPath, request.operation, {
        tableIndex: request.tableIndex,
        chartIndex: request.chartIndex,
        csvPath: csvTarget?.hostPath,
        structure: request.structure,
        fromPage: request.fromPage,
        toPage: request.toPage,
        backupOriginal: this.settings.backupOriginal,
        password: request.password,
        signal,
      })
      return {
        outputPath: res.outputPath,
        bytes: res.bytes,
        format: res.format,
      }
    } catch (error) {
      throw toRemoteError(error, [request.password])
    }
  }

  /**
   * Parse and preview headers and sample rows from an uploaded CSV/JSONL/Excel file.
   * @param fileName - uploaded filename.
   * @param base64Data - base64-encoded file bytes.
   * @param sheetName - optional Excel worksheet name.
   * @returns parsed preview metadata.
   */
  @Remote
  previewBatchData(fileName: string, base64Data: string, sheetName?: string): HwpBatchPreviewResult {
    try {
      const bytes = Buffer.from(base64Data, 'base64')
      return this.runner.previewBatchData(fileName, new Uint8Array(bytes), sheetName)
    } catch (error) {
      throw toRemoteError(error)
    }
  }

  /**
   * Run CSV/JSONL/Excel batch mail-merge into a workspace output directory.
   * @param request - form path or preset id, data payload or path, output directory, and column mapping.
   * @param signal - cancellation signal.
   * @returns aggregate and per-row batch results.
   */
  @Remote
  async runBatchFill(request: HwpBatchFillRequest, signal: AbortSignal): Promise<HwpBatchFillResult> {
    try {
      const cwd = sessionCwdOf(this.ctx, request.sessionId) ?? process.cwd()
      const session = sessionOf(this.ctx, request.sessionId)
      const outputDir = assertWritableHostPath(this.ctx, session, cwd, request.outputDir)
      let formHostPath: string
      if (request.usePreset === true) {
        const preset = this.presets.get(request.formPath, cwd)
        if (preset === undefined) throw new HwpKitError('invalid-document', `서식 "${request.formPath}"을(를) 찾지 못했습니다.`)
        formHostPath = preset.templatePath
      } else {
        const form = await assertReadableHostPath(this.ctx, request.formPath, { cwd, signal })
        formHostPath = form.hostPath
      }
      const source = request.dataBase64 !== undefined
        ? { fileName: request.dataFileName, bytes: new Uint8Array(Buffer.from(request.dataBase64, 'base64')) }
        : request.dataPath !== undefined
          ? { filePath: (await assertReadableHostPath(this.ctx, request.dataPath, { cwd, signal })).hostPath }
          : undefined
      if (source === undefined) {
        throw new HwpKitError('plan-invalid', '일괄 생성 데이터 파일이 필요합니다.')
      }
      return await this.runner.runBatchFill(formHostPath, source, outputDir, {
        sheet: request.sheet,
        columnMap: request.columnMap,
        nameField: request.nameField,
        dryRun: request.dryRun === true,
        password: request.password,
        signal,
      })
    } catch (error) {
      throw toRemoteError(error, [request.password])
    }
  }

  /**
   * Read the SHA-256 fingerprint of a readable file (helper for tests and internal checks).
   * @param filePath - absolute host path.
   * @returns hex SHA-256 string.
   */
  fingerprint(filePath: string): string {
    return sha256File(filePath)
  }
}
