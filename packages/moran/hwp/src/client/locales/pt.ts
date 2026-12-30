import { en } from './en.ts'
import type { HwpLocaleKey } from './ko.ts'

/** Português `@morancode/hwp` client dictionary. */
export const pt: Readonly<Record<HwpLocaleKey, string>> = {
  ...en,
  'preview.modePreview': 'Pré-visualização',
  'preview.modeDirectEdit': 'Edição direta',
  'action.export': 'Exportar como',
  'action.savePreset': 'Salvar modelo',
  'action.batch': 'Gerar em lote',
}
