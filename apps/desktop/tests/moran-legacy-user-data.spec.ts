import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  MORAN_CURRENT_USER_DATA_NAMES,
  MORAN_LEGACY_USER_DATA_NAMES,
  migrateMoranLegacyUserData,
} from '../src/moran/legacy-user-data.ts'

const roots: string[] = []
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
})

function makeParent(): string {
  const root = mkdtempSync(join(tmpdir(), 'moran-legacy-userdata-'))
  roots.push(root)
  return root
}

function write(path: string, content: string): void {
  mkdirSync(join(path, '..'), { recursive: true })
  writeFileSync(path, content, 'utf8')
}

function logger() {
  return {
    info: vi.fn<(line: string) => void>(),
    warn: vi.fn<(line: string, error: unknown) => void>(),
  }
}

describe('migrateMoranLegacyUserData', () => {
  it('migrates settings, locale cache, keybindings, and session state from morancode-desktop', () => {
    const parent = makeParent()
    const legacy = join(parent, 'morancode-desktop')
    const current = join(parent, 'morancode')
    const log = logger()

    write(join(legacy, 'desktop', 'locale-cache'), 'ko\n')
    write(join(legacy, 'desktop', 'settings.json'), '{"updates":{"channel":"stable"}}\n')
    write(join(legacy, 'keybindings.json'), '{"bindings":{}}\n')
    write(join(legacy, 'Local Storage', 'leveldb', 'CURRENT'), 'MANIFEST-000001\n')

    expect(MORAN_CURRENT_USER_DATA_NAMES).toEqual(['morancode', 'MoRanCode'])
    expect(MORAN_LEGACY_USER_DATA_NAMES).toEqual(['morancode-desktop', 'MoRanCode Desktop'])
    expect(migrateMoranLegacyUserData(current, log)).toBe(true)
    expect(readFileSync(join(current, 'desktop', 'locale-cache'), 'utf8')).toBe('ko\n')
    expect(readFileSync(join(current, 'desktop', 'settings.json'), 'utf8')).toContain('"stable"')
    expect(readFileSync(join(current, 'keybindings.json'), 'utf8')).toBe('{"bindings":{}}\n')
    expect(readFileSync(join(current, 'Local Storage', 'leveldb', 'CURRENT'), 'utf8')).toBe('MANIFEST-000001\n')
    // Legacy source remains intact for downgrade/uninstaller compatibility.
    expect(existsSync(join(legacy, 'keybindings.json'))).toBe(true)
    expect(existsSync(join(current, 'desktop', '.migrated-from-legacy'))).toBe(true)
    expect(log.info).toHaveBeenCalledOnce()
    expect(log.warn).not.toHaveBeenCalled()
  })

  it('falls back to MoRanCode Desktop when morancode-desktop does not exist or lacks settings', () => {
    const parent = makeParent()
    const emptyPkg = join(parent, 'morancode-desktop')
    const legacyProduct = join(parent, 'MoRanCode Desktop')
    const current = join(parent, 'MoRanCode')

    write(join(emptyPkg, 'misc.txt'), 'misc')
    write(join(legacyProduct, 'desktop', 'locale-cache'), 'en\n')

    expect(migrateMoranLegacyUserData(current, logger())).toBe(true)
    expect(readFileSync(join(current, 'desktop', 'locale-cache'), 'utf8')).toBe('en\n')
    expect(existsSync(join(current, 'misc.txt'))).toBe(false)
  })

  it('preserves existing destination files and respects the migration marker on subsequent runs', () => {
    const parent = makeParent()
    const legacy = join(parent, 'morancode-desktop')
    const current = join(parent, 'morancode')

    write(join(legacy, 'desktop', 'settings.json'), '{"updates":{"channel":"nightly"}}\n')
    write(join(legacy, 'keybindings.json'), '{"legacy":true}\n')
    write(join(current, 'desktop', 'settings.json'), '{"updates":{"channel":"stable"}}\n')

    expect(migrateMoranLegacyUserData(current, logger())).toBe(true)
    expect(readFileSync(join(current, 'desktop', 'settings.json'), 'utf8')).toContain('"stable"')
    expect(readFileSync(join(current, 'keybindings.json'), 'utf8')).toBe('{"legacy":true}\n')

    rmSync(join(current, 'keybindings.json'))
    expect(migrateMoranLegacyUserData(current, logger())).toBe(false)
    expect(existsSync(join(current, 'keybindings.json'))).toBe(false)
  })

  it('skips lock files, caches, and symlinks', () => {
    const parent = makeParent()
    const legacy = join(parent, 'morancode-desktop')
    const current = join(parent, 'morancode')
    const outside = join(parent, 'outside-secret.txt')

    write(outside, 'secret')
    write(join(legacy, 'keybindings.json'), '{}')
    write(join(legacy, 'SingletonLock'), 'lock')
    write(join(legacy, 'lockfile'), 'lock')
    write(join(legacy, 'custom.lock'), 'lock')
    write(join(legacy, 'Cache', 'data'), 'cached')
    write(join(legacy, 'GPUCache', 'data'), 'cached')
    write(join(legacy, 'Crashpad', 'report'), 'crash')
    if (process.platform !== 'win32') {
      symlinkSync(outside, join(legacy, 'linked.txt'))
      symlinkSync(parent, join(legacy, 'linked-dir'))
    }

    expect(migrateMoranLegacyUserData(current, logger())).toBe(true)
    expect(existsSync(join(current, 'keybindings.json'))).toBe(true)
    for (const skipped of ['SingletonLock', 'lockfile', 'custom.lock', 'Cache', 'GPUCache', 'Crashpad', 'linked.txt', 'linked-dir']) {
      expect(existsSync(join(current, skipped)), skipped).toBe(false)
    }
  })

  it('does nothing for non-MoRanCode temporary userData directory names', () => {
    const parent = makeParent()
    write(join(parent, 'morancode-desktop', 'keybindings.json'), '{}')
    const tempUserData = join(parent, 'test-user-data')
    expect(migrateMoranLegacyUserData(tempUserData, logger())).toBe(false)
    expect(existsSync(tempUserData)).toBe(false)
  })
})
