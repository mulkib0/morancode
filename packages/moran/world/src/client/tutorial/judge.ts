import type { ChipId, CourseStep } from './course.ts'
import type { QuestTranslate } from './quest.ts'

const wording = {
  photo: /사진|이미지|그림|photo|image|picture|写真|画像|照片|图片|foto|bild|фото|imagem/i,
  name: /이름|명칭|생물명|종명|name|名前|名称|名字|nombre|nom|nome|названи/i,
  place: /장소|위치|구역|어디|관찰지|화단|연못|운동장|location|place|site|場所|地点|位置|lugar|lieu|ort\b|мест|local/i,
  list: /목록|모아|모으|모을|여러|리스트|추가|모이|쌓|모음|list|一覧|リスト|列表|спис/i,
  category: /분류|무리|종류|필터|나누|나눠|그룹|구분|곤충|group|class|categor|filter|分類|分类|grupo|filtr|groupe|grupp|kategor|груп|фильтр/i,
}
const criteria = {
  bug: [/곤충/i, /다른|전체|모두|다 |식물|청개구리|섞|남아|같이|까지|전부|함께|아닌|3장|세 장/, /곤충\s*만|빼|숨겨|없애|제외|사라|하나만|한 장만|안 보이/],
  memo: [wording.category, /메모|특징|설명|관찰 내용|짧은 글|한 줄|관찰 일지/],
  own: [wording.place, /계절|봄|가을|겨울|여름/, /지도|약도|맵/],
}

/**
 * Derive all button states directly from the edited text. Never overwrite a user's own words.
 * @param step - Current writing step.
 * @param draft - Live text.
 * @param t - Active locale.
 * @returns Live checks and the text that each action would produce.
 */
export function promptFor(step: CourseStep, draft: string, t: QuestTranslate): {
  missing: ChipId[]
  ready: boolean
  added: (id: ChipId | 'example') => boolean
  append: (id: ChipId | 'example') => string
} {
  const chips = step.chips ?? []
  const sample = step.kind !== 'write' ? '' : t(`tutorial.step.${step.key}.sample` as Parameters<QuestTranslate>[0])
  const starter = t('tutorial.atlas.starter')
  const has = (id: ChipId): boolean => wording[id].test(draft) || draft.includes(t(`tutorial.chip.${id}.text`)) || draft.includes(sample)
  const missing = chips.filter(id => !has(id))
  const specific = step.key === 'bug' || step.key === 'memo' || step.key === 'own' ? criteria[step.key] : []
  const ready = missing.length === 0 && draft.trim().length >= 10
    && (!/[가-힣]/.test(draft) || specific.every(pattern => pattern.test(draft)) || draft.includes(sample))
  const added = (id: ChipId | 'example'): boolean => id === 'example'
    ? chips.length > 0 ? ready : draft.includes(sample)
    : has(id)
  const append = (id: ChipId | 'example'): string => {
    if (added(id)) return draft
    if (id === 'example' && (draft.trim() === '' || (step.key === 'ask' && draft.trim() === starter))) return sample
    const words = id !== 'example' ? [id] : missing
    const extra = words.length === 0 ? sample : words.map(word => step.key === 'edit' && (word === 'photo' || word === 'name')
      ? t(word === 'photo' ? 'tutorial.atlas.keepPhoto' : 'tutorial.atlas.keepName') : t(`tutorial.chip.${word}.text`)).join(' ')
    return [draft.trimEnd(), extra].filter(Boolean).join(' ')
  }
  return { missing, ready, added, append }
}
