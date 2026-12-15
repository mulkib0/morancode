/** 자동 업데이트 갈래: 설치본의 피드 유무 판정과 패키징 때의 피드 주소. */
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { createElectronBuilderConfig } from '../scripts/electron-builder-config.mjs'
import { MORAN_APP_ID } from '../scripts/moran-app.mjs'
import { MORAN_UPDATE_FEED_DEFAULT_URL, MORAN_UPDATE_FEED_ENV, resolveMoranUpdateFeed } from '../scripts/moran-update-feed.mjs'
import { moranHasUpdateFeed } from '../src/moran/auto-update.ts'

describe('설치본의 업데이트 피드 유무', () => {
  it('패키징한 앱에 app-update.yml이 있을 때만 자동 업데이트를 쓴다', () => {
    const exists = vi.fn((path: string) => path === join('/res', 'app-update.yml'))
    expect(moranHasUpdateFeed(true, '/res', exists)).toBe(true)
    expect(moranHasUpdateFeed(true, '/other', exists)).toBe(false)
  })

  it('개발 실행은 파일을 보지 않고 새 버전 알림을 쓴다', () => {
    const exists = vi.fn(() => true)
    expect(moranHasUpdateFeed(false, '/res', exists)).toBe(false)
    expect(exists).not.toHaveBeenCalled()
  })
})

describe('패키징 때의 피드 주소', () => {
  const feed = 'https://dl.moran.school/releases/desktop/feeds'

  it('macOS는 값이 없거나 비면 피드 없이 빌드된다', () => {
    expect(resolveMoranUpdateFeed({}, 'darwin', 'arm64', false)).toBeUndefined()
    expect(resolveMoranUpdateFeed({ [MORAN_UPDATE_FEED_ENV]: '  ' }, 'darwin', 'arm64', false)).toBeUndefined()
  })

  it('서명 없는 macOS 빌드는 값이 있어도 피드를 싣지 않는다', () => {
    expect(resolveMoranUpdateFeed({ [MORAN_UPDATE_FEED_ENV]: feed }, 'darwin', 'arm64', true)).toBeUndefined()
    const config = createElectronBuilderConfig({
      DSH_DESKTOP_APP_ID: MORAN_APP_ID, DSH_DESKTOP_UNSIGNED: '1', DSH_DESKTOP_TARGET_PLATFORM: 'darwin', DSH_DESKTOP_TARGET_ARCH: 'arm64',
      [MORAN_UPDATE_FEED_ENV]: feed,
    }, 'darwin', 'arm64')
    expect(config.publish).toBeNull()
  })

  it.each([true, false])('Windows 빌드는 값이 없어도 기본 피드를 싣는다(서명 없음: %s)', (unsigned) => {
    expect(MORAN_UPDATE_FEED_DEFAULT_URL).toBe(feed)
    expect(resolveMoranUpdateFeed({}, 'win32', 'x64', unsigned)).toEqual({ publicUrl: `${feed}/win-x64/`, channel: 'nightly' })
    expect(resolveMoranUpdateFeed({ [MORAN_UPDATE_FEED_ENV]: ' ' }, 'win32', 'x64', unsigned)).toEqual({ publicUrl: `${feed}/win-x64/`, channel: 'nightly' })
  })

  it('서명 없는 Windows 빌드의 빌더 설정에 피드가 들어가 설치본이 app-update.yml을 싣는다', () => {
    const config = createElectronBuilderConfig({
      DSH_DESKTOP_APP_ID: MORAN_APP_ID, DSH_DESKTOP_UNSIGNED: '1', DSH_DESKTOP_TARGET_PLATFORM: 'win32', DSH_DESKTOP_TARGET_ARCH: 'x64',
    }, 'win32', 'x64')
    expect(config.publish).toEqual([{ provider: 'generic', url: `${feed}/win-x64/`, channel: 'nightly' }])
    // 서명이 없으면 게시자 이름을 싣지 않아 업데이터가 서명 검사를 건너뛰고 피드의 SHA-512만 본다.
    expect(config.win).toMatchObject({ forceCodeSigning: false, signtoolOptions: { sign: undefined, publisherName: undefined } })
    expect(config.directories.output.replaceAll('\\', '/')).toContain('/targets/win-x64/unsigned-artifacts')
  })

  it('서명된 빌드는 대상별 폴더를 붙인 dl.moran.school 주소와 채널을 싣는다', () => {
    expect(resolveMoranUpdateFeed({ [MORAN_UPDATE_FEED_ENV]: `${feed}/` }, 'darwin', 'arm64', false))
      .toEqual({ publicUrl: `${feed}/mac-arm64/`, channel: 'nightly' })
    expect(resolveMoranUpdateFeed({ [MORAN_UPDATE_FEED_ENV]: feed, DSH_DESKTOP_UPDATE_CHANNEL: 'stable' }, 'win32', 'x64', false))
      .toEqual({ publicUrl: `${feed}/win-x64/`, channel: 'stable' })
    expect(resolveMoranUpdateFeed({ [MORAN_UPDATE_FEED_ENV]: 'https://dl.moran.school' }, 'darwin', 'x64', false))
      .toEqual({ publicUrl: 'https://dl.moran.school/mac-x64/', channel: 'nightly' })
  })

  it.each([
    'not a url', 'http://dl.moran.school/feeds', 'https://download.deepseek.com/dsh-desk/feeds', 'https://dl.moran.school.example/feeds',
    'https://user:pw@dl.moran.school/feeds', 'https://dl.moran.school:8443/feeds', 'https://dl.moran.school/feeds?x=1', 'https://dl.moran.school/feeds#x',
  ])('dl.moran.school 아래의 HTTPS 주소가 아닌 %s는 거절한다', (value) => {
    expect(() => resolveMoranUpdateFeed({ [MORAN_UPDATE_FEED_ENV]: value }, 'darwin', 'arm64', false)).toThrow(/moran update feed/u)
    expect(() => resolveMoranUpdateFeed({ [MORAN_UPDATE_FEED_ENV]: value }, 'win32', 'x64', true)).toThrow(/moran update feed/u)
  })

  it('지원하지 않는 대상은 upstream과 같이 거절한다', () => {
    expect(() => resolveMoranUpdateFeed({ [MORAN_UPDATE_FEED_ENV]: feed }, 'linux', 'x64', false)).toThrow(/unsupported target/u)
  })
})
