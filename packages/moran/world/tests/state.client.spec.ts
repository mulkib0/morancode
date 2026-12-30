// @vitest-environment jsdom
/** 마을 상태 저장: 판 확인, 깨진 값 버리기, 계정별 키, 등록 건물의 빈터 하나 규칙. */
import { afterEach, describe, expect, it } from 'vitest'
import { createWorldRegistry, standingBuildings, type WorldBuilding } from '../src/client/service.ts'
import {
  createWorldStore, DEFAULT_WORLD_STATE, normalizeWorldState, withExhibit, withoutExhibit, withQuest,
  withVisitedArea, WORLD_STATE_VERSION, worldStorageKey,
} from '../src/client/state.ts'
import { SPAN } from '../src/client/engine/map.ts'

afterEach(() => { localStorage.clear() })

describe('normalizeWorldState', () => {
  it('starts from the default for missing, foreign, or older values', () => {
    expect(normalizeWorldState(undefined)).toBe(DEFAULT_WORLD_STATE)
    expect(normalizeWorldState('broken')).toBe(DEFAULT_WORLD_STATE)
    expect(normalizeWorldState({ ...DEFAULT_WORLD_STATE, version: 0 })).toBe(DEFAULT_WORLD_STATE)
  })

  it('moves previous v1/v2 saves to the 5-zone v3 map without losing work, quests or visibility', () => {
    const exhibit = { id: 'a', title: 'T', workspaceId: 'w', sessionId: 's', path: 'p.html', createdAt: 5 }
    for (const oldVersion of [1, 2] as const) {
      const old = {
        ...DEFAULT_WORLD_STATE, version: oldVersion, hero: { x: 836, y: 590, dir: 1 }, zoom: 1.48,
        off: true, quests: { hello: 1 }, exhibits: [exhibit], chatSplitSize: 360,
      }
      expect(normalizeWorldState(old)).toEqual({
        ...old, version: WORLD_STATE_VERSION, hero: DEFAULT_WORLD_STATE.hero, visited: ['center'], zoom: 1,
      })
    }
    expect(normalizeWorldState({ ...DEFAULT_WORLD_STATE, hero: { x: 600, y: 612, dir: 1, area: 'center' } }).hero)
      .toEqual(DEFAULT_WORLD_STATE.hero)
  })

  it('keeps valid fields and replaces only the broken ones', () => {
    const hero = { x: SPAN + 892, y: 552, dir: 2 as const, area: 'center' as const }
    const state = normalizeWorldState({
      version: WORLD_STATE_VERSION,
      view: 'world',
      lastWorkView: 'world',
      splitSize: -4,
      chatSplitSize: 480,
      zoom: 9,
      hero,
      visited: ['west', 'unknown'],
      quests: { hello: 1, studio: 'soon', extra: 3 },
      exhibits: [{ id: 'a', title: 'T', workspaceId: 'w', sessionId: 's', path: 'p.html', createdAt: 5 }, { id: 'b' }],
    })
    expect(state).toEqual({
      version: WORLD_STATE_VERSION,
      view: 'world',
      lastWorkView: 'split',
      splitSize: null,
      chatSplitSize: 480,
      zoom: 1.85,
      hero,
      visited: ['center', 'west'],
      quests: { hello: 1 },
      guideExpanded: false,
      exhibits: [{ id: 'a', title: 'T', workspaceId: 'w', sessionId: 's', path: 'p.html', createdAt: 5 }],
      off: false,
      tutorialOff: false,
    })
  })
})

describe('createWorldStore', () => {
  it('persists the whole state under its key and restores it including north/island areas', () => {
    const key = worldStorageKey('teacher')
    expect(key).toBe('moran.world.teacher')
    const first = createWorldStore(key)
    const northHero = { x: 868, y: 792, dir: 3 as const, area: 'north' as const }
    first.update((draft) => {
      draft.view = 'work'
      draft.lastWorkView = 'work'
      draft.hero = northHero
      draft.visited = ['center', 'north']
    })
    const second = createWorldStore(key)
    expect(second.getSnapshot()).toMatchObject({ view: 'work', lastWorkView: 'work', hero: northHero, visited: ['center', 'north'] })
    const added = withVisitedArea(second.getSnapshot(), 'island')
    expect(added.visited).toEqual(['center', 'north', 'island'])
    expect(withVisitedArea(added, 'island')).toBe(added)
  })

  it('starts from the default when the stored value is not JSON or another version', () => {
    localStorage.setItem('moran.world', '{not json')
    expect(createWorldStore('moran.world').getSnapshot()).toEqual(DEFAULT_WORLD_STATE)
    localStorage.setItem('moran.world', JSON.stringify({ version: 99, view: 'world' }))
    expect(createWorldStore('moran.world').getSnapshot()).toEqual(DEFAULT_WORLD_STATE)
  })

  it('persists tutorial visibility separately from village visibility and isolates accounts', () => {
    const key = worldStorageKey('teacher')
    const store = createWorldStore(key)
    store.update((draft) => { draft.tutorialOff = true; draft.off = true })
    const restored = createWorldStore(key)
    restored.update((draft) => { draft.off = false })
    expect(createWorldStore(key).getSnapshot()).toMatchObject({ tutorialOff: true, off: false })
    expect(createWorldStore(worldStorageKey('other')).getSnapshot().tutorialOff).toBe(false)
    expect(normalizeWorldState({ ...DEFAULT_WORLD_STATE, tutorialOff: 'yes' }).tutorialOff).toBe(false)
  })

  it('keys a run without an account apart from account runs', () => {
    expect(worldStorageKey(null)).toBe('moran.world')
    expect(worldStorageKey('')).toBe('moran.world')
  })
})

