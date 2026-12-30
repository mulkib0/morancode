/**
 * Zero-extra-dependency CSV, JSONL, and Excel (`.xlsx`) tabular loader for batch mail-merge.
 * Uses `fflate.unzipSync` for `.xlsx` XML parsing so no external spreadsheet package is needed.
 * @module @morancode/hwp/excel
 */

import { readFileSync } from 'node:fs'
import { extname } from 'node:path'
import { strFromU8, unzipSync } from 'fflate'
import { HwpKitError } from './errors.ts'

/** Parsed spreadsheet or CSV table ready for `rhwp batch fill`. */
export interface ParsedTabularData {
  /** Available sheet names (empty for CSV/JSONL). */
  readonly sheets: readonly string[]
  /** Active sheet name selected for `.xlsx`. */
  readonly activeSheet?: string
  /** Ordered header column names. */
  readonly columns: readonly string[]
  /** Parsed row objects keyed by header name. */
  readonly rows: readonly Readonly<Record<string, string>>[]
}

function stripBom(text: string): string {
  return text.startsWith('\uFEFF') ? text.slice(1) : text
}

/**
 * Parse RFC-4180 CSV text supporting UTF-8 BOM, quoted fields, escaped quotes, and multiline cells.
 * @param text - raw CSV content.
 * @returns array of record rows keyed by the first header row.
 */
export function parseCsvRecords(text: string): { columns: string[]; rows: Record<string, string>[] } {
  const input = stripBom(text)
  const matrix: string[][] = []
  let row: string[] = []
  let cell = ''
  let inQuotes = false
  for (let i = 0; i < input.length; i += 1) {
    const ch = input[i] ?? ''
    if (inQuotes) {
      if (ch === '"') {
        if (input[i + 1] === '"') {
          cell += '"'
          i += 1
        } else {
          inQuotes = false
        }
      } else {
        cell += ch
      }
      continue
    }
    if (ch === '"') {
      inQuotes = true
    } else if (ch === ',') {
      row.push(cell)
      cell = ''
    } else if (ch === '\r') {
      if (input[i + 1] === '\n') i += 1
      row.push(cell)
      matrix.push(row)
      row = []
      cell = ''
    } else if (ch === '\n') {
      row.push(cell)
      matrix.push(row)
      row = []
      cell = ''
    } else {
      cell += ch
    }
  }
  if (cell.length > 0 || row.length > 0) {
    row.push(cell)
    matrix.push(row)
  }
  const nonEmpty = matrix.filter(r => r.some(v => v.trim() !== ''))
  if (nonEmpty.length === 0) return { columns: [], rows: [] }
  const columns = (nonEmpty[0] ?? []).map((h, idx) => h.trim() || `column_${String(idx + 1)}`)
  const rows = nonEmpty.slice(1).map((vals) => {
    const rec: Record<string, string> = {}
    for (let i = 0; i < columns.length; i += 1) {
      const col = columns[i]
      if (col !== undefined) rec[col] = (vals[i] ?? '').trim()
    }
    return rec
  })
  return { columns, rows }
}

