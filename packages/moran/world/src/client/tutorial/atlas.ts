/** Only small, lesson-owned values are persisted. Photographs chosen in the demo never leave that view. */
export const PHOTOS = ['bug', 'bird', 'frog', 'flower', 'butterfly', 'bug2'] as const
/** Built-in observation photo. */
export type Photo = typeof PHOTOS[number]

/** Values shared across all six chapters. Indices refer to the stable place, season and category lists. */
export interface AtlasProgress {
  photo: Photo
  place: number
  added: boolean
  filter: number
  tested: boolean
  commit: string
  memo: string
  version: number
  compared: boolean
  garden: string
  pond: string
  submitted: number
  approved: number
  zone: number
  season: number
  title: string
  question: string
  inspected: boolean
}

/** Initial state. A negative selection means all places or seasons, or no choice yet. */
export const EMPTY_ATLAS: AtlasProgress = {
  photo: 'bug', place: -1, added: false, filter: -1, tested: false, commit: '', memo: '', version: 2,
  compared: false, garden: '', pond: '', submitted: 0, approved: 0, zone: -1, season: -1, title: '', question: '', inspected: false,
}

/**
 * Read a saved lesson or gallery snapshot without trusting its shape.
 * @param value - Stored local data.
 * @returns A complete set of lesson values.
 */
export function readAtlas(value: unknown): AtlasProgress {
  if (typeof value !== 'object' || value === null) return EMPTY_ATLAS
  const data = value as Record<string, unknown>
  const number = (key: keyof AtlasProgress, min: number, max: number): number => {
    const n = data[key]
    return typeof n === 'number' && Number.isInteger(n) && n >= min && n <= max ? n : min
  }
  const text = (key: keyof AtlasProgress, limit: number): string => {
    const s = data[key]
    return typeof s === 'string' ? s.slice(0, limit) : ''
  }
  return {
    photo: PHOTOS.find(id => data.photo === id) ?? 'bug',
    place: number('place', -1, 2), added: data.added === true, filter: number('filter', -1, 3), tested: data.tested === true,
    commit: text('commit', 50), memo: text('memo', 150), version: data.version === 1 ? 1 : 2, compared: data.compared === true,
    garden: text('garden', 65), pond: text('pond', 65), submitted: number('submitted', 0, 3), approved: number('approved', 0, 2),
    zone: number('zone', -1, 2), season: number('season', -1, 3), title: text('title', 36), question: text('question', 120),
    inspected: data.inspected === true,
  }
}
