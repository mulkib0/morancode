/**
 * 대화 기록에서 턴마다 AI가 만들거나 고친 파일과 턴이 끝난 까닭을 읽는다. 완료 알림과 ‘걸 수 있는 작품’이 쓴다.
 * 파일은 성공한 `write`·`edit`·`str_replace_editor`(만들기·고치기) 호출의 대상을 센다(앱의 결과물 줄과 같은 기준).
 * 셸 도구(`bash`·`pwsh`)가 성공했으면 그 명령이 만든 것으로 보이는 파일도 후보로 모은다(`shellFiles`).
 * 파일 서비스가 수정 시각을 주지 않아, 명령 글자에서 출력 자리(`>`·`tee`·`-o` 등)의 낱말과
 * 문서 꼴(docx·hwpx·pptx·pdf 등) 이름을 뽑는다. 있는지는 부르는 쪽이 디스크에서 확인한다.
 * 읽기·실패한 호출·모르는 도구는 세지 않는다. 화면과 서비스를 모르는 순수 모듈이다.
 */

/** 대화 기록 사건 하나(앱의 `SessionEvent`에서 필요한 칸만). */
export interface ResultEvent {
  readonly type: string
  readonly data: unknown
}

/** 턴 하나의 결과. */
export interface TurnResult {
  readonly turn: number
  /** 끝난 까닭(`completed`, `error`, `aborted`, `max-tokens` 등). 아직 안 끝났으면 null. */
  readonly end: string | null
  /** 만들거나 고친 파일(처음 본 순서, 한 번씩). 도구가 남긴 절대 경로가 있으면 그것을 쓴다. */
  readonly files: readonly string[]
  /** 성공한 셸 명령이 만든 것으로 보이는 파일 후보(`files`에 없는 것만, 디스크 확인 전). */
  readonly shellFiles: readonly string[]
}

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const pathText = (value: unknown): string | null => typeof value === 'string' && value.trim() !== '' ? value : null

const isAbsolute = (path: string): boolean => path.startsWith('/') || /^[A-Za-z]:[\\/]/.test(path) || path.startsWith('\\\\')

/** 만들기·고치기 호출이 가리키는 파일. 다른 도구나 모양이 틀린 호출이면 null. */
function mutationPath(name: string, raw: string): string | null {
  let args: unknown
  try {
    args = JSON.parse(raw)
  } catch {
    return null
  }
  if (!isRecord(args)) return null
  if (name === 'write') return typeof args.content === 'string' ? pathText(args.file_path) : null
  if (name === 'edit') {
    return typeof args.old_string === 'string' && args.old_string !== '' && typeof args.new_string === 'string'
      ? pathText(args.file_path)
      : null
  }
  if (name === 'str_replace_editor') {
    const command = args.command
    return command === 'create' || command === 'str_replace' || command === 'insert' ? pathText(args.path) : null
  }
  if (name === 'hwp_plan_edit' || name === 'hwp_edit') {
    if (args.dryRun === true) return null
    return pathText(args.output) ?? pathText(args.input)
  }
  if (name === 'hwp_create' || name === 'hwp_convert') {
    if (args.dryRun === true) return null
    return pathText(args.output)
  }
  return null
}

/**
 * 기록을 턴별 결과로 나눈다.
 * @param events - 대화 기록(시간 순).
 * @returns 기록에 시작이 보이는 턴들(시간 순).
 */
