/**
 * MoRan: SSL.com CodeSignTool 을 부르는 인자.
 * 이 파일은 서명 캐시 신원에 들어간다(windows-sign.mjs 의 windowsSignaturePolicyFiles). 여기를 고치면 캐시에 든 서명이
 * 전부 무효가 되고, eSigner 는 서명마다 요금이 붙는다. 서명 결과를 바꾸는 변경만 여기에 둔다.
 */

/**
 * CodeSignTool 한 번의 인자. 파일을 제자리에서 서명·타임스탬프한다(`-override`).
 *
 * @param {{ jar: string, username: string, password: string, totpSecret: string, credentialId?: string }} tool 검증한 CodeSignTool 설정.
 * @param {string} path 서명할 파일.
 * @returns {string[]} java 실행 인자.
 */
export function codeSignToolArguments(tool, path) {
  return ['-Xmx2048M', '-jar', tool.jar, 'sign', `-username=${tool.username}`, `-password=${tool.password}`,
    ...(tool.credentialId === undefined ? [] : [`-credential_id=${tool.credentialId}`]),
    `-totp_secret=${tool.totpSecret}`, `-input_file_path=${path}`, '-override=true']
}
