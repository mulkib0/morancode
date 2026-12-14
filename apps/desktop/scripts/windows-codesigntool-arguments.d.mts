/**
 * MoRan: CodeSignTool 한 번의 인자. 파일을 제자리에서 서명·타임스탬프한다.
 * @param tool 검증한 CodeSignTool 설정.
 * @param path 서명할 파일.
 * @returns java 실행 인자.
 */
export function codeSignToolArguments(
  tool: { jar: string, username: string, password: string, totpSecret: string, credentialId?: string | undefined },
  path: string,
): string[]
