/** One-time seeding of MoRanCode default-enabled optional bundles into the desktop profile. */

import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

/** Optional bundles shipped switched on for MoRanCode profiles while remaining toggleable in Plugins. */
export const MORAN_DEFAULT_OPTIONAL_BUNDLES: readonly string[] = [
  '@morancode/interview',
  '@morancode/hwp',
  '@morancode/privacy-shield',
]

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function readStringArray(value: unknown): string[] | undefined {
  if (!Array.isArray(value) || !value.every(item => typeof item === 'string')) return undefined
  return [...value]
}

/**
 * Enable each default optional bundle once in a Desktop profile manifest without undoing later user disables.
 * Records every seeded bundle under `moran.defaultBundlesApplied` and leaves `package.json` untouched when all
 * defaults have already been recorded or when the manifest cannot be parsed safely.
 * @param profileDir - Desktop profile directory containing `package.json`.
 * @param defaultBundles - Optional bundle package names to enable once on first initialization or upgrade.
 * @returns `true` when `package.json` was updated, otherwise `false`.
 */
export function ensureMoranDefaultBundles(
  profileDir: string,
  defaultBundles: readonly string[] = MORAN_DEFAULT_OPTIONAL_BUNDLES,
): boolean {
  if (defaultBundles.length === 0) return false
  const manifestPath = join(profileDir, 'package.json')
  if (!existsSync(manifestPath)) return false

  let parsed: unknown
  try {
    parsed = JSON.parse(readFileSync(manifestPath, 'utf8'))
  } catch {
    return false
  }
  if (!isRecord(parsed)) return false

  const dsh = parsed.dsh
  if (dsh !== undefined && !isRecord(dsh)) return false
  const profile = dsh?.profile
  if (profile !== undefined && !isRecord(profile)) return false
  const currentBundles = profile?.bundles === undefined ? [] : readStringArray(profile.bundles)
  if (currentBundles === undefined) return false

  const moran = parsed.moran
  if (moran !== undefined && !isRecord(moran)) return false
  const applied = moran?.defaultBundlesApplied === undefined ? [] : readStringArray(moran.defaultBundlesApplied)
  if (applied === undefined) return false

  const appliedSet = new Set(applied)
  const pending = defaultBundles.filter((name, index) => !appliedSet.has(name) && defaultBundles.indexOf(name) === index)
  if (pending.length === 0) return false

  const nextBundles = [...currentBundles]
  for (const name of pending) {
    if (!nextBundles.includes(name)) nextBundles.push(name)
  }
  const nextApplied = [...applied, ...pending]
  const nextManifest: Record<string, unknown> = {
    ...parsed,
    dsh: {
      ...dsh,
      profile: {
        ...profile,
        bundles: nextBundles,
      },
    },
    moran: {
      ...moran,
      defaultBundlesApplied: nextApplied,
    },
  }
  writeFileSync(manifestPath, `${JSON.stringify(nextManifest, undefined, 2)}\n`)
  return true
}
