import { en } from './en.ts'
import type { HwpLocaleKey } from './ko.ts'

/** Deutsch `@morancode/hwp` client dictionary. */
export const de: Readonly<Record<HwpLocaleKey, string>> = {
  ...en,
  'preview.modePreview': 'Vorschau',
  'preview.modeDirectEdit': 'Direkt bearbeiten',
  'action.export': 'Exportieren als',
  'action.savePreset': 'Vorlage speichern',
  'action.batch': 'Stapelerstellung',
}
