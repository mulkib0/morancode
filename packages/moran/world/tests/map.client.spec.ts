/** 노을 호수 마을(5구역·3레이어) 지도: 막힌 곳, 대각선 속도·코너 미끄러짐, 0 고립 격자, BFS·직선화 길 찾기. */
import { describe, expect, it } from 'vitest'
import {
  blocked, BUILDINGS, EXPLORE_SITES, findPath, FOUNTAIN_SPOT, getLayerGrid, GRID_STRIDE, layerOf, LOTS, MAIN_STOP,
  manualStep, PIERS, RESIDENTS, SHOP_SLOTS, smoothPath, SPAN, spotOfPlace, stepToward, type SceneLayer,
} from '../src/client/engine/map.ts'

describe('blocked', () => {
  it('lets the hero stand at the fountain front and blocks the basin, the map edge, and the residents', () => {
    expect(blocked(FOUNTAIN_SPOT.x, FOUNTAIN_SPOT.y)).toBe(false)
    expect(blocked(SPAN + 890, 356)).toBe(true)
    expect(blocked(10, 100)).toBe(true)
    expect(blocked(800, 900)).toBe(true)
    const cat = RESIDENTS.find(resident => resident.id === 'cat')!
    expect(blocked(cat.stand.x, cat.stand.y)).toBe(true)
  })

  it('blocks a workshop lot only while a shop stands on it, and leaves the cottage spot walkable', () => {
    expect(blocked(SPAN + 1325, 340)).toBe(false)
    expect(blocked(SPAN + 1325, 340, ['shop-2'])).toBe(true)
    expect(blocked(LOTS['east-lawn'].spot.x, LOTS['east-lawn'].spot.y, ['east-lawn'])).toBe(false)
  })
})

describe('stepToward & manualStep', () => {
  const open = (): boolean => false

  it('moves diagonally no faster than straight', () => {
    const straight = stepToward({ x: 800, y: 600 }, 1, 0, 10, open)
    const diagonal = stepToward({ x: 800, y: 600 }, 1, 1, 10, open)
    expect(Math.hypot(straight.x - 800, straight.y - 600)).toBeCloseTo(10)
    expect(Math.hypot(diagonal.x - 800, diagonal.y - 600)).toBeCloseTo(10)
  })

  it('slides along a wall on the free axis and rounds narrow corners with manualStep', () => {
    const wallAtRight = (x: number): boolean => x > 805
    expect(stepToward({ x: 800, y: 600 }, 1, 1, 10, wallAtRight)).toEqual({ x: 800, y: 600 + 10 / Math.SQRT2 })
    const gridFree = (x: number, y: number): boolean => blocked(x, y, [], 'north')
    const moved = manualStep({ x: 868, y: 792 }, 0, -1, 10, gridFree)
    expect(gridFree(moved.x, moved.y)).toBe(false)
    expect(moved.y).toBeLessThan(792)
  })
})

