import type { createWindowsTokenSigner } from './windows-sign.mjs'
import type { WindowsCachedSigner } from './windows-signature-cache.mjs'

type WindowsSigner = ReturnType<typeof createWindowsTokenSigner>

/**
 * MoRan: 서명마다 요금이 붙는 서명 방식인지. SSL.com eSigner 두 방식이 그렇다.
 * @param signer `DSH_DESKTOP_WINDOWS_SIGNER` 값.
 * @returns 요금이 붙으면 true.
 */
export function windowsSigningIsMetered(signer: string | undefined): boolean

/**
 * MoRan: 설정된 인증서와 서명 방식으로 현재 계정의 서명 캐시를 연다. 부르는 쪽이 서명 단계 잠금을 쥐고 있어야 한다.
 * @param options 설정, 캐시에 없을 때 쓸 서명기, 감사 기록.
 * @returns 캐시를 거치는 서명기와 인증서 지문.
 */
export function openWindowsSignatureCache(options: {
  environment: NodeJS.ProcessEnv
  sign: WindowsSigner
  record: (event: object) => void
}): Promise<WindowsCachedSigner & { thumbprint: string }>

/**
 * MoRan: 빌더의 서명 훅. 서명된 런타임 사본은 확인만 하고, 이 빌드가 만든 큰 산출물은 캐시 없이, 그 밖은 캐시를 거쳐 서명한다.
 * @param options 서명기, 사본 확인, 캐시를 건너뛸 파일, 캐시를 여는 함수.
 * @returns 한 번에 하나씩 처리하고 첫 실패 뒤로는 모두 실패하는 서명 훅.
 */
export function createWindowsBuildSigner(options: {
  sign: WindowsSigner
  preserve: (path: string) => Promise<boolean>
  uncached: (path: string) => boolean
  open: () => Promise<WindowsSigner>
}): WindowsSigner
