/** 튜토리얼의 순수 로직: 첫 프롬프트 가늠하기, 금빛 길의 모양, 모모의 상황별 안내, 마을 길 안내 한 벌. */
import { describe, expect, it } from 'vitest'
import { blocked, BUILDINGS, findPath, FOUNTAIN_SPOT, LOTS } from '../src/client/engine/map.ts'
import { ko } from '../src/client/locales.ts'
import type { WorldBuilding } from '../src/client/service.ts'
import { stepAt, STEPS } from '../src/client/tutorial/course.ts'
import { promptFor } from '../src/client/tutorial/judge.ts'
import { TUTORIAL_DICTS } from '../src/client/tutorial/locales/index.ts'
import { questOf, targetOf, type QuestTranslate } from '../src/client/tutorial/quest.ts'
import { corners, edgeHint, routeShape } from '../src/client/tutorial/route.ts'
import { DEFAULT_TUTORIAL_STATE, type TutorialState } from '../src/client/tutorial/state.ts'
import {
  exhibitTitleKey, hasDraft, INITIAL_LIVE, isWriting, placeKey, townTalk,
} from '../src/client/tutorial/talk.ts'

const active: TutorialState = { ...DEFAULT_TUTORIAL_STATE, status: 'active' }
const dict: Record<string, string> = { ...ko, ...TUTORIAL_DICTS.ko }
const t: QuestTranslate = (key, params = {}) =>
  (dict[key] ?? key).replace(/\{(\w+)\}/g, (_, name: string) => String(params[name] ?? `{${name}}`))

describe('promptFor', () => {
  it('keeps hand-written clauses and appends only missing requirements', () => {
    const step = stepAt(2)
    const text = '이미지와 명칭은 꼭 유지해 줘.'
    const prompt = promptFor(step, text, t)
    expect(prompt.missing).toEqual(['place'])
    expect(prompt.append('photo')).toBe(text)
    const completed = prompt.append('example')
    expect(completed).toBe(text + ' 관찰 장소를 고르는 칸을 더해 줘.')
    expect(promptFor(step, completed, t).append('example')).toBe(completed)
    expect(promptFor(step, text, t).added('example')).toBe(false)
    expect(promptFor(stepAt(6), '곤충 필터가 작동하지 않아요', t).ready).toBe(false)
    expect(promptFor(stepAt(10), '분류를 남기고 관찰 특징을 한 줄 넣어줘', t).ready).toBe(true)
    expect(promptFor(stepAt(23), '학교 약도에 계절과 위치를 더해 줘', t).ready).toBe(true)
  })
  it('can complete and edit every supplied prompt in every language', () => {
    for (const dictionary of Object.values(TUTORIAL_DICTS)) {
      const strings: Record<string, string> = dictionary
      const localized: QuestTranslate = key => strings[key] ?? key
      for (const step of STEPS.filter(s => s.kind === 'write')) {
        const sample = promptFor(step, '', localized).append('example')
        const prompt = promptFor(step, sample, localized)
        expect(prompt.ready, sample).toBe(true)
        expect(prompt.added('example')).toBe(true)
        expect(prompt.append('example')).toBe(sample)
        expect(promptFor(step, '', localized).added('example')).toBe(false)
      }
    }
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
    const drafted = { ...active, drafts: { ask: '사진과 이름으로 도감 만들기' } }
    expect(townTalk(drafted, { ...live, atDoor: true })).toMatchObject({ text: 'tutorial.talk.arrive.draft', label: 'tutorial.cta.resumeWriting' })
    // 문 앞이 아니어도 쓰던 문장이 있으면 이어 쓰기를 권한다. 걷는 중에는 걷는 안내가 먼저다.
    expect(townTalk(drafted, live)).toMatchObject({ action: 'enter', text: 'tutorial.talk.arrive.draft', where: { key: 'place.bench' } })
    expect(townTalk(drafted, { ...live, moving: true }).action).toBe('moving')
  })

  it('covers later steps, a running request, and the end of a chapter', () => {
    const live = INITIAL_LIVE
    expect(townTalk({ ...active, step: 2 }, { ...live, atDoor: true })).toMatchObject({ text: 'tutorial.talk.arrive.write', label: 'tutorial.cta.prompt' })
    expect(townTalk({ ...active, step: 1 }, { ...live, atDoor: true })).toMatchObject({ text: 'tutorial.step.open.tip', label: 'tutorial.cta.resume' })
    expect(townTalk({ ...active, step: 2 }, live)).toMatchObject({ action: 'go', text: 'tutorial.talk.resume' })
    expect(townTalk({ ...active, step: 4 }, live)).toMatchObject({ text: 'tutorial.chapter.catalog.start', where: { key: 'greenhouse.name' } })
    expect(townTalk({ ...active, step: 4, arrived: { catalog: true } }, live).text).toBe('tutorial.talk.resume')
    expect(townTalk(active, { ...live, running: true })).toMatchObject({ action: 'enter', text: 'tutorial.talk.running', where: { key: 'place.bench' } })
    const pending = { ...active, pending: { step: 'ask' as const, sessionId: 's', text: 'x', since: 1 } }
    expect(townTalk(pending, { ...live, atDoor: true })).toMatchObject({ text: 'tutorial.talk.running', where: { arrived: true } })
    expect(townTalk({ ...active, step: 4, chapterEnd: true }, live)).toMatchObject({ action: 'result', text: 'tutorial.talk.end' })
  })
})

