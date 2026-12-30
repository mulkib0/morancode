import { execFile } from 'node:child_process'
import { X509Certificate } from 'node:crypto'
import { readdirSync, readFileSync, realpathSync, statSync } from 'node:fs'
import { open, rename } from 'node:fs/promises'
import { dirname, extname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import wineVmModule from 'app-builder-lib/out/vm/WineVm.js'
import { beginWindowsSigningAttempt } from './windows-signing-state.mjs'
import { completeWindowsSignature, normalizeWindowsSignature } from './windows-timestamp.mjs'
import { failPackagingRun, recordPackagingEvent } from './packaging-run.mjs'
import { codeSignToolArguments } from './windows-codesigntool-arguments.mjs'

// MoRan: 인자 모듈은 서명 캐시 신원에 들어가는 파일이라 따로 둔다. 쓰는 쪽은 지금처럼 여기서 가져간다.
export { codeSignToolArguments }

const execFileAsync = promisify(execFile)
const { WineVmManager } = wineVmModule
const CODE_SIGNING_EKU = '1.3.6.1.5.5.7.3.3'
const NSIS_RUN_AS_INVOKER = 'RunAsInvoker'
const NSIS_BOOTSTRAP_PATCH = Symbol.for('@deepseek-ai/dsh-desktop/nsis-bootstrap-signing')
const WINDOWS_SIGN_SCRIPT = 'windows-sign.cmd'
const WINDOWS_SIGN_SCRIPT_DIRECTORY = dirname(fileURLToPath(import.meta.url))
const PE_HEADER_READ_SIZE = 4096
const PE32_MAGIC = 0x10B
const PE32_PLUS_MAGIC = 0x20B
const SENSITIVE_ENVIRONMENT_NAME = /(?:KEY|SECRET|TOKEN|PASSWORD)/iu
const WINDOWS_SIGNING_ENVIRONMENT_PREFIX = 'DSH_DESKTOP_WINDOWS_'
// MoRan: eSigner 서명 한 번은 SSL.com 을 다녀온다. 응답이 없을 때 패키징이 끝없이 서지 않게 한다.
const ESIGNER_SIGN_TIMEOUT_MS = 300_000

/**
 * Remove inherited credentials before starting a signing-related subprocess.
 *
 * @param {NodeJS.ProcessEnv} environment Parent environment.
 * @returns {NodeJS.ProcessEnv} Environment without credential-shaped names.
 */
export function scrubWindowsSigningEnvironment(environment) {
  return Object.fromEntries(Object.entries(environment)
    .filter(([name]) => !SENSITIVE_ENVIRONMENT_NAME.test(name)
      && !name.startsWith(WINDOWS_SIGNING_ENVIRONMENT_PREFIX)))
}

/**
 * MoRan: 서명 키가 있는 곳(호스팅 러너에는 USB 토큰을 꽂을 수 없다).
 * - `token`: 업스트림의 SafeNet USB 토큰.
 * - `esigner-cka`: SSL.com eSigner CKA가 Windows 인증서 저장소에 올린 클라우드 키를 signtool이 지문으로 고른다.
 *   자동 모드는 OV·EV 인증서만 된다(SSL.com 답변, 2026-12-14).
 * - `esigner-codesigntool`: SSL.com CodeSignTool(Java)이 서명과 타임스탬프를 한 번에 붙인다. IV 인증서의 무인 서명은 이 길뿐이다.
 *
 * @param {string | undefined} value `DSH_DESKTOP_WINDOWS_SIGNER` 값. 비면 `token`.
 * @returns {'token' | 'esigner-cka' | 'esigner-codesigntool'} 검증한 서명 방식.
 */
export function resolveWindowsSignerKind(value) {
  const kind = value?.trim() || 'token'
  if (kind !== 'token' && kind !== 'esigner-cka' && kind !== 'esigner-codesigntool') {
    throw new Error('DSH_DESKTOP_WINDOWS_SIGNER must be "token" (SafeNet USB token), "esigner-cka" (SSL.com eSigner CKA) or "esigner-codesigntool" (SSL.com CodeSignTool)')
  }
  return kind
}

/**
 * MoRan: 파일에서 읽은 설정을 서명기 선택지로 옮긴다. 서명기를 만드는 네 곳(설정 검사, 사전 점검, 런타임 서명, 빌더)이 같은 값을 쓴다.
 *
 * @param {NodeJS.ProcessEnv} environment `DSH_DESKTOP_WINDOWS_*` 설정이 든 환경.
 * @returns {{ signer: string | undefined, certificateFile: string | undefined, signTool: string | undefined, tokenPin: string | undefined, keyContainer: string | undefined, codeSignTool: { java: string | undefined, directory: string | undefined, username: string | undefined, password: string | undefined, totpSecret: string | undefined, credentialId: string | undefined } }} 서명기 선택지.
 */
export function windowsSignerOptions(environment) {
  return {
    signer: environment.DSH_DESKTOP_WINDOWS_SIGNER,
    certificateFile: environment.DSH_DESKTOP_WINDOWS_CER_FILE,
    signTool: environment.DSH_DESKTOP_WINDOWS_SIGNTOOL,
    tokenPin: environment.DSH_DESKTOP_WINDOWS_TOKEN_PIN,
    keyContainer: environment.DSH_DESKTOP_WINDOWS_KEY_CONTAINER,
    codeSignTool: {
      java: environment.DSH_DESKTOP_WINDOWS_CODESIGNTOOL_JAVA,
      directory: environment.DSH_DESKTOP_WINDOWS_CODESIGNTOOL_DIR,
      username: environment.DSH_DESKTOP_WINDOWS_ESIGNER_USERNAME,
      password: environment.DSH_DESKTOP_WINDOWS_ESIGNER_PASSWORD,
      totpSecret: environment.DSH_DESKTOP_WINDOWS_ESIGNER_TOTP_SECRET,
      credentialId: environment.DSH_DESKTOP_WINDOWS_ESIGNER_CREDENTIAL_ID,
    },
  }
}

// MoRan: CodeSignTool 은 실패해도 종료 코드 0 으로 끝나고 표준 출력에 "Error: …" 를 쓴다. 성공은 이 문구로만 안다.
const CODESIGNTOOL_SUCCESS = 'Code signed successfully'
// MoRan: SSL.com CodeSignTool 은 PE DLL 인 .node·.pyd 확장자를 거절한다. 임시 사본만 .dll 로 바꿔 서명한 뒤 원래 이름으로 되돌린다.
const CODESIGNTOOL_SUPPORTED_PE_EXTENSIONS = new Set([
  '.acm', '.ax', '.cpl', '.dll', '.drv', '.efi', '.exe', '.mui', '.ocx', '.scr', '.sys', '.tsp', '.bin',
])

function resolveCodeSignTool(input) {
  const requireText = (value, name) => {
    if (value === undefined || value.trim() === '') throw new Error(`${name} must be set for the esigner-codesigntool signer`)
    if (/[\0\r\n]/u.test(value)) throw new Error(`${name} cannot contain line breaks`)
    return value
  }
  const javaCandidate = requireText(input?.java, 'DSH_DESKTOP_WINDOWS_CODESIGNTOOL_JAVA').trim()
  const directoryCandidate = requireText(input?.directory, 'DSH_DESKTOP_WINDOWS_CODESIGNTOOL_DIR').trim()
  let java
  let directory
  let jar
  try {
    java = realpathSync(javaCandidate)
    if (!statSync(java).isFile()) throw new Error('not a file')
  }
  catch {
    throw new Error(`DSH_DESKTOP_WINDOWS_CODESIGNTOOL_JAVA is missing or is not a file: ${javaCandidate}`)
  }
  try {
    directory = realpathSync(directoryCandidate)
    const jars = readdirSync(join(directory, 'jar')).filter(name => /^code_sign_tool-[\w.-]+\.jar$/u.test(name))
    if (jars.length !== 1 || !statSync(join(directory, 'conf', 'code_sign_tool.properties')).isFile()) throw new Error('incomplete')
    jar = join(directory, 'jar', jars[0])
  }
  catch {
    throw new Error(`DSH_DESKTOP_WINDOWS_CODESIGNTOOL_DIR must contain exactly one jar/code_sign_tool-*.jar and conf/code_sign_tool.properties: ${directoryCandidate}`)
  }
  const credentialId = input.credentialId?.trim() || undefined
  if (credentialId !== undefined && !/^[\w-]+$/u.test(credentialId)) throw new Error('DSH_DESKTOP_WINDOWS_ESIGNER_CREDENTIAL_ID is not a credential identifier')
  return {
    java, directory, jar, credentialId,
    username: requireText(input.username, 'DSH_DESKTOP_WINDOWS_ESIGNER_USERNAME'),
    password: requireText(input.password, 'DSH_DESKTOP_WINDOWS_ESIGNER_PASSWORD'),
    totpSecret: requireText(input.totpSecret, 'DSH_DESKTOP_WINDOWS_ESIGNER_TOTP_SECRET'),
  }
}

/**
 * MoRan: 서명 캐시 신원에 인증서와 함께 넣을 파일. 서명 결과를 정하는 것만 고른다.
 * - `esigner-codesigntool`: CodeSignTool jar, 그 설정 파일(끝점·TSA), 호출 인자 모듈. signtool 은 서명에 쓰이지 않아 뺀다.
 *   호스팅 러너의 signtool 은 이미지가 바뀌면 달라지는데, 그때마다 전부 다시 서명하면 eSigner 요금이 건당 붙는다.
 * - 그 밖: 업스트림 그대로 signtool 과 서명 스크립트.
 *
 * @param {NodeJS.ProcessEnv} environment `DSH_DESKTOP_WINDOWS_*` 설정이 든 환경.
 * @returns {string[]} 순서가 고정된 파일 경로.
 */
export function windowsSignaturePolicyFiles(environment) {
  const script = name => join(WINDOWS_SIGN_SCRIPT_DIRECTORY, name)
  if (resolveWindowsSignerKind(environment.DSH_DESKTOP_WINDOWS_SIGNER) === 'esigner-codesigntool') {
    const tool = resolveCodeSignTool(windowsSignerOptions(environment).codeSignTool)
    return [tool.jar, join(tool.directory, 'conf', 'code_sign_tool.properties'), script('windows-codesigntool-arguments.mjs')]
  }
  return [resolveSignTool(environment.DSH_DESKTOP_WINDOWS_SIGNTOOL), script(WINDOWS_SIGN_SCRIPT), script('windows-sign.mjs'), script('windows-timestamp.mjs')]
}

function resolveTokenIdentity(input) {
  const keyContainer = input.keyContainer?.trim()
  if (!keyContainer) {
    throw new Error('DSH_DESKTOP_WINDOWS_KEY_CONTAINER must contain the SafeNet private-key container name')
  }
  if (/["\r\n]/u.test(keyContainer)) {
    throw new Error('DSH_DESKTOP_WINDOWS_KEY_CONTAINER cannot contain quotes or line breaks')
  }
  const tokenPin = input.tokenPin
  if (tokenPin === undefined || tokenPin.length === 0) {
    throw new Error('DSH_DESKTOP_WINDOWS_TOKEN_PIN must contain the SafeNet Token Password')
  }
  if (/[\]"\r\n]/u.test(tokenPin)) {
    throw new Error('DSH_DESKTOP_WINDOWS_TOKEN_PIN cannot contain "]", quotes, or line breaks because the SafeNet key-container syntax uses them as delimiters')
  }
  return { keyContainer, tokenPin }
}

function resolveCertificateFile(value) {
  const candidate = value?.trim()
  if (!candidate) {
    throw new Error('DSH_DESKTOP_WINDOWS_CER_FILE must identify the public X.509 leaf certificate file')
  }
  let path
  let certificate
  try {
    path = realpathSync(candidate)
    certificate = new X509Certificate(readFileSync(path))
  }
  catch {
    throw new Error(`Windows code-signing certificate file is missing or invalid: ${candidate}`)
  }
  if (certificate.ca || !certificate.keyUsage?.includes(CODE_SIGNING_EKU)) {
    throw new Error(`Windows code-signing certificate file must contain a non-CA Code Signing certificate: ${path}`)
  }
  return { path, certificate }
}

/**
 * Pin updater verification to the release certificate's organization, country, and common name.
 *
 * @param {string | undefined} certificateFile Public Windows Code Signing certificate file.
 * @returns {string} Distinguished-name attributes consumed by electron-updater.
 */
export function resolveWindowsUpdatePublisher(certificateFile) {
  const { certificate } = resolveCertificateFile(certificateFile)
  const subject = certificate.toLegacyObject().subject
  // These attributes have identical names in OpenSSL and Windows certificate subjects.
  return ['CN', 'O', 'C'].map((key) => {
    const value = subject[key]
    if (typeof value !== 'string' || value.trim() === '') {
      throw new Error(`Windows update publisher requires one nonempty ${key} certificate attribute`)
    }
    const escaped = value.replace(/[\\",;+\x00-\x20]/gu,
      character => `\\${character.charCodeAt(0).toString(16).padStart(2, '0')}`)
    return `${key}=${escaped}`
  }).join(',')
}

function resolveSignTool(value) {
  const candidate = value?.trim()
  if (!candidate) {
    throw new Error('DSH_DESKTOP_WINDOWS_SIGNTOOL must identify the SafeNet-compatible SignTool executable')
  }
  let path
  try {
    path = realpathSync(candidate)
    if (!statSync(path).isFile() || !path.toLowerCase().endsWith('.exe')) throw new Error('not an executable file')
  }
  catch {
    throw new Error(`DSH_DESKTOP_WINDOWS_SIGNTOOL is missing or is not an executable file: ${candidate}`)
  }
  return path
}

function redactedSigningOutput(value, secrets) {
  let output = Buffer.isBuffer(value) ? value.toString('utf8') : typeof value === 'string' ? value : ''
  for (const secret of secrets) {
    if (secret !== '') output = output.replaceAll(secret, '<redacted>')
  }
  return output
}

/**
 * Replace a SignTool failure with a diagnostic that cannot retain its command line.
 *
 * @param {unknown} error SignTool process failure.
 * @param {string} path Artifact that failed signing.
 * @param {readonly string[]} secrets Values that must not appear in the diagnostic.
 * @param {'token' | 'esigner-cka' | 'esigner-codesigntool'} [kind] Signer whose recovery steps the diagnostic names.
 * @returns {Error} Sanitized signing failure without the original error as its cause.
 */
export function createRedactedWindowsSigningError(error, path, secrets, kind = 'token') {
  const record = error !== null && typeof error === 'object' ? error : undefined
  const code = record !== undefined && 'code' in record
    && (typeof record.code === 'number' || typeof record.code === 'string')
    ? ` (exit ${String(record.code)})`
    : ''
  const stderr = record !== undefined && 'stderr' in record
    ? redactedSigningOutput(record.stderr, secrets).trim()
    : ''
  // MoRan: eSigner에는 잠기는 기기가 없다. 볼 곳은 SSL.com 계정과, CKA라면 저장소에 올라온 인증서다.
  if (kind === 'esigner-codesigntool') {
    return new Error(`Windows release signing failed for ${path}${code}${stderr === '' ? '' : `: ${stderr}`}. `
      + 'Signing stopped. Check the SSL.com account, TOTP secret, credential ID, remaining eSigner signings, and that the '
      + 'configured certificate file is the certificate CodeSignTool signs with.')
  }
  if (kind === 'esigner-cka') {
    return new Error(`Windows release signing failed for ${path}${code}${stderr === '' ? '' : `: ${stderr}`}. `
      + 'Signing stopped. Check that eSigner CKA loaded the certificate into the current user store, that the configured '
      + 'certificate file matches it, and the SSL.com account, TOTP secret and remaining eSigner signings.')
  }
  return new Error(`Windows release signing failed for ${path}${code}${stderr === '' ? '' : `: ${stderr}`}. `
    + 'Signing stopped. After replacing the UKey, check the certificate, container, SafeNet provider and user PIN. '
    + 'This error does not establish device lock status or whether PIN retries were consumed; inspect the retained interlock before operator recovery.')
}

/**
 * Build the minimal CMD environment for one Electron artifact.
 *
 * @param {NodeJS.ProcessEnv} environment Parent environment.
 * @param {{ certificateFile: string, signTool: string, path: string, isNest: boolean, tokenPin: string, keyContainer: string }} input Validated signing identity and task.
 * @returns {NodeJS.ProcessEnv} Scrubbed environment plus fields consumed and cleared by the signing CMD.
 */
export function buildWindowsSigningEnvironment(environment, input) {
  return {
    ...scrubWindowsSigningEnvironment(environment),
    DSH_DESKTOP_WINDOWS_SIGNTOOL: input.signTool,
    DSH_DESKTOP_WINDOWS_CER_FILE: input.certificateFile,
    DSH_DESKTOP_WINDOWS_TOKEN_PIN: input.tokenPin,
    DSH_DESKTOP_WINDOWS_KEY_CONTAINER: input.keyContainer,
    DSH_DESKTOP_WINDOWS_SIGN_TARGET: input.path,
    DSH_DESKTOP_WINDOWS_SIGN_APPEND: input.isNest ? '1' : '',
  }
}

/**
 * Serialize SafeNet signing and stop all queued tasks after the first failure.
 *
 * @param {{ signer?: string, certificateFile?: string, signTool?: string, tokenPin?: string, keyContainer?: string, codeSignTool?: { java?: string, directory?: string, username?: string, password?: string, totpSecret?: string, credentialId?: string }, commandInterpreter?: string, runDirectory?: string, stateDirectory?: string, preserveSignature?: (path: string) => Promise<boolean> }} options Release identity, supervised run, verified-copy preservation, and test-only isolated interlock directory.
 * @returns {(configuration: { path: string, hash: string, isNest: boolean }) => Promise<void>} The signing hook.
 */
export function createWindowsTokenSigner(options) {
  const { path: certificateFile, certificate } = resolveCertificateFile(options.certificateFile)
  const signTool = resolveSignTool(options.signTool)
  const kind = resolveWindowsSignerKind(options.signer)
  // MoRan: eSigner 키는 SSL.com 에 있어 컨테이너 이름·PIN 이 없다.
  const { keyContainer, tokenPin } = kind === 'token' ? resolveTokenIdentity(options) : { keyContainer: '', tokenPin: '' }
  const codeSignTool = kind === 'esigner-codesigntool' ? resolveCodeSignTool(options.codeSignTool) : undefined
  // MoRan: CodeSignTool 은 서명과 타임스탬프를 한 번에 붙인다. 따로 타임스탬프하지 않고 완성된 서명을 확인한다.
  const complete = codeSignTool !== undefined
  const commandInterpreter = options.commandInterpreter
    ?? process.env.ComSpec
    ?? join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'cmd.exe')
  let pending = Promise.resolve()
  return (configuration) => {
    pending = pending.then(async () => {
      if (configuration.hash !== 'sha256') {
        throw new Error(`Windows release signing requires SHA-256, received ${configuration.hash}`)
      }
      if (configuration.isNest) throw new Error('Windows release signing does not support appended signatures')
      if (await options.preserveSignature?.(configuration.path)) return
      const secrets = [tokenPin, codeSignTool?.password ?? '', codeSignTool?.totpSecret ?? '']
      const runDirectory = options.runDirectory ?? process.env.DSH_DESKTOP_PACKAGING_RUN_DIR
      if (!runDirectory) throw new Error('Windows hardware signing requires a supervised packaging run')
      const { inspectWindowsRuntimeSignature: inspect } = await import('./windows-runtime-signature.mjs')
      const thumbprint = certificate.fingerprint.replaceAll(':', '')
      try {
        await completeWindowsSignature(configuration.path, {
          thumbprint, inspect, evidenceDirectory: runDirectory, complete,
          record: event => recordPackagingEvent(runDirectory, event),
          normalize: path => normalizeWindowsSignature(path, signTool, scrubWindowsSigningEnvironment(process.env)),
          timestamp: async path => { await execFileAsync(signTool, ['timestamp', '/v', '/tr', 'http://timestamp.digicert.com', '/td', 'sha256', path], {
            env: scrubWindowsSigningEnvironment(process.env), windowsHide: true, timeout: 60_000,
          }) },
          sign: async (path) => {
            await repairDanglingAuthenticodeDirectory(path)
            const attempt = beginWindowsSigningAttempt({ runDirectory,
              stateDirectory: options.stateDirectory, target: path })
            let result
            let aliasPath
            let renamed = false
            try {
              if (codeSignTool !== undefined && !CODESIGNTOOL_SUPPORTED_PE_EXTENSIONS.has(extname(path).toLowerCase())) {
                aliasPath = `${path}.dll`
                await rename(path, aliasPath)
                renamed = true
              }
              const targetPath = aliasPath ?? path
              // MoRan: eSigner CKA는 인증서를 현재 사용자 저장소에 올린다. 명령줄에 비밀값이 없어 CMD를 거치지 않는다.
              // CodeSignTool 은 계정 값을 인자로만 받는다. 설정 파일(conf)을 찾도록 도구 폴더에서 띄운다.
              const operation = codeSignTool !== undefined
                ? execFileAsync(codeSignTool.java, codeSignToolArguments(codeSignTool, targetPath), {
                    cwd: codeSignTool.directory,
                    env: { ...scrubWindowsSigningEnvironment(process.env), CODE_SIGN_TOOL_PATH: codeSignTool.directory },
                    windowsHide: true, timeout: ESIGNER_SIGN_TIMEOUT_MS, maxBuffer: 4 * 1024 * 1024,
                  })
                : kind === 'esigner-cka'
                ? execFileAsync(signTool, ['sign', '/v', '/fd', 'sha256', '/sha1', thumbprint, path], {
                    env: scrubWindowsSigningEnvironment(process.env), windowsHide: true, timeout: ESIGNER_SIGN_TIMEOUT_MS,
                  })
                : execFileAsync(commandInterpreter, [
                    '/d',
                    '/v:off',
                    '/c',
                    WINDOWS_SIGN_SCRIPT,
                  ], {
                    cwd: WINDOWS_SIGN_SCRIPT_DIRECTORY,
                    env: buildWindowsSigningEnvironment(process.env, {
                      certificateFile,
                      signTool,
                      path,
                      isNest: false,
                      tokenPin,
                      keyContainer,
                    }),
                    windowsHide: true,
                  })
              attempt.started(operation.child?.pid ?? null)
              result = await operation
              if (renamed) {
                await rename(aliasPath, path)
                renamed = false
              }
              if (codeSignTool !== undefined && !String(result.stdout).includes(CODESIGNTOOL_SUCCESS)) {
                throw Object.assign(new Error('CodeSignTool did not report success'), { code: 'codesigntool', stderr: `${String(result.stdout)}\n${String(result.stderr)}` })
              }
              const signature = await inspect(path)
              if (signature.status !== 'Valid' || signature.timestamped !== complete || signature.thumbprint?.toUpperCase() !== thumbprint.toUpperCase()) {
                throw new Error('Windows hardware signing: primary signature verification failed')
              }
            }
            catch (error) {
              if (renamed) {
                try {
                  await rename(aliasPath, path)
                }
                catch {
                  // Ignore rename restoration failure so the original signing error stays intact and staging remains for inspection.
                }
              }
              const failure = createRedactedWindowsSigningError(error, path, secrets, kind)
              attempt.failure(typeof error.code === 'number' || typeof error.code === 'string' ? error.code : null, failure.message)
              throw failure
            }
            attempt.success()
            const stdout = redactedSigningOutput(result.stdout, secrets)
            const stderr = redactedSigningOutput(result.stderr, secrets)
            if (stdout !== '') process.stdout.write(stdout)
            if (stderr !== '') process.stderr.write(stderr)
          },
        })
      } catch (error) {
        failPackagingRun(runDirectory, 'signature-completion-failed')
        throw error
      }
    })
    return pending
  }
}

/**
 * Clear a certificate-table entry that points beyond the end of a generated executable.
 *
 * @param {string} path Executable to inspect.
 * @returns {Promise<boolean>} Whether an invalid certificate-table entry was cleared.
 */
export async function repairDanglingAuthenticodeDirectory(path) {
  const file = await open(path, 'r+')
  try {
    const { size } = await file.stat()
    const header = Buffer.alloc(Math.min(PE_HEADER_READ_SIZE, size))
    await file.read(header, 0, header.length, 0)
    const directoryOffset = findDanglingAuthenticodeDirectory(header, size)
    if (directoryOffset === undefined) return false
    await file.write(Buffer.alloc(8), 0, 8, directoryOffset)
    return true
  }
  finally {
    await file.close()
  }
}

/**
 * Locate an Authenticode certificate-table entry whose declared bytes are outside the file.
 *
 * @param {Buffer} header Initial executable bytes.
 * @param {number} fileSize Complete file size.
 * @returns {number | undefined} File offset of the invalid data-directory entry.
 */
function findDanglingAuthenticodeDirectory(header, fileSize) {
  if (header.length < 64 || header.toString('ascii', 0, 2) !== 'MZ') return undefined
  const peOffset = header.readUInt32LE(60)
  const optionalHeaderOffset = peOffset + 24
  if (optionalHeaderOffset + 2 > header.length
    || header.toString('ascii', peOffset, peOffset + 4) !== 'PE\0\0') return undefined
  const magic = header.readUInt16LE(optionalHeaderOffset)
  const dataDirectoryOffset = magic === PE32_MAGIC
    ? optionalHeaderOffset + 96
    : magic === PE32_PLUS_MAGIC
      ? optionalHeaderOffset + 112
      : undefined
  if (dataDirectoryOffset === undefined) return undefined
  const certificateDirectoryOffset = dataDirectoryOffset + (4 * 8)
  if (certificateDirectoryOffset + 8 > header.length) return undefined
  const certificateOffset = header.readUInt32LE(certificateDirectoryOffset)
  const certificateSize = header.readUInt32LE(certificateDirectoryOffset + 4)
  if (certificateOffset === 0 && certificateSize === 0) return undefined
  return certificateOffset > 0
    && certificateSize > 0
    && certificateOffset + certificateSize <= fileSize
    ? undefined
    : certificateDirectoryOffset
}

/**
 * Sign electron-builder's temporary NSIS executable before enterprise code integrity evaluates it.
 *
 * @param {{ sign: (configuration: { path: string, hash: string, isNest: boolean }) => Promise<void>, wineVmManager?: typeof WineVmManager, platform?: NodeJS.Platform, environment?: NodeJS.ProcessEnv }} options Signing hook and injectable host values.
 * @returns {void}
 */
export function installWindowsNsisBootstrapSigner(options) {
  if ((options.platform ?? process.platform) !== 'win32') return
  const prototype = (options.wineVmManager ?? WineVmManager).prototype
  if (prototype[NSIS_BOOTSTRAP_PATCH] === true) return
  const originalExec = prototype.exec
  prototype.exec = async function (file, args, execOptions, isLogOutIfDebug) {
    const isNsisBootstrap = file.toLowerCase().endsWith('.exe')
      && execOptions?.env?.__COMPAT_LAYER === NSIS_RUN_AS_INVOKER
    if (!isNsisBootstrap) {
      return originalExec.call(this, file, args, execOptions, isLogOutIfDebug)
    }
    await options.sign({ path: file, hash: 'sha256', isNest: false })
    return originalExec.call(this, file, args, {
      ...execOptions,
      env: scrubWindowsSigningEnvironment({
        ...(options.environment ?? process.env),
        ...execOptions.env,
      }),
    }, isLogOutIfDebug)
  }
  Object.defineProperty(prototype, NSIS_BOOTSTRAP_PATCH, { value: true })
}
