import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import yaml from 'js-yaml'
import { describe, expect, it } from 'vitest'
import {
  buildWorkflowDispatchArguments,
  CODESIGNTOOL_SHA256,
  CODESIGNTOOL_URL,
  parseCodeSignToolCredentialIds,
  parseGitHubRepository,
  parseSigningCliArguments,
  recommendSigningLimit,
  selectSignatureCacheArtifact,
  SIGNED_WORKFLOW_FILE,
  SIGNING_ENVIRONMENT,
  validateSigningSecretValue,
} from '../scripts/moran-windows-signing-cli.mjs'

interface WorkflowStep {
  readonly id?: string
  readonly name?: string
  readonly if?: string
  readonly uses?: string
  readonly run?: string
  readonly env?: Record<string, string>
  readonly with?: Record<string, unknown>
}

interface SignedWorkflow {
  readonly on: {
    readonly workflow_dispatch: {
      readonly inputs: Record<string, { readonly type?: string; readonly default?: unknown; readonly required?: boolean }>
    }
  }
  readonly jobs: {
    readonly package: {
      readonly environment?: string
      readonly env?: Record<string, string>
      readonly steps: readonly WorkflowStep[]
    }
  }
}

const WORKFLOW_PATH = resolve(import.meta.dirname, `../../../.github/workflows/${SIGNED_WORKFLOW_FILE}`)
const workflow = yaml.load(readFileSync(WORKFLOW_PATH, 'utf8')) as SignedWorkflow

describe('moran-windows-signing-cli helpers', () => {
  it('parses HTTPS and SSH GitHub remote URLs', () => {
    expect(parseGitHubRepository('https://github.com/mulkib0/morancode.git')).toBe('mulkib0/morancode')
    expect(parseGitHubRepository('https://github.com/mulkib0/morancode')).toBe('mulkib0/morancode')
    expect(parseGitHubRepository('git@github.com:mulkib0/morancode.git')).toBe('mulkib0/morancode')
    expect(parseGitHubRepository('ssh://git@github.com/mulkib0/morancode.git')).toBe('mulkib0/morancode')
    expect(parseGitHubRepository('https://example.com/org/repo.git')).toBeUndefined()
    expect(parseGitHubRepository(undefined)).toBeUndefined()
  })

  it('validates secret values against empty inputs and dotenv-breaking characters', () => {
    expect(validateSigningSecretValue('ESIGNER_USERNAME', 'user@example.com')).toBe('user@example.com')
    expect(validateSigningSecretValue('ESIGNER_CREDENTIAL_ID', '')).toBe('')
    expect(validateSigningSecretValue('ESIGNER_CREDENTIAL_ID', '  abc-123_def  ')).toBe('abc-123_def')
    expect(() => validateSigningSecretValue('ESIGNER_PASSWORD', '')).toThrow(/비어 있습니다/u)
    expect(() => validateSigningSecretValue('ESIGNER_PASSWORD', '   ')).toThrow(/공백/u)
    expect(() => validateSigningSecretValue('ESIGNER_PASSWORD', "bad'quote")).toThrow(/작은따옴표/u)
    expect(() => validateSigningSecretValue('ESIGNER_TOTP_SECRET', 'line1\nline2')).toThrow(/줄바꿈/u)
    expect(() => validateSigningSecretValue('ESIGNER_CREDENTIAL_ID', 'two words')).toThrow(/ESIGNER_CREDENTIAL_ID/u)
  })

  it('extracts credential IDs from CodeSignTool output', () => {
    const output = [
      'Credential IDs available:',
      '- 11111111-2222-3333-4444-555555555555',
      '- cert_abc-123',
      'Done.',
    ].join('\n')
    expect(parseCodeSignToolCredentialIds(output)).toEqual([
      '11111111-2222-3333-4444-555555555555',
      'cert_abc-123',
    ])
    expect(parseCodeSignToolCredentialIds('Error: invalid credentials')).toEqual([])
  })

  it('selects only the newest non-expired same-repo cache artifact on main', () => {
    const chosen = selectSignatureCacheArtifact([
      {
        id: 1,
        expired: true,
        created_at: '2026-12-30T00:00:00Z',
        workflow_run: { id: 100, head_branch: 'main', head_repository_id: 1, repository_id: 1 },
      },
      {
        id: 2,
        expired: false,
        created_at: '2026-12-29T00:00:00Z',
        workflow_run: { id: 101, head_branch: 'main', head_repository_id: 2, repository_id: 1 },
      },
      {
        id: 3,
        expired: false,
        created_at: '2026-12-29T00:00:00Z',
        workflow_run: { id: 102, head_branch: 'feature', head_repository_id: 1, repository_id: 1 },
      },
      {
        id: 4,
        expired: false,
        created_at: '2026-12-20T00:00:00Z',
        workflow_run: { id: 103, head_branch: 'main', head_repository_id: 1, repository_id: 1 },
      },
      {
        id: 5,
        expired: false,
        created_at: '2026-12-25T00:00:00Z',
        workflow_run: { id: 104, head_branch: 'main', head_repository_id: 1, repository_id: 1 },
      },
    ], 'main')
    expect(chosen?.id).toBe(5)
    expect(recommendSigningLimit(chosen)).toBe('20')
    expect(recommendSigningLimit(undefined)).toBe('200')
  })

  it('parses CLI arguments and builds gh workflow dispatch argv', () => {
    expect(parseSigningCliArguments(['--', 'run', '--check', '--ref', 'main', '--yes'])).toEqual({
      help: false,
      command: 'run',
      check: true,
      ref: 'main',
      limit: undefined,
      compression: '7',
      runner: 'windows-2025',
      watch: true,
      download: undefined,
      yes: true,
      repo: undefined,
      skipLocalCheck: false,
    })
    expect(parseSigningCliArguments(['setup', '--skip-local-check', '--repo', 'org/app'])).toMatchObject({
      command: 'setup',
      skipLocalCheck: true,
      repo: 'org/app',
    })
    expect(parseSigningCliArguments(['run', '--limit', '200', '--compression', '3', '--runner', 'windows-2022', '--no-watch', '--download', './out'])).toMatchObject({
      command: 'run',
      limit: '200',
      compression: '3',
      runner: 'windows-2022',
      watch: false,
      download: './out',
    })
    expect(parseSigningCliArguments(['--help']).help).toBe(true)
    expect(() => parseSigningCliArguments(['unknown'])).toThrow(/알 수 없는 명령/u)
    expect(() => parseSigningCliArguments(['run', '--limit', 'abc'])).toThrow(/--limit/u)
    expect(() => parseSigningCliArguments(['run', '--compression', '5'])).toThrow(/--compression/u)
    expect(() => parseSigningCliArguments(['run', '--runner', 'windows-2019'])).toThrow(/--runner/u)

    expect(buildWorkflowDispatchArguments({
      repo: 'mulkib0/morancode',
      ref: 'main',
      limit: '200',
      compression: '7',
      runner: 'windows-2025',
      checkOnly: true,
    })).toEqual([
      'workflow', 'run', SIGNED_WORKFLOW_FILE,
      '--repo', 'mulkib0/morancode',
      '--ref', 'main',
      '-f', 'source_ref=main',
      '-f', 'signing_limit=200',
      '-f', 'compression_level=7',
      '-f', 'runner=windows-2025',
      '-f', 'check_only=true',
    ])
  })
})

