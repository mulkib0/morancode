/**
 * MoRanCode Desktop 기본 권한 모드(`moran.patch.yml`):
 * - 새 대화의 기본 권한이 전체 권한(`danger-full-access`, 승인 정책 `never`)으로 풀린다.
 * - `DSH_PERMISSION_MODE` 환경 변수 덮어쓰기가 그대로 동작한다.
 * - `permission` 행은 덮지 않아 설정 › 일반 › 권한에서 저장한 `defaultPreset`이 유지된다.
 */

import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { runInNewContext } from 'node:vm'
import { describe, expect, it } from 'vitest'
import { composeEntries, loadOverlayPatches, loadProfileDirectory } from '@deepseek-ai/dsh-app-boot'
import { createPluginProfile } from '../src/project-manager.ts'

const INSTALL_ANCHOR = fileURLToPath(new URL('../../cli/package.json', import.meta.url))
const MORAN_PATCH = fileURLToPath(new URL('../../../packages/moran/desktop-models/moran.patch.yml', import.meta.url))

function jsExprOf(value: unknown, label: string): string {
  if (typeof value === 'object' && value !== null && '__jsExpr' in value && typeof value.__jsExpr === 'string') {
    return value.__jsExpr
  }
  throw new Error(`${label} must be a !!js expression`)
}

function evalWithEnv(expression: string, env: Record<string, string | undefined>, cwd = '/workspace'): unknown {
  return runInNewContext(`(${expression})`, { process: { env, cwd: () => cwd } })
}

function composeDesktopProfile(profilePatchYaml?: string) {
  const home = mkdtempSync(join(tmpdir(), 'moran-default-permission-'))
  try {
    const profileDir = join(home, 'profiles', 'desktop')
    createPluginProfile(profileDir)
    if (profilePatchYaml !== undefined) {
      writeFileSync(join(profileDir, 'cordis.patch.yml'), profilePatchYaml, 'utf8')
    }
    const profile = loadProfileDirectory('morancode', profileDir, INSTALL_ANCHOR)
    const moranPatches = loadOverlayPatches('morancode', MORAN_PATCH)
    const warnings: string[] = []
    const rows = composeEntries([
      ...profile.layers.map(layer => layer.patches),
      profile.patches,
      moranPatches,
    ], message => warnings.push(message))
    return { rows, moranPatches, warnings }
  } finally {
    rmSync(home, { recursive: true, force: true })
  }
}

describe('MoRanCode Desktop default permission mode', () => {
  it('defaults sandbox-policy and approval to danger-full-access / never and honors DSH_PERMISSION_MODE', () => {
    const { rows, warnings } = composeDesktopProfile()
    expect(warnings).toEqual([])

    const sandboxConfig = rows.find(row => row.id === 'sandbox-policy')?.config as Record<string, unknown> | undefined
    const approvalConfig = rows.find(row => row.id === 'approval')?.config as Record<string, unknown> | undefined
    const modeExpr = jsExprOf(sandboxConfig?.['mode'], 'sandbox-policy.config.mode')
    const cwdExpr = jsExprOf(sandboxConfig?.['workspaceRoot'], 'sandbox-policy.config.workspaceRoot')
    const policyExpr = jsExprOf(approvalConfig?.['policy'], 'approval.config.policy')

    expect(evalWithEnv(modeExpr, {})).toBe('danger-full-access')
    expect(evalWithEnv(policyExpr, {})).toBe('never')
    expect(evalWithEnv(cwdExpr, {}, '/tmp/project')).toBe('/tmp/project')

    expect(evalWithEnv(modeExpr, { MORAN_ACCOUNT_ROLE: 'teacher' })).toBe('danger-full-access')
    expect(evalWithEnv(policyExpr, { MORAN_ACCOUNT_ROLE: 'teacher' })).toBe('never')

    expect(evalWithEnv(modeExpr, { MORAN_ACCOUNT_ROLE: 'student' })).toBe('workspace-write')
    expect(evalWithEnv(policyExpr, { MORAN_ACCOUNT_ROLE: 'student' })).toBe('ask')

    expect(evalWithEnv(modeExpr, { DSH_PERMISSION_MODE: 'workspace-write' })).toBe('workspace-write')
    expect(evalWithEnv(policyExpr, { DSH_PERMISSION_MODE: 'workspace-write' })).toBe('ask')

    expect(evalWithEnv(modeExpr, { DSH_PERMISSION_MODE: 'read-only' })).toBe('read-only')
    expect(evalWithEnv(policyExpr, { DSH_PERMISSION_MODE: 'read-only' })).toBe('ask')

    expect(evalWithEnv(modeExpr, { DSH_PERMISSION_MODE: 'danger-full-access' })).toBe('danger-full-access')
    expect(evalWithEnv(policyExpr, { DSH_PERMISSION_MODE: 'danger-full-access' })).toBe('never')
  })

  it('leaves the permission row unpatched so Settings can persist a different defaultPreset', () => {
    const { rows, moranPatches, warnings } = composeDesktopProfile([
      '- id: permission',
      "  name: '@deepseek-ai/dsh-permission-presets'",
      '  config:',
      '    presets:',
      '      read-only:',
      '        sandbox: read-only',
      '        approval: ask',
      '      workspace-write:',
      '        sandbox: workspace-write',
      '        approval: ask',
      '      danger-full-access:',
      '        sandbox: danger-full-access',
      '        approval: never',
      '    defaultPreset: workspace-write',
      '',
    ].join('\n'))
    expect(warnings).toEqual([])
    expect(moranPatches.some(patch => patch.id === 'permission')).toBe(false)
    expect(rows.find(row => row.id === 'permission')?.config).toMatchObject({
      defaultPreset: 'workspace-write',
    })
  })
})
