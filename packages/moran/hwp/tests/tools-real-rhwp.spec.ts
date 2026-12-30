import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { strToU8, zipSync } from 'fflate'
import { afterEach, describe, expect, it } from 'vitest'
import { RhwpBinaryManager } from '../src/binary.ts'
import { parseXlsxBytes } from '../src/excel.ts'
import { HwpPresetStore } from '../src/presets/store.ts'
import { HwpExecutionQueue } from '../src/queue.ts'
import { RhwpRunner } from '../src/runner.ts'
import { assertInsideWorkspace, sha256File } from '../src/security.ts'
import { REAL_RHWP } from './rhwp-helper.ts'

const BUILTIN_ROOT = resolve(import.meta.dirname, '..', 'assets', 'presets')
const temps: string[] = []

function makeTemp(): string {
  const dir = mkdtempSync(join(tmpdir(), 'moran-hwp-real-test-'))
  temps.push(dir)
  return dir
}

/** Build a minimal valid `.xlsx` workbook buffer using `fflate` (no external Excel library). */
function buildMinimalXlsx(rows: readonly (readonly string[])[], sheetName = '명단'): Uint8Array {
  const shared: string[] = []
  const indexOf = (val: string): number => {
    const existing = shared.indexOf(val)
    if (existing >= 0) return existing
    shared.push(val)
    return shared.length - 1
  }
  const sheetRowsXml = rows.map((r, rIdx) => {
    const cellsXml = r.map((val, cIdx) => {
      const col = String.fromCharCode(65 + cIdx)
      const sIdx = indexOf(val)
      return `<c r="${col}${String(rIdx + 1)}" t="s"><v>${String(sIdx)}</v></c>`
    }).join('')
    return `<row r="${String(rIdx + 1)}">${cellsXml}</row>`
  }).join('')
  const sharedXml = `<?xml version="1.0" encoding="UTF-8"?><sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">${shared.map(s => `<si><t>${s}</t></si>`).join('')}</sst>`
  const workbookXml = `<?xml version="1.0" encoding="UTF-8"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="${sheetName}" sheetId="1" r:id="rId1"/></sheets></workbook>`
  const relsXml = '<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/></Relationships>'
  const sheetXml = `<?xml version="1.0" encoding="UTF-8"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${sheetRowsXml}</sheetData></worksheet>`
  return zipSync({
    'xl/workbook.xml': strToU8(workbookXml),
    'xl/_rels/workbook.xml.rels': strToU8(relsXml),
    'xl/sharedStrings.xml': strToU8(sharedXml),
    'xl/worksheets/sheet1.xml': strToU8(sheetXml),
  })
}

function makeRunner(): { runner: RhwpRunner; queue: HwpExecutionQueue; store: HwpPresetStore } {
  const binary = new RhwpBinaryManager(() => ({
    binaryPath: REAL_RHWP!,
    backupOriginal: true,
    autoLayoutCheck: true,
    defaultFormat: 'hwpx',
  }))
  const queue = new HwpExecutionQueue()
  const runner = new RhwpRunner(binary, queue, 'test-gen')
  const store = new HwpPresetStore({ builtinRoot: BUILTIN_ROOT, profileRoot: join(makeTemp(), 'profile') })
  return { runner, queue, store }
}

afterEach(() => {
  for (const dir of temps.splice(0)) rmSync(dir, { recursive: true, force: true })
})

