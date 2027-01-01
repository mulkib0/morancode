/**
 * MoRanCode 기본 활성화 선택형 번들(`@morancode/interview`) 수명 주기 테스트:
 * - 새 프로필과 기존 프로필(최초 1회)에 `dsh.profile.bundles`와 `moran.defaultBundlesApplied`를 기록한다.
 * - 실제 프로필 합성(`loadProfileDirectory` + `moran.patch.yml`)에서 중복 행·경고 없이 `moran-interview`가 올라간다.
 * - 사용자가 플러그인을 끄거나 `disableAllPlugins()`로 복구한 뒤 재시작해도 다시 켜지 않는다.
 * - 손상된 `package.json`이나 잘못된 `dsh.profile.bundles`는 건드리지 않고 `false`를 반환한다.
 */

import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it } from 'vitest'
import { composeEntries, loadOverlayPatches, loadProfileDirectory } from '@deepseek-ai/dsh-app-boot'
import { ensureMoranDefaultBundles, MORAN_DEFAULT_OPTIONAL_BUNDLES } from '../src/moran/default-bundles.ts'
import { resolveDesktopPaths } from '../src/paths.ts'
import { createPluginProfile, DesktopProjectManager } from '../src/project-manager.ts'
import { runtimeFixture } from './runtime-fixture.ts'

const INSTALL_ANCHOR = fileURLToPath(new URL('../../cli/package.json', import.meta.url))
const MORAN_PATCH = fileURLToPath(new URL('../../../packages/moran/desktop-models/moran.patch.yml', import.meta.url))
const INTERVIEW = '@morancode/interview'
const HWP = '@morancode/hwp'
const PRIVACY_SHIELD = '@morancode/privacy-shield'
const DEFAULT_BUNDLES = [INTERVIEW, HWP, PRIVACY_SHIELD]

interface ProfileJson {
  name?: string
  private?: boolean
  dependencies?: Record<string, string>
  dsh?: { profile?: { bundles?: string[] } }
  moran?: { defaultBundlesApplied?: string[] }
}

const roots: string[] = []

function temporaryRoot(): string {
  const root = mkdtempSync(join(tmpdir(), 'moran-default-bundles-'))
  roots.push(root)
  return root
}

function setupManager(): { root: string; manager: DesktopProjectManager } {
  const root = temporaryRoot()
  const dsh = join(root, 'resources', 'dsh')
  runtimeFixture(dsh)
  return { root, manager: new DesktopProjectManager(resolveDesktopPaths(join(root, '.dsh')), { dsh }) }
}

function readManifest(profileDir: string): ProfileJson {
  return JSON.parse(readFileSync(join(profileDir, 'package.json'), 'utf8')) as ProfileJson
}

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
})

