/**
 * 바이브코딩 첫걸음의 수업 데이터: 여섯 장과 스물여덟 걸음. 장마다 마을의 한 곳에서 하고, 걸음마다 새 개념 하나와 행동 하나를 다룬다.
 * 화면 문구는 사전(`tutorial.*`)에, AI에게 주는 걸음별 지침은 `tutor.ts`에 있다. 여기에는 순서와 종류만 둔다.
 */

/** 장마다 쓰는 픽셀 아이콘 이름(`../icons.tsx`의 이름 가운데 일부. Host도 이 파일을 읽으므로 화면 모듈을 끌어오지 않는다). */
export type ChapterIcon = 'quill' | 'leaf' | 'chest' | 'star' | 'gem' | 'book'

/** 장 id(순서대로). */
export type ChapterId = 'first' | 'catalog' | 'github' | 'vercel' | 'interview' | 'supabase' | 'own'

/** 장이 열리는 마을의 곳. `greenhouse`는 식물 온실 자리(플러그인이 꺼져 있어도 초가집은 지도에 있다). */
export type TutorialSite = 'bench' | 'greenhouse' | 'library' | 'exhibit' | 'fountain' | 'market' | 'school'

/** 걸음 id. */
export type StepKey =
  | 'ask' | 'open' | 'edit' | 'exhibit'
  | 'feature' | 'test' | 'bug' | 'verify'
  | 'prep' | 'commit' | 'memo' | 'second' | 'compare'
  | 'deploy' | 'garden' | 'pond' | 'devices'
  | 'introSkill' | 'enableInterview' | 'interview' | 'draftPrd' | 'approvePrd' | 'usePrd'
  | 'table' | 'permission' | 'submit' | 'approve' | 'student' | 'publish'
  | 'own' | 'explore' | 'interpret' | 'question' | 'save'

/** 문장에 더할 내용. */
export type ChipId = 'photo' | 'name' | 'place' | 'list' | 'category'

/** 실습은 AI에게 파일 변경 부탁, 도감 직접 조작, 전시로 나뉜다. */
export interface TutorialStep {
  readonly key: StepKey
  readonly kind: 'write' | 'practice' | 'exhibit'
  readonly chips?: readonly ChipId[]
}

/** 장 하나. */
export interface TutorialChapter {
  readonly id: ChapterId
  readonly site: TutorialSite
  readonly icon: ChapterIcon
  readonly steps: readonly TutorialStep[]
}

const write = (key: StepKey, ...chips: ChipId[]): TutorialStep => ({ key, kind: 'write', chips })
const step = (key: StepKey): TutorialStep => ({ key, kind: 'practice' })
const exhibit = (key: StepKey): TutorialStep => ({ key, kind: 'exhibit' })

/** 첫 관찰부터 인터뷰 설계·공동 기록·학급 생태 지도까지 같은 앱을 고쳐 가는 일곱 장. */
export const CHAPTERS: readonly TutorialChapter[] = [
  {
    id: 'first', site: 'bench', icon: 'quill',
    steps: [write('ask', 'photo', 'name'), step('open'), write('edit', 'photo', 'name', 'place'), exhibit('exhibit')],
  },
  {
    id: 'catalog', site: 'greenhouse', icon: 'leaf',
    steps: [write('feature', 'list', 'category'), step('test'), write('bug'), step('verify')],
  },
  {
    id: 'github', site: 'library', icon: 'chest',
    steps: [step('prep'), step('commit'), write('memo'), step('second'), step('compare')],
  },
  {
    id: 'vercel', site: 'exhibit', icon: 'star',
    steps: [step('deploy'), step('garden'), step('pond'), step('devices')],
  },
  {
    id: 'interview', site: 'fountain', icon: 'quill',
    steps: [step('introSkill'), step('enableInterview'), step('interview'), step('draftPrd'), step('approvePrd'), step('usePrd')],
  },
  {
    id: 'supabase', site: 'market', icon: 'gem',
    steps: [step('table'), step('permission'), step('submit'), step('approve'), step('student'), step('publish')],
  },
  {
    id: 'own', site: 'school', icon: 'book',
    steps: [write('own'), step('explore'), step('interpret'), step('question'), exhibit('save')],
  },
]

