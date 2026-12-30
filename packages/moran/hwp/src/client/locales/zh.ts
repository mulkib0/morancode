import { en } from './en.ts'
import type { HwpLocaleKey } from './ko.ts'

/** 简体中文 `@morancode/hwp` 客户端字典。 */
export const zh: Readonly<Record<HwpLocaleKey, string>> = {
  ...en,
  'preview.modePreview': '预览',
  'preview.modeDirectEdit': '直接编辑',
  'preview.loading': '正在渲染 HWP 文档…',
  'preview.retry': '重试',
  'preview.openSettings': '打开插件设置',
  'preview.engineMissing': '未找到 rhwp 引擎。请在插件设置中安装或手动指定路径。',
  'preview.passwordTitle': '受密码保护的文档',
  'preview.passwordUnlock': '打开',
  'preview.prevPage': '上一页',
  'preview.nextPage': '下一页',
  'preview.zoomOut': '缩小',
  'preview.zoomIn': '放大',
  'preview.zoomFit': '适应页面',
  'action.export': '另存为',
  'action.savePreset': '保存模板',
  'action.batch': '批量生成',
  'config.tabEngine': '引擎状态',
  'config.tabPresets': '文档模板',
  'config.tabPolicy': '编辑与校验策略',
  'config.diagnose': '运行诊断',
  'config.policyBackupTitle': '自动备份原文件 (.bak)',
  'config.policyAutoLayoutTitle': '编辑后自动版式检查',
}
