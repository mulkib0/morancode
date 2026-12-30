import { en } from './en.ts'
import type { HwpLocaleKey } from './ko.ts'

/** Español `@morancode/hwp` client dictionary. */
export const es: Readonly<Record<HwpLocaleKey, string>> = {
  ...en,
  'preview.modePreview': 'Vista previa',
  'preview.modeDirectEdit': 'Edición directa',
  'action.export': 'Exportar como',
  'action.savePreset': 'Guardar plantilla',
  'action.batch': 'Generar por lotes',
}