/** 전체 걸음 한 줄: 장과 장 안 순서를 붙인 걸음. */
export interface CourseStep extends TutorialStep {
  /** 전체 순서(0부터). */
  readonly index: number
  /** 장 순서(0부터). */
  readonly chapter: number
  /** 장 안 순서(0부터). */
  readonly order: number
}

/** 전체 걸음(순서대로 28). */
export const STEPS: readonly CourseStep[] = CHAPTERS.flatMap((chapter, c) =>
  chapter.steps.map((item, order) => ({ ...item, chapter: c, order })),
).map((item, index) => ({ ...item, index }))

/** 걸음 id 목록(저장값을 고를 때 쓴다). */
export const STEP_KEYS: readonly StepKey[] = STEPS.map(item => item.key)

/**
 * 값이 유효한 튜토리얼 걸음 id인지 확인한다.
 * @param value - 확인할 값.
 * @returns 유효한 StepKey이면 true.
 */
export function isStepKey(value: unknown): value is StepKey {
  return typeof value === 'string' && STEP_KEYS.some(key => key === value)
}

/** 장 id 목록. */
export const CHAPTER_IDS: readonly ChapterId[] = CHAPTERS.map(item => item.id)

/**
 * 전체 순서로 걸음을 찾는다. 범위를 벗어나면 가장 가까운 끝의 걸음을 준다.
 * @param index - 전체 순서.
 * @returns 걸음.
 */
export function stepAt(index: number): CourseStep {
  const last = STEPS.length - 1
  const at = Number.isFinite(index) ? Math.min(last, Math.max(0, Math.trunc(index))) : 0
  // 범위 안으로 묶었으므로 늘 있다.
  return STEPS[at] as CourseStep
}

/**
 * 걸음이 든 장.
 * @param item - 걸음.
 * @returns 장.
 */
export function chapterOf(item: CourseStep): TutorialChapter {
  return CHAPTERS[item.chapter] as TutorialChapter
}

/**
 * 장의 첫 걸음.
 * @param chapter - 장 순서.
 * @returns 전체 순서.
 */
export function firstStepOf(chapter: number): number {
  return STEPS.find(item => item.chapter === chapter)?.index ?? 0
}

/**
 * 장에서 아직 안 끝낸 첫 걸음. 다 끝냈으면 그 장의 첫 걸음.
 * @param chapter - 장 순서.
 * @param done - 끝낸 걸음.
 * @returns 전체 순서.
 */
export function firstUndoneOf(chapter: number, done: Readonly<Partial<Record<StepKey, number>>>): number {
  return STEPS.find(item => item.chapter === chapter && done[item.key] === undefined)?.index ?? firstStepOf(chapter)
}

/**
 * 장에서 끝낸 걸음 수.
 * @param chapter - 장 순서.
 * @param done - 끝낸 걸음.
 * @returns 수.
 */
export function doneCountOf(chapter: number, done: Readonly<Partial<Record<StepKey, number>>>): number {
  return STEPS.filter(item => item.chapter === chapter && done[item.key] !== undefined).length
}

/**
 * 장을 다 끝냈는지.
 * @param chapter - 장 순서.
 * @param done - 끝낸 걸음.
 * @returns 다 끝냈으면 true.
 */
export function chapterCleared(chapter: number, done: Readonly<Partial<Record<StepKey, number>>>): boolean {
  return doneCountOf(chapter, done) === (CHAPTERS[chapter]?.steps.length ?? 0)
}

/**
 * Find the 0-based overall step index for a given {@link StepKey}.
 * @param key - step identifier.
 * @returns step index in `STEPS` (`0..33`), defaulting to `0` if unknown.
 */
export function stepIndexOf(key: StepKey): number {
  const found = STEPS.findIndex(item => item.key === key)
  return found >= 0 ? found : 0
}

/**
 * Find the 0-based chapter index for a given {@link ChapterId}.
 * @param id - chapter identifier.
 * @returns chapter index in `CHAPTERS` (`0..6`), defaulting to `0` if unknown.
 */
export function chapterIndexOf(id: ChapterId): number {
  const found = CHAPTERS.findIndex(item => item.id === id)
  return found >= 0 ? found : 0
}
