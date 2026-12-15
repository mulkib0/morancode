/**
 * 홈 제목에 교사 이름을 넣는다(문구 정본 "안녕하세요, 모란 선생님"). `conversation` 이름공간의 `ko`
 * 사전은 이 언어팩이 단독으로 가지므로(같은 이름공간·언어는 한 번만 등록된다), 데스크톱 작업 창의
 * `window.moran.account()`가 답하면 `hero.headline`만 바꾼 사전으로 다시 등록한다.
 */
import type { LocaleDict } from '@deepseek-ai/dsh-client-locale/client'

/** 홈 제목 키. */
export const HERO_HEADLINE_KEY = 'hero.headline'

/** `window.moran.account()`가 주는 값 가운데 인사말에 쓰는 것. */
export interface GreetingAccount {
  readonly name: string | null
  readonly role: 'teacher' | 'student'
}

/** 데스크톱 셸의 계정 다리. 브라우저와 테스트에는 없다. */
export interface GreetingBridge {
  account(): Promise<GreetingAccount | null>
  onAccountChanged?(listener: (account: GreetingAccount) => void): () => void
}

/**
 * 교사 이름으로 홈 제목을 만든다. 이름이 이미 '선생님'으로 끝나면 덧붙이지 않는다.
 * @param account - 이번 실행의 계정. 없으면 null.
 * @returns "안녕하세요, {이름} 선생님". 교사가 아니거나 이름이 비었으면 undefined(사전 값 그대로).
 */
export function teacherHeadline(account: GreetingAccount | null): string | undefined {
  const name = account?.name?.trim() ?? ''
  if (account?.role !== 'teacher' || name === '') return undefined
  return `안녕하세요, ${name.endsWith('선생님') ? name : `${name} 선생님`}`
}

/**
 * `conversation` 사전을 등록하고, 계정이 오면 홈 제목만 바꿔 다시 등록한다.
 * @param register - `ctx.locale.register(ns, 'ko', dict)`를 묶은 함수. 해제 함수를 돌려준다.
 * @param dict - 언어팩의 `conversation` 사전.
 * @param bridge - `window.moran`. 없으면 사전을 그대로 둔다.
 * @returns 지금 등록된 사전을 해제하는 함수(효과 해제용).
 */
export function registerGreeting(
  register: (dict: LocaleDict) => () => void,
  dict: LocaleDict,
  bridge: GreetingBridge | undefined,
): () => void {
  let dispose = register(dict)
  let active = true
  const update = (account: GreetingAccount | null): void => {
    const headline = teacherHeadline(account)
    if (!active || headline === undefined) return
    dispose()
    dispose = register({ ...dict, [HERO_HEADLINE_KEY]: headline })
  }
  const unsubscribe = bridge?.onAccountChanged?.(update)
  bridge?.account().then(update, (error: unknown) => {
    // 계정을 못 읽으면 사전의 "안녕하세요"를 그대로 둔다. 사이드바도 같은 경우 계정을 그리지 않는다.
    console.error('moran-ko: account bridge failed', error)
  })
  return () => {
    active = false
    unsubscribe?.()
    dispose()
  }
}
