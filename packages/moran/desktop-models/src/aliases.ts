/**
 * `/api/cli/session`의 별칭을 MoRanCode 모델 목록으로 옮기는 순수 함수들.
 * 이름·순서 규칙은 MoRan CLI `model-aliases.ts`와 같고, 기본 설명은 문구 정본(`copy.md`)을 따른다.
 * @module @morancode/desktop-models/aliases
 */

import type { LlmModelInfo, ModelModality } from '@deepseek-ai/dsh-llm'

/** `/session`의 별칭 하나. CLI `MoranSessionAlias`와 같은 필드. */
export interface MoranAlias {
  /** 게이트웨이 모델 id(요청 본문의 `model`). */
  readonly alias: string
  /** 서버 표시 이름(`기본`). CLI처럼 화면에 쓰지 않는다. */
  readonly label: string
  /** `aux`는 제목·요약용, `vision`은 이미지 설명용. 둘 다 선택기에서 뺀다. */
  readonly purpose?: 'aux' | 'vision'
  /** 서버가 준 설명. */
  readonly description?: string
  /** 컨텍스트 창(토큰). */
  readonly contextWindow?: number
  /** 출력 상한(토큰). */
  readonly maxOutputTokens?: number
  /** 받는 입력 종류(`text`, `image` …). */
  readonly inputModalities?: readonly string[]
}

/** 정렬 열쇠(CLI와 같다). 모르는 별칭은 서버 순서대로 뒤에 붙는다. */
const ALIAS_ORDER: readonly string[] = ['ultrafast', 'superfast', 'fast', 'basic', 'deep', 'superdeep']

/**
 * 선택기에 올리는 별칭과 그 순서(사용자 결정 2026-11-30: 모델 4개, 2026-12-15: `superfast`를 `ultrafast` 다음에 더함).
 * 서버가 주는 `fast`와 모르는 별칭은 목록에서 빼지만 호출(`aliasFor`)은 계속 받는다. 서버가 이 가운데 일부만 주면
 * 준 것만 올린다. 지금 `superfast`는 연수 코드 계정만 받는다.
 */
export const PICKER_ALIASES: readonly string[] = ['ultrafast', 'superfast', 'basic', 'deep', 'superdeep']

/** CLI `LABEL_OVERRIDES`. */
const LABEL_OVERRIDES: Readonly<Record<string, string>> = { superfast: 'SuperFast', superdeep: 'SuperDeep' }

/** 서버 설명이 없을 때 쓰는 문구 정본(copy.md "모델 1~5")의 한국어 설명. `superfast`는 2026-12-15에 더했다. */
const DEFAULT_DESCRIPTIONS: Readonly<Record<string, string>> = {
  ultrafast: '아주 빠르게 답해요. 간단한 정리나 짧은 문장에 알맞아요.',
  superfast: '빠르면서도 한 번 더 생각해요. 수업 자료 정리와 짧은 글쓰기에 알맞아요.',
  fast: '빠르게 답해요. 일상적인 문서 작성과 질문에 알맞아요.',
  basic: '속도와 깊이의 균형이 좋아요. 대부분의 수업 준비에 알맞아요.',
  deep: '차근차근 깊이 생각해요. 복잡한 자료 분석과 설계에 알맞아요.',
  superdeep: '가장 깊이 분석해요. 까다로운 문제 해결과 긴 연구에 알맞아요.',
}

/** 처음 저장하는 기본 모델. 목록에 없으면 {@link FALLBACK_DEFAULT_ALIAS}, 그것도 없으면 목록 첫 것을 쓴다. */
export const PREFERRED_DEFAULT_ALIAS = 'basic'

/**
 * `basic`이 없을 때의 기본 모델. 연수 코드 계정은 `ultrafast`·`deep` 둘만 받는데, 비싼 `deep`이 아니라 가벼운 쪽을 고른다
 * (moran `docs/morancode-training-code-2026-12-11.md` '앱').
 */
export const FALLBACK_DEFAULT_ALIAS = 'ultrafast'

/** 어댑터가 서버의 `purpose` 별칭으로 바꿔 주는 가상 모델 id. 레이어가 보조 기능 행에 쓴다. */
export const VIRTUAL_ALIASES = ['aux', 'vision'] as const

/** {@link VIRTUAL_ALIASES} 가운데 하나. */
export type VirtualAlias = typeof VIRTUAL_ALIASES[number]

function positiveInteger(value: unknown): number | undefined {
  return Number.isInteger(value) && (value as number) > 0 ? value as number : undefined
}

/**
 * `/session` 별칭 항목 하나를 읽는다. 잘못된 메타데이터 필드는 버린다(CLI `parseMoranAlias`와 같다).
 * @param entry - JSON 값.
 * @returns 별칭. `alias`가 문자열이 아니면 `undefined`.
 */
export function parseAlias(entry: unknown): MoranAlias | undefined {
  if (typeof entry !== 'object' || entry === null) return undefined
  const raw = entry as Record<string, unknown>
  if (typeof raw.alias !== 'string' || raw.alias === '') return undefined
  const contextWindow = positiveInteger(raw.context_window)
  const maxOutputTokens = positiveInteger(raw.max_output_tokens)
  const modalities = raw.input_modalities
  return {
    alias: raw.alias,
    label: typeof raw.label === 'string' ? raw.label : raw.alias,
    ...raw.purpose === 'aux' || raw.purpose === 'vision' ? { purpose: raw.purpose } : {},
    ...typeof raw.description === 'string' ? { description: raw.description } : {},
    ...contextWindow === undefined ? {} : { contextWindow },
    ...maxOutputTokens === undefined ? {} : { maxOutputTokens },
    ...Array.isArray(modalities) && modalities.every(item => typeof item === 'string') ? { inputModalities: modalities } : {},
  }
}

