/**
 * Three-tier HWP document preset store (`workspace > profile > builtin`).
 * Handles built-in asset loading, staging analysis for uploads/files, HWP→HWPX normalization,
 * duplicate checks within a scope, renaming, and safe deletion of user presets.
 * @module @morancode/hwp/presets/store
 */

import { randomUUID } from 'node:crypto'
import {
  copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { extname, join } from 'node:path'
import { dshHomePath } from '@deepseek-ai/dsh-home-paths'
import { HwpKitError } from '../errors.ts'
import { packageRootDir } from '../package-root.ts'
import type { RhwpRunner } from '../runner.ts'
import type {
  HwpPresetAnalysis,
  HwpPresetDetail,
  HwpPresetFieldSpec,
  HwpPresetScope,
  HwpPresetSummary,
} from '../types.ts'
import { analyzeDocumentForPreset, slugifyPresetId } from './analyzer.ts'

interface RawPresetJson {
  readonly id: string
  readonly name: string
  readonly category?: string
  readonly description?: string
  readonly scope?: HwpPresetScope
  readonly kind?: 'hwpx' | 'scaffold'
  readonly pageCount?: number
  readonly tableCount?: number
  readonly checkboxCount?: number
  readonly fonts?: readonly string[]
  readonly fields?: readonly HwpPresetFieldSpec[]
  readonly templateFile?: string
  readonly scaffoldFile?: string
  readonly thumbnailFile?: string
  readonly createdAt?: string
}

interface StoredPresetRecord {
  readonly dir: string
  readonly scope: HwpPresetScope
  readonly meta: RawPresetJson
  readonly templatePath: string
  readonly thumbnailSvg?: string
  readonly scaffoldJson?: string
}

interface StagedAnalysis {
  readonly token: string
  readonly tempDir: string
  readonly sourcePath: string
  readonly sourceName: string
  readonly analysis: Omit<HwpPresetAnalysis, 'stagingToken'>
  readonly createdAt: number
}

const SCOPE_ORDER: Readonly<Record<HwpPresetScope, number>> = {
  builtin: 0,
  profile: 1,
  workspace: 2,
}

const STAGING_TTL_MS = 15 * 60 * 1000

/** Optional root overrides for {@link HwpPresetStore}. */
export interface HwpPresetStoreOptions {
  /** Override built-in presets directory (defaults to package `assets/presets`). */
  readonly builtinRoot?: string
  /** Override profile presets directory (defaults to `$DSH_HOME/hwp/presets`). */
  readonly profileRoot?: string
}

function readPresetDir(rootDir: string, scope: HwpPresetScope): StoredPresetRecord[] {
  if (!existsSync(rootDir)) return []
  const records: StoredPresetRecord[] = []
  for (const entry of readdirSync(rootDir, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue
    const dir = join(rootDir, entry.name)
    const metaPath = join(dir, 'preset.json')
    if (!existsSync(metaPath)) continue
    try {
      const meta = JSON.parse(readFileSync(metaPath, 'utf8')) as RawPresetJson
      if (typeof meta.id !== 'string' || typeof meta.name !== 'string') continue
      const templatePath = join(dir, meta.templateFile ?? 'template.hwpx')
      if (!existsSync(templatePath)) continue
      const thumbPath = meta.thumbnailFile !== undefined ? join(dir, meta.thumbnailFile) : join(dir, 'thumb.svg')
      const thumbnailSvg = existsSync(thumbPath) ? readFileSync(thumbPath, 'utf8') : undefined
      const scaffoldPath = meta.scaffoldFile !== undefined ? join(dir, meta.scaffoldFile) : undefined
      const scaffoldJson = scaffoldPath !== undefined && existsSync(scaffoldPath)
        ? readFileSync(scaffoldPath, 'utf8')
        : undefined
      records.push({
        dir,
        scope,
        meta,
        templatePath,
        ...(thumbnailSvg === undefined ? {} : { thumbnailSvg }),
        ...(scaffoldJson === undefined ? {} : { scaffoldJson }),
      })
    } catch {
      // Malformed user preset entry is skipped without crashing the gallery.
    }
  }
  return records
}

function workspacePresetsDir(workspaceRoot: string): string {
  return join(workspaceRoot, '.moran', 'hwp-presets')
}

/**
 * Manages built-in, profile, and workspace HWP document presets with tier precedence.
 */
export class HwpPresetStore {
  private readonly builtinRoot: string
  private readonly profileRoot: string
  private readonly staged = new Map<string, StagedAnalysis>()

  /**
   * @param options - optional overrides for built-in and profile storage directories.
   */
  constructor(options: HwpPresetStoreOptions = {}) {
    this.builtinRoot = options.builtinRoot ?? join(packageRootDir(), 'assets', 'presets')
    this.profileRoot = options.profileRoot ?? dshHomePath('hwp', 'presets')
  }

  private collectAll(workspaceRoot?: string): StoredPresetRecord[] {
    const builtin = readPresetDir(this.builtinRoot, 'builtin')
    const profile = readPresetDir(this.profileRoot, 'profile')
    const workspace = workspaceRoot ? readPresetDir(workspacePresetsDir(workspaceRoot), 'workspace') : []
    return [...builtin, ...profile, ...workspace]
  }

  /**
   * List resolved presets applying `workspace > profile > builtin` precedence for id/name collisions.
   * @param workspaceRoot - optional active workspace directory.
   * @param scopeFilter - optional scope filter.
   * @returns sorted preset summaries with shadowed tier info.
   */
  list(workspaceRoot?: string, scopeFilter?: HwpPresetScope): readonly HwpPresetSummary[] {
    const all = this.collectAll(workspaceRoot)
    const winners = new Map<string, { record: StoredPresetRecord; shadowed: Set<HwpPresetScope> }>()

    for (const record of all) {
      const key = record.meta.name.trim()
      const existing = winners.get(key)
      if (existing === undefined) {
        winners.set(key, { record, shadowed: new Set() })
        continue
      }
      if (SCOPE_ORDER[record.scope] >= SCOPE_ORDER[existing.record.scope]) {
        existing.shadowed.add(existing.record.scope)
        winners.set(key, { record, shadowed: existing.shadowed })
      } else {
        existing.shadowed.add(record.scope)
      }
    }

    const result: HwpPresetSummary[] = []
    for (const { record, shadowed } of winners.values()) {
      if (scopeFilter !== undefined && record.scope !== scopeFilter) continue
      result.push(this.toSummary(record, [...shadowed]))
    }
    return result.sort((a, b) => SCOPE_ORDER[b.scope] - SCOPE_ORDER[a.scope] || a.name.localeCompare(b.name, 'ko'))
  }

  /**
   * Resolve a preset by id or display name, honoring `workspace > profile > builtin` precedence.
   * @param idOrName - preset slug id or display name.
   * @param workspaceRoot - optional active workspace directory.
   * @returns full preset detail or `undefined` if not found.
   */
  get(idOrName: string, workspaceRoot?: string): HwpPresetDetail | undefined {
    const query = idOrName.trim()
    const matches = this.collectAll(workspaceRoot)
      .filter(record => record.meta.id === query || record.meta.name === query)
      .sort((a, b) => SCOPE_ORDER[b.scope] - SCOPE_ORDER[a.scope])
    const winner = matches[0]
    if (winner === undefined) return undefined
    const shadowed = [...new Set(matches.slice(1).map(m => m.scope))]
    return {
      ...this.toSummary(winner, shadowed),
      templatePath: winner.templatePath,
      ...(winner.scaffoldJson === undefined ? {} : { scaffoldJson: winner.scaffoldJson }),
    }
  }

  private toSummary(record: StoredPresetRecord, shadowedScopes: readonly HwpPresetScope[]): HwpPresetSummary {
    return {
      id: record.meta.id,
      name: record.meta.name,
      category: record.meta.category ?? '사용자',
      description: record.meta.description ?? '',
      scope: record.scope,
      shadowedScopes,
      kind: record.meta.kind ?? 'hwpx',
      pageCount: record.meta.pageCount ?? 1,
      tableCount: record.meta.tableCount ?? 0,
      checkboxCount: record.meta.checkboxCount ?? 0,
      fields: record.meta.fields ?? [],
      fonts: record.meta.fonts ?? [],
      ...(record.thumbnailSvg === undefined ? {} : { thumbnailSvg: record.thumbnailSvg }),
      createdAt: record.meta.createdAt ?? '2026-12-29T00:00:00.000Z',
    }
  }

  private pruneExpiredStaging(): void {
    const now = Date.now()
    for (const [token, entry] of this.staged.entries()) {
      if (now - entry.createdAt > STAGING_TTL_MS) {
        rmSync(entry.tempDir, { recursive: true, force: true })
        this.staged.delete(token)
      }
    }
  }

  /**
   * Analyze a readable host file (`.hwp` or `.hwpx`) and stage a temporary copy for registration.
   * @param runner - active {@link RhwpRunner}.
   * @param filePath - canonical readable source path.
   * @param originalName - optional original display filename.
   * @param signal - optional cancellation signal.
   * @returns extracted schema facts plus a staging token for {@link registerStaged}.
   */
  async analyzeFile(
    runner: RhwpRunner,
    filePath: string,
    originalName?: string,
    signal?: AbortSignal,
  ): Promise<HwpPresetAnalysis> {
    this.pruneExpiredStaging()
    const ext = extname(originalName ?? filePath).toLowerCase()
    if (ext !== '.hwp' && ext !== '.hwpx') {
      throw new HwpKitError('unsupported-format', '서식 등록은 .hwp 또는 .hwpx 파일만 지원합니다.')
    }
    const tempDir = mkdtempSync(join(tmpdir(), 'morancode-hwp-stage-'))
    const stagedSource = join(tempDir, `source${ext}`)
    copyFileSync(filePath, stagedSource)
    try {
      const analysis = await analyzeDocumentForPreset(runner, stagedSource, originalName ?? filePath, signal)
      const token = randomUUID()
      this.staged.set(token, {
        token,
        tempDir,
        sourcePath: stagedSource,
        sourceName: analysis.sourceName,
        analysis,
        createdAt: Date.now(),
      })
      return { ...analysis, stagingToken: token }
    } catch (error) {
      rmSync(tempDir, { recursive: true, force: true })
      throw error
    }
  }

  /**
   * Analyze raw uploaded file bytes (from the Plugins or document toolbar UI) and stage them for registration.
   * @param runner - active {@link RhwpRunner}.
   * @param fileName - uploaded filename.
   * @param bytes - uploaded bytes (<= 50 MiB).
   * @param signal - optional cancellation signal.
   * @returns analysis summary and staging token.
   */
  async analyzeUpload(
    runner: RhwpRunner,
    fileName: string,
    bytes: Uint8Array,
    signal?: AbortSignal,
  ): Promise<HwpPresetAnalysis> {
    const ext = extname(fileName).toLowerCase()
    if (ext !== '.hwp' && ext !== '.hwpx') {
      throw new HwpKitError('unsupported-format', '서식 등록은 .hwp 또는 .hwpx 파일만 지원합니다.')
    }
    const tempDir = mkdtempSync(join(tmpdir(), 'morancode-hwp-upload-'))
    const tempFile = join(tempDir, `upload${ext}`)
    try {
      writeFileSync(tempFile, bytes)
      return await this.analyzeFile(runner, tempFile, fileName, signal)
    } finally {
      rmSync(tempDir, { recursive: true, force: true })
    }
  }

  /**
   * Finalize saving a staged analysis into the `profile` or `workspace` preset store.
   * Converts `.hwp` sources into normalized `template.hwpx` via `rhwp export-hwpx`.
   * @param runner - active {@link RhwpRunner}.
   * @param params - staging token, display name, target scope, optional category/description/workspaceRoot.
   * @returns saved preset summary.
   */
  async registerStaged(
    runner: RhwpRunner,
    params: {
      readonly stagingToken: string
      readonly name: string
      readonly scope: 'profile' | 'workspace'
      readonly workspaceRoot?: string | undefined
      readonly category?: string | undefined
      readonly description?: string | undefined
      readonly signal?: AbortSignal | undefined
    },
  ): Promise<HwpPresetSummary> {
    this.pruneExpiredStaging()
    const staged = this.staged.get(params.stagingToken)
    if (staged === undefined) {
      throw new HwpKitError('invalid-document', '임시 분석 정보가 만료되었습니다. 파일을 다시 선택하세요.')
    }
    const name = params.name.trim()
    if (!name) throw new HwpKitError('plan-invalid', '서식 이름을 입력해 주세요.')
    if (params.scope === 'workspace' && !params.workspaceRoot) {
      throw new HwpKitError('outside-workspace', '작업 폴더 범위에 저장하려면 활성 작업 폴더가 필요합니다.')
    }
    const targetRoot = params.scope === 'workspace' && params.workspaceRoot !== undefined
      ? workspacePresetsDir(params.workspaceRoot)
      : this.profileRoot
    const existingInScope = readPresetDir(targetRoot, params.scope)
    if (existingInScope.some(rec => rec.meta.name.trim() === name)) {
      throw new HwpKitError('plan-invalid', `이 저장 범위(${params.scope === 'profile' ? '프로필' : '작업 폴더'})에 같은 이름의 서식이 이미 있습니다.`)
    }

    let id = slugifyPresetId(name)
    const takenIds = new Set(existingInScope.map(rec => rec.meta.id))
    let suffix = 2
    while (takenIds.has(id)) {
      id = `${slugifyPresetId(name)}-${String(suffix)}`
      suffix += 1
    }

    const presetDir = join(targetRoot, id)
    mkdirSync(presetDir, { recursive: true })
    const templatePath = join(presetDir, 'template.hwpx')
    try {
      if (extname(staged.sourcePath).toLowerCase() === '.hwp') {
        await runner.convertDocument(staged.sourcePath, templatePath, 'export_hwpx', {
          backupOriginal: false,
          signal: params.signal,
        })
      } else {
        copyFileSync(staged.sourcePath, templatePath)
      }
      if (staged.analysis.thumbnailSvg !== undefined) {
        writeFileSync(join(presetDir, 'thumb.svg'), staged.analysis.thumbnailSvg, 'utf8')
      }
      const meta: RawPresetJson = {
        id,
        name,
        category: params.category?.trim() || '사용자',
        description: params.description?.trim() || `${staged.sourceName}에서 등록한 사용자 서식입니다.`,
        scope: params.scope,
        kind: 'hwpx',
        pageCount: staged.analysis.pageCount,
        tableCount: staged.analysis.tableCount,
        checkboxCount: staged.analysis.checkboxCount,
        fonts: staged.analysis.fonts,
        fields: staged.analysis.fields,
        templateFile: 'template.hwpx',
        ...(staged.analysis.thumbnailSvg === undefined ? {} : { thumbnailFile: 'thumb.svg' }),
        createdAt: new Date().toISOString(),
      }
      writeFileSync(join(presetDir, 'preset.json'), `${JSON.stringify(meta, null, 2)}\n`, 'utf8')
      this.staged.delete(params.stagingToken)
      rmSync(staged.tempDir, { recursive: true, force: true })
      const saved = this.get(id, params.workspaceRoot)
      if (saved === undefined) throw new HwpKitError('command-failed', '저장한 서식을 다시 읽지 못했습니다.')
      return saved
    } catch (error) {
      rmSync(presetDir, { recursive: true, force: true })
      throw error
    }
  }

  /**
   * Register a file directly from disk in a single step (used by the `hwp_preset` model tool).
   * @param runner - active {@link RhwpRunner}.
   * @param filePath - canonical readable path (`.hwp` or `.hwpx`).
   * @param params - display name, scope, optional category/description/workspaceRoot.
   * @returns saved preset summary.
   */
  async registerFromFile(
    runner: RhwpRunner,
    filePath: string,
    params: {
      readonly name: string
      readonly scope: 'profile' | 'workspace'
      readonly workspaceRoot?: string | undefined
      readonly category?: string | undefined
      readonly description?: string | undefined
      readonly signal?: AbortSignal | undefined
    },
  ): Promise<HwpPresetSummary> {
    const analysis = await this.analyzeFile(runner, filePath, undefined, params.signal)
    return this.registerStaged(runner, {
      stagingToken: analysis.stagingToken,
      name: params.name || analysis.suggestedName,
      scope: params.scope,
      ...(params.workspaceRoot === undefined ? {} : { workspaceRoot: params.workspaceRoot }),
      ...(params.category === undefined ? {} : { category: params.category }),
      ...(params.description === undefined ? {} : { description: params.description }),
      ...(params.signal === undefined ? {} : { signal: params.signal }),
    })
  }

  /**
   * Rename a user-created preset (refuses built-in presets and duplicate names inside the same scope).
   * @param id - preset id.
   * @param scope - target tier (`profile` or `workspace`).
   * @param nextName - new display name.
   * @param workspaceRoot - active workspace root (required when `scope === 'workspace'`).
   * @returns updated preset summary.
   */
  rename(
    id: string,
    scope: HwpPresetScope,
    nextName: string,
    workspaceRoot?: string,
  ): HwpPresetSummary {
    if (scope === 'builtin') {
      throw new HwpKitError('permission-denied', '내장 서식은 읽기 전용이므로 이름을 바꿀 수 없습니다.')
    }
    const name = nextName.trim()
    if (!name) throw new HwpKitError('plan-invalid', '서식 이름을 입력해 주세요.')
    const rootDir = scope === 'workspace' && workspaceRoot !== undefined
      ? workspacePresetsDir(workspaceRoot)
      : this.profileRoot
    const records = readPresetDir(rootDir, scope)
    const target = records.find(rec => rec.meta.id === id)
    if (target === undefined) {
      throw new HwpKitError('invalid-document', `서식 "${id}"을(를) 찾지 못했습니다.`)
    }
    if (records.some(rec => rec.meta.id !== id && rec.meta.name.trim() === name)) {
      throw new HwpKitError('plan-invalid', '이 저장 범위에 같은 이름의 서식이 이미 있습니다.')
    }
    const nextMeta: RawPresetJson = { ...target.meta, name }
    writeFileSync(join(target.dir, 'preset.json'), `${JSON.stringify(nextMeta, null, 2)}\n`, 'utf8')
    const updated = this.toSummary({ ...target, meta: nextMeta }, [])
    return updated
  }

  /**
   * Delete a user-created preset directory (refuses built-in presets).
   * @param id - preset id.
   * @param scope - target tier (`profile` or `workspace`).
   * @param workspaceRoot - active workspace root (required when `scope === 'workspace'`).
   */
  delete(id: string, scope: HwpPresetScope, workspaceRoot?: string): void {
    if (scope === 'builtin') {
      throw new HwpKitError('permission-denied', '내장 서식은 읽기 전용이므로 삭제할 수 없습니다.')
    }
    const rootDir = scope === 'workspace' && workspaceRoot !== undefined
      ? workspacePresetsDir(workspaceRoot)
      : this.profileRoot
    const records = readPresetDir(rootDir, scope)
    const target = records.find(rec => rec.meta.id === id)
    if (target === undefined) {
      throw new HwpKitError('invalid-document', `서식 "${id}"을(를) 찾지 못했습니다.`)
    }
    rmSync(target.dir, { recursive: true, force: true })
  }

  /**
   * Release all temporary staging folders held in memory.
   */
  dispose(): void {
    for (const entry of this.staged.values()) {
      rmSync(entry.tempDir, { recursive: true, force: true })
    }
    this.staged.clear()
  }
}
