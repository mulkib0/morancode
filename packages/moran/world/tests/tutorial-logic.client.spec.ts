/** 튜토리얼의 순수 로직: 첫 프롬프트 가늠하기, 금빛 길의 모양, 모모의 상황별 안내, 마을 길 안내 한 벌. */
import { describe, expect, it } from 'vitest'
import { blocked, BUILDINGS, findPath, FOUNTAIN_SPOT, LOTS } from '../src/client/engine/map.ts'
import { ko } from '../src/client/locales.ts'
import type { WorldBuilding } from '../src/client/service.ts'
import { stepAt, STEPS } from '../src/client/tutorial/course.ts'
import { firstMissing, readAsk } from '../src/client/tutorial/judge.ts'
import { TUTORIAL_DICTS } from '../src/client/tutorial/locales/index.ts'
import { questOf, targetOf, type QuestTranslate } from '../src/client/tutorial/quest.ts'
import { corners, edgeHint, routeShape } from '../src/client/tutorial/route.ts'
import { DEFAULT_TUTORIAL_STATE, type TutorialState } from '../src/client/tutorial/state.ts'
import {
  coachHeadline, coachScene, exhibitTitleKey, hasDraft, INITIAL_LIVE, isWriting, needsOpenedApp, placeKey, townTalk,
} from '../src/client/tutorial/talk.ts'

const active: TutorialState = { ...DEFAULT_TUTORIAL_STATE, status: 'active' }
const dict: Record<string, string> = { ...ko, ...TUTORIAL_DICTS.ko }
const t: QuestTranslate = (key, params = {}) =>
  (dict[key] ?? key).replace(/\{(\w+)\}/g, (_, name: string) => String(params[name] ?? `{${name}}`))

describe('readAsk', () => {
  it('accepts many wordings for the same three parts and never needs one exact sentence', () => {
    expect(readAsk('광합성 실험에서 수초의 기포를 세는 앱을 만들어 줘.')).toEqual({ topic: true, timer: false, count: false })
    expect(readAsk('공기 방울 카운터 만들어줘. 60초 동안 재고, 탭할 때마다 하나씩 올라가게')).toEqual({ topic: true, timer: true, count: true })
    expect(readAsk('수초에서 나오는 거품 수를 기록하고 싶어. 타이머도 있으면 좋겠고 버튼을 누르면 +1')).toEqual({ topic: true, timer: true, count: true })
    expect(readAsk('Make a bubble counter with a 1 minute timer. Each click adds one.')).toEqual({ topic: true, timer: true, count: true })
    expect(readAsk('버튼 하나 넣어 줘')).toEqual({ topic: false, timer: false, count: false })
    expect(readAsk('  ')).toEqual({ topic: false, timer: false, count: false })
    expect(readAsk('기포')).toMatchObject({ topic: false })
    expect(firstMissing({ topic: true, timer: false, count: false })).toBe('timer')
    expect(firstMissing({ topic: true, timer: true, count: true })).toBeNull()
  })
})