describe('moran-windows-signed workflow contract', () => {
  it('protects secrets behind windows-signing and matches CLI CodeSignTool pins', () => {
    const { package: job } = workflow.jobs
    expect(job.environment).toBe(SIGNING_ENVIRONMENT)
    expect(JSON.stringify(job.env ?? {})).not.toContain('runner.')
    expect(job.env?.CODESIGNTOOL_URL).toBe(CODESIGNTOOL_URL)
    expect(job.env?.CODESIGNTOOL_SHA256).toBe(CODESIGNTOOL_SHA256)

    const { inputs } = workflow.on.workflow_dispatch
    expect(Object.keys(inputs)).toEqual(['source_ref', 'signing_limit', 'compression_level', 'runner', 'check_only'])
    expect(inputs.check_only).toMatchObject({ type: 'boolean', default: false })
  })

  it('runs certificate verification and cleanup on check_only while skipping build and upload', () => {
    const steps = workflow.jobs.package.steps
    const byName = (prefix: string) => {
      const step = steps.find(candidate => candidate.name?.startsWith(prefix))
      expect(step, `missing step starting with ${prefix}`).toBeDefined()
      return step!
    }

    const certStep = byName('5. ')
    expect(certStep.if).toBeUndefined()
    expect(certStep.env?.ES_USERNAME).toBe('${{ secrets.ESIGNER_USERNAME }}')
    expect(certStep.env?.ES_PASSWORD).toBe('${{ secrets.ESIGNER_PASSWORD }}')
    expect(certStep.env?.ES_TOTP_SECRET).toBe('${{ secrets.ESIGNER_TOTP_SECRET }}')
    expect(certStep.run).toContain('ES_TOTP_SECRET')

    expect(byName('5b. ').if).toBe('inputs.check_only == true')

    for (const prefix of ['2. ', '3. ', '6. ', '7. ', '8. ', '9. ', '10. ', '11. ', '12. ', '13. ', '14. ', '17. ', '18. ', '19. ', '21. ', '22. ']) {
      expect(byName(prefix).if, `step ${prefix} should skip on check_only`).toContain('inputs.check_only != true')
    }

    const cleanup = byName('15. ')
    expect(cleanup.if).toBe('always()')
    expect(cleanup.run).toContain('.env.windows')
    expect(cleanup.run).toContain('logs')

    for (const step of steps.filter(candidate => candidate.uses?.startsWith('actions/upload-artifact@'))) {
      const pathSpec = typeof step.with?.path === 'string' ? step.with.path : ''
      expect(pathSpec).not.toContain('.env.windows')
      expect(pathSpec).not.toContain('CODESIGNTOOL_DIR')
      expect(pathSpec).not.toContain('/logs')
    }
  })
})
