/**
 * 마을 상태: 마지막 화면, 함께 보기의 광장 높이, 확대 값, 캐릭터 자리, 첫걸음 완료 이력, 전시 목록.
 * 기기 로컬(localStorage)에 통째로 남는다. 읽은 값이 깨졌거나 판이 다르면 기본값으로 시작한다.
 */
import { createSnapshotStore, type SnapshotStore } from '@deepseek-ai/dsh-client-store'
import { blocked, FOUNTAIN_SPOT } from './engine/map.ts'

/** 저장 형식 판. 1판의 진행과 작품은 유지하고 선착장 좌표로 옮긴다. */
export const WORLD_STATE_VERSION = 2

/** 상단 전환 줄의 세 칸. */
export type WorldView = 'work' | 'split' | 'world'

/** 마을이 아닌 두 화면. 마을에서 나오면 이 가운데 마지막 것으로 돌아간다. */
export type WorkView = Exclude<WorldView, 'world'>

/** 캐릭터가 보는 쪽: 스프라이트 줄(아래·왼쪽·오른쪽·위). */
export type HeroFacing = 0 | 1 | 2 | 3

/** 캐릭터 자리. */
export interface HeroPlace {
  readonly x: number
  readonly y: number
  readonly dir: HeroFacing
}

/** 첫걸음 네 단계. */
export type QuestId = 'hello' | 'studio' | 'greenhouse' | 'exhibit'

/** 첫걸음 순서. */
export const QUEST_IDS: readonly QuestId[] = ['hello', 'studio', 'greenhouse', 'exhibit']

/** 개인 전시 기록 하나. 전시를 내려도 파일과 대화는 그대로 둔다. */
export interface WorldExhibit {
  readonly id: string
  readonly title: string
  readonly workspaceId: string
  readonly sessionId: string
  /** 작업 폴더 안 파일 경로. */
  readonly path: string
  /** 건 시각(ms). */
  readonly createdAt: number
}

/** 저장되는 마을 상태 전체. */
export interface WorldState {
  version: typeof WORLD_STATE_VERSION
  view: WorldView
  lastWorkView: WorkView
  /** 함께 보기에서 사용자가 끌어 정한 광장 높이(px). null이면 기본 비율. */
  splitSize: number | null
  /** 글이 오간 대화가 열린 함께 보기에서 끌어 정한 광장 높이(px). null이면 그 화면의 기본 높이. 옛 저장값에는 없다. */
  chatSplitSize: number | null
  /** 확대 배율(0.7~1.85). */
  zoom: number
  hero: HeroPlace
  /** 단계마다 처음 끝낸 시각(ms). 한 번 끝낸 단계는 지우지 않는다. */
  quests: Readonly<Partial<Record<QuestId, number>>>
  /** 네 단계를 다 끝낸 뒤 사용자가 첫걸음 목록을 다시 펼쳐 두었는지. 다 끝내면 접히는 것이 기본이다. */
  guideExpanded: boolean
  exhibits: readonly WorldExhibit[]
  /** 사용자가 플러그인 화면에서 마을을 껐는지. 꺼도 나머지 칸(진행·전시·마지막 화면)은 그대로 둔다. 옛 저장값에는 없다(켜짐). */
  off: boolean
}

/** 처음 여는 사람의 상태: 함께 보기, 분수 앞. */
export const DEFAULT_WORLD_STATE: WorldState = {
  version: WORLD_STATE_VERSION,
  view: 'split',
  lastWorkView: 'split',
  splitSize: null,
  chatSplitSize: null,
  zoom: 1,
  hero: { x: FOUNTAIN_SPOT.x, y: FOUNTAIN_SPOT.y, dir: 0 },
  quests: {},
  guideExpanded: false,
  exhibits: [],
  off: false,
}

/** 확대 범위. */
export const ZOOM_MIN = 0.7
/** 확대 범위. */
export const ZOOM_MAX = 1.85

const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value)
const text = (value: unknown): value is string => typeof value === 'string'

function readExhibit(value: unknown): WorldExhibit | null {
  if (typeof value !== 'object' || value === null) return null
  const v = value as Record<string, unknown>
  if (!text(v.id) || !text(v.title) || !text(v.workspaceId) || !text(v.sessionId) || !text(v.path) || !finite(v.createdAt)) {
    return null
  }
  return { id: v.id, title: v.title, workspaceId: v.workspaceId, sessionId: v.sessionId, path: v.path, createdAt: v.createdAt }
}

/**
 * 저장소에서 읽은 값을 지금 판의 상태로 고른다. 알 수 없는 판이거나 모양이 깨졌으면 기본값을 돌려주고,
 * 칸 하나만 이상하면 그 칸만 기본값으로 채운다.
 * @param raw - localStorage에서 되살린 값.
 * @returns 쓸 수 있는 상태.
 */