describe('route', () => {
  it('follows the walking path, rounds its corners, and places arrows along it', () => {
    const isBlocked = (x: number, y: number): boolean => blocked(x, y, ['east-lawn'])
    const bench = BUILDINGS.find(building => building.id === 'bench')
    if (bench === undefined) throw new Error('no workshop')
    const path = findPath(FOUNTAIN_SPOT, bench.spot, isBlocked)
    const shape = routeShape(FOUNTAIN_SPOT, path)
    expect(shape.d.startsWith(`M${FOUNTAIN_SPOT.x} ${FOUNTAIN_SPOT.y}`)).toBe(true)
    expect(shape.arrows.length).toBeGreaterThan(3)
    // 길 찾기가 낸 점은 모두 걸을 수 있는 칸이다: 금빛 길은 건물·화단·호수를 지나지 않는다.
    expect(path.every(([x, y]) => !isBlocked(x, y))).toBe(true)
    // 굴린 모서리 말고는 길 찾기의 점을 그대로 잇는다: 화살표는 모두 그 점들 곁에 있다.
    const walked = [[FOUNTAIN_SPOT.x, FOUNTAIN_SPOT.y], ...path]
    const near = (x: number, y: number): boolean => walked.some(([px = 0, py = 0]) => Math.hypot(px - x, py - y) <= 8)
    expect(shape.arrows.every(arrow => near(arrow.x, arrow.y))).toBe(true)
    const [lastX, lastY] = path.at(-1) ?? [0, 0]
    expect(shape.d.endsWith(`L${lastX} ${lastY}`)).toBe(true)
  })

  it('draws nothing without a path and a straight line for a single leg', () => {
    expect(routeShape({ x: 0, y: 0 }, [])).toEqual({ d: '', arrows: [] })
    const straight = routeShape({ x: 0, y: 0 }, [[40, 0], [80, 0], [200, 0]])
    expect(straight.d).toBe('M0 0 L200 0')
    expect(straight.arrows.map(arrow => arrow.angle)).toEqual([0, 0, 0, 0])
    expect(routeShape({ x: 5, y: 5 }, [[5, 5]])).toEqual({ d: '', arrows: [] })
    expect(corners([[0, 0], [10, 0], [10, 0], [20, 0], [20, 10], [20, 30]])).toEqual([[0, 0], [20, 0], [20, 30]])
    const bent = routeShape({ x: 0, y: 0 }, [[100, 0], [100, 100], [200, 100]])
    expect(bent.d).toBe('M0 0 L92 0 Q100 0 100 8 L100 92 Q100 100 108 100 L200 100')
    expect(bent.arrows.some(arrow => arrow.angle > 20 && arrow.angle < 160)).toBe(true)
  })

  it('points to an off-screen destination from the nearer edge', () => {
    const field = { width: 800, height: 500 }
    expect(edgeHint({ x: 400, y: 200 }, field)).toBeNull()
    expect(edgeHint({ x: 1200, y: 250 }, field)).toMatchObject({ left: false, top: 250, angle: 0 })
    expect(edgeHint({ x: -90, y: 30 }, field)).toMatchObject({ left: true, top: 124 })
    expect(edgeHint({ x: 400, y: 900 }, field)?.top).toBe(285)
  })
})

describe('townTalk', () => {
  const live = INITIAL_LIVE
  it('walks through start, moving, arrival, and returning mid-writing', () => {
    expect(townTalk(DEFAULT_TUTORIAL_STATE, live)).toMatchObject({ action: 'start', later: true, text: 'tutorial.welcome.text' })
    expect(townTalk({ ...active, status: 'paused' }, live))
      .toMatchObject({ action: 'start', later: false, text: 'tutorial.notice.paused', label: 'tutorial.guide.continue' })
    expect(townTalk({ ...active, status: 'skipped' }, live)).toMatchObject({ action: 'start', later: false, text: 'tutorial.welcome.text' })
    expect(townTalk(active, live)).toMatchObject({ action: 'go', text: 'tutorial.chapter.first.start', where: { key: 'place.bench', arrived: false } })
    expect(townTalk(active, { ...live, moving: true })).toMatchObject({ action: 'moving', text: 'tutorial.chapter.first.moving' })
    expect(townTalk(active, { ...live, atDoor: true })).toMatchObject({
      action: 'enter', text: 'tutorial.talk.arrive.first', label: 'tutorial.cta.firstPrompt', where: { arrived: true },
    })
    const drafted = { ...active, drafts: { ask: '기포를 세는 앱' } }
    expect(townTalk(drafted, { ...live, atDoor: true })).toMatchObject({ text: 'tutorial.talk.arrive.draft', label: 'tutorial.cta.resumeWriting' })
    // 문 앞이 아니어도 쓰던 문장이 있으면 이어 쓰기를 권한다. 걷는 중에는 걷는 안내가 먼저다.
    expect(townTalk(drafted, live)).toMatchObject({ action: 'enter', text: 'tutorial.talk.arrive.draft', where: { key: 'place.bench' } })
    expect(townTalk(drafted, { ...live, moving: true }).action).toBe('moving')
  })

  it('covers later steps, a running request, and the end of a chapter', () => {
    const live = INITIAL_LIVE
    expect(townTalk({ ...active, step: 3 }, { ...live, atDoor: true })).toMatchObject({ text: 'tutorial.talk.arrive.write', label: 'tutorial.cta.prompt' })
    expect(townTalk({ ...active, step: 2 }, { ...live, atDoor: true })).toMatchObject({ text: 'tutorial.step.count.tip', label: 'tutorial.cta.resume' })
    expect(townTalk({ ...active, step: 2 }, live)).toMatchObject({ action: 'go', text: 'tutorial.talk.resume' })
    expect(townTalk({ ...active, step: 5 }, live)).toMatchObject({ text: 'tutorial.chapter.graph.start', where: { key: 'greenhouse.name' } })
    expect(townTalk({ ...active, step: 5, arrived: { graph: true } }, live).text).toBe('tutorial.talk.resume')
    expect(townTalk(active, { ...live, running: true })).toMatchObject({ action: 'enter', text: 'tutorial.talk.running', where: { key: 'place.bench' } })
    const pending = { ...active, pending: { step: 'ask' as const, sessionId: 's', text: 'x', since: 1 } }
    expect(townTalk(pending, { ...live, atDoor: true })).toMatchObject({ text: 'tutorial.talk.running', where: { arrived: true } })
    expect(townTalk({ ...active, step: 4, chapterEnd: true }, live)).toMatchObject({ action: 'result', text: 'tutorial.talk.end' })
  })
})

