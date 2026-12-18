/**
 * 첫 프롬프트에 담긴 내용을 가늠한다: 기포를 세는 앱, 1분 타이머, 누를 때마다 1씩 늘기. 정답 문장을 요구하지 않고
 * 여러 표현을 같은 뜻으로 받는다. 못 알아본 항목은 ‘빠졌다’가 아니라 ‘못 찾았다’일 뿐이라, 화면은 도움만 주고 진행을 막지 않는다.
 * 화면과 상태를 모르는 순수 모듈이다.
 */

/** 첫 프롬프트에서 찾는 세 가지. */
export interface AskParts {
  /** 무엇을 세는 앱인지(기포·방울·수초·카운터 …). */
  readonly topic: boolean
  /** 시간(1분·60초·타이머 …). */
  readonly timer: boolean
  /** 누를 때마다 하나씩 는다(버튼·누르면·+1·하나씩 …). */
  readonly count: boolean
}

/** 세 항목의 순서(체크 목록과 같다). */
export const ASK_PART_IDS = ['topic', 'timer', 'count'] as const

/** 세 항목의 id. */
export type AskPartId = typeof ASK_PART_IDS[number]

/** 낱말 목록을 하나라도 들어 있으면 맞는 정규식으로 묶는다(대소문자 무시). */
const anyOf = (...words: readonly string[]): RegExp => new RegExp(`(${words.join('|')})`, 'i')

const TOPIC = anyOf(
  '기포', '버블', '공기\\s*방울', '거품', '물방울', '방울', '수초', '광합성', '산소', '카운터', '세는\\s*앱',
  'bubble', 'counter', 'count(ing)?\\s+app', 'photosynthesis', 'oxygen', 'tally',
)
const TIMER = anyOf(
  '\\d+\\s*분', '한\\s*분', '일\\s*분', '\\d+\\s*초', '타이머', '초시계', '스톱워치', '시간\\s*(을|를)?\\s*(재|측정|제한)', '카운트\\s*다운',
  '0?1:00', 'timer', 'stopwatch', 'countdown', '\\d+\\s*(min|sec|s\\b)', 'minute', 'seconds?',
)
const PRESS = anyOf('클릭', '누르', '누를', '누른', '눌러', '눌렀', '탭', '터치', '버튼', '단추', '[+＋]\\s*1', 'click', 'press', 'tap', 'button')
const GROW = anyOf(
  '세어', '세는', '세기', '세줘', '세 줘', '셀', '카운트', '올라', '올려', '늘', '증가', '더해', '더하', '추가', '플러스', '하나씩', '한\\s*개씩',
  '1씩', '일씩', '1개씩', '[+＋]\\s*1', '기록', 'count', 'increase', 'increment', 'add', 'plus', 'one\\s+(more|by one)', 'by\\s+1', 'by one',
)

/**
 * 프롬프트에서 세 항목을 찾는다.
 * @param text - 입력창의 글.
 * @returns 항목마다 찾았는지.
 */
export function readAsk(text: string): AskParts {
  const body = text.trim()
  return {
    topic: body.length >= 4 && TOPIC.test(body),
    timer: TIMER.test(body),
    count: PRESS.test(body) && GROW.test(body),
  }
}

/**
 * 아직 못 찾은 첫 항목. 다 찾았으면 null.
 * @param parts - 찾은 항목.
 * @returns 못 찾은 항목 id.
 */
export function firstMissing(parts: AskParts): AskPartId | null {
  return ASK_PART_IDS.find(id => !parts[id]) ?? null
}
