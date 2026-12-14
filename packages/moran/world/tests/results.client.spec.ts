import { describe, expect, it } from 'vitest'
import { absolutePath, isFinishedWork, objectParticle, turnResults, workTitle, type ResultEvent } from '../src/client/results.ts'
import { DEFAULT_WORLD_STATE, withExhibit, withoutExhibit } from '../src/client/state.ts'

const start = (turn: number): ResultEvent => ({ type: 'turn/start', data: { turn } })
const end = (turn: number, kind: string): ResultEvent => ({ type: 'turn/end', data: { turn, reason: { kind } } })
const call = (turn: number, callId: string, name: string, args: unknown): ResultEvent =>
  ({ type: 'tool/call', data: { turn, step: 1, callId, name, arguments: JSON.stringify(args) } })
const result = (turn: number, callId: string, isError = false, meta?: unknown): ResultEvent =>
  ({ type: 'tool/result', data: { turn, step: 1, message: { isError, source: { callId } }, ...meta === undefined ? {} : { meta } } })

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
    expect(turns).toEqual([{ turn: 1, end: 'completed', files: ['/work/활동지.md'] }])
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
  })

  it('keeps an open turn open and separates turns', () => {
    const turns = turnResults([
      start(1), call(1, 'a', 'write', { file_path: 'one.md', content: '1' }), result(1, 'a'), end(1, 'completed'),
      start(2), call(2, 'b', 'write', { file_path: 'two.md', content: '2' }), result(2, 'b'),
    ])
    expect(turns).toEqual([
      { turn: 1, end: 'completed', files: ['one.md'] },
      { turn: 2, end: null, files: ['two.md'] },
    ])
  })
})

describe('finished work', () => {
  const withFile = (kind: string | null) => ({ turn: 1, end: kind, files: ['/work/활동지.md'] })
  it('announces only a completed turn that made a file', () => {
    expect(isFinishedWork(withFile('completed'))).toBe(true)
  })
  it('does not announce failures, cancels, token limits, open turns, or turns without files', () => {
    expect(isFinishedWork(withFile('error'))).toBe(false)
    expect(isFinishedWork(withFile('aborted'))).toBe(false)
    expect(isFinishedWork(withFile('max-tokens'))).toBe(false)
    expect(isFinishedWork(withFile(null))).toBe(false)
    expect(isFinishedWork({ turn: 1, end: 'completed', files: [] })).toBe(false)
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