describe('course helpers', () => {
  it('names each site and distinguishes a draft from a completed action', () => {
    expect(isWriting(active)).toBe(true)
    expect(isWriting({ ...active, step: 1 })).toBe(false)
    expect(isWriting({ ...active, chapterEnd: true })).toBe(false)
    expect(hasDraft({ ...active, drafts: { ask: '  ' } }, 'ask')).toBe(false)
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
      for (const chip of step.chips ?? []) expect(dict[`tutorial.chip.${chip}.text`]).toBeTruthy()
    }
  })
})

describe('quest', () => {
  const greenhouse: WorldBuilding = {
    id: 'greenhouse', label: () => '식물 온실', image: '', lot: 'east-lawn', icon: 'leaf', quest: 'greenhouse', enter: () => {},
  }
  it('targets the chapter building, and the greenhouse lot whether or not the plugin is on', () => {
    expect(targetOf(stepAt(0), [])).toMatchObject({ id: 'bench', spot: BUILDINGS[0]!.spot })
    expect(targetOf(stepAt(5), [])).toEqual({
      id: 'closed-greenhouse', spot: LOTS['east-lawn'].spot, badge: LOTS['east-lawn'].badge, door: LOTS['east-lawn'].door,
    })
    expect(targetOf(stepAt(5), [greenhouse]).id).toBe('greenhouse')
    expect(targetOf(stepAt(17), [])).toMatchObject({ id: 'fountain' })
    expect(targetOf(stepAt(17), []).door).toHaveLength(4)
    expect(targetOf(stepAt(23), []).id).toBe('market')
    expect(targetOf(stepAt(29), []).id).toBe('school')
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
      info: { icon: 'quill', chapter: '1장 · 첫 관찰 카드', step: '1/4걸음 · 부탁하기', goal: '목적지 · 작업 공방' },
      talk: { where: '1장 · 첫 관찰 카드', label: '1장 시작하기', action: 'go', folded: false },
    })
    expect(first?.talk.text).toBe(dict['tutorial.chapter.first.start'])
    const there = questOf(t, { ...active, talkFolded: true }, { ...live, atDoor: true }, [])
    expect(there).toMatchObject({ arrived: true, talk: { where: '1장 · 첫 관찰 카드', arrived: true, folded: true } })
    expect(questOf(t, active, { ...live, atDoor: true, moving: true }, [])?.arrived).toBe(false)
    const later = questOf(t, { ...active, step: 2 }, { ...live, atDoor: true }, [])
    expect(later?.talk.text).toContain(dict['tutorial.step.edit.title'])
    expect(questOf(t, { ...active, step: 4, chapterEnd: true }, live, [])?.info?.step).toBe(dict['tutorial.info.review'])
    expect(questOf(t, { ...active, step: 4 }, live, [greenhouse])).toMatchObject({ place: '식물 온실', target: { id: 'greenhouse' } })
    expect(questOf(t, { ...active, step: 17 }, live, [])).toMatchObject({ place: t('site.fountain.name'), target: { id: 'fountain' } })
  })
})