export function turnResults(events: readonly ResultEvent[]): readonly TurnResult[] {
  interface Draft {
    end: string | null
    files: string[]
    calls: Map<string, string>
    /** 셸 호출 id → 명령과 작업 폴더. */
    shells: Map<string, { command: string; workdir: string | undefined }>
    /** 이 턴에 `write`로 쓴 파일과 내용(스크립트를 쓰고 돌린 경우의 출력 이름을 찾으려고). */
    written: Map<string, string>
    shellFiles: string[]
  }
  const turns = new Map<number, Draft>()
  const turnOf = (data: unknown): number | null =>
    isRecord(data) && typeof data.turn === 'number' && Number.isSafeInteger(data.turn) ? data.turn : null
  for (const event of events) {
    const turn = turnOf(event.data)
    if (turn === null || !isRecord(event.data)) continue
    if (event.type === 'turn/start') {
      turns.set(turn, { end: null, files: [], calls: new Map(), shells: new Map(), written: new Map(), shellFiles: [] })
      continue
    }
    const record = turns.get(turn)
    if (record === undefined) continue
    const data = event.data
    if (event.type === 'turn/end') {
      record.end = isRecord(data.reason) && typeof data.reason.kind === 'string' ? data.reason.kind : 'unknown'
    } else if (event.type === 'tool/call') {
      if (typeof data.callId !== 'string' || typeof data.name !== 'string' || typeof data.arguments !== 'string') continue
      const path = mutationPath(data.name, data.arguments)
      if (path !== null) record.calls.set(data.callId, path)
      const shell = shellCall(data.name, data.arguments)
      if (shell !== null) record.shells.set(data.callId, shell)
      if (data.name === 'write' && path !== null) {
        const content = writtenContent(data.arguments)
        if (content !== null) record.written.set(path, content)
      }
    } else if (event.type === 'tool/result') {
      const message = data.message
      if (!isRecord(message) || message.isError === true || !isRecord(message.source)) continue
      const callId = message.source.callId
      if (typeof callId !== 'string') continue
      const shell = record.shells.get(callId)
      if (shell !== undefined) {
        for (const path of shellOutputs(shell.command, messageText(message), record.written)) {
          const placed = shell.workdir === undefined || isAbsolute(path) ? path : `${shell.workdir.replace(/[\\/]+$/, '')}/${path}`
          if (!record.shellFiles.includes(placed)) record.shellFiles.push(placed)
        }
        continue
      }
      const argumentPath = record.calls.get(callId)
      if (argumentPath === undefined) continue
      const recorded = isRecord(data.meta) ? pathText(data.meta.path) : null
      const path = recorded !== null && isAbsolute(recorded) ? recorded : argumentPath
      if (!record.files.includes(path)) record.files.push(path)
    }
  }
  return [...turns.entries()].map(([turn, { end, files, shellFiles }]) => ({
    turn, end, files, shellFiles: shellFiles.filter(path => !files.includes(path)),
  }))
}

/** 셸 도구 이름(앱의 `tool-bash`·`tool-pwsh`와 그 persistent 판이 같은 이름을 쓴다). */
const SHELL_TOOLS = new Set(['bash', 'pwsh'])

function shellCall(name: string, raw: string): { command: string; workdir: string | undefined } | null {
  if (!SHELL_TOOLS.has(name)) return null
  let args: unknown
  try {
    args = JSON.parse(raw)
  } catch {
    return null
  }
  if (!isRecord(args) || typeof args.command !== 'string' || args.command.trim() === '') return null
  // 뒤에서 도는 명령은 턴이 끝날 때 파일이 아직 없을 수 있지만, 있으면 센다.
  return { command: args.command, workdir: pathText(args.workdir) ?? undefined }
}

function writtenContent(raw: string): string | null {
  try {
    const args: unknown = JSON.parse(raw)
    return isRecord(args) && typeof args.content === 'string' ? args.content : null
  } catch {
    return null
  }
}

function messageText(message: Readonly<Record<string, unknown>>): string {
  const content = message.content
  if (!Array.isArray(content)) return ''
  return content.flatMap((block: unknown) => isRecord(block) && block.type === 'text' && typeof block.text === 'string' ? [block.text] : []).join('\n')
}

/** 셸로 흔히 만드는 문서 꼴. 명령·출력·스크립트 어디에 나와도 후보로 본다. */
const BINARY_DOCUMENT = /\.(?:docx?|hwpx?|pptx?|xlsx?|pdf|odt|odp|ods|epub)$/i
/** 대표 파일로 먼저 고를 문서 꼴. */
const DOCUMENT = /\.(?:md|markdown|txt|html?|csv|docx?|hwpx?|pptx?|xlsx?|pdf|odt|odp|ods|epub)$/i
/** 스크립트 안 따옴표 속 문서 이름(스크립트를 쓰고 돌린 턴만). */
const QUOTED_DOCUMENT = /["'`]([^"'`\n]{1,200}\.(?:md|markdown|txt|html?|csv|docx?|hwpx?|pptx?|xlsx?|pdf|odt|odp|ods|epub))["'`]/giu
/** 출력 글 속 문서 이름(따옴표나 빈칸으로 끊긴 것). */
const LOOSE_DOCUMENT = /[^\s"'`<>|;,()[\]{}]+\.(?:docx?|hwpx?|pptx?|xlsx?|pdf|odt|odp|ods|epub)\b/giu

