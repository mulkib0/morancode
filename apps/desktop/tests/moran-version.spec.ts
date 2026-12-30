/** 앱 버전 = 1.0.<달라진 기능·수정 개수>. 화면에는 변경 번호만 표시한다. */
import { readFileSync } from 'node:fs'
import { runInContext } from 'node:vm'
import { JSDOM } from 'jsdom'
import { valid } from 'semver'
import { describe, expect, it, onTestFinished, vi } from 'vitest'
import { resolveDesktopLocale } from '../src/locale.ts'
import type { MandatoryUpdateApi, MandatoryUpdateView } from '../src/mandatory-update-window.ts'
import { MORAN_CHANGES } from '../scripts/moran-changes.mjs'
import { MORAN_APP_VERSION, MORAN_DISPLAY_VERSION, moranDisplayVersion as buildDisplayVersion } from '../scripts/moran-app.mjs'
import { moranDisplayVersion, resolveMoranAppVersion } from '../src/moran/version.ts'
import { presentDesktopUpdate } from '../src/update-presentation.ts'

describe('MoRanCode Desktop 앱 버전', () => {
  it('마지막 자리는 달라진 기능·수정 목록의 개수이고 semver로 읽힌다', () => {
    expect(MORAN_APP_VERSION).toBe(`1.0.${String(MORAN_CHANGES.length)}`)
    expect(valid(MORAN_APP_VERSION)).toBe(MORAN_APP_VERSION)
  })

  it('목록의 줄은 기능 또는 수정이고 제목이 겹치지 않는다', () => {
    for (const change of MORAN_CHANGES) {
      expect(['feature', 'fix']).toContain(change.kind)
      expect(change.title.trim()).not.toBe('')
    }
    expect(new Set(MORAN_CHANGES.map(change => change.title)).size).toBe(MORAN_CHANGES.length)
  })

  it.each([
    ['1.0.0', 'R0000'], ['1.0.7', 'R0007'], ['1.0.51', 'R0051'],
    ['1.0.147', 'R0147'], ['1.0.148', 'R0148'], ['1.0.12345', 'R12345'],
    ['1.0.5-rc.1', '1.0.5-rc.1'], ['1.0.147+build.3', '1.0.147+build.3'], ['dev', 'dev'], ['1.1.0', '1.1.0'],
  ])('%s의 화면 표기는 %s다', (version, expected) => {
    expect(moranDisplayVersion(version)).toBe(expected)
    expect(buildDisplayVersion(version)).toBe(expected)
  })

  it('빌드가 넣은 변경 번호에는 날짜나 v 접두어가 없다', () => {
    expect(MORAN_DISPLAY_VERSION).toBe(`R${String(MORAN_CHANGES.length).padStart(4, '0')}`)
    expect(MORAN_DISPLAY_VERSION).toBe(moranDisplayVersion(MORAN_APP_VERSION))
  })

  it('업데이트 표시는 변경 번호를 쓰고 설치 대상은 내부 버전을 유지한다', () => {
    for (const phase of ['available', 'downloading', 'verifying', 'ready', 'installing'] as const) {
      const state = { phase, version: '1.0.147' }
      expect(presentDesktopUpdate(state)).toEqual({ phase, version: 'R0147' })
      expect(state.version).toBe('1.0.147')
    }
  })

  it('필수 업데이트 창에는 변경 번호를 표시하고 다운로드에는 원래 버전을 보낸다', async () => {
    const renderer = (ext: string) => readFileSync(new URL(`../renderer/mandatory-update.${ext}`, import.meta.url), 'utf8')
    const dom = new JSDOM(renderer('html'), { runScripts: 'outside-only' })
    onTestFinished(() => { dom.window.close() })
    const version = '1.0.147'
    const view: MandatoryUpdateView = {
      locale: resolveDesktopLocale('ko'), deferred: false, policy: { blocking: true, checking: false },
      update: { phase: 'available', version }, displayVersion: moranDisplayVersion(version),
    }
    const action = vi.fn(async () => {})
    const api: MandatoryUpdateApi = { status: async () => view, action, subscribe: () => () => {} }
    Object.defineProperty(dom.window, 'dshMandatoryUpdate', { value: api })
    runInContext(renderer('js'), dom.getInternalVMContext())
    const { document } = dom.window
    await expect.poll(() => document.getElementById('version')?.textContent).toBe('새 버전: R0147')
    document.getElementById('update')?.click()
    expect(action).toHaveBeenCalledWith('download', version, undefined)
  })

  it('개발 실행은 빌드가 넣은 버전을, 패키징 앱은 app.getVersion()을 쓴다', () => {
    expect(resolveMoranAppVersion(false, '0.2.2-rc.5', '1.0.53')).toBe('1.0.53')
    expect(resolveMoranAppVersion(true, '1.0.53', '1.0.53')).toBe('1.0.53')
    // 묶지 않은 소스(테스트)에는 빌드 값이 없다.
    expect(resolveMoranAppVersion(false, '0.2.2-rc.5', undefined)).toBe('0.2.2-rc.5')
  })
})
