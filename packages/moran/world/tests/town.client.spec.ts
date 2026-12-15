/** 작업 폴더·대화 → 공방 계산, 모모의 다음 안내, 장소 이동 목록, 가짜 건물 등록. */
import { describe, expect, it } from 'vitest'
import { blocked, bothLawnsBuilt, LOTS, SHOP_SLOTS, warpSpotOf } from '../src/client/engine/map.ts'
import { createWorldRegistry, standingBuildings, type WorldBuilding } from '../src/client/service.ts'
import { DEFAULT_WORLD_STATE, withQuest, type WorldState } from '../src/client/state.ts'
import {
  computeTown, EMPTY_TOWN, folderLabel, greenhouseOf, isDefaultWorkspace, momoStep, placeList, sameTown, shopIdOf,
  workspaceIdOfShop, type TownWorkspace,
} from '../src/client/town.ts'

const folder = (id: string, createdAt: string, sessionIds: string[] = [], path = `/docs/${id}`): TownWorkspace => ({
  workspaceId: id, path, title: id, sessionIds, createdAt,
})
const base = folder('base', '2026-01-01T00:00:00Z', ['s0'], '/docs/MoRanCode/default-workspace')
const ready = <T>(items: T) => ({ items, phase: 'ready' as const })

describe('computeTown', () => {
  it('waits for both lists before building anything', () => {
    expect(computeTown({ items: [base], phase: 'pending' }, { byId: {}, phase: 'ready' })).toBe(EMPTY_TOWN)
    expect(computeTown(ready([base]), { byId: {}, phase: 'loading' })).toBe(EMPTY_TOWN)
  })

  it('makes the default folder the workshop bench and builds no shop for it', () => {
    const town = computeTown(ready([{ ...base, title: 'default-workspace' }]), { byId: { s0: { running: true, updatedAt: 5 } }, phase: 'ready' })
    expect(town).toMatchObject({ ready: true, defaultWorkspaceId: 'base', benchRunning: true, shops: [], hasStudio: false })
    expect(isDefaultWorkspace({ path: 'C:\\Users\\t\\Documents\\MoRanCode\\default-workspace\\', title: 'x' })).toBe(true)
    expect(isDefaultWorkspace({ path: '/docs/science', title: 'default-workspace' })).toBe(true)
    expect(isDefaultWorkspace({ path: '/docs/science', title: 'science' })).toBe(false)
    expect(folderLabel('default-workspace', '기본 작업 폴더')).toBe('기본 작업 폴더')
    expect(folderLabel('과학 수업', '기본 작업 폴더')).toBe('과학 수업')
  })

  it('stands the three most recently used folders, placed in the order they were added', () => {
    const items = [
      base,
      folder('a', '2026-02-01T00:00:00Z', ['sa']),
      folder('b', '2026-03-01T00:00:00Z'),
      folder('c', '2026-04-01T00:00:00Z', ['sc']),
      folder('d', '2026-05-01T00:00:00Z'),
    ]
    const sessions = {
      byId: {
        s0: { running: false, updatedAt: Date.parse('2026-12-01T00:00:00Z') },
        sa: { running: true, updatedAt: Date.parse('2026-12-10T00:00:00Z') },
        sc: { running: false, updatedAt: Date.parse('2026-04-02T00:00:00Z') },
      },
      phase: 'ready',
    }
    const town = computeTown(ready(items), sessions)
    // 최근 순: a(12-10), d(05-01), c(04-02); b(03-01)는 빠진다. 자리는 만든 순서 a, c, d.
    expect(town.shops.map(shop => [shop.workspaceId, shop.lot, shop.running])).toEqual([
      ['a', 'shop-1', true], ['c', 'shop-2', false], ['d', 'shop-3', false],
    ])
    expect(town.latestShopId).toBe(shopIdOf('a'))
    expect(town.hasStudio).toBe(true)
    expect(town.benchRunning).toBe(false)
    expect(workspaceIdOfShop(shopIdOf('a'))).toBe('a')
    expect(workspaceIdOfShop('school')).toBeNull()
  })

  it('treats a re-sent list with the same content as the same town', () => {
    const items = [base, folder('a', '2026-02-01T00:00:00Z')]
    const a = computeTown(ready(items), { byId: {}, phase: 'ready' })
    const b = computeTown(ready([...items]), { byId: {}, phase: 'ready' })
    expect(a).not.toBe(b)
    expect(sameTown(a, b)).toBe(true)
    const renamed = computeTown(ready([base, { ...items[1]!, title: '과학 수업' }]), { byId: {}, phase: 'ready' })
    expect(sameTown(a, renamed)).toBe(false)
    expect(renamed.shops[0]?.label).toBe('과학 수업')
  })
})

