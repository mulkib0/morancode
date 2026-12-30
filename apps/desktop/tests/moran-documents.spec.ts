/** Host에 넘기는 문서 폴더: OS 값, 격리 실행, 찾지 못한 실행. */
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { moranDocumentsEnvironment } from '../src/moran/documents.ts'

describe('moranDocumentsEnvironment', () => {
  it('OS 문서 폴더와 옛 수업 자리를 넣는다', () => {
    const inherited = { PATH: '/bin', MORAN_LEGACY_DOCUMENTS_DIR: '/stale' }
    expect(moranDocumentsEnvironment(inherited, () => '/OneDrive/문서', '/home/kim')).toEqual({
      PATH: '/bin', MORAN_DOCUMENTS_DIR: '/OneDrive/문서', MORAN_LEGACY_DOCUMENTS_DIR: join('/home/kim', 'Documents'),
    })
    expect(inherited.MORAN_LEGACY_DOCUMENTS_DIR).toBe('/stale')
  })

  it('격리 실행이 정한 폴더는 두고 옛 자리를 알리지 않는다', () => {
    const read = vi.fn(() => '/real/Documents')
    expect(moranDocumentsEnvironment({ MORAN_DOCUMENTS_DIR: '/iso', MORAN_LEGACY_DOCUMENTS_DIR: '/stale' }, read, '/home/kim'))
      .toEqual({ MORAN_DOCUMENTS_DIR: '/iso' })
    expect(read).not.toHaveBeenCalled()
  })

  it('OS가 문서 폴더를 알려 주지 않으면 넣지 않는다', () => {
    const report = vi.spyOn(console, 'error').mockImplementation(() => {})
    expect(moranDocumentsEnvironment({ PATH: '/bin' }, () => { throw new Error('Failed to get documents') }, '/home/kim'))
      .toEqual({ PATH: '/bin' })
    expect(report).toHaveBeenCalledOnce()
    report.mockRestore()
  })
})
