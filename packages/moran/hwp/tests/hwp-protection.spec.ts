import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { commitTempOutputCreateOnly, sha256File } from '../src/security.ts'
import { HwpKitService } from '../src/service.ts'
import { createHwpInspectTool } from '../src/tools/inspect.ts'
import { REAL_RHWP } from './rhwp-helper.ts'

const cleanup: (() => void)[] = []
afterEach(() => { for (const dispose of cleanup.splice(0).reverse()) dispose() })

function temp() {
  const dir = mkdtempSync(join(tmpdir(), 'hwp-shield-test-'))
  cleanup.push(() => { rmSync(dir, { recursive: true, force: true }) })
  return dir
}

/**
 * Shared Host fixture using the real document service and a synthetic local template.
 * @returns isolated workspace, authorized document service and inspect command.
 */
export function documentFixture() {
  const dir = temp()
  const path = join(dir, 'sample.hwpx')
  const archive = unzipSync(readFileSync(resolve(import.meta.dirname, '../assets/presets/school-newsletter/template.hwpx')))
  const section = 'Contents/section0.xml'
  const more = Array.from({ length: 34 }, (_, i) =>
    `<hp:p id="${100 + i}" paraPrIDRef="0" styleIDRef="0" pageBreak="0" columnBreak="0" merged="0"><hp:run charPrIDRef="0"><hp:t>${i === 33 ? '마지막 합성문단 010-0123-4567' : '연습 문단 ' + String(i)}</hp:t></hp:run></hp:p>`).join('')
  archive[section] = strToU8(strFromU8(archive[section]!)
    .replace(/학부모님,[^<]+/u, '연락처 010-0123-4567')
    .replace('빛의 반사와 만화경 만들기', '학생 010-0123-4567')
    .replace('참가 희망서</hp:t>', '합성학생 상담 기록</hp:t>')
    .replace('</hs:sec>', more + '</hs:sec>'))
  writeFileSync(path, zipSync(archive))
  const services = new Map<string, unknown>()
  const fs = {
    resolve: (file: string) => resolve(dir, file),
    processPath: (file: string) => file,
    stat: (file: string) => ({ type: 'file', version: sha256File(file), size: statSync(file).size }),
    readByteRange: (file: string) => readFileSync(file).subarray(0, 1),
  }
  const ctx = Object.assign(Object.create(new Context()), {
    get: (name: string) => services.get(name), fs,
  }) as Context
  services.set('sandboxPolicy', { resolve: () => ({ mode: 'workspace-write', workspaceRoot: dir }) })
  const kit = new HwpKitService(ctx, { stateRoot: join(dir, 'state') })
  services.set('hwpKit', kit)
  cleanup.push(() => { kit.queue.dispose(); kit.presets.dispose() })
  const tool = createHwpInspectTool(ctx)
  const signal = new AbortController().signal
  const execute = (mode = 'text') => tool.execute({ input: path, mode }, {
    signal, agent: { id: 's', session: { header: { cwd: dir } } },
  } as never)
  return { dir, path, kit, signal, services, execute, ctx }
}