/**
 * `/session` 본문에서 별칭 목록을 꺼낸다. `vision_alias`는 `purpose: 'vision'`으로 뒤에 붙인다.
 * @param body - 응답 JSON.
 * @returns 정렬한 별칭. 별칭이 하나도 없으면 `undefined`.
 */
export function parseSessionAliases(body: Record<string, unknown>): readonly MoranAlias[] | undefined {
  const raw = body.aliases
  if (!Array.isArray(raw)) return undefined
  const aliases = sortAliases(raw.map(parseAlias).filter((alias): alias is MoranAlias => alias !== undefined))
  if (aliases.length === 0) return undefined
  const vision = parseAlias(body.vision_alias)
  return vision === undefined ? aliases : [...aliases, { ...vision, purpose: 'vision' }]
}

/**
 * CLI `sortMoranAliases`: 아는 별칭은 {@link ALIAS_ORDER} 순서로, 모르는 별칭은 서버 순서대로 뒤에.
 * @param aliases - 서버 순서의 별칭.
 * @returns 새 배열.
 */
export function sortAliases(aliases: readonly MoranAlias[]): MoranAlias[] {
  const rank = (alias: MoranAlias): number => {
    const index = ALIAS_ORDER.indexOf(alias.alias)
    return index < 0 ? ALIAS_ORDER.length : index
  }
  // Array.prototype.sort는 안정 정렬이라 같은 순위(모르는 별칭)는 서버 순서를 지킨다.
  return [...aliases].sort((a, b) => rank(a) - rank(b))
}

/**
 * 화면 이름. 별칭 첫 글자를 대문자로, `superfast`는 `SuperFast`, `superdeep`은 `SuperDeep`.
 * @param alias - 별칭 id.
 * @returns 표시 이름.
 */
export function aliasName(alias: string): string {
  return LABEL_OVERRIDES[alias] ?? alias.charAt(0).toUpperCase() + alias.slice(1)
}

/**
 * 설명. 서버 설명 → 문구 정본 기본 설명 → 이름.
 * @param alias - 별칭.
 * @returns 한 줄 설명.
 */
export function aliasDescription(alias: MoranAlias): string {
  return alias.description?.trim() || DEFAULT_DESCRIPTIONS[alias.alias] || aliasName(alias.alias)
}

/**
 * 선택기에 올리는 별칭. {@link PICKER_ALIASES}에 있는 것만 그 순서로 두고, `purpose`가 있는 것(`aux`, `vision`)은 뺀다.
 * @param aliases - 정렬한 별칭.
 * @returns 보이는 별칭.
 */
export function listedAliases(aliases: readonly MoranAlias[]): MoranAlias[] {
  return PICKER_ALIASES.flatMap(id => aliases.filter(alias => alias.alias === id && alias.purpose === undefined))
}

/**
 * 모델 id를 게이트웨이 별칭으로 바꾼다. 가상 id `aux`·`vision`은 그 `purpose`의 별칭으로,
 * 없으면 보이는 별칭의 첫 것(가장 가벼운 모델)으로 간다.
 * @param aliases - 정렬한 별칭.
 * @param model - 요청의 모델 id.
 * @returns 찾은 별칭. 가상 id가 아니고 목록에 없으면 `undefined`(요청은 그 id 그대로 보낸다).
 */
export function aliasFor(aliases: readonly MoranAlias[], model: string): MoranAlias | undefined {
  const exact = aliases.find(alias => alias.alias === model && alias.purpose === undefined)
  if (exact !== undefined) return exact
  if ((VIRTUAL_ALIASES as readonly string[]).includes(model)) {
    return aliases.find(alias => alias.purpose === model) ?? listedAliases(aliases)[0]
  }
  return aliases.find(alias => alias.alias === model)
}

/**
 * MoRanCode 입력 종류. 서버가 `image`를 주더라도 지금은 `text`만 올린다: 이미지는 런타임이 글자 자리표시로 바꾼다
 * (vision 다리는 아직 없다. README "Known Limitations").
 * @returns 입력 종류.
 */
export function aliasInputModalities(): readonly ModelModality[] {
  return ['text']
}

/**
 * 선택기 한 줄.
 * @param provider - 프로바이더 라우트.
 * @param alias - 보이는 별칭.
 * @returns 카탈로그 항목(배지 없음).
 */
export function aliasModelInfo(provider: string, alias: MoranAlias): LlmModelInfo {
  return {
    provider,
    id: alias.alias,
    name: aliasName(alias.alias),
    description: aliasDescription(alias),
    inputModalities: aliasInputModalities(),
  }
}

/** 개발용 fixture 별칭(서버·로그인 없이 화면을 볼 때). 선택기의 별칭 전부. */
export const FIXTURE_ALIASES: readonly MoranAlias[] = PICKER_ALIASES
  .map(alias => ({ alias, label: alias, contextWindow: 200_000 }))

/**
 * 처음 저장할 기본 별칭.
 * @param listed - 보이는 별칭(정렬됨, 비어 있지 않음).
 * @returns `basic`, 없으면 `ultrafast`, 없으면 첫 것(가장 가벼운 모델). 목록이 비었으면 undefined.
 */
export function defaultAlias(listed: readonly MoranAlias[]): MoranAlias | undefined {
  return listed.find(alias => alias.alias === PREFERRED_DEFAULT_ALIAS)
    ?? listed.find(alias => alias.alias === FALLBACK_DEFAULT_ALIAS)
    ?? listed[0]
}
