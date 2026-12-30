import { en } from './en.ts'
import type { HwpLocaleKey } from './ko.ts'

/** Русский `@morancode/hwp` client dictionary. */
export const ru: Readonly<Record<HwpLocaleKey, string>> = {
  ...en,
  'preview.modePreview': 'Просмотр',
  'preview.modeDirectEdit': 'Прямое редактирование',
  'action.export': 'Экспортировать как',
  'action.savePreset': 'Сохранить шаблон',
  'action.batch': 'Пакетное создание',
}