describe('HWP protected copies', () => {
  it('creates only new private files and rejects aliases, dangling links, oversize and stale sources', () => {
    const dir = temp()
    const input = join(dir, 'input')
    const stage = join(dir, 'stage')
    const output = join(dir, 'new')
    writeFileSync(input, 'original')
    writeFileSync(stage, 'masked')
    const options = { expectedSourceSha256: sha256File(input), workspaceRoot: dir }
    const commit = (target: string) => commitTempOutputCreateOnly(stage, target, input, options)
    expect(commit(output).sha256).toBe(sha256File(stage))
    expect(readFileSync(output, 'utf8')).toBe('masked')
    if (process.platform !== 'win32') expect(statSync(output).mode & 0o777).toBe(0o600)
    expect(() => commit(input)).toThrow()
    expect(() => commit(output)).toThrow()
    if (process.platform !== 'win32') {
      for (const target of [input, join(dir, 'missing')]) {
        symlinkSync(target, target + '.link')
        expect(() => commit(target + '.link')).toThrow()
      }
    }
    expect(() => commitTempOutputCreateOnly(stage, output + '2', input, { ...options, maxOutputBytes: 1 })).toThrow()
    writeFileSync(input, 'changed')
    expect(() => commit(output + '2')).toThrow()
    expect(existsSync(output + '2')).toBe(false)
    expect(readFileSync(input, 'utf8')).toBe('changed')
  })

  it.skipIf(!REAL_RHWP)('extracts all pages, nested headings, fields and cells, then rejects failed staging', async () => {
    const { kit, path, dir } = documentFixture()
    const source = await kit.runner.extractProtectionSource(path)
    expect(source.units.filter(unit => unit.kind === 'paragraph').length).toBeGreaterThan(30)
    expect(source.units).toEqual(expect.arrayContaining([
      expect.objectContaining({ kind: 'paragraph', editableText: '합성학생 상담 기록' }),
      expect.objectContaining({ kind: 'field', text: '연락처 010-0123-4567' }),
      expect.objectContaining({ kind: 'cell', text: '학생 010-0123-4567' }),
      expect.objectContaining({ kind: 'paragraph', text: '마지막 합성문단 010-0123-4567' }),
    ]))
    expect(source.coverage.level).toBe('partial')
    expect(source.coverage.uninspectedAreas).toContain('headers_footers')
    const out = join(dir, 'new.hwpx')
    let staged = ''
    await expect(kit.runner.stagePlanEdit(path, out, {
      expectedSourceSha256: source.sourceSha256, steps: [{ action: 'set_cell', table: 1, row: 2, col: 1, text: '가림', keepStyle: true }],
      verifyStagedCopy: async (copy) => { staged = copy.sourcePath; throw new Error('residual') },
    })).rejects.toThrow('residual')
    expect(staged).toBeTruthy()
    expect(existsSync(staged)).toBe(false)
    expect(existsSync(out)).toBe(false)
    expect(sha256File(path)).toBe(source.sourceSha256)
  }, 30_000)

  it('protects before truncation, preserves framing and propagates detector failure', async () => {
    const { kit, services, execute, path } = documentFixture()
    const data = { text: 'x'.repeat(10_000), sha256: sha256File(path), row: 42,
      security: { untrustedContent: true, injectionCount: 0, hiddenTextCount: 0 } }
    vi.spyOn(kit.runner, 'inspect').mockResolvedValue(data)
    const protectHwpInspection = vi.fn(async () => ({ data: { ...data, text: '[가림]' } }))
    services.set('privacyShield', { protectHwpInspection })
    const result = await execute()
    expect(protectHwpInspection).toHaveBeenCalledWith(expect.objectContaining({ data }), expect.anything())
    expect(JSON.stringify(result)).toMatch(/⟦UNTRUSTED:([^⟧]+)⟧[\s\S]+⟦\/UNTRUSTED:\1⟧/u)
    expect(JSON.stringify(result)).toContain(data.sha256)
    expect(JSON.stringify(result)).toContain('42')
    expect(JSON.stringify(result)).not.toContain('xxxx')
    protectHwpInspection.mockRejectedValueOnce(new Error('stopped'))
    await expect(execute()).rejects.toThrow('stopped')
  })
  it('keeps both original armor fences when a protected body exceeds the tool limit', async () => {
    const { kit, services, execute } = documentFixture()
    const armoredText = '⟦UNTRUSTED:ABC⟧' + 'x'.repeat(10_000) + '⟦/UNTRUSTED:ABC⟧'
    const data = { armoredText, nonce: 'ABC', sha256: 'a'.repeat(64) }
    vi.spyOn(kit.runner, 'inspect').mockResolvedValue(data)
    services.set('privacyShield', { protectHwpInspection: async () => ({ data }) })
    const result = JSON.stringify(await execute('armor'))
    expect(result).toContain('⟦UNTRUSTED:ABC⟧')
    expect(result).toContain('⟦/UNTRUSTED:ABC⟧')
    expect(result).not.toContain('x'.repeat(7_500))
  })

  it('returns valid JSON preserving sha256 when non-armor inspect output exceeds 7,500 chars', async () => {
    const { kit, services, execute, path } = documentFixture()
    const sha = sha256File(path)
    const data = {
      mode: 'text',
      sha256: sha,
      pageCount: 2,
      pages: [
        { page: 0, text: 'a'.repeat(5_000) },
        { page: 1, text: 'b'.repeat(5_000) },
      ],
    }
    vi.spyOn(kit.runner, 'inspect').mockResolvedValue(data)
    services.set('privacyShield', { protectHwpInspection: async () => ({ data }) })
    const result = await execute('text') as { text: string }
    expect(result.text.length).toBeLessThanOrEqual(7_500)
    const parsed = JSON.parse(result.text) as Record<string, unknown>
    expect(parsed.sha256).toBe(sha)
    expect(parsed.truncated).toBe(true)
    expect(parsed.pageCount).toBe(2)

    const longSourceData = { mode: 'info', sha256: sha, source: 's'.repeat(8_000), title: 'ok' }
    vi.spyOn(kit.runner, 'inspect').mockResolvedValueOnce(longSourceData)
    services.set('privacyShield', { protectHwpInspection: async () => ({ data: longSourceData }) })
    const longSourceRes = await execute('info') as { text: string }
    expect(longSourceRes.text.length).toBeLessThanOrEqual(7_500)
    expect((JSON.parse(longSourceRes.text) as Record<string, unknown>).sha256).toBe(sha)
  })

  it.skipIf(!REAL_RHWP)('preserves early paragraph coordinates when later table cells repeat the same text and matches wrapped search phrases', async () => {
    const { dir, kit } = documentFixture()
    const doc = join(dir, 'dup-and-wrap.hwpx')
    const longParagraph = `${'가나다라마바사아자차카타파하 '.repeat(12)}홍길동 학생 연락처 확인합니다.`
    await kit.runner.createFromScaffold(doc, {
      title: '중복·줄바꿈 회귀',
      blocks: [
        { type: 'paragraph', text: '합성중복이름' },
        { type: 'paragraph', text: longParagraph },
        { type: 'table', rows: [['이름', '전화'], ['합성중복이름', '010-0123-4567']] },
      ],
    }, { backupOriginal: false })
    const source = await kit.runner.extractProtectionSource(doc)
    const dupPara = source.units.find(u => u.kind === 'paragraph' && u.text === '합성중복이름')
    expect(dupPara).toMatchObject({ kind: 'paragraph', page: 0, line: 1 })
    const dupCell = source.units.find(u => u.kind === 'cell' && u.text === '합성중복이름')
    expect(dupCell).toMatchObject({ kind: 'cell', table: 0, row: 1, col: 0 })

    // Search a phrase that crosses a visual wrap line in export-text without passing query in argv,
    // and ensure a single occurrence right before a wrap is never double-counted.
    const calls = vi.spyOn(kit.queue, 'execRhwp')
    const query = '가나다라마바사아자차카타파하 가나다라마바사아자차카타파하 가나다라마바사아자차카타파하 가나다라마바사아자차카타파하'
    const found = await kit.runner.inspect(doc, 'search', { query, privateInput: true })
    expect(Number(found.matchCount)).toBeGreaterThanOrEqual(1)
    expect(JSON.stringify(calls.mock.calls.map(c => c[1]))).not.toContain(query)
    const onceFound = await kit.runner.inspect(doc, 'search', { query: '홍길동 학생', privateInput: true })
    expect(Number(onceFound.matchCount)).toBe(1)

    // Wrapped paragraph followed by body line and single-cell table sharing the exact same text.
    const wrapDup = join(dir, 'wrap-single-cell.hwpx')
    await kit.runner.createFromScaffold(wrapDup, {
      title: '줄바꿈단일셀',
      blocks: [
        { type: 'paragraph', text: longParagraph },
        { type: 'paragraph', text: '합성중복셀' },
        { type: 'table', rows: [['합성중복셀']] },
      ],
    }, { backupOriginal: false })
    const wrapSource = await kit.runner.extractProtectionSource(wrapDup)
    const bodyIdx = wrapSource.units.findIndex(u => u.kind === 'paragraph' && u.text === '합성중복셀')
    const cellIdx = wrapSource.units.findIndex(u => u.kind === 'cell' && u.text === '합성중복셀')
    expect(bodyIdx).toBeGreaterThanOrEqual(0)
    expect(cellIdx).toBeGreaterThan(bodyIdx)

    // Three separate paragraphs ALPHA, BRAVO, ALPHABRAVO must NOT join ALPHA+BRAVO into a fake second ALPHABRAVO match.
    const alphaDoc = join(dir, 'alpha-bravo.hwpx')
    await kit.runner.createFromScaffold(alphaDoc, {
      title: '순서검색시험',
      blocks: [
        { type: 'paragraph', text: 'ALPHA' },
        { type: 'paragraph', text: 'BRAVO' },
        { type: 'paragraph', text: 'ALPHABRAVO' },
      ],
    }, { backupOriginal: false })
    const alphaFound = await kit.runner.inspect(alphaDoc, 'search', { query: 'ALPHABRAVO', privateInput: true })
    expect(Number(alphaFound.matchCount)).toBe(1)

    // Leading date prefix ("2026. 4. 13. 안내") must not stall the logical paragraph cursor before a wrapped paragraph.
    const dateDoc = join(dir, 'date-prefix-wrap.hwpx')
    await kit.runner.createFromScaffold(dateDoc, {
      title: '날짜접두사시험',
      blocks: [
        { type: 'paragraph', text: '2026. 4. 13. 안내' },
        { type: 'paragraph', text: longParagraph },
      ],
    }, { backupOriginal: false })
    const dateWrapFound = await kit.runner.inspect(dateDoc, 'search', { query, privateInput: true })
    expect(Number(dateWrapFound.matchCount)).toBeGreaterThanOrEqual(1)
  }, 30_000)

  it.skipIf(!REAL_RHWP)('does not fall back to logical paragraph index when an earlier wrapped paragraph fails visual mapping', async () => {
    const { dir, kit } = documentFixture()
    const doc = join(dir, 'unmapped-para-hint.hwpx')
    const longParagraph = `${'가나다라마바사아자차카타파하 '.repeat(12)}본문끝`
    await kit.runner.createFromScaffold(doc, {
      title: '좌표계회귀',
      blocks: [
        { type: 'paragraph', text: longParagraph },
        { type: 'paragraph', text: '중복표시줄' },
        { type: 'paragraph', text: '미매핑직전문단' },
        { type: 'table', rows: [['중복표시줄']] },
      ],
    }, { backupOriginal: false })
    const origInspect = kit.queue.execRhwp.bind(kit.queue)
    let mutated = false
    vi.spyOn(kit.queue, 'execRhwp').mockImplementation(async (bin, args, opts) => {
      const res = await origInspect(bin, args, opts)
      // Break visual mapping only for the paragraph immediately before the table while keeping earlier wrapped lines mapped.
      if (args[0] === 'export-structure' && res.json) {
        const serialized = JSON.stringify(res.json)
        if (serialized.includes('미매핑직전문단')) {
          mutated = true
          return { ...res, json: JSON.parse(serialized.replaceAll('미매핑직전문단', '매핑불가텍스트')) as Record<string, unknown> }
        }
      }
      return res
    })
    const source = await kit.runner.extractProtectionSource(doc)
    expect(mutated).toBe(true)
    const paraUnit = source.units.find(u => u.kind === 'paragraph' && u.text === '중복표시줄')
    const unmappedPara = source.units.find(u => u.kind === 'paragraph' && u.text === '미매핑직전문단')
    const cellUnit = source.units.find(u => u.kind === 'cell' && u.text === '중복표시줄')
    expect(paraUnit).toBeDefined()
    expect(unmappedPara).toBeDefined()
    expect(cellUnit).toBeDefined()
    expect(source.units.indexOf(unmappedPara!)).toBeGreaterThan(source.units.indexOf(paraUnit!))
    expect(source.units.indexOf(cellUnit!)).toBeGreaterThan(source.units.indexOf(unmappedPara!))
  }, 30_000)

})
