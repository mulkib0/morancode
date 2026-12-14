/**
 * Electron 셸 사전(`apps/desktop/src/locale.ts`)의 한국어 `ko`를 만든다.
 *
 * - `--prepare`: 문구 정본(`scripts/shell-copy-overrides.json`)이 덮지 않는 영어 키만
 *   `<WORK>/shell/en-rest.json`에 쓴다. 이것을 `translate.ts --in … --as desktop-shell`로 번역한다.
 * - 인자 없이: 정본 + 번역(`<WORK>/ko/desktop-shell.json`) + 검토 수정(`scripts/fixes.json`의
 *   `desktop-shell`)을 합쳐 키·자리표시자를 검사하고, `locale.ts`의 `MoRan: ko 사전` 표시 사이를
 *   새로 쓴다. 표시 밖의 줄은 건드리지 않는다.
 * - `--check`: 검사만 하고 쓰지 않는다.
 *
 * 실행: `pnpm exec tsx packages/moran/desktop-ko/scripts/shell.ts [--prepare | --check]`
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { runInNewContext } from 'node:vm'
import { type Dict, PKG, ROOT, WORK, readJson, writeJson } from './lib.ts'
import { moranCommandCopy } from '../../../../apps/desktop/src/moran/command-copy.ts'
import { FORBIDDEN, hasProductName, placeholders, sameMultiset } from './checks.ts'

const LOCALE_TS = join(ROOT, 'apps/desktop/src/locale.ts')
const BEGIN = '// MoRan: ko 사전 시작.'
const END = '// MoRan: ko 사전 끝.'

/** The English literal of `locale.ts`, read from source so this script also runs before the `ko` region exists. */
function readEnglish(): Dict {
  const source = readFileSync(LOCALE_TS, 'utf8')
  const start = source.indexOf('export const en = {')
  const end = source.indexOf('} as const', start)
  if (start < 0 || end < 0) throw new Error('locale.ts에서 `export const en = { … } as const`를 찾지 못했다')
  const value: unknown = runInNewContext(`(${source.slice(start + 'export const en = '.length, end + 1)})`)
  return value as Dict
}
const en = readEnglish()
const overrides = readJson<Record<string, { ko: string; src: string }>>(join(PKG, 'scripts/shell-copy-overrides.json'))

if (process.argv.includes('--prepare')) {
  const rest: Dict = {}
  for (const [k, v] of Object.entries(en)) if (!(k in overrides)) rest[k] = v
  writeJson(join(WORK, 'shell', 'en-rest.json'), rest)
  console.log(`영어 ${Object.keys(en).length}키 가운데 정본 ${Object.keys(overrides).length}키, 번역할 키 ${Object.keys(rest).length}개`)
  process.exit(0)
}

const neon = readJson<Dict>(join(WORK, 'ko', 'desktop-shell.json'))
const fixes = readJson<Record<string, Record<string, { ko: string }>>>(join(PKG, 'scripts/fixes.json'))['desktop-shell'] ?? {}
const ko: Dict = {}
const problems: string[] = []
for (const [key, text] of Object.entries(en)) {
  const value = fixes[key]?.ko ?? overrides[key]?.ko ?? neon[key]
  if (value === undefined) { problems.push(`빠짐: ${key}`); continue }
  if (!sameMultiset(placeholders(text), placeholders(value))) problems.push(`자리표시자: ${key}`)
  // 터미널 명령 문구(cliCommand*)의 `dsh`는 설치되는 명령 이름 `morancode`로 바꿔 적는다.
  const shown = moranCommandCopy({ ko: { [key]: value } }).ko[key]
  if (FORBIDDEN.some(re => re.test(value)) || hasProductName('desktop-shell', key, shown)) problems.push(`제품 이름·금지어: ${key} = ${value}`)
  ko[key] = shown
}
for (const key of Object.keys(overrides)) if (!(key in en)) problems.push(`정본 키가 영어 사전에 없다: ${key}`)
if (problems.length > 0) {
  console.log(problems.join('\n'))
  process.exit(1)
}
if (process.argv.includes('--check')) {
  console.log(`셸 ko ${Object.keys(ko).length}키 검사 통과(쓰지 않음)`)
  process.exit(0)
}

const quote = (s: string): string => `'${s.replace(/\\/g, '\\\\').replace(/'/g, '\\\'').replace(/\n/g, '\\n')}'`
const region = [
  BEGIN + ' `packages/moran/desktop-ko/scripts/shell.ts`가 쓴다. 손으로 고치지 않는다.',
  '/** MoRan: Korean shell copy (the MoRanCode Desktop default language). */',
  'export const ko = {',
  ...Object.entries(ko).map(([k, v]) => `  ${k}: ${quote(v)},`),
  '} satisfies DesktopMessages',
  '',
  '/**',
  ' * MoRan: MoRanCode Desktop starts in Korean whatever the operating-system languages are;',
  ' * only an explicit language choice changes it.',
  ' * @param _languages - Operating-system languages (ignored).',
  ' * @returns No languages to try before the Korean default.',
  ' */',
  'function moranStartupLanguages(_languages: readonly string[]): readonly string[] {',
  '  return []',
  '}',
  END,
].join('\n')

const source = readFileSync(LOCALE_TS, 'utf8')
const start = source.indexOf(BEGIN)
const end = source.indexOf(END)
let next: string
if (start >= 0 && end > start) {
  next = source.slice(0, start) + region + source.slice(end + END.length)
} else {
  const anchor = source.indexOf('const dictionaries = ')
  if (anchor < 0) throw new Error('locale.ts에서 `const dictionaries = `를 찾지 못했다')
  next = `${source.slice(0, anchor)}${region}\n\n${source.slice(anchor)}`
}
writeFileSync(LOCALE_TS, next)
console.log(`셸 ko ${Object.keys(ko).length}키 (정본 ${Object.keys(en).filter(k => k in overrides && !(k in fixes)).length}, 검토 ${Object.keys(fixes).length}, 번역 ${Object.keys(en).filter(k => !(k in overrides) && !(k in fixes)).length})`)
