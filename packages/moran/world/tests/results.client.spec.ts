import { describe, expect, it } from 'vitest'
import { absolutePath, byDocumentFirst, insideWorkspace, isFinishedWork, objectParticle, turnResults, workCandidates, workTitle, type ResultEvent } from '../src/client/results.ts'
import { DEFAULT_WORLD_STATE, withExhibit, withoutExhibit } from '../src/client/state.ts'

const start = (turn: number): ResultEvent => ({ type: 'turn/start', data: { turn } })
const end = (turn: number, kind: string): ResultEvent => ({ type: 'turn/end', data: { turn, reason: { kind } } })
const call = (turn: number, callId: string, name: string, args: unknown): ResultEvent =>
  ({ type: 'tool/call', data: { turn, step: 1, callId, name, arguments: JSON.stringify(args) } })
const result = (turn: number, callId: string, isError = false, meta?: unknown, text?: string): ResultEvent =>
  ({ type: 'tool/result', data: { turn, step: 1, message: { isError, source: { callId }, ...text === undefined ? {} : { content: [{ type: 'text', text }] } }, ...meta === undefined ? {} : { meta } } })
/** 성공한 셸 호출 하나로 끝난 턴의 셸 후보. */
const shellFilesOf = (command: string, extra: readonly ResultEvent[] = [], output?: string, workdir?: string): readonly string[] =>
  turnResults([
    start(1), ...extra,
    call(1, 's', 'bash', { description: 'run', command, ...workdir === undefined ? {} : { workdir } }),
    result(1, 's', false, undefined, output),
    end(1, 'completed'),
  ])[0]?.shellFiles ?? []

describe('turn results', () => {
  it('collects files from successful write and edit calls, once each, preferring the recorded absolute path', () => {
    const turns = turnResults([
      start(1),
      call(1, 'a', 'write', { file_path: '활동지.md', content: '# 활동지' }),
      result(1, 'a', false, { path: '/work/활동지.md' }),
      call(1, 'b', 'edit', { file_path: '/work/활동지.md', old_string: '#', new_string: '##' }),
      result(1, 'b'),
      call(1, 'c', 'read', { file_path: 'notes.md' }),
      result(1, 'c'),
      end(1, 'completed'),
    ])
    expect(turns).toEqual([{ turn: 1, end: 'completed', files: ['/work/활동지.md'], shellFiles: [] }])
  })

  it('skips failed calls, unknown tools, and malformed arguments', () => {
    const turns = turnResults([
      start(2),
      call(2, 'a', 'write', { file_path: 'a.md', content: 'x' }),
      result(2, 'a', true),
      { type: 'tool/call', data: { turn: 2, step: 1, callId: 'b', name: 'write', arguments: '{oops' } },
      result(2, 'b'),
      call(2, 'c', 'bash', { command: 'touch b.md' }),
      result(2, 'c'),
      end(2, 'completed'),
    ])
    expect(turns[0]?.files).toEqual([])
    expect(turns[0]?.shellFiles).toEqual(['b.md'])
  })

  it('keeps an open turn open and separates turns', () => {
    const turns = turnResults([
      start(1), call(1, 'a', 'write', { file_path: 'one.md', content: '1' }), result(1, 'a'), end(1, 'completed'),
      start(2), call(2, 'b', 'write', { file_path: 'two.md', content: '2' }), result(2, 'b'),
    ])
    expect(turns).toEqual([
      { turn: 1, end: 'completed', files: ['one.md'], shellFiles: [] },
      { turn: 2, end: null, files: ['two.md'], shellFiles: [] },
    ])
  })

  it('collects outputs from HWP mutation tools and ignores dry-run calls', () => {
    const turns = turnResults([
      start(1),
      call(1, 'd', 'hwp_plan_edit', { input: 'a.hwpx', dryRun: true, steps: [] }),
      result(1, 'd'),
      call(1, 'e', 'hwp_plan_edit', { input: 'a.hwpx', output: 'b.hwpx', steps: [] }),
      result(1, 'e', false, { path: '/work/b.hwpx' }),
      call(1, 'f', 'hwp_edit', { input: 'b.hwpx', operations: [] }),
      result(1, 'f'),
      call(1, 'g', 'hwp_create', { source: 'scaffold', output: 'c.hwpx' }),
      result(1, 'g', false, { path: '/work/c.hwpx' }),
      call(1, 'h', 'hwp_convert', { input: 'c.hwpx', operation: 'export_pdf', output: 'c.pdf' }),
      result(1, 'h', false, { path: '/work/c.pdf' }),
      end(1, 'completed'),
    ])
    expect(turns[0]?.files).toEqual(['/work/b.hwpx', 'b.hwpx', '/work/c.hwpx', '/work/c.pdf'])
  })
})