describe('world registry', () => {
  const building = (id: string): WorldBuilding => ({
    id, label: () => id, image: 'x.webp', lot: 'east-lawn', icon: 'leaf', enter: () => {},
  })

  it('stands the first building of a lot and drops it with its disposer', () => {
    const { service, buildings } = createWorldRegistry({ speak: () => {}, say: () => {}, writeRequest: () => {} })
    const offGreen = service.registerBuilding(building('greenhouse'))
    service.registerBuilding(building('pond'))
    expect(standingBuildings(buildings.getSnapshot()).map(item => item.id)).toEqual(['greenhouse'])
    offGreen()
    offGreen()
    expect(standingBuildings(buildings.getSnapshot()).map(item => item.id)).toEqual(['pond'])
  })
})

describe('first-step history', () => {
  it('records a step once and keeps the first time', () => {
    const once = withQuest(DEFAULT_WORLD_STATE, 'hello', 10)
    expect(once.quests).toEqual({ hello: 10 })
    expect(withQuest(once, 'hello', 20)).toBe(once)
  })

  it('keeps the guide expansion choice through a reload', () => {
    expect(normalizeWorldState({ ...DEFAULT_WORLD_STATE, guideExpanded: true }).guideExpanded).toBe(true)
    expect(normalizeWorldState({ ...DEFAULT_WORLD_STATE, guideExpanded: 'yes' }).guideExpanded).toBe(false)
  })

  it('keeps the village switched off through a reload, and reads older values as on', () => {
    const offState = normalizeWorldState({ ...DEFAULT_WORLD_STATE, off: true, quests: { hello: 1 }, view: 'world' })
    expect(offState).toMatchObject({ off: true, quests: { hello: 1 }, view: 'world' })
    const { off: _, ...older } = DEFAULT_WORLD_STATE
    expect(normalizeWorldState(older).off).toBe(false)
    expect(normalizeWorldState({ ...DEFAULT_WORLD_STATE, off: 'yes' }).off).toBe(false)
  })

  it('reads a value saved before the open-chat square height existed', () => {
    const { chatSplitSize: _, ...older } = { ...DEFAULT_WORLD_STATE, splitSize: 400 }
    expect(normalizeWorldState(older)).toMatchObject({ splitSize: 400, chatSplitSize: null })
  })
})

describe('exhibits', () => {
  const work = { title: '빛의 세기와 광합성', workspaceId: 'w1', sessionId: 's1', path: 'sheets/light.html' }

  it('hangs a work, records step 4, and counts the same file once', () => {
    const first = withExhibit(DEFAULT_WORLD_STATE, work, 100, 'e1')
    expect(first.exhibit).toEqual({ id: 'e1', ...work, createdAt: 100 })
    expect(first.state.exhibits).toHaveLength(1)
    expect(first.state.quests.exhibit).toBe(100)
    const again = withExhibit(first.state, { ...work, title: '고친 제목', sessionId: 's2' }, 200, 'e2')
    expect(again.state.exhibits).toEqual([{ id: 'e1', ...work, title: '고친 제목', sessionId: 's2', createdAt: 100 }])
    expect(again.state.quests.exhibit).toBe(100)
    const other = withExhibit(again.state, { ...work, workspaceId: 'w2' }, 300, 'e3')
    expect(other.state.exhibits.map(item => item.id)).toEqual(['e1', 'e3'])
  })

  it('takes a work down without touching the history', () => {
    const { state } = withExhibit(DEFAULT_WORLD_STATE, work, 100, 'e1')
    const down = withoutExhibit(state, 'e1')
    expect(down.exhibits).toEqual([])
    expect(down.quests.exhibit).toBe(100)
    expect(withoutExhibit(down, 'missing')).toBe(down)
  })
})
