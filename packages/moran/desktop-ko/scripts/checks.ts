/** 영어 문구와 한국어 문구를 견주는 검사들(`translate`와 `validate`가 같이 쓴다). */

/** 문구 안의 자리표시자·태그·줄바꿈·인쇄 지정자를 차례대로 모은다. */
export function placeholders(text: string): string[] {
  return text.match(/\{\{\w+\}\}|\{\w+\}|%[sd%]|<\/?[a-zA-Z][^>]*>|\n/g) ?? []
}

/** 순서와 상관없이 같은 것을 같은 개수만큼 가졌는가. */
export function sameMultiset(a: string[], b: string[]): boolean {
  if (a.length !== b.length) return false
  const sorted = (x: string[]): string => [...x].sort().join('\u0000')
  return sorted(a) === sorted(b)
}

/** 금지어: 제품 화면에 남으면 안 되는 말. upstream 제품 이름은 `PRODUCT_NAME`이 따로 본다. */
export const FORBIDDEN = [/공동체/, /커뮤니티/]

/** upstream 제품 이름. `DSH_HOME`, `dsh-doc`, `deepseek.com`처럼 낱말에 붙은 것과 소문자도 잡는다. */
const PRODUCT_NAME = /dsh|harness|deepseek/i

/** 레이어(`desktop-models/moran.patch.yml`)가 끈 행이 있어야 보이는 문구라 교사에게 닿지 않는다. */
const ROW_OFF = '레이어가 끈 DeepSeek 행의 문구'

/** `PRODUCT_NAME`이 남아도 되는 문구(`이름공간:키`)와 까닭. 새로 보태려면 그 화면이 MoRan에서 뜨지 않는지 먼저 본다. */
export const PRODUCT_NAME_EXEMPT: Readonly<Record<string, string>> = {
  'chat:message.failure.accountSignedOut': `${ROW_OFF}(deepseek-account)`,
  'chat:message.failure.accountSignInRequired': `${ROW_OFF}(deepseek-account)`,
  'settings.models:deepSeekAccount': `${ROW_OFF}(deepseek-account)`,
  'settings.models:deepSeekBaseUrl': `${ROW_OFF}(llm-deepseek). 주소와 환경 변수 이름이다`,
  'settings.models:onboardingDescription': `${ROW_OFF}(llm-deepseek). 어댑터가 없으면 첫 설정 창이 뜨지 않는다`,
  'settings.sessionLog:description': `${ROW_OFF}(session-log-deepseek)`,
  'settings.webSearch:providerDeepSeek': `${ROW_OFF}(ui-settings-web-search)`,
  'settings.webSearch:providerLegacy': `${ROW_OFF}(ui-settings-web-search)`,
  'settings.webSearch:providerDeepSeekFetch': `${ROW_OFF}(ui-settings-web-search)`,
  'settings.webSearch:searchAutoHint': `${ROW_OFF}(ui-settings-web-search)`,
  'settings.webSearch:searchGuideUrl': `${ROW_OFF}(ui-settings-web-search). 주소다`,
  'settings.webSearch:billingAutoHint': `${ROW_OFF}(ui-settings-web-search)`,
  'settings.webSearch:billingAccount': `${ROW_OFF}(ui-settings-web-search)`,
  'settings.webSearch:billingAccountHint': `${ROW_OFF}(ui-settings-web-search)`,
  'settings.webSearch:billingApiKey': `${ROW_OFF}(ui-settings-web-search)`,
  'shortcuts:web-document': '저장 키 식별자 dsh.keybindings.v1(바꾸면 저장한 단축키를 잃는다). 데스크톱이 아니라 브라우저에서만 보인다',
}

/**
 * 화면에 남으면 안 되는 upstream 제품 이름이 있는가.
 * @param ns - 이름공간.
 * @param key - 문구 키.
 * @param text - 한국어 문구.
 * @returns 예외 목록에 없는데 제품 이름이 있으면 true.
 */
export function hasProductName(ns: string, key: string, text: string): boolean {
  return PRODUCT_NAME.test(text) && !Object.hasOwn(PRODUCT_NAME_EXEMPT, `${ns}:${key}`)
}

/**
 * 번역이 영어 그대로여도 되는 값인가: 한글이 없어도 되는 고유명사·단위·코드·주소·자리표시자뿐인 값.
 * @param en - 영어 원문.
 */
export function englishIsFine(en: string): boolean {
  const stripped = en
    .replace(/\{\w+\}/g, '')
    .replace(/https?:\/\/\S+/g, '')
    .replace(/`[^`]*`/g, '')
    .replace(/\b(MoRan(Code)?|DeepSeek|Cordis|OpenAI|Anthropic|Gemini|Chat Completions|Responses|Messages|Bash|Pwsh|PowerShell|Grep|Glob|Cron|API|JSON|YAML|Markdown|PDF|HTML|CSS|MCP|PTC|SSH|URL|HTTPS?|Git|npm|Node\.js|Python|macOS|Windows|Linux|localStorage|Base URL|ID|UTF-8|CSV|XLSX?|DOCX?|PPTX?|PNG|JPE?G|SVG|GIF|WebP|OK|EXP|Enter|Shift|Ctrl|Alt|Cmd|Esc|Tab|⌘|⇧|⌥|KB|MB|GB|ms|px|\/\w+|[A-Z_]{3,}|[\w.-]+\.(json|yml|yaml|md|ts|js))\b/g, '')
  return !/[a-zA-Z]{2,}/.test(stripped)
}

/** 한글이 하나라도 있는가. */
export function hasHangul(text: string): boolean {
  return /[가-힣]/.test(text)
}
