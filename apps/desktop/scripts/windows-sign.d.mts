/**
 * Build the minimal CMD environment for one Electron artifact.
 *
 * @param environment Parent environment.
 * @param input Validated signing identity and task.
 * @returns Scrubbed environment plus the fields consumed and cleared by the signing CMD.
 */
export function buildWindowsSigningEnvironment(environment: NodeJS.ProcessEnv, input: {
  certificateFile: string
  signTool: string
  path: string
  isNest: boolean
  tokenPin: string
  keyContainer: string
}): NodeJS.ProcessEnv

/**
 * Pin updater verification to the release certificate's organization, country, and common name.
 * @param certificateFile Public Windows Code Signing certificate file.
 * @returns Distinguished-name attributes consumed by electron-updater.
 */
export function resolveWindowsUpdatePublisher(certificateFile: string | undefined): string

/** MoRan: 서명 키가 있는 곳. SafeNet USB 토큰, SSL.com eSigner CKA, SSL.com CodeSignTool. */
export type WindowsSignerKind = 'token' | 'esigner-cka' | 'esigner-codesigntool'

/** MoRan: CodeSignTool(Java) 위치와 SSL.com 계정 값. */
export interface WindowsCodeSignToolOptions {
  java?: string | undefined
  directory?: string | undefined
  username?: string | undefined
  password?: string | undefined
  totpSecret?: string | undefined
  credentialId?: string | undefined
}

/** MoRan: 서명기를 만드는 선택지. */
export interface WindowsSignerOptions {
  /** `token`(기본), `esigner-cka`, `esigner-codesigntool`. */
  signer?: string | undefined
  certificateFile?: string | undefined
  signTool?: string | undefined
  tokenPin?: string | undefined
  keyContainer?: string | undefined
  codeSignTool?: WindowsCodeSignToolOptions | undefined
}

/**
 * MoRan: 서명 키가 있는 곳을 고른다. 비면 업스트림의 SafeNet USB 토큰이다.
 * @param value `DSH_DESKTOP_WINDOWS_SIGNER` 값.
 * @returns 검증한 서명 방식.
 */
export function resolveWindowsSignerKind(value: string | undefined): WindowsSignerKind

/**
 * MoRan: 파일에서 읽은 설정을 서명기 선택지로 옮긴다.
 * @param environment `DSH_DESKTOP_WINDOWS_*` 설정이 든 환경.
 * @returns 서명기 선택지.
 */
export function windowsSignerOptions(environment: NodeJS.ProcessEnv): Required<WindowsSignerOptions>

export { codeSignToolArguments } from './windows-codesigntool-arguments.mjs'

/**
 * MoRan: 서명 캐시 신원에 인증서와 함께 넣을 파일. CodeSignTool 방식은 jar·설정 파일·인자 모듈, 그 밖은 signtool 과 서명 스크립트.
 * @param environment `DSH_DESKTOP_WINDOWS_*` 설정이 든 환경.
 * @returns 순서가 고정된 파일 경로.
 */
export function windowsSignaturePolicyFiles(environment: NodeJS.ProcessEnv): string[]

/**
 * Serialize hardware-token signing and stop all queued tasks after the first failure.
 *
 * @param options Release signing configuration.
 * @returns The signing hook.
 */
export function createWindowsTokenSigner(options: WindowsSignerOptions & {
  commandInterpreter?: string | undefined
  runDirectory?: string | undefined
  stateDirectory?: string | undefined
  preserveSignature?: (path: string) => Promise<boolean>
}): (
  configuration: {
    path: string
    hash: string
    isNest: boolean
  },
) => Promise<void>

/**
 * Remove inherited credentials before starting a signing-related subprocess.
 *
 * @param environment Parent environment.
 * @returns Environment without credential-shaped names.
 */
export function scrubWindowsSigningEnvironment(environment: NodeJS.ProcessEnv): NodeJS.ProcessEnv

/**
 * Replace a SignTool failure with a diagnostic that cannot retain its command line.
 *
 * @param error SignTool process failure.
 * @param path Artifact that failed signing.
 * @param secrets Values that must not appear in the diagnostic.
 * @param kind Signer whose recovery steps the diagnostic names.
 * @returns Sanitized signing failure without the original error as its cause.
 */
export function createRedactedWindowsSigningError(
  error: unknown,
  path: string,
  secrets: readonly string[],
  kind?: WindowsSignerKind,
): Error

/**
 * Clear a certificate-table entry that points beyond the end of a generated executable.
 *
 * @param path Executable to inspect.
 * @returns Whether an invalid certificate-table entry was cleared.
 */
export function repairDanglingAuthenticodeDirectory(path: string): Promise<boolean>

/**
 * Sign electron-builder's temporary NSIS executable before enterprise code integrity evaluates it.
 *
 * @param options Signing hook and injectable host values.
 * @returns Nothing.
 */
export function installWindowsNsisBootstrapSigner(options: {
  sign: (configuration: {
    path: string
    hash: string
    isNest: boolean
  }) => Promise<void>
  wineVmManager?: {
    prototype: {
      exec: (
        file: string,
        args: string[],
        options?: { env?: NodeJS.ProcessEnv },
        isLogOutIfDebug?: boolean,
      ) => unknown
    }
  }
  platform?: NodeJS.Platform
  environment?: NodeJS.ProcessEnv
}): void
