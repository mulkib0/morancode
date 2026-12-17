/**
 * 바이브코딩 첫걸음의 수업 데이터: 여섯 장과 스물여덟 걸음. 장마다 마을의 한 곳에서 하고, 걸음마다 새 개념 하나와 행동 하나를 다룬다.
 * 화면 문구는 사전(`tutorial.*`)에, AI에게 주는 걸음별 지침은 `tutor.ts`에 있다. 여기에는 순서와 종류만 둔다.
 */

/** 장마다 쓰는 픽셀 아이콘 이름(`../icons.tsx`의 이름 가운데 일부. Host도 이 파일을 읽으므로 화면 모듈을 끌어오지 않는다). */
export type ChapterIcon = 'quill' | 'leaf' | 'chest' | 'star' | 'gem' | 'book'

/** 장 id(순서대로). */
export type ChapterId = 'first' | 'graph' | 'github' | 'vercel' | 'supabase' | 'own'

/** 장이 열리는 마을의 곳. `greenhouse`는 식물 온실 자리(플러그인이 꺼져 있어도 초가집은 지도에 있다). */
export type TutorialSite = 'bench' | 'greenhouse' | 'library' | 'exhibit' | 'market' | 'school'

/** 걸음 id. */
export type StepKey =
  | 'ask' | 'open' | 'count' | 'edit' | 'exhibit'
  | 'feature' | 'bug' | 'graph'
  | 'prep' | 'github' | 'pair' | 'push' | 'file' | 'commit' | 'undo'
  | 'vercel' | 'import' | 'deploy' | 'mobile'
  | 'need' | 'supabase' | 'project' | 'table' | 'connect' | 'collect'
  | 'own' | 'try' | 'save'

/**
 * 걸음의 종류.
 * - `write`: 입력창에 부탁을 써서 AI에게 보낸다. 그 턴이 끝나야 끝난다.
 * - `open`: AI가 만든 파일을 미리보기로 연다.
 * - `try`: 연 앱을 직접 눌러 보고 본 것을 확인해 준다.
 * - `confirm`: 앱 밖에서(서비스 화면 등) 직접 한 일을 확인해 준다.
 * - `exhibit`: 작품을 내 전시관에 건다.
 */
export type StepKind = 'write' | 'open' | 'try' | 'confirm' | 'exhibit'

/** 눌러서 문장에 덧붙이는 도움 칩. */
export type ChipId =
  | 'timer' | 'plus' | 'bigger' | 'undo' | 'light' | 'bars'
  | 'group' | 'level' | 'bubbles' | 'mitosis' | 'genetics' | 'ecosystem'

/**
 * `write` 걸음이 끝났다고 볼 근거.
 * - `file`: 그 턴에 AI가 웹앱 파일을 만들거나 고쳤고 그 파일이 디스크에 있다.
 * - `reply`: 그 턴이 오류 없이 끝났다(준비 확인·질문처럼 파일이 안 생기는 걸음).
 */
export type WriteProof = 'file' | 'reply'

/** 걸음 하나. */
export interface TutorialStep {
  readonly key: StepKey
  readonly kind: StepKind
  /** `write` 걸음의 완료 근거. */
  readonly proof?: WriteProof
  /** 입력창 위에 놓는 도움 칩. */
  readonly chips?: readonly ChipId[]
  /** 예시 문장이 있는지(`tutorial.step.<key>.sample`). */
  readonly sample?: true
  /** 이 걸음이 만드는 새 파일을 다음 걸음들의 실습 앱으로 삼는지. */
  readonly makesApp?: true
}

/** 장 하나. */
export interface TutorialChapter {
  readonly id: ChapterId
  readonly site: TutorialSite
  readonly icon: ChapterIcon
  readonly steps: readonly TutorialStep[]
}

const write = (key: StepKey, proof: WriteProof, more: Partial<TutorialStep> = {}): TutorialStep =>
  ({ key, kind: 'write', proof, sample: true, ...more })
const step = (key: StepKey, kind: Exclude<StepKind, 'write'>): TutorialStep => ({ key, kind })

/** 여섯 장(프리뷰의 6장 28걸음). */
export const CHAPTERS: readonly TutorialChapter[] = [
  {
    id: 'first', site: 'bench', icon: 'quill',
    steps: [
      write('ask', 'file', { chips: ['timer', 'plus'], makesApp: true }),
      step('open', 'open'),
      step('count', 'try'),
      write('edit', 'file', { chips: ['bigger', 'undo'] }),
      step('exhibit', 'exhibit'),
    ],
  },
  {
    id: 'graph', site: 'greenhouse', icon: 'leaf',
    steps: [
      write('feature', 'file', { chips: ['light', 'bars'] }),
      write('bug', 'file'),
      step('graph', 'try'),
    ],
  },
  {
    id: 'github', site: 'library', icon: 'chest',
    steps: [
      write('prep', 'reply'),
      step('github', 'confirm'),
      write('pair', 'reply'),
      write('push', 'reply'),
      step('file', 'confirm'),
      write('commit', 'reply'),
      write('undo', 'reply'),
    ],
  },
  {
    id: 'vercel', site: 'exhibit', icon: 'star',
    steps: [
      step('vercel', 'confirm'),
      step('import', 'confirm'),
      write('deploy', 'reply'),
      step('mobile', 'confirm'),
    ],
  },
  {
    id: 'supabase', site: 'market', icon: 'gem',
    steps: [
      write('need', 'reply'),
      step('supabase', 'confirm'),
      step('project', 'confirm'),
      write('table', 'reply', { chips: ['group', 'level', 'bubbles'] }),
      write('connect', 'file'),
      step('collect', 'confirm'),
    ],
  },
  {
    id: 'own', site: 'school', icon: 'book',
    steps: [
      write('own', 'file', { chips: ['mitosis', 'genetics', 'ecosystem'], makesApp: true }),
      step('try', 'try'),
      step('save', 'exhibit'),
    ],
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
