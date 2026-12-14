/**
 * MoRan: 빌더(electron-builder)가 서명하는 파일 앞에 서명 캐시를 둔다.
 * SSL.com eSigner 는 서명마다 요금이 붙는다. 빌더가 서명하는 파일 가운데 Electron 의 dll, elevate.exe, 7za.exe 처럼
 * 판이 바뀌어도 바이트가 같은 것은 런타임과 같은 캐시에서 꺼내 쓴다.
 */
import { X509Certificate } from 'node:crypto'
import { readFile, realpath } from 'node:fs/promises'
import { resolveWindowsSignerKind, windowsSignaturePolicyFiles } from './windows-sign.mjs'
import { inspectWindowsRuntimeSignature } from './windows-runtime-signature.mjs'
import { createCachedSigner, signatureCacheIdentity } from './windows-signature-cache.mjs'
import { prepareWindowsSignatureCacheDirectory, resolveWindowsSignatureCacheDirectory } from './windows-signature-cache-directory.mjs'

/**
 * 서명마다 요금이 붙는 서명 방식인지. SSL.com eSigner 두 방식이 그렇고, USB 토큰은 아니다.
 * 요금이 붙으면 빌더 서명에 캐시를 쓰고, 빌드 기계만을 위한 서명(사전 점검 탐침, NSIS 부트스트랩)을 하지 않는다.
 *
 * @param {string | undefined} signer `DSH_DESKTOP_WINDOWS_SIGNER` 값.
 * @returns {boolean} 요금이 붙으면 true.
 */
export function windowsSigningIsMetered(signer) {
  return resolveWindowsSignerKind(signer) !== 'token'
}

/**
 * 설정된 인증서와 서명 방식으로 현재 계정의 서명 캐시를 연다. 런타임 서명 단계와 빌더가 같은 신원·같은 폴더를 쓴다.
 * 부르는 쪽이 서명 단계 잠금을 쥐고 있어야 한다.
 *
 * @param {{ environment: NodeJS.ProcessEnv, sign: (configuration: { path: string, hash: string, isNest: boolean }) => Promise<void>, record: (event: object) => void }} options 설정, 캐시에 없을 때 쓸 서명기, 감사 기록.
 * @returns {Promise<import('./windows-signature-cache.mjs').WindowsCachedSigner & { thumbprint: string }>} 캐시를 거치는 서명기와 인증서 지문.
 */
export async function openWindowsSignatureCache(options) {
  const certificateFile = options.environment.DSH_DESKTOP_WINDOWS_CER_FILE
  if (!certificateFile) throw new Error('Windows signature cache requires the configured certificate')
  const thumbprint = new X509Certificate(await readFile(certificateFile)).fingerprint.replaceAll(':', '')
  const identity = await signatureCacheIdentity([await realpath(certificateFile), ...windowsSignaturePolicyFiles(options.environment)])
  const root = resolveWindowsSignatureCacheDirectory(options.environment)
  await prepareWindowsSignatureCacheDirectory(root)
  const signer = createCachedSigner({ root, identity, thumbprint, sign: options.sign, inspect: inspectWindowsRuntimeSignature, record: options.record })
  options.record({ type: 'signature-cache-open', root, identity })
  return Object.assign(signer, { thumbprint })
}

/**
 * 빌더의 서명 훅. 한 번에 하나씩 처리하고, 하나가 실패하면 뒤에 줄 선 것도 모두 실패한다.
 * 1. 이미 서명된 런타임 사본이면 확인만 하고 끝낸다(`preserve`).
 * 2. 이 빌드가 새로 만든 큰 산출물이면 캐시 없이 서명한다(`uncached`).
 * 3. 그 밖은 캐시에서 꺼내고, 없으면 서명해 캐시에 넣는다.
 *
 * @param {{ sign: (configuration: { path: string, hash: string, isNest: boolean }) => Promise<void>, preserve: (path: string) => Promise<boolean>, uncached: (path: string) => boolean, open: () => Promise<(configuration: { path: string, hash: string, isNest: boolean }) => Promise<void>> }} options 서명기, 사본 확인, 캐시를 건너뛸 파일, 캐시를 여는 함수(처음 쓸 때 한 번 부른다).
 * @returns {(configuration: { path: string, hash: string, isNest: boolean }) => Promise<void>} 서명 훅.
 */
export function createWindowsBuildSigner(options) {
  let pending = Promise.resolve()
  let cache
  return (configuration) => {
    pending = pending.then(async () => {
      if (await options.preserve(configuration.path)) return
      if (options.uncached(configuration.path)) {
        await options.sign(configuration)
        return
      }
      cache ??= options.open()
      await (await cache)(configuration)
    })
    return pending
  }
}