describe('files made by shell commands', () => {
  it('takes redirect, tee, touch, copy, and output-option targets', () => {
    expect(shellFilesOf("cat > '활동지 초안.md' <<'EOF'\n# 활동지\n> 인용\nEOF")).toEqual(['활동지 초안.md'])
    expect(shellFilesOf('echo hi >> log.txt 2>err.txt && echo x | tee -a out/a.md')).toEqual(['log.txt', 'out/a.md'])
    expect(shellFilesOf('pandoc 활동지.md -o 활동지.docx')).toEqual(['활동지.docx'])
    expect(shellFilesOf('cp template.md "새 활동지.md"; touch b.csv')).toEqual(['새 활동지.md', 'b.csv'])
    expect(shellFilesOf('curl -s https://x.test/a --output=data.json')).toEqual(['data.json'])
    expect(shellFilesOf('make >/dev/null 2>&1')).toEqual([])
  })
  it('takes PowerShell content cmdlets', () => {
    const turns = turnResults([
      start(1),
      call(1, 'p', 'pwsh', { description: 'save', command: 'Get-Content -Path in.md | Set-Content -Path out.md' }),
      result(1, 'p'),
      end(1, 'completed'),
    ])
    expect(turns[0]?.shellFiles).toEqual(['out.md'])
  })
  it('takes document names from the command, its output, heredoc scripts, and scripts the turn wrote and ran', () => {
    expect(shellFilesOf('python make.py "광합성 실험 활동지.docx"')).toEqual(['광합성 실험 활동지.docx'])
    expect(shellFilesOf('python make.py', [], 'Saved slides.pptx (12 KB)')).toEqual(['slides.pptx'])
    expect(shellFilesOf("python3 - <<'PY'\nfrom docx import Document\nDocument().save('수업 계획.docx')\nPY")).toEqual(['수업 계획.docx'])
    const script = [call(1, 'w', 'write', { file_path: 'make.py', content: "open('활동지.md', 'w').write(text)" }), result(1, 'w')]
    const turns = turnResults([start(1), ...script, call(1, 's', 'bash', { description: 'run', command: 'python3 make.py' }), result(1, 's'), end(1, 'completed')])
    expect(turns[0]).toEqual({ turn: 1, end: 'completed', files: ['make.py'], shellFiles: ['활동지.md'] })
  })
  it('follows cd and workdir', () => {
    expect(shellFilesOf('cd 수업 && pandoc a.md -o a.docx')).toEqual(['수업/a.docx'])
    expect(shellFilesOf('soffice --convert-to pdf a.hwpx', [], undefined, '/work/out')).toEqual(['/work/out/a.hwpx'])
  })
  it('ignores reads, failed commands, variables, and globs', () => {
    expect(shellFilesOf('cat notes.md && ls -la')).toEqual([])
    expect(shellFilesOf('echo x > "$OUT" && cp *.md backup/')).toEqual([])
    const failed = turnResults([
      start(1), call(1, 's', 'bash', { description: 'run', command: 'echo x > a.md' }), result(1, 's', true), end(1, 'completed'),
    ])
    expect(failed[0]?.shellFiles).toEqual([])
  })
  it('counts shell candidates only for a completed turn, documents first', () => {
    const turn = (end: string | null) => ({ turn: 1, end, files: ['make.py'], shellFiles: ['활동지.docx'] })
    expect(workCandidates(turn('completed'))).toEqual(['활동지.docx', 'make.py'])
    expect(workCandidates(turn('error'))).toEqual(['make.py'])
    expect(workCandidates(turn('aborted'))).toEqual(['make.py'])
    expect(isFinishedWork({ turn: 1, end: 'completed', files: [], shellFiles: ['a.docx'] })).toBe(true)
    expect(isFinishedWork({ turn: 1, end: 'error', files: [], shellFiles: ['a.docx'] })).toBe(false)
    expect(byDocumentFirst(['a.py', 'b.hwpx', 'c.sh', 'd.md'])).toEqual(['b.hwpx', 'd.md', 'a.py', 'c.sh'])
  })
  it('keeps shell candidates inside the workspace, outside hidden folders and node_modules', () => {
    expect(insideWorkspace('/work/sub/a.docx', '/work/')).toBe(true)
    expect(insideWorkspace('/tmp/a.docx', '/work')).toBe(false)
    expect(insideWorkspace('/work/.cache/a.docx', '/work')).toBe(false)
    expect(insideWorkspace('/work/node_modules/x/a.pdf', '/work')).toBe(false)
    expect(insideWorkspace('/work/a.pdf', undefined)).toBe(false)
  })
})

