/** 광장 지도: 막힌 곳, 걸음(대각선 속도), BFS 길 찾기. */
import { describe, expect, it } from 'vitest'
import { blocked, BUILDINGS, LAKE_SPOTS, findPath, FOUNTAIN_SPOT, LOTS, RESIDENTS, SHOP_SLOTS, stepToward } from '../src/client/engine/map.ts'

describe('blocked', () => {
  it('lets the hero stand at the fountain front and blocks the basin, the map edge, and the residents', () => {
    expect(blocked(FOUNTAIN_SPOT.x, FOUNTAIN_SPOT.y)).toBe(false)
    expect(blocked(720, 294)).toBe(true)
    expect(blocked(50, 500)).toBe(true)
    expect(blocked(800, 900)).toBe(true)
    const cat = RESIDENTS.find(resident => resident.id === 'cat')!
    expect(blocked(cat.stand.x, cat.stand.y)).toBe(true)
  })

  it('blocks a lot only while a building stands on it', () => {
    const { solid } = LOTS['east-lawn']
    const middle = (solid.top + solid.bottom) / 2
    expect(blocked(solid.x, middle)).toBe(false)
    expect(blocked(solid.x, middle, ['east-lawn'])).toBe(true)
  })
})

describe('stepToward', () => {
  const open = (): boolean => false

  it('moves diagonally no faster than straight', () => {
    const straight = stepToward({ x: 800, y: 600 }, 1, 0, 10, open)
    const diagonal = stepToward({ x: 800, y: 600 }, 1, 1, 10, open)
    expect(Math.hypot(straight.x - 800, straight.y - 600)).toBeCloseTo(10)
    expect(Math.hypot(diagonal.x - 800, diagonal.y - 600)).toBeCloseTo(10)
  })

  it('slides along a wall on the free axis', () => {
    const wallAtRight = (x: number): boolean => x > 805
    expect(stepToward({ x: 800, y: 600 }, 1, 1, 10, wallAtRight)).toEqual({ x: 800, y: 600 + 10 / Math.SQRT2 })
  })
})

describe('findPath', () => {
  it('reaches each workshop and the greenhouse from the fountain when all lots are occupied', () => {
    const lots = [...SHOP_SLOTS, 'east-lawn'] as const
    const isBlocked = (x: number, y: number): boolean => blocked(x, y, lots)
    for (const lot of lots) {
      const { spot } = LOTS[lot]
      const path = findPath(FOUNTAIN_SPOT, spot, isBlocked)
      expect(path.some(([x, y]) => isBlocked(x, y))).toBe(false)
      const [x, y] = path.at(-1)!
      expect(Math.hypot(x - spot.x, y - spot.y)).toBeLessThan(12)
    }
  })

  it('keeps every pier destination connected, including with all three workshops', () => {
    for (const lots of [['east-lawn'], [...SHOP_SLOTS, 'east-lawn']] as const) {
      const solid = (x: number, y: number): boolean => blocked(x, y, lots)
      for (const { id, spot } of [...BUILDINGS, ...RESIDENTS, ...LAKE_SPOTS]) {
        expect(solid(spot.x, spot.y), id).toBe(false)
        if (spot === FOUNTAIN_SPOT) continue
        const path = findPath(FOUNTAIN_SPOT, spot, solid)
        const [x, y] = path.at(-1)!
        expect(Math.hypot(x - spot.x, y - spot.y), id).toBeLessThan(9)
      }
    }
    expect(blocked(720, 550)).toBe(false)
    expect(blocked(640, 550)).toBe(true)
    expect(blocked(795, 550)).toBe(true)
  })

  it('walks around the fountain to the far side without entering a blocked cell', () => {
    const isBlocked = (x: number, y: number): boolean => blocked(x, y)
    const path = findPath(FOUNTAIN_SPOT, { x: 720, y: 220 }, isBlocked)
    expect(path.length).toBeGreaterThan(10)
    for (const [x, y] of path) expect(isBlocked(x, y)).toBe(false)
    const [x, y] = path.at(-1)!
    expect(Math.hypot(x - 720, y - 220)).toBeLessThan(12)
  })

  it('stops at the reachable cell nearest a blocked target', () => {
    const isBlocked = (x: number, y: number): boolean => blocked(x, y)
    const path = findPath(FOUNTAIN_SPOT, { x: 720, y: 294 }, isBlocked)
    const [x, y] = path.at(-1)!
    expect(isBlocked(x, y)).toBe(false)
    expect(Math.hypot(x - 720, y - 294)).toBeLessThan(130)
  })

  it('returns no steps when already there', () => {
    expect(findPath({ x: 840, y: 588 }, { x: 840, y: 588 }, () => false)).toEqual([])
  })
})
