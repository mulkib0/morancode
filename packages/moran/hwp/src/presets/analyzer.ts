/**
 * Automatic schema extractor turning an existing `.hwp` or `.hwpx` document
 * into a reusable preset definition with fields, tables, checkboxes, fonts, and page-0 SVG thumbnail.
 * @module @morancode/hwp/presets/analyzer
 */

import { basename, extname } from 'node:path'
import type { RhwpRunner } from '../runner.ts'
import type { HwpPresetFieldSpec } from '../types.ts'

/** Extracted structural facts ready for user confirmation and preset registration. */
export interface AnalyzedPresetFacts {
  /** Base filename without directory. */
  readonly sourceName: string
  /** Suggested human-readable display name. */
  readonly suggestedName: string
  /** Suggested safe slug identifier. */
  readonly suggestedId: string
  /** Total page count. */
  readonly pageCount: number
  /** Top-level table count. */
  readonly tableCount: number
  /** Unchecked checkbox count (`□`). */
  readonly checkboxCount: number
  /** Distinct font families referenced. */
  readonly fonts: readonly string[]
  /** Extracted form field slots. */
  readonly fields: readonly HwpPresetFieldSpec[]
  /** First-page SVG thumbnail markup, if rendering succeeded. */
  readonly thumbnailSvg?: string
}

/**
 * Derive a filesystem-safe preset slug id from an arbitrary Korean or English name.
 * @param rawName - user-entered display name or filename stem.
 * @returns normalized slug string.
 */
export function slugifyPresetId(rawName: string): string {
  const stem = rawName.replace(/\.[^.]+$/u, '').trim().toLowerCase()
  const ascii = stem
    .replace(/[^a-z0-9가-힣_-]+/gu, '-')
    .replace(/^-+|-+$/gu, '')
  return ascii.length > 0 ? ascii.slice(0, 48) : 'custom-preset'
}

function asString(v: unknown): string | undefined {
  return typeof v === 'string' ? v : undefined
}

function asNumber(v: unknown): number | undefined {
  return typeof v === 'number' && Number.isFinite(v) ? v : undefined
}

function asArray(v: unknown): readonly unknown[] {
  return Array.isArray(v) ? v : []
}

function asRecord(v: unknown): Readonly<Record<string, unknown>> | undefined {
  return typeof v === 'object' && v !== null && !Array.isArray(v)
    ? v as Readonly<Record<string, unknown>>
    : undefined
}

/**
 * Inspect an existing `.hwp` or `.hwpx` document and extract reusable preset metadata.
 * @param runner - active {@link RhwpRunner}.
 * @param filePath - canonical readable path to the source document.
 * @param displayNameOverride - original filename when analyzing an uploaded temp file.
 * @param signal - optional cancellation signal.
 * @returns extracted schema facts and optional first-page SVG thumbnail.
 */
export async function analyzeDocumentForPreset(
  runner: RhwpRunner,
  filePath: string,
  displayNameOverride?: string,
  signal?: AbortSignal,
): Promise<AnalyzedPresetFacts> {
  const sourceName = basename(displayNameOverride ?? filePath)
  const stem = sourceName.slice(0, sourceName.length - extname(sourceName).length) || sourceName
  const suggestedName = stem.replaceAll('_', ' ').trim().slice(0, 60) || '사용자 서식'
  const suggestedId = slugifyPresetId(stem)

  const [info, fieldsEnv, tablesEnv, textEnv] = await Promise.all([
    runner.inspect(filePath, 'info', { signal }),
    runner.inspect(filePath, 'fields', { signal }),
    runner.inspect(filePath, 'tables', { signal }),
    runner.inspect(filePath, 'text', { signal }),
  ])

  const fonts = [...new Set(
    asArray(info.fonts).filter((item): item is string => typeof item === 'string' && item.trim() !== ''),
  )]
  const allText = asArray(textEnv.pages)
    .map(p => asString(asRecord(p)?.text) ?? '')
    .join('\n')
  const checkboxCount = (allText.match(/□/gu) ?? []).length

  const seen = new Map<string, number>()
  const fields: HwpPresetFieldSpec[] = []
  for (const raw of asArray(fieldsEnv.fields)) {
    const rec = asRecord(raw)
    const name = asString(rec?.name)
    if (name === undefined) continue
    const occurrence = seen.get(name) ?? 0
    seen.set(name, occurrence + 1)
    fields.push({
      name,
      occurrence,
      defaultValue: asString(rec?.value) ?? '',
    })
  }

  let thumbnailSvg: string | undefined
  try {
    const svgRes = await runner.renderPageSvg(filePath, 0, { signal, priority: 'background' })
    thumbnailSvg = svgRes.svg
  } catch {
    // Documents whose fonts/layout fail thumbnail export still register cleanly.
    thumbnailSvg = undefined
  }

  return {
    sourceName,
    suggestedName,
    suggestedId,
    pageCount: Math.max(1, asNumber(info.pageCount) ?? 1),
    tableCount: asNumber(tablesEnv.tableCount) ?? 0,
    checkboxCount,
    fonts,
    fields,
    ...(thumbnailSvg === undefined ? {} : { thumbnailSvg }),
  }
}