describe('finished work', () => {
  const withFile = (kind: string | null) => ({ turn: 1, end: kind, files: ['/work/활동지.md'], shellFiles: [] })
  it('announces only a completed turn that made a file', () => {
    expect(isFinishedWork(withFile('completed'))).toBe(true)
  })
  it('does not announce failures, cancels, token limits, open turns, or turns without files', () => {
    expect(isFinishedWork(withFile('error'))).toBe(false)
    expect(isFinishedWork(withFile('aborted'))).toBe(false)
    expect(isFinishedWork(withFile('max-tokens'))).toBe(false)
    expect(isFinishedWork(withFile(null))).toBe(false)
    expect(isFinishedWork({ turn: 1, end: 'completed', files: [], shellFiles: [] })).toBe(false)
    expect(isFinishedWork(undefined)).toBe(false)
  })
})

describe('paths, titles, particles', () => {
  it('resolves workspace-relative paths against the chat folder', () => {
    expect(absolutePath('활동지.md', '/work/')).toBe('/work/활동지.md')
    expect(absolutePath('./sub/a.md', '/work')).toBe('/work/sub/a.md')
    expect(absolutePath('/elsewhere/a.md', '/work')).toBe('/elsewhere/a.md')
    expect(absolutePath('a.md', undefined)).toBe('a.md')
  })
  it('titles a work by its file name without the extension', () => {
    expect(workTitle('/work/광합성 실험 활동지.md')).toBe('광합성 실험 활동지')
    expect(workTitle('C:\\work\\sheet.html')).toBe('sheet')
    expect(workTitle('/work/.hidden')).toBe('.hidden')
  })
  it('picks the object particle by the last syllable', () => {
    expect(objectParticle('광합성 실험 활동지')).toBe('vowel')
    expect(objectParticle('실험 기록장')).toBe('consonant')
    expect(objectParticle('sheet')).toBe('other')
  })
})

describe('exhibits', () => {
  const work = { title: '활동지', workspaceId: 'w1', sessionId: 's1', path: '/work/활동지.md' }
  it('hangs a work, keeps one record per file, and takes it down without touching the steps', () => {
    const first = withExhibit(DEFAULT_WORLD_STATE, work, 10, 'e1')
    expect(first.state.exhibits).toHaveLength(1)
    expect(first.state.quests.exhibit).toBe(10)
    const again = withExhibit(first.state, { ...work, sessionId: 's2' }, 20, 'e2')
    expect(again.state.exhibits).toHaveLength(1)
    expect(again.exhibit.id).toBe('e1')
    const other = withExhibit(again.state, { ...work, path: '/work/다른.md', title: '다른' }, 30, 'e3')
    expect(other.state.exhibits.map(item => item.id)).toEqual(['e1', 'e3'])
    const down = withoutExhibit(other.state, 'e1')
    expect(down.exhibits.map(item => item.id)).toEqual(['e3'])
    expect(down.quests.exhibit).toBe(10)
  })
})