describe('coach', () => {
  it('chooses a scene for every kind of step and situation', () => {
    const live = INITIAL_LIVE
    expect(coachScene(active, live)).toEqual({ kind: 'ask', phase: 0 })
    expect(coachScene({ ...active, askPhase: 2 }, live)).toEqual({ kind: 'ask', phase: 2 })
    expect(coachScene(active, { ...live, running: true })).toEqual({ kind: 'running' })
    expect(coachScene({ ...active, pending: { step: 'ask', sessionId: 's', text: 'x', since: 1 } }, live)).toEqual({ kind: 'running' })
    expect(coachScene({ ...active, trouble: 'failed' }, live)).toEqual({ kind: 'trouble', trouble: 'failed' })
    expect(coachScene({ ...active, step: 3 }, live)).toEqual({ kind: 'write' })
    expect(STEPS.slice(1, 5).map(step => coachScene({ ...active, step: step.index }, live).kind)).toEqual(['open', 'try', 'write', 'exhibit'])
    expect(coachScene({ ...active, step: 9 }, { ...live, running: true })).toEqual({ kind: 'confirm' })
    expect(coachScene({ ...active, step: 4, chapterEnd: true }, live)).toEqual({ kind: 'end' })
  })

  it('names the headline keys and small helpers', () => {
    const live = INITIAL_LIVE
    const head = (state: TutorialState, now = live) => coachHeadline(coachScene(state, now), stepAt(state.step))
    expect(head({ ...active, askPhase: 1 })).toEqual(['tutorial.ask.1.title', 'tutorial.ask.1.tip'])
    expect(head(active, { ...live, running: true })).toEqual(['tutorial.run.title', 'tutorial.run.tip'])
    expect(head({ ...active, trouble: 'nofile' })).toEqual(['tutorial.trouble.nofile.title', 'tutorial.trouble.nofile.tip'])
    expect(head({ ...active, step: 4, chapterEnd: true })).toEqual(['tutorial.where.end', 'tutorial.talk.end'])
    expect(head({ ...active, step: 2 })).toEqual(['tutorial.step.count.title', 'tutorial.step.count.tip'])
    expect(isWriting(active)).toBe(true)
    expect(isWriting({ ...active, step: 1 })).toBe(false)
    expect(isWriting({ ...active, chapterEnd: true })).toBe(false)
    expect(hasDraft({ ...active, drafts: { ask: '  ' } }, 'ask')).toBe(false)
    expect(needsOpenedApp(stepAt(2))).toBe(true)
    expect(needsOpenedApp(stepAt(4))).toBe(true)
    expect(needsOpenedApp(stepAt(0))).toBe(false)
    expect(placeKey('greenhouse')).toBe('greenhouse.name')
    expect(placeKey('market')).toBe('place.market')
    expect(exhibitTitleKey('own')).toBe('tutorial.exhibit.title.own')
    expect(exhibitTitleKey('first')).toBe('tutorial.exhibit.title.first')
  })

  it('has every dictionary key the steps use, in every language', () => {
    const keys = Object.keys(TUTORIAL_DICTS.ko)
    for (const [locale, entries] of Object.entries(TUTORIAL_DICTS)) expect([locale, Object.keys(entries)]).toEqual([locale, keys])
    for (const step of STEPS) {
      for (const part of ['short', 'title', 'tip', 'check', 'hint']) expect(dict[`tutorial.step.${step.key}.${part}`]).toBeTruthy()
      if (step.kind === 'write') for (const part of ['sample', 'placeholder']) expect(dict[`tutorial.step.${step.key}.${part}`]).toBeTruthy()
      if (step.kind === 'try' || step.kind === 'confirm') for (const part of ['confirm', 'ask']) expect(dict[`tutorial.step.${step.key}.${part}`]).toBeTruthy()
      for (const chip of step.chips ?? []) expect(dict[`tutorial.chip.${chip}.text`]).toBeTruthy()
    }
  })
})

