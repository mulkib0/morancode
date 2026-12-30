/**
 * 새 대화 줄 오른쪽의 초록 칩 ‘광합성 활동지 예시’(프리뷰 `.sample`). 누르면 온실과 같은 요청 초안을 입력창에 넣는다.
 */
import type { ReactNode } from 'react'
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import leafUrl from './assets/leaf.svg'
import css from './ExampleChip.module.css'

/** 칩이 받는 동작. */
export interface ExampleChipInjected {
  /** 요청 초안을 입력창에 넣는다(보내지 않는다). */
  readonly writeRequest: () => void
}

/** 칩 props. */
export type ExampleChipProps =
  PropsRuntime<'conversation.hero.options'>
  & InjectFace<ExampleChipInjected>
  & PropsLocale<'moran-world-greenhouse'>

/**
 * 예시 칩.
 * @param props - 슬롯 속성.
 * @returns 단추.
 */
export function ExampleChip({ t, writeRequest }: ExampleChipProps): ReactNode {
  return (
    <button type="button" className={css.chip} data-world-example="" onClick={writeRequest}>
      <img src={leafUrl} alt="" width={17} height={17} draggable={false} />
      {t('chip')}
    </button>
  )
}
