/** MoRan 포크: 기본 작업 폴더는 <문서>/MoRanCode/my-workspace다(upstream은 deepseek-harness). */
import { describe, expect, it, vi } from 'vitest'
import type { NativeCommandRunner } from '@deepseek-ai/dsh-native-command'
import { defaultWorkspaceDirectory } from '../src/default-directory.ts'
import { workspaceDisplayTitle } from '../src/default-workspace.ts'

describe('MoRan default workspace directory', () => {
  it.each([
    ['darwin', '/Users/a/문서/\n', '/Users/a/문서/MoRanCode/my-workspace'],
    ['win32', 'D:\\Redirected Documents\r\n', 'D:\\Redirected Documents\\MoRanCode\\my-workspace'],
    ['linux', '/home/a/My Documents\n', '/home/a/My Documents/MoRanCode/my-workspace'],
  ] as const)('names the %s default workspace after the product', async (platform, stdout, path) => {
    const run = vi.fn<NativeCommandRunner>(async () => ({ stdout, stderr: '' }))
    await expect(defaultWorkspaceDirectory(undefined, new AbortController().signal, { platform, run })).resolves.toBe(path)
  })

  it('places it under the configured Documents directory (MORAN_DOCUMENTS_DIR in the layer)', async () => {
    const run = vi.fn<NativeCommandRunner>()
    await expect(defaultWorkspaceDirectory('/isolated/Documents', new AbortController().signal, { platform: 'darwin', run }))
      .resolves.toBe('/isolated/Documents/MoRanCode/my-workspace')
    expect(run).not.toHaveBeenCalled()
  })

  it.each([
    [{ title: 'my-workspace', isDefault: true }, '기본 작업 폴더'],
    // 1.0.107까지의 앱이 만든 기본 작업 폴더.
    [{ title: 'default-workspace', isDefault: true }, '기본 작업 폴더'],
    [{ title: '과학 수업', isDefault: true }, '과학 수업'],
    [{ title: 'my-workspace' }, 'my-workspace'],
  ] as const)('labels %o as %s', (workspace, label) => {
    expect(workspaceDisplayTitle(workspace, '기본 작업 폴더')).toBe(label)
  })
})