/** 파일 이름으로 쓸 만한 낱말인지: 변수·와일드카드·주소·장치가 아니다. */
function pathLike(word: string): boolean {
  if (word === '' || word.startsWith('-') || word.startsWith('&') || word.startsWith('~') || /[\\/]$/.test(word)) return false
  if (/[$*?`]|:\/\//.test(word) || word.startsWith('/dev/')) return false
  return /[^\\/.]/.test(word)
}

/**
 * 셸 낱말 나누기: 따옴표를 벗기고, 명령 사이(`;`·`&&`·`||`·`|`·줄바꿈)를 `\n` 낱말로, 덧붙인 `>`를 떼어 낸다.
 * heredoc 본문은 낱말에서 빼고 `bodies`에 따로 담는다.
 */
function shellWords(command: string): { words: string[]; bodies: string[] } {
  const lines = command.split('\n')
  const kept: string[] = []
  const bodies: string[] = []
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index] ?? ''
    kept.push(line)
    const marker = /<<-?\s*(["']?)([A-Za-z_][\w-]*)\1/.exec(line)
    if (marker === null) continue
    const end = marker[2]
    const body: string[] = []
    while (index + 1 < lines.length && (lines[index + 1] ?? '').trim() !== end) {
      index += 1
      body.push(lines[index] ?? '')
    }
    bodies.push(body.join('\n'))
    index += 1
  }
  const words: string[] = []
  let word = ''
  let quoted = false
  let quote: string | null = null
  const push = (): void => {
    if (word !== '' || quoted) words.push(word)
    word = ''
    quoted = false
  }
  const text = kept.join('\n')
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index] ?? ''
    if (quote !== null) {
      if (char === quote) quote = null
      else word += char
      continue
    }
    if (char === '"' || char === "'") { quote = char; quoted = true; continue }
    if (char === ' ' || char === '\t') { push(); continue }
    if (char === '\n' || char === ';' || char === '|' || char === '&') {
      push()
      if (char === '&' && text[index + 1] !== '&' && text[index - 1] !== '&' && /[0-9>]$/.test(words.at(-1) ?? '')) continue
      if (words.at(-1) !== '\n') words.push('\n')
      continue
    }
    if (char === '>') {
      const fd = word === '1' || word === '2' ? word : ''
      if (fd !== '') word = ''
      else push()
      let op = `${fd}>`
      while (text[index + 1] === '>' || text[index + 1] === '|') { op += text[index + 1] ?? ''; index += 1 }
      words.push(op)
      continue
    }
    word += char
  }
  push()
  return { words, bodies }
}

const OUTPUT_OPTIONS = new Set(['-o', '--output', '--out', '--outfile', '-outfile', '--output-file'])
const WRITE_ALL_ARGS = new Set(['tee', 'touch'])
const WRITE_LAST_ARG = new Set(['cp', 'mv', 'copy-item', 'move-item', 'copy', 'move'])
const WRITE_FIRST_ARG = new Set(['out-file', 'set-content', 'add-content', 'export-csv'])

/**
 * 셸 명령이 만든 것으로 보이는 파일 후보(작업 폴더 기준 또는 절대 경로).
 * 출력 자리 낱말, 문서 꼴 이름, 그리고 heredoc이나 이 턴에 쓰고 돌린 스크립트 속 문서 이름.
 */
function shellOutputs(command: string, output: string, written: ReadonlyMap<string, string>): string[] {
  const found: string[] = []
  const add = (path: string, dir: string): void => {
    const clean = path.trim()
    if (!pathLike(clean)) return
    const placed = dir === '' || isAbsolute(clean) ? clean : `${dir}/${clean}`
    if (!found.includes(placed)) found.push(placed)
  }
  const { words, bodies } = shellWords(command)
  let dir = ''
  let segment: string[] = []
  const flush = (): void => {
    const name = (segment[0] ?? '').split(/[\\/]/).at(-1)?.toLowerCase() ?? ''
    const args = segment.slice(1)
    if (name === 'cd' && args.length === 1 && pathLike(args[0] ?? '')) {
      const target = args[0] ?? ''
      dir = isAbsolute(target) || dir === '' ? target.replace(/[\\/]+$/, '') : `${dir}/${target.replace(/[\\/]+$/, '')}`
    }
    const positional = args.filter((arg, index) => !arg.startsWith('-') && !arg.includes('>') && !(args[index - 1] ?? '').includes('>'))
    if (WRITE_ALL_ARGS.has(name)) for (const arg of positional) add(arg, dir)
    if (WRITE_LAST_ARG.has(name) && positional.length >= 2) add(positional.at(-1) ?? '', dir)
    if (WRITE_FIRST_ARG.has(name)) {
      const named = args.findIndex(arg => /^-(?:file)?path$|^-literalpath$/i.test(arg))
      const target = named >= 0 ? args[named + 1] : positional[0]
      if (target !== undefined) add(target, dir)
    }
    segment.forEach((word, index) => {
      const next = segment[index + 1]
      if ((word === '>' || word === '1>' || word === '>>' || word === '1>>' || word === '>|') && next !== undefined) add(next, dir)
      const lower = word.toLowerCase()
      if (OUTPUT_OPTIONS.has(lower) && next !== undefined) add(next, dir)
      const equal = /^(--?[A-Za-z-]+)=(.+)$/.exec(word)
      if (equal !== null && OUTPUT_OPTIONS.has((equal[1] ?? '').toLowerCase())) add(equal[2] ?? '', dir)
      if (BINARY_DOCUMENT.test(word)) add(word, dir)
    })
    segment = []
  }
  for (const word of words) {
    if (word === '\n') flush()
    else segment.push(word)
  }
  flush()
  for (const match of `${command}\n${output}`.matchAll(LOOSE_DOCUMENT)) add(match[0], dir)
  for (const body of bodies) for (const match of body.matchAll(QUOTED_DOCUMENT)) add(match[1] ?? '', dir)
  for (const [script, content] of written) {
    const base = script.split(/[\\/]/).at(-1) ?? script
    if (base === '' || !command.includes(base)) continue
    for (const match of content.matchAll(QUOTED_DOCUMENT)) add(match[1] ?? '', dir)
  }
  // 빈칸 든 이름의 뒷부분만 따로 잡힌 것은 뺀다.
  return found.filter(path => !found.some(other => other !== path && other.endsWith(` ${path.split('/').at(-1) ?? path}`)))
}

/**
 * 완성으로 알릴 턴인지: 제대로 끝났고(실패·취소·한도 도달이 아니고) 만든 파일이 있다.
 * @param result - 턴 결과.
 * @returns 완성이면 true.
 */
export function isFinishedWork(result: TurnResult | undefined): result is TurnResult {
  return result !== undefined && result.end === 'completed' && (result.files.length > 0 || result.shellFiles.length > 0)
}

/**
 * 턴에서 작품으로 볼 파일 후보: 파일 도구의 대상, 그리고 제대로 끝난 턴이면 셸 명령의 후보. 디스크 확인 전이다.
 * @param result - 턴 결과.
 * @returns 후보 경로(문서 꼴 먼저).
 */
export function workCandidates(result: TurnResult): readonly string[] {
  return byDocumentFirst(result.end === 'completed' ? [...result.files, ...result.shellFiles] : result.files)
}

/**
 * 문서 꼴(md·docx·hwpx·pptx·pdf·html·xlsx 등)을 앞에 두고, 나머지는 본 순서대로.
 * @param paths - 파일 경로.
 * @returns 같은 경로들, 문서 꼴 먼저.
 */
export function byDocumentFirst(paths: readonly string[]): readonly string[] {
  return [...paths.filter(path => DOCUMENT.test(path)), ...paths.filter(path => !DOCUMENT.test(path))]
}

/**
 * 셸 후보 가운데 작업 폴더 안의 것인지: 숨김 폴더·`node_modules` 아래는 뺀다.
 * @param path - 절대 경로.
 * @param cwd - 작업 폴더.
 * @returns 작품 후보로 볼 만하면 true.
 */
export function insideWorkspace(path: string, cwd: string | undefined): boolean {
  if (cwd === undefined || cwd === '') return false
  const base = cwd.replace(/[\\/]+$/, '')
  if (!path.startsWith(`${base}/`) && !path.startsWith(`${base}\\`)) return false
  return !path.slice(base.length + 1).split(/[\\/]/).some(part => part.startsWith('.') || part === 'node_modules')
}

/**
 * 파일 경로를 작업 폴더 기준 절대 경로로 맞춘다(같은 파일을 한 건으로 세려고).
 * @param path - 도구가 남긴 경로(절대 또는 작업 폴더 기준).
 * @param cwd - 대화의 작업 폴더. 모르면 경로 그대로.
 * @returns 절대 경로.
 */
export function absolutePath(path: string, cwd: string | undefined): string {
  if (isAbsolute(path) || cwd === undefined || cwd === '') return path
  const base = cwd.replace(/[\\/]+$/, '')
  return `${base}/${path.replace(/^(?:\.[\\/])+/, '')}`
}

/**
 * 작품 제목: 파일 이름에서 확장자를 뺀 것.
 * @param path - 파일 경로.
 * @returns 제목.
 */
export function workTitle(path: string): string {
  const name = path.split(/[\\/]/).at(-1) ?? path
  const dot = name.lastIndexOf('.')
  return dot > 0 ? name.slice(0, dot) : name
}

/** 받침에 맞는 목적격 조사의 꼴: 받침이 있으면 `consonant`(을), 없으면 `vowel`(를), 한글이 아니면 `other`(을(를)). */
export type ObjectParticle = 'consonant' | 'vowel' | 'other'

/**
 * 낱말 끝 글자의 받침으로 ‘을/를’을 고른다.
 * @param word - 낱말.
 * @returns 조사 꼴.
 */
export function objectParticle(word: string): ObjectParticle {
  const last = word.trim().at(-1)
  if (last === undefined) return 'other'
  const code = last.charCodeAt(0) - 0xAC00
  if (code < 0 || code > 11171) return 'other'
  return code % 28 === 0 ? 'vowel' : 'consonant'
}