describe('MoRanCode default optional bundles', () => {
  it('seeds @morancode/interview on fresh profiles and mounts it cleanly with moran.patch.yml', () => {
    const root = temporaryRoot()
    const profileDir = join(root, 'profiles', 'desktop')
    createPluginProfile(profileDir)

    const manifest = readManifest(profileDir)
    expect(manifest.dsh?.profile?.bundles).toEqual([
      '@deepseek-ai/dsh-base',
      '@deepseek-ai/dsh-web-app',
      ...DEFAULT_BUNDLES,
    ])
    expect(manifest.moran?.defaultBundlesApplied).toEqual([...MORAN_DEFAULT_OPTIONAL_BUNDLES])

    const profile = loadProfileDirectory('morancode', profileDir, INSTALL_ANCHOR)
    expect(profile.skippedBundles).toEqual([])
    const moranPatches = loadOverlayPatches('morancode', MORAN_PATCH)
    const warnings: string[] = []
    const rows = composeEntries([
      ...profile.layers.map(layer => layer.patches),
      profile.patches,
      moranPatches,
    ], message => warnings.push(message))
    expect(warnings).toEqual([])
    expect(rows.filter(row => row.id === 'moran-interview')).toEqual([
      { id: 'moran-interview', name: INTERVIEW },
    ])
    expect(rows.filter(row => row.id === 'moran-hwp')).toEqual([
      { id: 'moran-hwp', name: HWP },
    ])
    expect(rows.filter(row => row.id === 'moran-privacy-shield')).toEqual([
      { id: 'moran-privacy-shield', name: PRIVACY_SHIELD },
    ])
  })

  it('seeds fresh profiles via DesktopProjectManager.applyRelease()', async () => {
    const { manager } = setupManager()
    await manager.applyRelease()

    const manifest = readManifest(manager.paths.profile)
    expect(manifest.dsh?.profile?.bundles).toEqual([
      '@deepseek-ai/dsh-base',
      '@deepseek-ai/dsh-web-app',
      ...DEFAULT_BUNDLES,
    ])
    expect(manifest.moran?.defaultBundlesApplied).toEqual(DEFAULT_BUNDLES)
  })

  it('migrates pre-existing profiles once while preserving existing bundles and dependencies', async () => {
    const { manager } = setupManager()
    mkdirSync(manager.paths.profile, { recursive: true })
    writeFileSync(join(manager.paths.profile, 'package.json'), JSON.stringify({
      name: 'morancode-profile-desktop',
      private: true,
      dependencies: { 'custom-bundle': '1.0.0' },
      dsh: { profile: { bundles: ['@deepseek-ai/dsh-base', '@deepseek-ai/dsh-web-app', 'custom-bundle'] } },
    }, undefined, 2) + '\n')

    await manager.applyRelease()

    const manifest = readManifest(manager.paths.profile)
    expect(manifest.dependencies).toEqual({ 'custom-bundle': '1.0.0' })
    expect(manifest.dsh?.profile?.bundles).toEqual([
      '@deepseek-ai/dsh-base',
      '@deepseek-ai/dsh-web-app',
      'custom-bundle',
      ...DEFAULT_BUNDLES,
    ])
    expect(manifest.moran?.defaultBundlesApplied).toEqual(DEFAULT_BUNDLES)
  })

  it('does not duplicate @morancode/interview when a pre-existing profile already enabled it manually', async () => {
    const { manager } = setupManager()
    mkdirSync(manager.paths.profile, { recursive: true })
    writeFileSync(join(manager.paths.profile, 'package.json'), JSON.stringify({
      name: 'morancode-profile-desktop',
      private: true,
      dependencies: {},
      dsh: { profile: { bundles: ['@deepseek-ai/dsh-base', '@deepseek-ai/dsh-web-app', INTERVIEW] } },
    }, undefined, 2) + '\n')

    await manager.applyRelease()

    const manifest = readManifest(manager.paths.profile)
    expect(manifest.dsh?.profile?.bundles).toEqual([
      '@deepseek-ai/dsh-base',
      '@deepseek-ai/dsh-web-app',
      ...DEFAULT_BUNDLES,
    ])
    expect(manifest.moran?.defaultBundlesApplied).toEqual(DEFAULT_BUNDLES)
  })

  it('does not re-enable @morancode/interview or rewrite package.json after the user turns it off', async () => {
    const { manager } = setupManager()
    await manager.applyRelease()

    const manifestPath = join(manager.paths.profile, 'package.json')
    const manifest = readManifest(manager.paths.profile)
    const disabled = {
      ...manifest,
      dsh: {
        ...manifest.dsh,
        profile: {
          ...manifest.dsh?.profile,
          bundles: manifest.dsh?.profile?.bundles?.filter(name => name !== INTERVIEW) ?? [],
        },
      },
    }
    const disabledText = `${JSON.stringify(disabled, undefined, 2)}\n`
    writeFileSync(manifestPath, disabledText)

    expect(ensureMoranDefaultBundles(manager.paths.profile)).toBe(false)
    await manager.applyRelease()

    expect(readFileSync(manifestPath, 'utf8')).toBe(disabledText)
    expect(readManifest(manager.paths.profile).dsh?.profile?.bundles).not.toContain(INTERVIEW)
    expect(readManifest(manager.paths.profile).moran?.defaultBundlesApplied).toEqual(DEFAULT_BUNDLES)
  })

  it('keeps @morancode/interview disabled after disableAllPlugins() safe-mode recovery', async () => {
    const { manager } = setupManager()
    await manager.applyRelease()

    await manager.disableAllPlugins()
    const afterRecovery = readManifest(manager.paths.profile)
    expect(afterRecovery.dsh?.profile?.bundles).toEqual([
      '@deepseek-ai/dsh-base',
      '@deepseek-ai/dsh-web-app',
    ])
    expect(afterRecovery.moran?.defaultBundlesApplied).toEqual(DEFAULT_BUNDLES)

    await manager.applyRelease()
    const afterRelaunch = readManifest(manager.paths.profile)
    expect(afterRelaunch.dsh?.profile?.bundles).toEqual([
      '@deepseek-ai/dsh-base',
      '@deepseek-ai/dsh-web-app',
    ])
    expect(afterRelaunch.moran?.defaultBundlesApplied).toEqual(DEFAULT_BUNDLES)
  })

  it('returns false without modifying invalid JSON or malformed bundle manifests', () => {
    const brokenRoot = temporaryRoot()
    writeFileSync(join(brokenRoot, 'package.json'), '{broken')
    expect(ensureMoranDefaultBundles(brokenRoot)).toBe(false)
    expect(readFileSync(join(brokenRoot, 'package.json'), 'utf8')).toBe('{broken')

    const malformedRoot = temporaryRoot()
    const malformed = JSON.stringify({ dsh: { profile: { bundles: 'not-an-array' } } })
    writeFileSync(join(malformedRoot, 'package.json'), malformed)
    expect(ensureMoranDefaultBundles(malformedRoot)).toBe(false)
    expect(readFileSync(join(malformedRoot, 'package.json'), 'utf8')).toBe(malformed)

    const missingRoot = temporaryRoot()
    expect(ensureMoranDefaultBundles(missingRoot)).toBe(false)
  })

  it('enables @morancode/privacy-shield by default, composes cleanly, and respects user opt-out', async () => {
    expect(MORAN_DEFAULT_OPTIONAL_BUNDLES).toContain(PRIVACY_SHIELD)

    const { manager } = setupManager()
    await manager.applyRelease()

    const manifest = readManifest(manager.paths.profile)
    expect(manifest.dsh?.profile?.bundles).toContain(PRIVACY_SHIELD)
    expect(manifest.moran?.defaultBundlesApplied).toContain(PRIVACY_SHIELD)

    const profile = loadProfileDirectory('morancode', manager.paths.profile, INSTALL_ANCHOR)
    expect(profile.skippedBundles).toEqual([])
    const moranPatches = loadOverlayPatches('morancode', MORAN_PATCH)
    const warnings: string[] = []
    const rows = composeEntries([
      ...profile.layers.map(layer => layer.patches),
      profile.patches,
      moranPatches,
    ], message => warnings.push(message))
    expect(warnings).toEqual([])
    expect(rows.filter(row => row.id === 'moran-privacy-shield')).toEqual([
      { id: 'moran-privacy-shield', name: PRIVACY_SHIELD },
    ])

    // When a user explicitly disables @morancode/privacy-shield, applyRelease() must not re-enable it.
    const optedOut = {
      ...manifest,
      dsh: {
        ...manifest.dsh,
        profile: {
          ...manifest.dsh?.profile,
          bundles: manifest.dsh?.profile?.bundles?.filter(name => name !== PRIVACY_SHIELD) ?? [],
        },
      },
    }
    const manifestPath = join(manager.paths.profile, 'package.json')
    writeFileSync(manifestPath, `${JSON.stringify(optedOut, undefined, 2)}\n`)
    await manager.applyRelease()
    expect(readManifest(manager.paths.profile).dsh?.profile?.bundles).not.toContain(PRIVACY_SHIELD)
  })
})
