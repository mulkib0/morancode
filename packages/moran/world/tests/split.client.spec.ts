/** 함께 보기의 광장 높이: 기본 비율, 끌기, 대화가 열린 화면, 낮은 창. */
import { describe, expect, it } from 'vitest'
import { splitFieldHeight } from '../src/client/WorldAbove.tsx'

// 1440×900 창의 가운데 열 높이쯤.
const COLUMN = 840

describe('splitFieldHeight', () => {
  it('gives the square 60% of the room under the view switch by default', () => {
    expect(splitFieldHeight(COLUMN, null)).toBe(473)
  })

  it('follows a drag between the square minimum and the room the composer needs', () => {
    expect(splitFieldHeight(COLUMN, 300)).toBe(300)
    expect(splitFieldHeight(COLUMN, 100)).toBe(220)
    expect(splitFieldHeight(COLUMN, 700)).toBe(COLUMN - 365)
  })

  it('keeps the default square lower while a chat is open so its history shows', () => {
    expect(splitFieldHeight(COLUMN, null, true)).toBe(COLUMN - 520)
  })

  it('lets a drag grow the square past that default up to the room the composer needs while a chat is open', () => {
    const fallback = splitFieldHeight(COLUMN, null, true)
    expect(splitFieldHeight(COLUMN, 460, true)).toBe(460)
    expect(splitFieldHeight(COLUMN, 460, true)).toBeGreaterThan(fallback)
    expect(splitFieldHeight(COLUMN, 700, true)).toBe(COLUMN - 365)
    expect(splitFieldHeight(COLUMN, 60, true)).toBe(150)
  })

  it('falls back to the minimums in a low window', () => {
    expect(splitFieldHeight(500, null)).toBe(220)
    expect(splitFieldHeight(560, null, true)).toBe(150)
    expect(splitFieldHeight(560, 400, true)).toBe(560 - 365)
    expect(splitFieldHeight(400, 400, true)).toBe(150)
  })
})