describe('shop sites', () => {
  it('keeps the first shop on the preview spot and the others off the paths and the greenhouse lot', () => {
    expect(LOTS['shop-1']).toMatchObject({
      x: 400, bottom: 792, width: 284, spot: { x: 404, y: 847 }, badge: { x: 400, y: 619 }, door: [400, 678, 223, 230],
      solid: { x: 400, half: 127, top: 627, bottom: 790 },
    })
    const span = (id: keyof typeof LOTS): [number, number] => [LOTS[id].x - LOTS[id].width / 2, LOTS[id].x + LOTS[id].width / 2]
    const spans = [...SHOP_SLOTS, 'east-lawn' as const].map(span).sort((a, b) => a[0] - b[0])
    for (let i = 1; i < spans.length; i++) expect(spans[i]![0]).toBeGreaterThanOrEqual(spans[i - 1]![1])
    for (const slot of SHOP_SLOTS) {
      const { spot } = LOTS[slot]
      expect(blocked(spot.x, spot.y, [...SHOP_SLOTS, 'east-lawn'])).toBe(false)
    }
    expect(bothLawnsBuilt(['shop-1'])).toBe(false)
    expect(bothLawnsBuilt(['shop-1', 'east-lawn'])).toBe(true)
    expect(bothLawnsBuilt(['shop-2', 'shop-3'])).toBe(true)
  })

  it('warps to the fountain-front middle for Momo and to the door for a shop', () => {
    expect(warpSpotOf('cat', [])).toEqual({ x: 836, y: 571 })
    expect(warpSpotOf('shop:a', [{ id: 'shop:a', lot: 'shop-2' }])).toEqual(LOTS['shop-2'].spot)
    expect(warpSpotOf('nowhere', [])).toBeNull()
  })
})

describe('a registered building (stand-in greenhouse)', () => {
  const greenhouse: WorldBuilding = {
    id: 'test-greenhouse', label: () => '시험 온실', description: () => '설명', image: 'g.webp', lot: 'east-lawn', icon: 'leaf',
    quest: 'greenhouse', enter: () => {},
  }

  it('stands, joins the place list, finishes step 3, moves Momo on, and leaves the history when it goes', () => {
    const { service, buildings } = createWorldRegistry({ speak: () => {}, say: () => {}, writeRequest: () => {} })
    const town = computeTown(ready([base, folder('a', '2026-02-01T00:00:00Z')]), { byId: {}, phase: 'ready' })
    let state: WorldState = DEFAULT_WORLD_STATE
    const record = (): void => {
      if (greenhouseOf(standingBuildings(buildings.getSnapshot())) !== null) state = withQuest(state, 'greenhouse', 42)
    }
    const off = buildings.subscribe(record)
    expect(momoStep({ hasStudio: town.hasStudio, greenhouse: false, exhibits: 0 })).toBe('greenhouse')

    const remove = service.registerBuilding(greenhouse)
    const standing = standingBuildings(buildings.getSnapshot())
    expect(standing.map(item => item.id)).toEqual(['test-greenhouse'])
    expect(placeList(town, standing).map(entry => entry.id)).toEqual(
      ['school', 'library', 'bench', 'exhibit', 'market', shopIdOf('a'), 'test-greenhouse'])
    expect(state.quests.greenhouse).toBe(42)
    expect(momoStep({ hasStudio: town.hasStudio, greenhouse: greenhouseOf(standing) !== null, exhibits: 0 })).toBe('exhibit')

    remove()
    const after = standingBuildings(buildings.getSnapshot())
    expect(after).toEqual([])
    expect(placeList(town, after).some(entry => entry.id === 'test-greenhouse')).toBe(false)
    expect(state.quests.greenhouse).toBe(42)
    off()
  })

  it('walks Momo through every step', () => {
    expect(momoStep({ hasStudio: false, greenhouse: true, exhibits: 3 })).toBe('studio')
    expect(momoStep({ hasStudio: true, greenhouse: true, exhibits: 0 })).toBe('exhibit')
    expect(momoStep({ hasStudio: true, greenhouse: true, exhibits: 1 })).toBe('done')
  })

  it('passes speech and notices through the service', () => {
    const said: string[] = []
    const { service } = createWorldRegistry({
      speak: (speaker, text, label) => { said.push(`${speaker}:${text}:${label ?? ''}`) },
      say: (text) => { said.push(text) },
      writeRequest: (text) => { said.push(`draft:${text}`) },
    })
    service.speak('cat', '안녕', '단추', () => {})
    service.say('알림')
    service.writeRequest('요청')
    expect(said).toEqual(['cat:안녕:단추', '알림', 'draft:요청'])
  })
})