describe('findPath & layer connectivity', () => {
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

  it('keeps every shore destination connected, including with all three workshops', () => {
    const shoreSites = EXPLORE_SITES.filter(site => layerOf(site.area) === 'shore')
    for (const lots of [['east-lawn'], [...SHOP_SLOTS, 'east-lawn']] as const) {
      const solid = (x: number, y: number): boolean => blocked(x, y, lots)
      for (const { id, spot } of [...BUILDINGS, ...RESIDENTS, ...shoreSites]) {
        expect(solid(spot.x, spot.y), id).toBe(false)
        if (spot.x === FOUNTAIN_SPOT.x && spot.y === FOUNTAIN_SPOT.y) continue
        const path = findPath(FOUNTAIN_SPOT, spot, solid, 'shore')
        expect(path.length, id).toBeGreaterThan(0)
        const [x, y] = path.at(-1)!
        expect(Math.hypot(x - spot.x, y - spot.y), id).toBeLessThan(9)
      }
    }
    expect(blocked(SPAN + 890, 550)).toBe(false)
    expect(blocked(SPAN + 890, 356)).toBe(true)
    expect(blocked(SPAN + 100, 620)).toBe(true)
  })

  it('has zero orphan walkable pockets and connects every explore site across all three layers', () => {
    const spawns: Readonly<Record<SceneLayer, { readonly x: number; readonly y: number }>> = {
      shore: FOUNTAIN_SPOT,
      north: spotOfPlace(MAIN_STOP.north, [])!,
      island: spotOfPlace(MAIN_STOP.island, [])!,
    }
    for (const layer of ['shore', 'north', 'island'] as const) {
      const grid = getLayerGrid(layer)
      const spawn = spawns[layer]
      expect(blocked(spawn.x, spawn.y, [], layer), layer).toBe(false)
      const totalFree = grid.walk.reduce((sum, cell) => sum + cell, 0)
      const startIdx = grid.nearest(spawn.x, spawn.y)
      const seen = new Uint8Array(grid.walk.length)
      seen[startIdx] = 1
      const queue = [startIdx]
      for (let i = 0; i < queue.length; i += 1) {
        const at = queue[i]!
        const col = at % grid.cols
        const row = (at - col) / grid.cols
        for (const [dc, dr] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]] as const) {
          const nc = col + dc
          const nr = row + dr
          if (nc < 0 || nc >= grid.cols || nr < 0 || nr >= grid.rows) continue
          const nextIdx = nr * grid.cols + nc
          if (seen[nextIdx] === 1 || grid.walk[nextIdx] !== 1) continue
          if (dc !== 0 && dr !== 0 && (grid.walk[row * grid.cols + nc] !== 1 || grid.walk[nr * grid.cols + col] !== 1)) continue
          seen[nextIdx] = 1
          queue.push(nextIdx)
        }
      }
      expect(queue.length, `${layer} orphan cells found (${totalFree - queue.length})`).toBe(totalFree)
      for (const site of EXPLORE_SITES.filter(entry => layerOf(entry.area) === layer)) {
        expect(blocked(site.spot.x, site.spot.y, [], layer), site.id).toBe(false)
        if (Math.hypot(site.spot.x - spawn.x, site.spot.y - spawn.y) < GRID_STRIDE) continue
        const path = findPath(spawn, site.spot, (x, y) => blocked(x, y, [], layer), layer)
        expect(path.length, site.id).toBeGreaterThan(0)
        const [ex, ey] = path.at(-1)!
        expect(Math.hypot(ex - site.spot.x, ey - site.spot.y), site.id).toBeLessThan(9)
      }
      if (layer === 'island') {
        expect(blocked(PIERS.island.spot.x, PIERS.island.spot.y + 42, [], 'island')).toBe(false)
      }
    }
  })

  it('walks around the fountain to the far side without entering a blocked cell and simplifies with smoothPath', () => {
    const isBlocked = (x: number, y: number): boolean => blocked(x, y)
    const target = { x: SPAN + 892, y: 270 }
    const path = findPath(FOUNTAIN_SPOT, target, isBlocked)
    expect(path.length).toBeGreaterThan(10)
    for (const [x, y] of path) expect(isBlocked(x, y)).toBe(false)
    const [x, y] = path.at(-1)!
    expect(Math.hypot(x - target.x, y - target.y)).toBeLessThan(12)
    const simplified = smoothPath(FOUNTAIN_SPOT, path, isBlocked)
    expect(simplified.length).toBeLessThan(path.length)
    expect(simplified.at(-1)).toEqual(path.at(-1))
  })

  it('stops at the reachable cell nearest a blocked target', () => {
    const isBlocked = (x: number, y: number): boolean => blocked(x, y)
    const path = findPath(FOUNTAIN_SPOT, { x: SPAN + 890, y: 356 }, isBlocked)
    const [x, y] = path.at(-1)!
    expect(isBlocked(x, y)).toBe(false)
    expect(Math.hypot(x - (SPAN + 890), y - 356)).toBeLessThan(130)
  })

  it('returns no steps when already there', () => {
    expect(findPath({ x: SPAN + 892, y: 552 }, { x: SPAN + 892, y: 552 }, () => false)).toEqual([])
  })
})
