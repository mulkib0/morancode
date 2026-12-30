/**
 * One-command helper for configuring, inspecting, checking, and running
 * the MoRanCode Desktop Windows x64 SSL.com eSigner CodeSignTool workflow.
 *
 * Intentionally has no shebang and no executable mode to satisfy repository
 * entrypoint checks; invoke via `pnpm run sign:win*` or `node scripts/...`.
 */

import { execFileSync } from 'node:child_process'
import { createHash, X509Certificate } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { createInterface } from 'node:readline'
import { parseArgs } from 'node:util'
import { resolveWindowsUpdatePublisher } from './windows-sign.mjs'

/** GitHub Environment that protects production SSL.com secrets on `main`. */
export const SIGNING_ENVIRONMENT = 'windows-signing'

/** Workflow filename executed on `main` for signed Windows installers. */
export const SIGNED_WORKFLOW_FILE = 'moran-windows-signed.yml'

/** Artifact name carrying the rolling Windows signature cache across runs. */
export const SIGNATURE_CACHE_ARTIFACT = 'moran-windows-signature-cache'

/** Default GitHub repository slug. */
export const DEFAULT_REPOSITORY = 'mulkib0/morancode'

/** Required secrets stored in the `windows-signing` GitHub Environment. */
export const REQUIRED_SIGNING_SECRETS = [
  'ESIGNER_USERNAME',
  'ESIGNER_PASSWORD',
  'ESIGNER_TOTP_SECRET',
]

/** Optional secrets stored in the `windows-signing` GitHub Environment. */
export const OPTIONAL_SIGNING_SECRETS = [
  'ESIGNER_CREDENTIAL_ID',
]

/** CodeSignTool release archive used by `moran-windows-signed.yml`. */
export const CODESIGNTOOL_URL = 'https://github.com/SSLcom/CodeSignTool/releases/download/v1.3.2/CodeSignTool-v1.3.2.zip'

/** Expected SHA-256 digest of {@link CODESIGNTOOL_URL}. */
export const CODESIGNTOOL_SHA256 = 'f14b1e1ef14bfa1fd00279c363aab0debbf5dcfba0e4bcdce5d22bb771de0e3a'

const SUPPORTED_COMPRESSIONS = new Set(['3', '7'])
const SUPPORTED_RUNNERS = new Set(['windows-2025', 'windows-2022'])

/**
 * Extract `owner/repo` from a GitHub HTTPS or SSH remote URL.
 *
 * @param {string | undefined} remoteUrl Git remote URL.
 * @returns {string | undefined} Normalized `owner/repo` slug, or undefined when unrecognized.
 */
export function parseGitHubRepository(remoteUrl) {
  if (typeof remoteUrl !== 'string') return undefined
  const trimmed = remoteUrl.trim()
  const match = /^(?:https:\/\/github\.com\/|git@github\.com:|ssh:\/\/git@github\.com\/)([^/\s]+)\/([^/\s]+?)(?:\.git)?\/?$/u.exec(trimmed)
  if (match === null) return undefined
  return `${match[1]}/${match[2]}`
}

/**
 * Validate a signing secret value before sending it to GitHub Environment `windows-signing`.
 *
 * @param {string} name Secret environment variable name.
 * @param {string | undefined} value Candidate secret value.
 * @returns {string} Validated value (empty string only for optional secrets).
 */