function decodeXmlEntities(raw: string): string {
  return raw
    .replace(/&#x([0-9a-fA-F]+);/gu, (_, hex: string) => String.fromCodePoint(Number.parseInt(hex, 16)))
    .replace(/&#([0-9]+);/gu, (_, dec: string) => String.fromCodePoint(Number.parseInt(dec, 10)))
    .replaceAll('&lt;', '<')
    .replaceAll('&gt;', '>')
    .replaceAll('&quot;', '"')
    .replaceAll('&apos;', "'")
    .replaceAll('&amp;', '&')
}

function extractTextRuns(xmlFragment: string): string {
  const parts: string[] = []
  for (const match of xmlFragment.matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/gu)) {
    parts.push(decodeXmlEntities(match[1] ?? ''))
  }
  return parts.join('')
}

function columnLettersToIndex(letters: string): number {
  let idx = 0
  for (const ch of letters.toUpperCase()) {
    const code = ch.charCodeAt(0)
    if (code >= 65 && code <= 90) idx = idx * 26 + (code - 64)
  }
  return Math.max(0, idx - 1)
}

function parseSharedStrings(xml: string | undefined): string[] {
  if (xml === undefined) return []
  const items: string[] = []
  for (const match of xml.matchAll(/<si(?:\s[^>]*)?>([\s\S]*?)<\/si>/gu)) {
    items.push(extractTextRuns(match[1] ?? ''))
  }
  return items
}

function parseWorkbookSheets(
  workbookXml: string,
  relsXml: string | undefined,
): Array<{ name: string; target: string }> {
  const relMap = new Map<string, string>()
  if (relsXml !== undefined) {
    for (const match of relsXml.matchAll(/<Relationship\b([^>]*?)\/?>/gu)) {
      const attrs = match[1] ?? ''
      const id = /\bId="([^"]+)"/u.exec(attrs)?.[1]
      const target = /\bTarget="([^"]+)"/u.exec(attrs)?.[1]
      if (id !== undefined && target !== undefined) relMap.set(id, target)
    }
  }
  const sheets: Array<{ name: string; target: string }> = []
  let idx = 1
  for (const match of workbookXml.matchAll(/<sheet\b([^>]*?)\/?>/gu)) {
    const attrs = match[1] ?? ''
    const rawName = /\bname="([^"]+)"/u.exec(attrs)?.[1] ?? `Sheet${String(idx)}`
    const rId = /\br:id="([^"]+)"/u.exec(attrs)?.[1]
    const relTarget = rId !== undefined ? relMap.get(rId) : undefined
    const normalized = relTarget === undefined
      ? `xl/worksheets/sheet${String(idx)}.xml`
      : relTarget.startsWith('/')
        ? relTarget.slice(1)
        : relTarget.startsWith('xl/')
          ? relTarget
          : `xl/${relTarget.replace(/^\.\//u, '')}`
    sheets.push({ name: decodeXmlEntities(rawName), target: normalized })
    idx += 1
  }
  return sheets
}

function parseWorksheetRows(xml: string, sharedStrings: readonly string[]): string[][] {
  const matrix: string[][] = []
  for (const rowMatch of xml.matchAll(/<row\b[^>]*>([\s\S]*?)<\/row>/gu)) {
    const body = rowMatch[1] ?? ''
    const rowCells: string[] = []
    let fallbackCol = 0
    for (const cellMatch of body.matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/gu)) {
      const attrs = cellMatch[1] ?? ''
      const inner = cellMatch[2] ?? ''
      const ref = /\br="([A-Za-z]+)[0-9]+"/u.exec(attrs)?.[1]
      const col = ref !== undefined ? columnLettersToIndex(ref) : fallbackCol
      fallbackCol = col + 1
      const type = /\bt="([^"]+)"/u.exec(attrs)?.[1]
      let value = ''
      if (type === 's') {
        const vText = /<v(?:\s[^>]*)?>([\s\S]*?)<\/v>/u.exec(inner)?.[1]
        const idx = vText !== undefined ? Number.parseInt(vText.trim(), 10) : -1
        value = sharedStrings[idx] ?? ''
      } else if (type === 'inlineStr') {
        value = extractTextRuns(inner)
      } else if (type === 'b') {
        const vText = /<v(?:\s[^>]*)?>([\s\S]*?)<\/v>/u.exec(inner)?.[1]?.trim()
        value = vText === '1' ? 'TRUE' : 'FALSE'
      } else {
        const vText = /<v(?:\s[^>]*)?>([\s\S]*?)<\/v>/u.exec(inner)?.[1]
        value = vText !== undefined ? decodeXmlEntities(vText) : ''
      }
      while (rowCells.length <= col) rowCells.push('')
      rowCells[col] = value.trim()
    }
    if (rowCells.some(v => v !== '')) matrix.push(rowCells)
  }
  return matrix
}

/**
 * Parse `.xlsx` workbook bytes into columns and row objects for batch mail-merge.
 * @param bytes - raw `.xlsx` ZIP bytes.
 * @param sheetName - optional exact sheet name; defaults to the first worksheet.
 * @returns parsed sheet list, active sheet, headers, and row objects.
 */
