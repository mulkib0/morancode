/**
 * 셸 사전의 터미널 명령 관리 문구(`cliCommand*`)에서 명령 이름 `dsh`를 `morancode`로 바꾼다.
 * `locale.ts`의 사전 본문은 이미 `morancode`로 적혀 있다. 번역 원문에 남은 `dsh`를 바꿔 ko 사전을 쓰도록
 * 생성기 `packages/moran/desktop-ko/scripts/shell.ts`가 부른다. 다른 키의 소문자 `dsh`(식별자)는 그대로 둔다.
 */

import { MORAN_COMMAND_NAME } from './command-name.ts'

/**
 * @param dicts - 로케일 id별 셸 사전.
 * @returns `cliCommand`로 시작하는 키의 낱말 `dsh`가 `morancode`로 바뀐 같은 꼴의 사전.
 */
export function moranCommandCopy<T extends Record<string, Record<string, string>>>(dicts: T): T {
  return Object.fromEntries(Object.entries(dicts).map(([id, messages]) => [
    id,
    Object.fromEntries(Object.entries(messages).map(([key, text]) => [
      key, key.startsWith('cliCommand') ? text.replaceAll(/\bdsh\b/gu, MORAN_COMMAND_NAME) : text,
    ])),
  ])) as T
}