export function validateSigningSecretValue(name, value) {
  const isOptional = OPTIONAL_SIGNING_SECRETS.includes(name)
  if (value === undefined || value === '') {
    if (isOptional) return ''
    throw new Error(`${name} 값이 비어 있습니다.`)
  }
  if (/['\r\n]/u.test(value)) {
    throw new Error(`${name} 값에 작은따옴표(') 또는 줄바꿈을 넣을 수 없습니다(.env.windows 작은따옴표 규칙).`)
  }
  if (!isOptional && value.trim() === '') {
    throw new Error(`${name} 값이 공백으로만 되어 있습니다.`)
  }
  if (name === 'ESIGNER_CREDENTIAL_ID') {
    const trimmed = value.trim()
    if (trimmed === '') return ''
    if (!/^[\w-]+$/u.test(trimmed)) {
      throw new Error('ESIGNER_CREDENTIAL_ID 는 영문자·숫자·밑줄·하이픈만 허용합니다.')
    }
    return trimmed
  }
  return value
}

/**
 * Parse credential IDs printed by `CodeSignTool get_credential_ids`.
 *
 * @param {string} output Combined stdout/stderr text from CodeSignTool.
 * @returns {string[]} Extracted credential IDs in output order.
 */
export function parseCodeSignToolCredentialIds(output) {
  const ids = []
  for (const line of String(output).split(/\r?\n/u)) {
    const match = /^- ([\w-]+)$/u.exec(line.trim())
    if (match !== null) ids.push(match[1])
  }
  return ids
}

/**
 * Select the newest non-expired signature cache artifact produced on the target branch
 * of the same repository (mirroring `moran-restore-signature-cache.ps1`).
 *
 * @param {readonly { id?: number, expired?: boolean, created_at?: string, size_in_bytes?: number, workflow_run?: { id?: number, head_branch?: string, head_repository_id?: number, repository_id?: number } }[]} artifacts Artifact records from the GitHub Actions API.
 * @param {string} [branch] Branch name allowed to supply cached signatures.
 * @returns {{ id?: number, expired?: boolean, created_at?: string, size_in_bytes?: number, workflow_run?: { id?: number, head_branch?: string, head_repository_id?: number, repository_id?: number } } | undefined} Matching newest artifact, or undefined when cache is cold.
 */
export function selectSignatureCacheArtifact(artifacts, branch = 'main') {
  return [...artifacts]
    .filter(artifact => artifact !== null
      && typeof artifact === 'object'
      && artifact.expired !== true
      && artifact.workflow_run !== undefined
      && artifact.workflow_run.head_branch === branch
      && artifact.workflow_run.head_repository_id !== undefined
      && artifact.workflow_run.head_repository_id === artifact.workflow_run.repository_id)
    .sort((left, right) => Date.parse(right.created_at ?? '') - Date.parse(left.created_at ?? ''))[0]
}

/**
 * Recommend a per-stage new-signature limit based on signature cache availability.
 *
 * @param {object | undefined} cacheArtifact Latest usable cache artifact, if any.
 * @returns {'20' | '200'} `'20'` for a warm cache, `'200'` for a cold cache.
 */
export function recommendSigningLimit(cacheArtifact) {
  return cacheArtifact === undefined ? '200' : '20'
}

/**
 * Parse CLI arguments for `moran-windows-signing-cli.mjs`.
 *
 * @param {readonly string[]} argv Arguments after the script path.
 * @returns {{ help: boolean, command?: 'setup' | 'status' | 'run', check: boolean, ref: string, limit?: string, compression: '3' | '7', runner: 'windows-2025' | 'windows-2022', watch: boolean, download?: string, yes: boolean, repo?: string, skipLocalCheck: boolean }} Parsed CLI invocation.
 */
export function parseSigningCliArguments(argv) {
  const filtered = argv.filter(argument => argument !== '--')
  const { values, positionals } = parseArgs({
    args: filtered,
    allowPositionals: true,
    options: {
      help: { type: 'boolean', short: 'h', default: false },
      check: { type: 'boolean', default: false },
      ref: { type: 'string', default: 'main' },
      limit: { type: 'string' },
      compression: { type: 'string', default: '7' },
      runner: { type: 'string', default: 'windows-2025' },
      'no-watch': { type: 'boolean', default: false },
      download: { type: 'string' },
      yes: { type: 'boolean', short: 'y', default: false },
      repo: { type: 'string' },
      'skip-local-check': { type: 'boolean', default: false },
    },
  })
  if (values.help) {
    return {
      help: true,
      check: false,
      ref: 'main',
      compression: '7',
      runner: 'windows-2025',
      watch: true,
      yes: false,
      skipLocalCheck: false,
    }
  }
  const command = positionals[0]
  if (command !== 'setup' && command !== 'status' && command !== 'run') {
    throw new Error(`알 수 없는 명령입니다: ${JSON.stringify(command ?? '')} (setup | status | run)`)
  }
  if (positionals.length > 1) {
    throw new Error(`추가 인자는 받지 않습니다: ${positionals.slice(1).join(' ')}`)
  }
  const ref = values.ref.trim()
  if (ref === '') throw new Error('--ref 값은 비어 있을 수 없습니다.')
  if (values.limit !== undefined && !/^\d{1,4}$/u.test(values.limit)) {
    throw new Error(`--limit 값은 0~9999 정수여야 합니다: ${values.limit}`)
  }
  if (!SUPPORTED_COMPRESSIONS.has(values.compression)) {
    throw new Error(`--compression 값은 3 또는 7이어야 합니다: ${values.compression}`)
  }
  if (!SUPPORTED_RUNNERS.has(values.runner)) {
    throw new Error(`--runner 값은 windows-2025 또는 windows-2022여야 합니다: ${values.runner}`)
  }
  const compression = values.compression === '3' ? '3' : '7'
  const runner = values.runner === 'windows-2022' ? 'windows-2022' : 'windows-2025'
  const download = values.download?.trim()
  if (values.download !== undefined && (download === undefined || download === '')) {
    throw new Error('--download 값은 비어 있을 수 없습니다.')
  }
  const repo = values.repo?.trim()
  if (values.repo !== undefined && (repo === undefined || !/^[^/\s]+\/[^/\s]+$/u.test(repo))) {
    throw new Error(`--repo 값은 owner/repo 형식이어야 합니다: ${values.repo}`)
  }
  return {
    help: false,
    command,
    check: values.check,
    ref,
    limit: values.limit,
    compression,
    runner,
    watch: !values['no-watch'],
    download,
    yes: values.yes,
    repo,
    skipLocalCheck: values['skip-local-check'],
  }
}

/**
 * Build the `gh workflow run` argv array for {@link SIGNED_WORKFLOW_FILE}.
 *
 * @param {{ repo: string, ref: string, limit: string, compression: '3' | '7', runner: 'windows-2025' | 'windows-2022', checkOnly: boolean }} options Dispatch parameters.
 * @returns {string[]} Argument vector passed to `gh`.
 */
export function buildWorkflowDispatchArguments(options) {
  return [
    'workflow', 'run', SIGNED_WORKFLOW_FILE,
    '--repo', options.repo,
    '--ref', 'main',
    '-f', `source_ref=${options.ref}`,
    '-f', `signing_limit=${options.limit}`,
    '-f', `compression_level=${options.compression}`,
    '-f', `runner=${options.runner}`,
    '-f', `check_only=${options.checkOnly ? 'true' : 'false'}`,
  ]
}

function runGh(args, options = {}) {
  return execFileSync('gh', args, {
    encoding: 'utf8',
    stdio: options.stdio ?? ['ignore', 'pipe', 'pipe'],
    input: options.input,
  })
}

function detectRepository(explicitRepo) {
  if (explicitRepo !== undefined) return explicitRepo
  try {
    const remoteUrl = execFileSync('git', ['remote', 'get-url', 'origin'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    return parseGitHubRepository(remoteUrl) ?? DEFAULT_REPOSITORY
  } catch {
    return DEFAULT_REPOSITORY
  }
}

function assertGhReady() {
  try {
    runGh(['auth', 'status'])
  } catch {
    throw new Error('GitHub CLI(gh) 로그인 상태를 확인하세요: `gh auth login` 후 다시 실행합니다.')
  }
}

function assertEnvironmentExists(repo) {
  try {
    runGh(['api', `repos/${repo}/environments/${SIGNING_ENVIRONMENT}`])
  } catch {
    throw new Error(`저장소 ${repo}에 GitHub Environment "${SIGNING_ENVIRONMENT}"가 없습니다.`)
  }
}

function listEnvironmentSecretNames(repo) {
  const raw = runGh(['secret', 'list', '--env', SIGNING_ENVIRONMENT, '--repo', repo, '--json', 'name'])
  const parsed = JSON.parse(raw)
  if (!Array.isArray(parsed)) return []
  return parsed
    .map(item => (item !== null && typeof item === 'object' && typeof item.name === 'string' ? item.name : undefined))
    .filter(name => name !== undefined)
}

function fetchSignedWorkflow(repo) {
  try {
    const raw = runGh(['api', `repos/${repo}/actions/workflows/${SIGNED_WORKFLOW_FILE}`])
    const parsed = JSON.parse(raw)
    if (parsed !== null && typeof parsed === 'object') {
      return {
        exists: true,
        state: typeof parsed.state === 'string' ? parsed.state : 'unknown',
        name: typeof parsed.name === 'string' ? parsed.name : SIGNED_WORKFLOW_FILE,
      }
    }
  } catch {
    // Workflow not yet present on the default branch.
  }
  return { exists: false, state: 'missing', name: SIGNED_WORKFLOW_FILE }
}

function fetchLatestCacheArtifact(repo, branch = 'main') {
  const raw = runGh(['api', `repos/${repo}/actions/artifacts?name=${SIGNATURE_CACHE_ARTIFACT}&per_page=100`])
  const parsed = JSON.parse(raw)
  const artifacts = parsed !== null && typeof parsed === 'object' && Array.isArray(parsed.artifacts) ? parsed.artifacts : []
  return selectSignatureCacheArtifact(artifacts, branch)
}

function fetchLatestWorkflowRun(repo) {
  const raw = runGh([
    'run', 'list',
    '--workflow', SIGNED_WORKFLOW_FILE,
    '--repo', repo,
    '--limit', '1',
    '--json', 'databaseId,status,conclusion,createdAt,headBranch,url,event',
  ])
  const parsed = JSON.parse(raw)
  if (!Array.isArray(parsed) || parsed.length === 0) return undefined
  return parsed[0]
}

function findJavaExecutable() {
  const javaHome = process.env.JAVA_HOME?.trim()
  if (javaHome) {
    const candidate = join(javaHome, 'bin', process.platform === 'win32' ? 'java.exe' : 'java')
    if (existsSync(candidate)) return candidate
  }
  try {
    const command = process.platform === 'win32' ? 'where' : 'which'
    const output = execFileSync(command, ['java'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })
    const firstLine = output.split(/\r?\n/u).map(line => line.trim()).find(line => line !== '')
    if (firstLine && existsSync(firstLine)) return firstLine
  } catch {
    // Java is optional for the local certificate preflight.
  }
  return undefined
}

async function promptVisible(question) {
  const rl = createInterface({ input: process.stdin, output: process.stdout })
  try {
    return await new Promise((resolvePromise) => {
      rl.question(question, answer => resolvePromise(answer))
    })
  } finally {
    rl.close()
  }
}

async function promptHidden(question) {
  if (!process.stdin.isTTY || typeof process.stdin.setRawMode !== 'function') {
    return promptVisible(question)
  }
  process.stdout.write(question)
  const input = process.stdin
  const wasRaw = input.isRaw
  input.setRawMode(true)
  input.resume()
  input.setEncoding('utf8')
  let value = ''
  return new Promise((resolvePromise, reject) => {
    const cleanup = () => {
      input.removeListener('data', onData)
      input.setRawMode(Boolean(wasRaw))
      input.pause()
    }
    const onData = (chunk) => {
      for (const char of String(chunk)) {
        if (char === '\r' || char === '\n') {
          process.stdout.write('\n')
          cleanup()
          resolvePromise(value)
          return
        }
        if (char === '\u0003') {
          process.stdout.write('\n')
          cleanup()
          reject(new Error('사용자가 입력을 취소했습니다.'))
          return
        }
        if (char === '\u0004') {
          process.stdout.write('\n')
          cleanup()
          resolvePromise(value)
          return
        }
        if (char === '\u007f' || char === '\b') {
          if (value.length > 0) value = value.slice(0, -1)
          continue
        }
        value += char
      }
    }
    input.on('data', onData)
  })
}

async function confirm(question, defaultYes = false) {
  const suffix = defaultYes ? ' [Y/n] ' : ' [y/N] '
  const answer = (await promptVisible(`${question}${suffix}`)).trim().toLowerCase()
  if (answer === '') return defaultYes
  return answer === 'y' || answer === 'yes'
}

function formatMib(bytes) {
  if (typeof bytes !== 'number' || !Number.isFinite(bytes)) return '?'
  return `${(bytes / (1024 * 1024)).toFixed(1)} MiB`
}

async function runLocalCertificateCheck(javaPath, credentials) {
  const tempRoot = mkdtempSync(join(tmpdir(), 'moran-esigner-check-'))
  try {
    const zipPath = join(tempRoot, 'codesigntool.zip')
    const toolDir = join(tempRoot, 'CodeSignTool')
    const certDir = join(tempRoot, 'certificates')
    mkdirSync(toolDir, { recursive: true })
    mkdirSync(certDir, { recursive: true })

    console.log('• CodeSignTool v1.3.2 내려받는 중(서명 0회 소비)...')
    const response = await fetch(CODESIGNTOOL_URL)
    if (!response.ok) {
      throw new Error(`CodeSignTool 다운로드 실패: HTTP ${String(response.status)}`)
    }
    const archive = Buffer.from(await response.arrayBuffer())
    const digest = createHash('sha256').update(archive).digest('hex')
    if (digest !== CODESIGNTOOL_SHA256) {
      throw new Error(`CodeSignTool SHA-256 불일치: ${digest}`)
    }
    writeFileSync(zipPath, archive)

    const extractModule = await import('extract-zip')
    await extractModule.default(zipPath, { dir: toolDir })
    const jars = readdirSync(join(toolDir, 'jar')).filter(name => /^code_sign_tool-[\w.-]+\.jar$/u.test(name))
    if (jars.length !== 1) throw new Error('CodeSignTool jar 파일을 정확히 하나 찾지 못했습니다.')
    const jarPath = join(toolDir, 'jar', jars[0])
    const env = { ...process.env, CODE_SIGN_TOOL_PATH: toolDir }

    let credentialId = credentials.credentialId
    if (!credentialId) {
      console.log('• eSigner credential ID 조회 중...')
      const listOutput = execFileSync(javaPath, [
        '-jar', jarPath, 'get_credential_ids',
        `-username=${credentials.username}`,
        `-password=${credentials.password}`,
      ], { cwd: toolDir, env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })
      const ids = parseCodeSignToolCredentialIds(listOutput)
      if (ids.length === 0) {
        throw new Error('eSigner에서 credential ID를 찾지 못했습니다. 계정 이름·비밀번호·eSigner 등록 상태를 확인하세요.')
      }
      if (ids.length > 1) {
        throw new Error(`계정에 인증서가 ${String(ids.length)}개 있습니다. ESIGNER_CREDENTIAL_ID를 직접 지정해 주세요.`)
      }
      credentialId = ids[0]
    }

    console.log('• eSigner 인증서(0.cer) 조회 중...')
    const certsOutput = execFileSync(javaPath, [
      '-jar', jarPath, 'get_certs',
      `-username=${credentials.username}`,
      `-password=${credentials.password}`,
      `-credential_id=${credentialId}`,
      `-output_dir_path=${certDir}`,
    ], { cwd: toolDir, env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })

    const leafPath = join(certDir, '0.cer')
    if (!existsSync(leafPath)) {
      const errorLines = certsOutput.split(/\r?\n/u).filter(line => /error/iu.test(line))
      const detail = errorLines.length > 0 ? `: ${errorLines.join(' | ')}` : ''
      throw new Error(`CodeSignTool get_certs가 0.cer 파일을 만들지 못했습니다${detail}`)
    }
    const cert = new X509Certificate(readFileSync(leafPath))
    const subject = cert.toLegacyObject().subject
    const pick = value => (typeof value === 'string' ? value : '')
    const cn = pick(subject.CN)
    const org = pick(subject.O)
    const country = pick(subject.C)
    const thumbprint = cert.fingerprint.replaceAll(':', '')
    const now = Date.now()
    const validNow = now >= Date.parse(cert.validFrom) && now <= Date.parse(cert.validTo)
    const isCodeSigning = cert.keyUsage?.includes('1.3.6.1.5.5.7.3.3') === true

    console.log('\n[로컬 인증서 확인 결과 — 서명 0회 소비]')
    console.log(`  CN: ${cn || '(없음)'}`)
    console.log(`  O : ${org || '(없음)'}`)
    console.log(`  C : ${country || '(없음)'}`)
    console.log(`  지문: ${thumbprint}`)
    console.log(`  유효기간: ${cert.validFrom} ~ ${cert.validTo} (${validNow ? '유효' : '유효하지 않음'})`)
    console.log(`  코드 서명 EKU: ${isCodeSigning ? '예' : '아니오'} / CA 여부: ${cert.ca ? '예' : '아니오'}`)

    if (cert.ca || !isCodeSigning) {
      throw new Error('코드 서명용 일반(non-CA) 인증서가 아닙니다.')
    }
    if (!validNow) {
      throw new Error('현재 시점에 유효한 인증서가 아닙니다.')
    }
    try {
      const publisher = resolveWindowsUpdatePublisher(leafPath)
      console.log(`  업데이터 게시자 고정값: ${publisher}`)
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      console.error(`\n⚠ 중요 경고: IV 인증서 주체(Subject) 검증 실패 — ${message}`)
      console.error('  패키징의 resolveWindowsUpdatePublisher 는 CN·O·C 셋 다 비어 있지 않아야 통과합니다.')
      console.error('  실제 인증서에 O(조직) 항목이 없으면 코드 수정이 필요합니다. 비밀값 저장은 계속할 수 있습니다.')
      return { ok: false, credentialId, missingPublisherAttribute: true }
    }
    return { ok: true, credentialId, missingPublisherAttribute: false }
  } finally {
    rmSync(tempRoot, { recursive: true, force: true })
  }
}

async function runSetup(options) {
  const repo = detectRepository(options.repo)
  assertGhReady()
  assertEnvironmentExists(repo)

  const existing = listEnvironmentSecretNames(repo)
  console.log(`\n저장소: ${repo} / GitHub Environment: ${SIGNING_ENVIRONMENT}`)
  console.log(`현재 등록된 비밀값: ${existing.length > 0 ? existing.join(', ') : '(없음)'}\n`)
  console.log('SSL.com eSigner 계정 정보를 입력합니다. 입력 값은 파일·명령줄·채팅에 남기지 않고')
  console.log(`stdin 으로 GitHub Environment "${SIGNING_ENVIRONMENT}" 비밀값에만 직접 저장합니다.\n`)

  const username = validateSigningSecretValue('ESIGNER_USERNAME', await promptVisible('ESIGNER_USERNAME (SSL.com 계정 이메일): '))
  const password = validateSigningSecretValue('ESIGNER_PASSWORD', await promptHidden('ESIGNER_PASSWORD (입력 내용 숨김): '))
  const totpSecret = validateSigningSecretValue('ESIGNER_TOTP_SECRET', await promptHidden('ESIGNER_TOTP_SECRET (eSigner OTP Secret, 입력 내용 숨김): '))
  const credentialId = validateSigningSecretValue(
    'ESIGNER_CREDENTIAL_ID',
    await promptVisible('ESIGNER_CREDENTIAL_ID (인증서가 1개면 Enter로 생략): '),
  )

  if (!options.skipLocalCheck) {
    const javaPath = findJavaExecutable()
    if (javaPath === undefined) {
      console.log('\nℹ 로컬에 java 가 없어 사전 인증서 확인을 건너뜁니다. GitHub Actions --check 로 확인할 수 있습니다.')
    } else if (await confirm('\n로컬 CodeSignTool 로 인증서(CN·O·C·만료)를 무료로 먼저 확인할까요? (서명 0회 소비)', true)) {
      await runLocalCertificateCheck(javaPath, { username, password, credentialId })
    }
  }

  console.log(`\nGitHub Environment "${SIGNING_ENVIRONMENT}" 비밀값 저장 중...`)
  const entries = [
    ['ESIGNER_USERNAME', username],
    ['ESIGNER_PASSWORD', password],
    ['ESIGNER_TOTP_SECRET', totpSecret],
    ...(credentialId === '' ? [] : [['ESIGNER_CREDENTIAL_ID', credentialId]]),
  ]
  for (const [name, value] of entries) {
    runGh(['secret', 'set', name, '--env', SIGNING_ENVIRONMENT, '--repo', repo], {
      input: value,
      stdio: ['pipe', 'inherit', 'inherit'],
    })
    console.log(`  ✓ ${name} 저장 완료`)
  }

  const workflow = fetchSignedWorkflow(repo)
  if (workflow.exists && workflow.state === 'active') {
    if (await confirm('\n바로 GitHub Actions 사전 점검(check_only=true, 서명 0회, 약 30초)을 돌릴까요?', true)) {
      await runDispatch({
        ...options,
        repo,
        check: true,
        yes: true,
      })
    }
  } else {
    console.log(`\nℹ ${SIGNED_WORKFLOW_FILE} 워크플로가 아직 기본 브랜치(main)에 활성화되지 않아 자동 점검을 건너뜁니다.`)
  }
}

function runStatus(options) {
  const repo = detectRepository(options.repo)
  assertGhReady()
  assertEnvironmentExists(repo)

  const workflow = fetchSignedWorkflow(repo)
  const secretNames = new Set(listEnvironmentSecretNames(repo))
  const missing = REQUIRED_SIGNING_SECRETS.filter(name => !secretNames.has(name))
  const cache = fetchLatestCacheArtifact(repo, 'main')
  const recommendedLimit = recommendSigningLimit(cache)
  const latestRun = workflow.exists ? fetchLatestWorkflowRun(repo) : undefined

  console.log(`\n[MoRanCode Windows 서명 상태 · ${repo}]`)
  console.log(`• 워크플로(${SIGNED_WORKFLOW_FILE}): ${workflow.exists ? `${workflow.state} (${workflow.name})` : 'main에 아직 없음'}`)
  console.log(`• Environment(${SIGNING_ENVIRONMENT}): 존재`)
  for (const name of REQUIRED_SIGNING_SECRETS) {
    console.log(`  - ${name}: ${secretNames.has(name) ? '설정됨' : '미설정'}`)
  }
  for (const name of OPTIONAL_SIGNING_SECRETS) {
    console.log(`  - ${name} (선택): ${secretNames.has(name) ? '설정됨' : '미설정(단일 인증서면 불필요)'}`)
  }
  if (cache === undefined) {
    console.log(`• 서명 캐시(${SIGNATURE_CACHE_ARTIFACT}): 없음 (첫 실행/빈 캐시 → 권장 --limit ${recommendedLimit})`)
  } else {
    const runId = cache.workflow_run?.id ?? '?'
    console.log(`• 서명 캐시(${SIGNATURE_CACHE_ARTIFACT}): 있음 (실행 ${String(runId)}, ${cache.created_at ?? '?'}, ${formatMib(cache.size_in_bytes)} → 권장 --limit ${recommendedLimit})`)
  }
  if (latestRun === undefined) {
    console.log('• 최근 실행: 없음')
  } else {
    const result = latestRun.conclusion || latestRun.status || '?'
    console.log(`• 최근 실행: #${String(latestRun.databaseId)} (${String(result)}, ${String(latestRun.event)}, ${String(latestRun.createdAt)})`)
    if (typeof latestRun.url === 'string') console.log(`  ${latestRun.url}`)
  }

  if (missing.length > 0) {
    console.log(`\n다음 단계: \`pnpm run sign:win:setup\` 을 실행해 ${missing.join(', ')} 을(를) 등록하세요.`)
  } else if (workflow.exists && workflow.state === 'active') {
    console.log('\n준비 완료! `pnpm run sign:win:check` (서명 0회 점검) 또는 `pnpm run sign:win` (서명 빌드)을 바로 실행할 수 있습니다.')
  }
}

async function waitForNewRunId(repo, startedAtMs) {
  const deadline = Date.now() + 30_000
  while (Date.now() < deadline) {
    const raw = runGh([
      'run', 'list',
      '--workflow', SIGNED_WORKFLOW_FILE,
      '--event', 'workflow_dispatch',
      '--repo', repo,
      '--limit', '5',
      '--json', 'databaseId,createdAt,url,status',
    ])
    const runs = JSON.parse(raw)
    if (Array.isArray(runs)) {
      const candidate = runs.find(run => run !== null && typeof run === 'object'
        && typeof run.createdAt === 'string'
        && Date.parse(run.createdAt) >= startedAtMs - 5_000)
      if (candidate !== undefined && typeof candidate.databaseId === 'number') {
        return { id: candidate.databaseId, url: typeof candidate.url === 'string' ? candidate.url : undefined }
      }
    }
    await new Promise(resolvePromise => setTimeout(resolvePromise, 2_000))
  }
  return undefined
}

async function runDispatch(options) {
  const repo = detectRepository(options.repo)
  assertGhReady()
  assertEnvironmentExists(repo)

  const workflow = fetchSignedWorkflow(repo)
  if (!workflow.exists || workflow.state !== 'active') {
    throw new Error(`${SIGNED_WORKFLOW_FILE} 워크플로가 기본 브랜치(main)에 활성화되어 있지 않습니다(현재 상태: ${workflow.state}).`)
  }
  const secretNames = new Set(listEnvironmentSecretNames(repo))
  const missing = REQUIRED_SIGNING_SECRETS.filter(name => !secretNames.has(name))
  if (missing.length > 0) {
    throw new Error(`Environment "${SIGNING_ENVIRONMENT}"에 필수 비밀값이 없습니다(${missing.join(', ')}). 먼저 \`pnpm run sign:win:setup\` 을 실행하세요.`)
  }

  let cache
  let limit = options.limit
  if (!options.check) {
    cache = fetchLatestCacheArtifact(repo, 'main')
    limit ??= recommendSigningLimit(cache)
  } else {
    limit ??= '20'
  }

  console.log(`\n[MoRanCode Windows 서명 실행 요약 · ${repo}]`)
  console.log(`• 모드: ${options.check ? '사전 점검(check_only=true, 서명 0회 소비)' : '전체 서명 빌드 및 패키징'}`)
  console.log(`• 소스 ref: ${options.ref}`)
  console.log(`• 러너: ${options.runner}`)
  console.log(`• 압축 등급: ${options.compression}`)
  console.log(`• 새 서명 상한(signing_limit): ${limit}`)
  if (!options.check) {
    if (cache === undefined) {
      console.log('• 서명 캐시: 없음 (첫 실행/빈 캐시 → 런타임·빌더 포함 약 150~165회 서명 예상; 30일 무료 체험 기간 내 무제한 무료)')
    } else {
      console.log(`• 서명 캐시: 있음 (실행 ${String(cache.workflow_run?.id ?? '?')}, ${formatMib(cache.size_in_bytes)} → 약 3회 서명 예상)`)
    }
  }

  if (!options.yes) {
    if (!(await confirm('\n진행할까요?', false))) {
      console.log('취소했습니다.')
      return
    }
  }

  const dispatchArgs = buildWorkflowDispatchArguments({
    repo,
    ref: options.ref,
    limit,
    compression: options.compression,
    runner: options.runner,
    checkOnly: options.check,
  })
  const startedAtMs = Date.now()
  runGh(dispatchArgs, { stdio: ['ignore', 'inherit', 'inherit'] })
  console.log('• 워크플로 실행 요청 완료. 새 실행 ID를 찾는 중...')

  const run = await waitForNewRunId(repo, startedAtMs)
  if (run === undefined) {
    console.log('ℹ 30초 안에 실행 ID를 찾지 못했습니다. `gh run list --workflow moran-windows-signed.yml` 로 확인하세요.')
    return
  }
  console.log(`• 실행 ID: ${String(run.id)}${run.url ? `\n• URL: ${run.url}` : ''}`)

  if (!options.watch) return
  runGh(['run', 'watch', String(run.id), '--repo', repo, '--exit-status'], {
    stdio: ['ignore', 'inherit', 'inherit'],
  })

  if (!options.check && options.download !== undefined) {
    mkdirSync(options.download, { recursive: true })
    console.log(`\n• 서명 설치 파일 artifact 내려받는 중 → ${options.download}`)
    runGh([
      'run', 'download', String(run.id),
      '--repo', repo,
      '--pattern', 'moran-windows-x64-signed-*',
      '--dir', options.download,
    ], { stdio: ['ignore', 'inherit', 'inherit'] })
    const downloaded = readdirSync(options.download)
    console.log(`• 받은 파일: ${downloaded.join(', ')}`)
    console.log('\n다음 단계(선택):')
    console.log(`  1) 다른 러너에서 서명·설치 스모크: gh workflow run moran-windows-install-smoke.yml --repo ${repo} -f run_id=${String(run.id)}`)
    console.log(`  2) 자동 업데이트 피드 파일 생성: node apps/desktop/scripts/moran-update-feed-file.mjs --installer <exe> --blockmap <exe.blockmap> --out <dir>`)
  }
}

function printHelp() {
  console.log(`사용법:
  pnpm run sign:win:setup [--skip-local-check] [--repo owner/repo]
  pnpm run sign:win:status [--repo owner/repo]
  pnpm run sign:win:check [--ref main] [--repo owner/repo]
  pnpm run sign:win [--ref main] [--limit N] [--compression 3|7] [--runner windows-2025|windows-2022] [--no-watch] [--download DIR] [--yes] [--repo owner/repo]

명령:
  setup   SSL.com eSigner 비밀값을 GitHub Environment "${SIGNING_ENVIRONMENT}"에 안전하게 저장(필요 시 로컬 무료 인증서 확인 포함)
  status  워크플로·비밀값·서명 캐시·최근 실행 상태 확인
  run     ${SIGNED_WORKFLOW_FILE} 수동 실행 (--check 로 서명 0회 사전 점검 가능)`)
}

async function main() {
  const options = parseSigningCliArguments(process.argv.slice(2))
  if (options.help) {
    printHelp()
    return
  }
  if (options.command === 'setup') {
    await runSetup(options)
    return
  }
  if (options.command === 'status') {
    runStatus(options)
    return
  }
  await runDispatch(options)
}

if (process.argv[1] !== undefined && resolve(process.argv[1]) === resolve(import.meta.filename)) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : String(error))
    process.exitCode = 1
  })
}
