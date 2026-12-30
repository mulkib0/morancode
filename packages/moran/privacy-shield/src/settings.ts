/**
 * Persistent settings storage and sanitization for `@morancode/privacy-shield`.
 * @module @morancode/privacy-shield/settings
 */

import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import type { PrivacyProtectionPreset, PrivacySettings, PrivacySettingsPatch } from './types.ts'

/** Default settings used when no persisted settings file exists yet. */
export const DEFAULT_PRIVACY_SETTINGS: PrivacySettings = {
  enabled: true,
  preset: 'standard',
  threads: 2,
  allowRawSendLowRisk: true,
}

function normalizePreset(value: unknown): PrivacyProtectionPreset {
  return value === 'strict' ? 'strict' : 'standard'
}

function normalizeThreads(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return DEFAULT_PRIVACY_SETTINGS.threads
  return Math.min(4, Math.max(1, Math.trunc(value)))
}

function normalizeOptionalPath(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined
  const trimmed = value.trim()
  return trimmed === '' ? undefined : trimmed
}

/**
 * Load settings from disk, falling back safely to defaults on missing or invalid JSON.
 * @param settingsPath - path to `settings.json`.
 * @returns validated {@link PrivacySettings}.
 */
export function loadPrivacySettings(settingsPath: string): PrivacySettings {
  try {
    if (!existsSync(settingsPath)) return { ...DEFAULT_PRIVACY_SETTINGS }
    const raw = JSON.parse(readFileSync(settingsPath, 'utf8')) as Partial<PrivacySettings>
    const preset = normalizePreset(raw.preset)
    const customBinaryPath = normalizeOptionalPath(raw.customBinaryPath)
    const customOrtPath = normalizeOptionalPath(raw.customOrtPath)
    const customModelDir = normalizeOptionalPath(raw.customModelDir)
    return {
      enabled: typeof raw.enabled === 'boolean' ? raw.enabled : DEFAULT_PRIVACY_SETTINGS.enabled,
      preset,
      threads: normalizeThreads(raw.threads),
      allowRawSendLowRisk: preset === 'strict'
        ? false
        : typeof raw.allowRawSendLowRisk === 'boolean'
          ? raw.allowRawSendLowRisk
          : DEFAULT_PRIVACY_SETTINGS.allowRawSendLowRisk,
      ...(customBinaryPath === undefined ? {} : { customBinaryPath }),
      ...(customOrtPath === undefined ? {} : { customOrtPath }),
      ...(customModelDir === undefined ? {} : { customModelDir }),
    }
  } catch {
    // Fall back to safe defaults when settings.json is unreadable or corrupted.
    return { ...DEFAULT_PRIVACY_SETTINGS }
  }
}

/**
 * Apply a partial patch onto current settings while enforcing preset invariants.
 * @param current - existing settings.
 * @param patch - requested changes.
 * @returns next immutable {@link PrivacySettings}.
 */
export function mergePrivacySettings(
  current: PrivacySettings,
  patch: PrivacySettingsPatch,
): PrivacySettings {
  const preset = patch.preset === undefined ? current.preset : normalizePreset(patch.preset)
  const customBinaryPath = patch.customBinaryPath === undefined
    ? current.customBinaryPath
    : normalizeOptionalPath(patch.customBinaryPath)
  const customOrtPath = patch.customOrtPath === undefined
    ? current.customOrtPath
    : normalizeOptionalPath(patch.customOrtPath)
  const customModelDir = patch.customModelDir === undefined
    ? current.customModelDir
    : normalizeOptionalPath(patch.customModelDir)
  const allowRawSendLowRisk = preset === 'strict'
    ? false
    : patch.allowRawSendLowRisk === undefined
      ? current.allowRawSendLowRisk
      : patch.allowRawSendLowRisk

  return {
    enabled: patch.enabled === undefined ? current.enabled : patch.enabled,
    preset,
    threads: patch.threads === undefined ? current.threads : normalizeThreads(patch.threads),
    allowRawSendLowRisk,
    ...(customBinaryPath === undefined ? {} : { customBinaryPath }),
    ...(customOrtPath === undefined ? {} : { customOrtPath }),
    ...(customModelDir === undefined ? {} : { customModelDir }),
  }
}

/**
 * Atomically persist settings JSON onto disk.
 * @param settingsPath - target `settings.json` path.
 * @param settings - validated settings object.
 */
export function savePrivacySettings(settingsPath: string, settings: PrivacySettings): void {
  mkdirSync(dirname(settingsPath), { recursive: true })
  const tempPath = `${settingsPath}.tmp`
  writeFileSync(tempPath, `${JSON.stringify(settings, undefined, 2)}\n`, { encoding: 'utf8', mode: 0o600 })
  renameSync(tempPath, settingsPath)
}
