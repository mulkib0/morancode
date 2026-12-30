import { en } from './en.ts'
import type { HwpLocaleKey } from './ko.ts'

/** 日本語 `@morancode/hwp` クライアント辞書。 */
export const ja: Readonly<Record<HwpLocaleKey, string>> = {
  ...en,
  'preview.modePreview': 'プレビュー',
  'preview.modeDirectEdit': '直接編集',
  'preview.loading': 'HWP 文書を描画中…',
  'preview.prevPage': '前のページ',
  'preview.nextPage': '次のページ',
  'action.export': '別形式で保存',
  'action.savePreset': 'テンプレート保存',
  'action.batch': '一括生成',
  'config.tabEngine': 'エンジン状態',
  'config.tabPresets': '文書テンプレート',
  'config.tabPolicy': '編集・検証ポリシー',
}