export function parseXlsxBytes(bytes: Uint8Array, sheetName?: string): ParsedTabularData {
  let entries: Record<string, Uint8Array>
  try {
    entries = unzipSync(bytes)
  } catch (error) {
    throw new HwpKitError('invalid-document', '엑셀(.xlsx) 파일을 열 수 없습니다.', undefined, { cause: error })
  }
  const wbEntry = entries['xl/workbook.xml']
  if (wbEntry === undefined) {
    throw new HwpKitError('invalid-document', '유효한 .xlsx 통합 문서(xl/workbook.xml)가 아닙니다.')
  }
  const relsEntry = entries['xl/_rels/workbook.xml.rels']
  const sharedEntry = entries['xl/sharedStrings.xml']
  const sheets = parseWorkbookSheets(
    strFromU8(wbEntry),
    relsEntry !== undefined ? strFromU8(relsEntry) : undefined,
  )
  if (sheets.length === 0) {
    return { sheets: [], columns: [], rows: [] }
  }
  const active = sheetName !== undefined
    ? sheets.find(item => item.name === sheetName)
    : sheets[0]
  if (active === undefined) {
    throw new HwpKitError('invalid-document', `시트 "${sheetName ?? ''}"을(를) 찾지 못했습니다.`)
  }
  const sheetBytes = entries[active.target]
  if (sheetBytes === undefined) {
    throw new HwpKitError('invalid-document', `시트 XML(${active.target})을 읽지 못했습니다.`)
  }
  const sharedStrings = parseSharedStrings(sharedEntry !== undefined ? strFromU8(sharedEntry) : undefined)
  const matrix = parseWorksheetRows(strFromU8(sheetBytes), sharedStrings)
  if (matrix.length === 0) {
    return { sheets: sheets.map(s => s.name), activeSheet: active.name, columns: [], rows: [] }
  }
  const columns = (matrix[0] ?? []).map((h, idx) => h.trim() || `column_${String(idx + 1)}`)
  const rows = matrix.slice(1).map((vals) => {
    const rec: Record<string, string> = {}
    for (let i = 0; i < columns.length; i += 1) {
      const col = columns[i]
      if (col !== undefined) rec[col] = vals[i] ?? ''
    }
    return rec
  })
  return {
    sheets: sheets.map(s => s.name),
    activeSheet: active.name,
    columns,
    rows,
  }
}

/**
 * Parse a `.csv`, `.jsonl`, or `.xlsx` file buffer into normalized tabular records.
 * @param fileName - filename whose extension chooses the parser.
 * @param bytes - raw file bytes.
 * @param sheetName - optional exact sheet name for `.xlsx`.
 * @returns parsed sheets, headers, and rows.
 */
export function parseTabularBytes(fileName: string, bytes: Uint8Array, sheetName?: string): ParsedTabularData {
  const ext = extname(fileName).toLowerCase()
  if (ext === '.xlsx') return parseXlsxBytes(bytes, sheetName)
  const text = stripBom(Buffer.from(bytes).toString('utf8'))
  if (ext === '.jsonl') {
    const rows: Record<string, string>[] = []
    const colSet = new Set<string>()
    for (const line of text.split(/\r?\n/u)) {
      const trimmed = line.trim()
      if (!trimmed) continue
      const parsed: unknown = JSON.parse(trimmed)
      if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
        throw new HwpKitError('invalid-document', 'JSONL 각 줄은 JSON 객체여야 합니다.')
      }
      const rec: Record<string, string> = {}
      for (const [k, v] of Object.entries(parsed)) {
        colSet.add(k)
        rec[k] = typeof v === 'string' ? v : JSON.stringify(v)
      }
      rows.push(rec)
    }
    return { sheets: [], columns: [...colSet], rows }
  }
  if (ext === '.csv') {
    const { columns, rows } = parseCsvRecords(text)
    return { sheets: [], columns, rows }
  }
  throw new HwpKitError('unsupported-format', '지원하는 일괄 생성 데이터 형식은 .csv, .jsonl, .xlsx입니다.')
}

/**
 * Parse a tabular data file from disk.
 * @param filePath - absolute path to `.csv`, `.jsonl`, or `.xlsx`.
 * @param sheetName - optional worksheet name for `.xlsx`.
 * @returns parsed tabular records.
 */
export function parseTabularFile(filePath: string, sheetName?: string): ParsedTabularData {
  return parseTabularBytes(filePath, new Uint8Array(readFileSync(filePath)), sheetName)
}

/**
 * Serialize row records into JSONL suitable for `rhwp batch fill --data <file.jsonl>`.
 * @param rows - parsed row records.
 * @param columnMap - optional mapping from source column name to target form field name.
 * @returns UTF-8 JSONL text with one JSON object per row.
 */
export function serializeBatchJsonl(
  rows: readonly Readonly<Record<string, string>>[],
  columnMap?: Readonly<Record<string, string>>,
): string {
  const mapped = rows.map((row) => {
    const out: Record<string, string> = {}
    for (const [key, value] of Object.entries(row)) {
      const destKey = columnMap?.[key] ?? key
      if (destKey.trim() !== '') out[destKey] = value
    }
    return JSON.stringify(out)
  })
  return `${mapped.join('\n')}\n`
}
