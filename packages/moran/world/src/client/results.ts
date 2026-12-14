/**
 * 대화 기록에서 턴마다 AI가 만들거나 고친 파일과 턴이 끝난 까닭을 읽는다. 완료 알림과 ‘걸 수 있는 작품’이 쓴다.
 * 파일은 성공한 `write`·`edit`·`str_replace_editor`(만들기·고치기) 호출의 대상만 센다(앱의 결과물 줄과 같은 기준).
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
  return null
}

/**
 * 기록을 턴별 결과로 나눈다.
 * @param events - 대화 기록(시간 순).
 * @returns 기록에 시작이 보이는 턴들(시간 순).
 */
export function turnResults(events: readonly ResultEvent[]): readonly TurnResult[] {
  const turns = new Map<number, { end: string | null; files: string[]; calls: Map<string, string> }>()
  const turnOf = (data: unknown): number | null =>
    isRecord(data) && typeof data.turn === 'number' && Number.isSafeInteger(data.turn) ? data.turn : null
  for (const event of events) {
    const turn = turnOf(event.data)
    if (turn === null || !isRecord(event.data)) continue
    if (event.type === 'turn/start') {
      turns.set(turn, { end: null, files: [], calls: new Map() })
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
    } else if (event.type === 'tool/result') {
      const message = data.message
      if (!isRecord(message) || message.isError === true || !isRecord(message.source)) continue
      const callId = message.source.callId
      const argumentPath = typeof callId === 'string' ? record.calls.get(callId) : undefined
      if (argumentPath === undefined) continue
      const recorded = isRecord(data.meta) ? pathText(data.meta.path) : null
      const path = recorded !== null && isAbsolute(recorded) ? recorded : argumentPath
      if (!record.files.includes(path)) record.files.push(path)
    }
  }
  return [...turns.entries()].map(([turn, { end, files }]) => ({ turn, end, files }))
}

/**
 * 완성으로 알릴 턴인지: 제대로 끝났고(실패·취소·한도 도달이 아니고) 만든 파일이 있다.
 * @param result - 턴 결과.
 * @returns 완성이면 true.
 */
export function isFinishedWork(result: TurnResult | undefined): result is TurnResult {
  return result !== undefined && result.end === 'completed' && result.files.length > 0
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
