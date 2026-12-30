import { en } from './en.ts'
import type { HwpLocaleKey } from './ko.ts'

/** Français `@morancode/hwp` client dictionary. */
export const fr: Readonly<Record<HwpLocaleKey, string>> = {
  ...en,
  'preview.modePreview': 'Aperçu',
  'preview.modeDirectEdit': 'Édition directe',
  'action.export': 'Exporter sous',
  'action.savePreset': 'Enregistrer le modèle',
  'action.batch': 'Génération par lots',
}