describe('RhwpRunner real local rhwp integration', () => {
  it('parses minimal xlsx buffers and rejects workspace escapes without rhwp', () => {
    const dir = makeTemp()
    const xlsxBytes = buildMinimalXlsx([
      ['신청인', '소속', '연락처'],
      ['다온', '6학년 1반', '010-3333-3333'],
      ['라온', '6학년 2반', '010-4444-4444'],
    ])
    const parsed = parseXlsxBytes(xlsxBytes)
    expect(parsed.sheets).toEqual(['명단'])
    expect(parsed.columns).toEqual(['신청인', '소속', '연락처'])
    expect(parsed.rows).toHaveLength(2)
    expect(() => assertInsideWorkspace('../escape.hwpx', dir)).toThrow(/작업 폴더 밖/)
  })

  it.skipIf(REAL_RHWP === undefined)('runs scaffold, plan_edit (dry-run + commit + backup), edit (equation/redact/sanitize), render, convert, verify, and PDF round-trip', async () => {
    const dir = makeTemp()
    const { runner, queue } = makeRunner()

    // 1. Scaffold creation
    const docPath = join(dir, 'notice.hwpx')
    const created = await runner.createFromScaffold(docPath, {
      title: '과학의 날 안내문',
      blocks: [
        { type: 'heading', level: 1, text: '행사 안내' },
        { type: 'paragraph', text: '문의: 010-1234-5678 □ 참가합니다' },
        { type: 'table', rows: [['항목', '내용'], ['장소', '과학실']] },
      ],
    }, { backupOriginal: true })
    expect(existsSync(created.outputPath)).toBe(true)

    // 2. Inspect + SHA
    const info = await runner.inspect(docPath, 'info')
    expect(info.pageCount).toBe(1)
    const shaBefore = String(info.sha256)

    // 3. Dry-run does not modify bytes
    const dry = await runner.planEdit(docPath, docPath, {
      inputSha256: shaBefore,
      dryRun: true,
      backupOriginal: true,
      steps: [
        { action: 'set_cell', table: 0, row: 1, col: 1, text: '강당' },
        { action: 'set_checkbox', occurrence: 0 },
      ],
    })
    expect(dry.dryRun).toBe(true)
    expect(sha256File(docPath)).toBe(shaBefore)

    // 4. Commit plan_edit with backup
    const applied = await runner.planEdit(docPath, docPath, {
      inputSha256: shaBefore,
      dryRun: false,
      verify: true,
      backupOriginal: true,
      steps: [
        { action: 'set_cell', table: 0, row: 1, col: 1, text: '강당' },
        { action: 'set_checkbox', occurrence: 0 },
      ],
    })
    expect(applied.ok).toBe(true)
    expect(applied.backupPath).toBe(`${docPath}.bak`)
    expect(sha256File(`${docPath}.bak`)).toBe(shaBefore)

    // 5. Structural edit chain (equation + redact --no-raw + sanitize)
    const editedPath = join(dir, 'edited.hwpx')
    const edited = await runner.editOperations(docPath, editedPath, [
      { op: 'insert_equation', params: { script: 'theta_i = theta_r', section: 0, para: 0, offset: 0 } },
      { op: 'redact', params: { noRaw: true } },
      { op: 'sanitize' },
    ], { backupOriginal: true })
    expect(edited.operationCount).toBe(3)
    expect(existsSync(editedPath)).toBe(true)

    // 6. Verify (including ir-diff exit 3 treated as normal diffCount > 0)
    const verifyRes = await runner.verifyDocument(editedPath, {
      compareTo: `${docPath}.bak`,
      contains: ['강당'],
      notContains: ['010-1234-5678'],
      checkSecurity: true,
    })
    expect(verifyRes.verdict === 'pass' || verifyRes.verdict === 'warn').toBe(true)
    expect(verifyRes.irDiffCount).toBeGreaterThan(0)

    // 7. Render PNG without writing workspace temp files
    const beforeFiles = readdirSync(dir)
    const rendered = await runner.renderPages(editedPath, { pages: [0], checkAnomalies: true })
    expect(rendered.pages).toHaveLength(1)
    expect(rendered.pages[0]?.data.byteLength).toBeGreaterThan(0)
    expect(readdirSync(dir)).toEqual(beforeFiles)

    // 8. Convert: PDF, HWP5, Markdown, table-to-csv, csv-to-table, extract-pages, PDF import
    const pdfPath = join(dir, 'notice.pdf')
    await runner.convertDocument(docPath, pdfPath, 'export_pdf', { backupOriginal: false })
    expect(existsSync(pdfPath)).toBe(true)

    const importedHwpx = join(dir, 'from-pdf.hwpx')
    await runner.createFromPdf(pdfPath, importedHwpx, { backupOriginal: false })
    expect(existsSync(importedHwpx)).toBe(true)

    const hwp5Path = join(dir, 'notice.hwp')
    await runner.convertDocument(docPath, hwp5Path, 'convert_hwp5', { backupOriginal: false })
    expect(existsSync(hwp5Path)).toBe(true)

    const mdPath = join(dir, 'notice.md')
    await runner.convertDocument(docPath, mdPath, 'export_markdown', { backupOriginal: false })
    expect(readFileSync(mdPath, 'utf8')).toContain('강당')

    const csvPath = join(dir, 't0.csv')
    await runner.convertDocument(docPath, csvPath, 'table_to_csv', { tableIndex: 0, backupOriginal: false })
    expect(readFileSync(csvPath, 'utf8')).toContain('강당')

    const csvNew = join(dir, 't0-new.csv')
    writeFileSync(csvNew, '항목,내용\n장소,체육관\n', 'utf8')
    const afterCsv = join(dir, 'after-csv.hwpx')
    await runner.convertDocument(docPath, afterCsv, 'csv_to_table', { tableIndex: 0, csvPath: csvNew, backupOriginal: false })
    const afterCsvVerify = await runner.verifyDocument(afterCsv, { contains: ['체육관'] })
    expect(afterCsvVerify.verdict === 'pass' || afterCsvVerify.verdict === 'warn').toBe(true)

    const extracted = join(dir, 'p1.hwp')
    await runner.convertDocument(docPath, extracted, 'extract_pages', { fromPage: 1, toPage: 1, backupOriginal: false })
    expect(existsSync(extracted)).toBe(true)

    queue.dispose()
  }, 60_000)

  it.skipIf(REAL_RHWP === undefined)('preserves original bytes on SHA conflict, zero-match replace, bad structural edit, and workspace escape', async () => {
    const dir = makeTemp()
    const { runner, queue } = makeRunner()
    const docPath = join(dir, 'safe.hwpx')
    await runner.createFromScaffold(docPath, {
      title: '원본 보호 테스트',
      blocks: [
        { type: 'paragraph', text: '장소: 과학실' },
        { type: 'table', rows: [['구분', '장소'], ['1', '과학실']] },
      ],
    }, { backupOriginal: true })
    const originalBytes = readFileSync(docPath)

    // SHA conflict (stale inputSha256)
    await expect(runner.planEdit(docPath, docPath, {
      inputSha256: '0'.repeat(64),
      backupOriginal: true,
      steps: [{ action: 'replace_text', find: '과학실', replace: '강당' }],
    })).rejects.toMatchObject({ code: 'precondition-failed' })
    expect(readFileSync(docPath).equals(originalBytes)).toBe(true)

    // 0-match replacement
    await expect(runner.planEdit(docPath, docPath, {
      backupOriginal: true,
      steps: [{ action: 'replace_text', find: '음악실', replace: '강당' }],
    })).rejects.toMatchObject({ code: 'plan-invalid' })
    expect(readFileSync(docPath).equals(originalBytes)).toBe(true)

    // Invalid structural operation rolls back cleanly
    await expect(runner.editOperations(docPath, docPath, [
      { op: 'delete_col', params: { table: 99, col: 0 } },
    ], { backupOriginal: true })).rejects.toThrow()
    expect(readFileSync(docPath).equals(originalBytes)).toBe(true)

    // Workspace escape rejected
    expect(() => assertInsideWorkspace('../escape.hwpx', dir)).toThrow(/작업 폴더 밖/)

    queue.dispose()
  }, 30_000)

  it.skipIf(REAL_RHWP === undefined)('supports direct-edit model extraction, CAS commit, and conflict rejection', async () => {
    const dir = makeTemp()
    const { runner, queue, store } = makeRunner()
    const preset = store.get('school-newsletter')!
    const docPath = join(dir, 'direct.hwpx')
    writeFileSync(docPath, readFileSync(preset.templatePath))

    const model = await runner.getDirectEditModel(docPath, { version: 'v1', readOnly: false })
    expect(model.fields.length).toBeGreaterThanOrEqual(8)
    expect(model.tables.length).toBeGreaterThanOrEqual(1)
    expect(model.checkboxes.some(b => !b.checked)).toBe(true)

    const saved = await runner.applyDirectEdit(docPath, {
      expectedSha256: model.sha256,
      fieldValues: { '장소': '강당' },
      checkBoxes: [0],
      backupOriginal: true,
      autoLayoutCheck: true,
    })
    expect(saved.ok).toBe(true)
    expect(saved.backupPath).toBe(`${docPath}.bak`)

    // Reusing old SHA fails with precondition-failed and leaves saved file intact
    const afterBytes = readFileSync(docPath)
    await expect(runner.applyDirectEdit(docPath, {
      expectedSha256: model.sha256,
      fieldValues: { '장소': '운동장' },
      backupOriginal: true,
      autoLayoutCheck: true,
    })).rejects.toMatchObject({ code: 'precondition-failed' })
    expect(readFileSync(docPath).equals(afterBytes)).toBe(true)

    queue.dispose()
    store.dispose()
  }, 30_000)

  it.skipIf(REAL_RHWP === undefined)('generates multiple verified documents from CSV and real Excel (.xlsx) rosters', async () => {
    const dir = makeTemp()
    const { runner, queue, store } = makeRunner()
    const form = store.get('application-form')!.templatePath

    // CSV batch
    const csvPath = join(dir, 'roster.csv')
    writeFileSync(csvPath, '신청인,소속,연락처\n가람,5학년 1반,010-1111-1111\n나래,5학년 2반,010-2222-2222\n', 'utf8')
    const csvOutDir = join(dir, 'csv-out')
    const csvRes = await runner.runBatchFill(form, { filePath: csvPath }, csvOutDir, { nameField: '신청인' })
    expect(csvRes.totalRows).toBe(2)
    expect(csvRes.succeeded).toBe(2)
    expect(csvRes.failed).toBe(0)
    expect(readdirSync(csvOutDir).sort()).toEqual(['가람.hwpx', '나래.hwpx'])

    // Excel (.xlsx) batch
    const xlsxBytes = buildMinimalXlsx([
      ['신청인', '소속', '연락처'],
      ['다온', '6학년 1반', '010-3333-3333'],
      ['라온', '6학년 2반', '010-4444-4444'],
    ])
    const parsed = parseXlsxBytes(xlsxBytes)
    expect(parsed.sheets).toEqual(['명단'])
    expect(parsed.columns).toEqual(['신청인', '소속', '연락처'])
    expect(parsed.rows).toHaveLength(2)

    const xlsxOutDir = join(dir, 'xlsx-out')
    const xlsxRes = await runner.runBatchFill(form, { fileName: 'students.xlsx', bytes: xlsxBytes }, xlsxOutDir, { nameField: '신청인' })
    expect(xlsxRes.totalRows).toBe(2)
    expect(xlsxRes.succeeded).toBe(2)
    expect(readdirSync(xlsxOutDir).sort()).toEqual(['다온.hwpx', '라온.hwpx'])

    queue.dispose()
    store.dispose()
  }, 30_000)
})
