/** Configured display names replace the MoRanCode wording in diagnostics; the default names MoRanCode. */
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { UnsupportedBundlePlatformError } from '../src/bundle-platform.ts'
import { commandName, pluginCommand, productName, runtimeName, runtimeVersionOption } from '../src/product-names.ts'
import { pluginCompatibilityWarning } from '../src/plugin-compatibility.ts'
import { initProfile, loadProfile, resolveProfileDir } from '../src/profile.ts'

const roots: string[] = []
afterEach(() => {
  vi.unstubAllEnvs()
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
})

function temporary(): string {
  const root = mkdtempSync(join(tmpdir(), 'app-boot-names-'))
  roots.push(root)
  return root
}

const issue = { name: 'plugin', version: '1.0.0', runtimeVersion: '0.2.2', requirements: {}, exempted: false } as Parameters<typeof pluginCompatibilityWarning>[0]
const renamed = { DSH_COMMAND_NAME: 'renamed', DSH_PRODUCT_NAME: 'Renamed App' }

describe('product names', () => {
  it('names MoRanCode without configured names', () => {
    for (const env of [{}, { DSH_COMMAND_NAME: '', DSH_PRODUCT_NAME: '' }]) {
      expect(commandName(env)).toBe('morancode')
      expect(pluginCommand('tui', env)).toBe('morancode plugin --profile tui')
      expect(productName(env)).toBe('MoRanCode')
      expect(runtimeName(env)).toBe('MoRanCode runtime')
      expect(runtimeVersionOption()).toBe('--runtime-version')
    }
  })

  it('suggests a profile option for the development launcher, which runs unnamed or as dsh', () => {
    expect(pluginCommand('tui', {})).toBe('morancode plugin --profile tui')
    expect(pluginCommand('tui', { DSH_COMMAND_NAME: 'dsh' })).toBe('dsh plugin --profile tui')
  })

  it('suggests no profile option for a command that names itself, even as morancode', () => {
    expect(pluginCommand('desktop', { DSH_COMMAND_NAME: 'morancode' })).toBe('morancode plugin')
  })

  it('reads the configured names', () => {
    expect(commandName(renamed)).toBe('renamed')
    expect(pluginCommand('desktop', renamed)).toBe('renamed plugin')
    expect(productName(renamed)).toBe('Renamed App')
    expect(runtimeName(renamed)).toBe('Renamed App runtime')
  })

  it('uses them in diagnostics and in a new profile', () => {
    for (const [name, value] of Object.entries(renamed)) vi.stubEnv(name, value)
    const warning = pluginCompatibilityWarning(issue)
    expect(warning).toContain('incompatible with Renamed App runtime 0.2.2')
    expect(warning).toContain('`renamed plugin allow-version`')
    expect(warning).toContain('restart Renamed App.')
    expect(warning).not.toMatch(/\bdsh\b/iu)
    expect(new UnsupportedBundlePlatformError(['win32'], 'darwin').message).not.toMatch(/\bdsh\b/iu)
    expect(() => resolveProfileDir('a/b')).toThrow('renamed: invalid profile name')
    const root = temporary()
    expect(() => loadProfile('renamed', 'absent', join(root, 'package.json'), root)).toThrow("create it with 'renamed plugin add <package>'")
    const dir = join(root, 'desktop')
    initProfile(dir, [])
    expect(JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'))).toMatchObject({ name: 'renamed-profile-desktop' })
    expect(readFileSync(join(dir, 'cordis.patch.yml'), 'utf8')).toContain('for this Renamed App profile')
  })
})
