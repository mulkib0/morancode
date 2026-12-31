/** One-time non-destructive copy of Electron `userData` from `<=1.0.150` directory names. */

import { copyFileSync, existsSync, lstatSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'

/** Current Electron `userData` folder names introduced in `1.0.151`. */
export const MORAN_CURRENT_USER_DATA_NAMES = ['morancode', 'MoRanCode'] as const

/** Legacy Electron `userData` folder names used by `<=1.0.150` builds. */
export const MORAN_LEGACY_USER_DATA_NAMES = ['morancode-desktop', 'MoRanCode Desktop'] as const

const MIGRATION_MARKER = join('desktop', '.migrated-from-legacy')
const PREFERRED_SETTINGS = [
  join('desktop', 'settings.json'),
  join('desktop', 'locale-cache'),
  'keybindings.json',
] as const
const SKIPPED_NAMES = new Set([
  'SingletonLock',
  'SingletonCookie',
  'SingletonSocket',
  'lockfile',
  'Cache',
  'Code Cache',
  'GPUCache',
  'DawnCache',
  'DawnGraphiteCache',
  'DawnWebGPUCache',
  'GrShaderCache',
  'GraphiteDawnCache',
  'ShaderCache',
  'Crashpad',
  'blob_storage',
])

interface MigrationLogger {
  readonly info: (line: string) => void
  readonly warn: (line: string, error: unknown) => void
}

function isRealDirectory(path: string): boolean {
  try {
    const stat = lstatSync(path)
    return stat.isDirectory() && !stat.isSymbolicLink()
  } catch {
    return false
  }
}

function shouldSkip(name: string): boolean {
  return SKIPPED_NAMES.has(name) || name.endsWith('.lock')
}

function hasAnyFile(directory: string): boolean {
  let entries
  try {
    entries = readdirSync(directory, { withFileTypes: true })
  } catch {
    return false
  }
  for (const entry of entries) {
    if (shouldSkip(entry.name) || entry.isSymbolicLink()) continue
    const child = join(directory, entry.name)
    if (entry.isFile()) return true
    if (entry.isDirectory() && hasAnyFile(child)) return true
  }
  return false
}

function selectLegacySource(userData: string): string | undefined {
  const parent = dirname(userData)
  const candidates = MORAN_LEGACY_USER_DATA_NAMES
    .map(name => join(parent, name))
    .filter(isRealDirectory)
  const withSettings = candidates.find(candidate =>
    PREFERRED_SETTINGS.some((rel) => {
      try {
        const stat = lstatSync(join(candidate, rel))
        return stat.isFile() && !stat.isSymbolicLink()
      } catch {
        return false
      }
    }),
  )
  if (withSettings !== undefined) return withSettings
  return candidates.find(hasAnyFile)
}

function copyMissingEntries(source: string, destination: string, log: MigrationLogger): void {
  let entries
  try {
    entries = readdirSync(source, { withFileTypes: true })
  } catch (error) {
    log.warn(`MoRan userData migration: failed to read ${source}`, error)
    return
  }
  for (const entry of entries) {
    if (shouldSkip(entry.name) || entry.isSymbolicLink()) continue
    const from = join(source, entry.name)
    const to = join(destination, entry.name)
    let stat
    try {
      stat = lstatSync(from)
    } catch (error) {
      log.warn(`MoRan userData migration: failed to stat ${from}`, error)
      continue
    }
    if (stat.isSymbolicLink()) continue
    if (stat.isDirectory()) {
      try {
        const existing = lstatSync(to, { throwIfNoEntry: false })
        if (existing !== undefined && (!existing.isDirectory() || existing.isSymbolicLink())) continue
        if (existing === undefined) mkdirSync(to, { recursive: true, mode: 0o700 })
      } catch (error) {
        log.warn(`MoRan userData migration: failed to prepare directory ${to}`, error)
        continue
      }
      copyMissingEntries(from, to, log)
      continue
    }
    if (!stat.isFile()) continue
    if (lstatSync(to, { throwIfNoEntry: false }) !== undefined) continue
    try {
      mkdirSync(dirname(to), { recursive: true, mode: 0o700 })
      copyFileSync(from, to)
    } catch (error) {
      log.warn(`MoRan userData migration: failed to copy ${from} -> ${to}`, error)
    }
  }
}

/**
 * Copy missing Electron preferences and session data from legacy `<=1.0.150` `userData` folders.
 * Runs non-destructively once (guarded by `desktop/.migrated-from-legacy`) and never throws.
 * @param userData - Active Electron `userData` directory path.
 * @param log - Optional logger for migration info and warnings.
 * @returns `true` when legacy data was migrated during this invocation, otherwise `false`.
 */
export function migrateMoranLegacyUserData(userData: string, log: MigrationLogger = console): boolean {
  try {
    if (!MORAN_CURRENT_USER_DATA_NAMES.includes(basename(userData) as (typeof MORAN_CURRENT_USER_DATA_NAMES)[number])) {
      return false
    }
    const markerPath = join(userData, MIGRATION_MARKER)
    if (existsSync(markerPath)) return false
    const source = selectLegacySource(userData)
    if (source === undefined) return false
    mkdirSync(userData, { recursive: true, mode: 0o700 })
    copyMissingEntries(source, userData, log)
    mkdirSync(dirname(markerPath), { recursive: true, mode: 0o700 })
    writeFileSync(markerPath, `${basename(source)}\n`, { encoding: 'utf8', mode: 0o600 })
    log.info(`MoRan userData migration: copied missing data from ${source} to ${userData}.`)
    return true
  } catch (error) {
    log.warn(`MoRan userData migration: skipped due to unexpected error for ${userData}`, error)
    return false
  }
}