export function normalizeWorldState(raw: unknown): WorldState {
  if (typeof raw !== 'object' || raw === null) return DEFAULT_WORLD_STATE
  const v = raw as Record<string, unknown>
  // 예전 지도에서 쓰던 위치와 배율만 버리고 첫걸음·작품·화면 설정은 이어받는다.
  const legacyMap = v.version === 1
  if (!legacyMap && v.version !== WORLD_STATE_VERSION) return DEFAULT_WORLD_STATE
  const d = DEFAULT_WORLD_STATE
  const view: WorldView = v.view === 'work' || v.view === 'split' || v.view === 'world' ? v.view : d.view
  const lastWorkView: WorkView = v.lastWorkView === 'work' || v.lastWorkView === 'split' ? v.lastWorkView : d.lastWorkView
  const splitSize = finite(v.splitSize) && v.splitSize > 0 ? v.splitSize : null
  const chatSplitSize = finite(v.chatSplitSize) && v.chatSplitSize > 0 ? v.chatSplitSize : null
  const zoom = !legacyMap && finite(v.zoom) ? Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, v.zoom)) : d.zoom
  const h = typeof v.hero === 'object' && v.hero !== null ? v.hero as Record<string, unknown> : {}
  const hero: HeroPlace = !legacyMap && finite(h.x) && finite(h.y) && !blocked(h.x, h.y)
    ? { x: h.x, y: h.y, dir: h.dir === 1 || h.dir === 2 || h.dir === 3 ? h.dir : 0 }
    : d.hero
  const q = typeof v.quests === 'object' && v.quests !== null ? v.quests as Record<string, unknown> : {}
  const quests: Partial<Record<QuestId, number>> = {}
  for (const id of QUEST_IDS) {
    const at = q[id]
    if (finite(at)) quests[id] = at
  }
  const exhibits = Array.isArray(v.exhibits)
    ? v.exhibits.map(readExhibit).filter((item): item is WorldExhibit => item !== null)
    : []
  const guideExpanded = v.guideExpanded === true
  const off = v.off === true
  return { version: WORLD_STATE_VERSION, view, lastWorkView, splitSize, chatSplitSize, zoom, hero, quests, guideExpanded, exhibits, off }
}

/**
 * 첫걸음 한 단계를 끝낸 것으로 남긴다. 이미 남았으면 처음 시각을 그대로 둔다(한 단계 한 번).
 * @param state - 지금 상태.
 * @param id - 끝낸 단계.
 * @param now - 지금 시각(ms).
 * @returns 바뀐 상태. 이미 끝낸 단계면 같은 객체.
 */
export function withQuest(state: WorldState, id: QuestId, now: number): WorldState {
  if (state.quests[id] !== undefined) return state
  return { ...state, quests: { ...state.quests, [id]: now } }
}

/** 전시에 걸 작품. 같은 작업 폴더의 같은 파일은 한 건이다. */
export interface ExhibitInput {
  readonly title: string
  readonly workspaceId: string
  readonly sessionId: string
  /** 작업 폴더 안 파일 경로. */
  readonly path: string
}

/**
 * 작품을 전시 목록에 건다. 같은 작업 폴더의 같은 파일이 이미 걸려 있으면 새로 늘리지 않고 그 기록의 제목·대화만 고친다.
 * 첫 전시면 첫걸음 4단계(`exhibit`)도 끝낸 것으로 남긴다.
 * @param state - 지금 상태.
 * @param input - 걸 작품.
 * @param now - 건 시각(ms).
 * @param id - 새 기록의 id(같은 파일이 이미 있으면 쓰지 않는다).
 * @returns 바뀐 상태와 걸린 기록.
 */
export function withExhibit(
  state: WorldState, input: ExhibitInput, now: number, id: string,
): { readonly state: WorldState; readonly exhibit: WorldExhibit } {
  const same = state.exhibits.find(item => item.workspaceId === input.workspaceId && item.path === input.path)
  const exhibit: WorldExhibit = same === undefined
    ? { id, title: input.title, workspaceId: input.workspaceId, sessionId: input.sessionId, path: input.path, createdAt: now }
    : { ...same, title: input.title, sessionId: input.sessionId }
  const exhibits = same === undefined
    ? [...state.exhibits, exhibit]
    : state.exhibits.map(item => item === same ? exhibit : item)
  return { state: withQuest({ ...state, exhibits }, 'exhibit', now), exhibit }
}

/**
 * 전시를 내린다. 기록만 지우고 파일·대화와 첫걸음 완료 이력은 그대로 둔다.
 * @param state - 지금 상태.
 * @param id - 내릴 기록 id.
 * @returns 바뀐 상태. 그런 기록이 없으면 같은 객체.
 */
export function withoutExhibit(state: WorldState, id: string): WorldState {
  if (!state.exhibits.some(item => item.id === id)) return state
  return { ...state, exhibits: state.exhibits.filter(item => item.id !== id) }
}

/**
 * 마을 상태 저장소를 만든다. 되살린 값을 곧바로 {@link normalizeWorldState}로 골라 다시 쓴다.
 * @param name - localStorage 키.
 * @returns 저장소.
 */
export function createWorldStore(name: string): SnapshotStore<WorldState> {
  const store = createSnapshotStore<WorldState>(DEFAULT_WORLD_STATE, { persist: { name } })
  const restored = store.getSnapshot()
  const normalized = restored === DEFAULT_WORLD_STATE ? restored : normalizeWorldState(restored)
  if (normalized !== restored) store.set(normalized)
  return store
}

/**
 * 이 기기의 저장 키. 계정을 알면 계정마다 따로 둔다.
 * @param username - MoRan 계정 id. 모르면 null.
 * @returns localStorage 키.
 */
export function worldStorageKey(username: string | null): string {
  return username === null || username === '' ? 'moran.world' : `moran.world.${username}`
}