describe('quest', () => {
  const greenhouse: WorldBuilding = {
    id: 'greenhouse', label: () => '식물 온실', image: '', lot: 'east-lawn', icon: 'leaf', quest: 'greenhouse', enter: () => {},
  }
  it('targets the chapter building, and the greenhouse lot whether or not the plugin is on', () => {
    expect(targetOf(stepAt(0), [])).toMatchObject({ id: 'bench', spot: { x: 904, y: 242 } })
    expect(targetOf(stepAt(5), [])).toEqual({
      id: 'closed-greenhouse', spot: LOTS['east-lawn'].spot, badge: LOTS['east-lawn'].badge, door: LOTS['east-lawn'].door,
    })
    expect(targetOf(stepAt(5), [greenhouse]).id).toBe('greenhouse')
    expect(targetOf(stepAt(27), []).id).toBe('school')
  })

  it('builds the village guide for each status', () => {
    const live = INITIAL_LIVE
    expect(questOf(t, { ...active, status: 'skipped' }, live, [])).toBeNull()
    expect(questOf(t, { ...active, status: 'paused' }, live, []))
      .toMatchObject({ target: null, info: null, talk: { action: 'start', label: dict['tutorial.guide.continue'] } })
    expect(questOf(t, { ...active, status: 'finished' }, live, [])).toBeNull()
    const fresh = questOf(t, DEFAULT_TUTORIAL_STATE, live, [])
    expect(fresh).toMatchObject({ target: null, info: null, talk: { action: 'start', later: true, label: '튜토리얼 시작' } })
    const first = questOf(t, active, live, [])
    expect(first).toMatchObject({
      place: '작업 공방', arrived: false, target: { id: 'bench' },
      info: { icon: 'quill', chapter: '1장 · 첫 앱 만들기', step: '1/5걸음 · 부탁하기', goal: '목적지 · 작업 공방' },
      talk: { where: '작업 공방', label: '작업 공방 가기', action: 'go', folded: false },
    })
    expect(first?.talk.text).toBe(dict['tutorial.chapter.first.start'])
    const there = questOf(t, { ...active, talkFolded: true }, { ...live, atDoor: true }, [])
    expect(there).toMatchObject({ arrived: true, talk: { where: '작업 공방 도착', arrived: true, folded: true } })
    expect(questOf(t, active, { ...live, atDoor: true, moving: true }, [])?.arrived).toBe(false)
    const later = questOf(t, { ...active, step: 3 }, { ...live, atDoor: true }, [])
    expect(later?.talk.text).toContain(dict['tutorial.step.edit.title'])
    expect(questOf(t, { ...active, step: 4, chapterEnd: true }, live, [])?.info?.step).toBe(dict['tutorial.info.review'])
    expect(questOf(t, { ...active, step: 5 }, live, [greenhouse])).toMatchObject({ place: '식물 온실', target: { id: 'greenhouse' } })
  })
})
