import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { AppInfo, Packager } from 'app-builder-lib'
import { describe, expect, it } from 'vitest'
import { createElectronBuilderConfig } from '../scripts/electron-builder-config.mjs'
import { localMacOSPackageEnvironment, validateDesktopPackageEnvironment } from '../scripts/desktop-package-environment.mjs'
import {
  MORAN_APP_ID, MORAN_APP_VERSION, MORAN_DESCRIPTION, MORAN_PACKAGE_NAME, MORAN_PRODUCT_NAME, moranArtifactName,
} from '../scripts/moran-app.mjs'
import { moranPackages } from '../scripts/moran-packages.ts'

const desktopManifest = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as { version: string }
const rootManifest = JSON.parse(readFileSync(new URL('../../../package.json', import.meta.url), 'utf8')) as { version: string }

function unsignedConfig(platform: 'darwin' | 'win32') {
  return createElectronBuilderConfig({
    DSH_DESKTOP_APP_ID: MORAN_APP_ID,
    DSH_DESKTOP_UNSIGNED: '1',
    DSH_DESKTOP_TARGET_PLATFORM: platform,
    DSH_DESKTOP_TARGET_ARCH: platform === 'darwin' ? 'arm64' : 'x64',
  }, platform, platform === 'darwin' ? 'arm64' : 'x64')
}

describe('MoRanCode Desktop 빌더 설정', () => {
  it('dsh 버전은 그대로 두고 앱 버전만 extraMetadata로 넣는다', () => {
    expect(desktopManifest.version).toBe(rootManifest.version)
    expect(MORAN_APP_VERSION).not.toBe(desktopManifest.version)
    const config = unsignedConfig('darwin')
    expect(config.extraMetadata).toMatchObject({ version: MORAN_APP_VERSION, name: MORAN_PACKAGE_NAME, dshDesktopAppId: MORAN_APP_ID })
  })

  it.each(['darwin', 'win32'] as const)('%s unsigned 빌드는 정책 환경 변수 없이 만들어지고 정책을 싣지 않는다. 피드는 Windows만 dl.moran.school 것을 싣는다', (platform) => {
    const config = unsignedConfig(platform)
    if (platform === 'darwin') expect(config.publish).toBeNull()
    else expect(config.publish).toEqual([{ provider: 'generic', url: 'https://dl.moran.school/releases/desktop/feeds/win-x64/', channel: 'nightly' }])
    expect(config.extraMetadata).not.toHaveProperty('dshMandatoryUpdatePolicy')
    expect(JSON.stringify(config)).not.toContain('deepseek.com')
  })

  it('제품 이름·스킴·발행자·산출물 이름이 MoRanCode Desktop이다', () => {
    const config = unsignedConfig('darwin')
    expect(config.protocols).toEqual([{ name: MORAN_PRODUCT_NAME, schemes: ['morancode'] }])
    expect(config.artifactName.startsWith('morancode-desktop-${version}-${os}-${arch}')).toBe(true)
    const packager = new Packager({ projectDir: tmpdir() })
    const metadata: unknown = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'))
    Object.defineProperties(packager, {
      config: { value: config },
      metadata: { value: metadata },
    })
    const appInfo = new AppInfo(packager, undefined)
    expect(appInfo.productName).toBe(MORAN_PRODUCT_NAME)
    expect(appInfo.companyName).toBe('MoRan')
    // 설치기·제거기 FileDescription과 바로가기 설명은 병합된 manifest의 description이다(apps/desktop/package.json 값이 아니다).
    expect(MORAN_DESCRIPTION).toBe('MoRanCode Desktop')
    expect(config.extraMetadata.description).toBe(MORAN_DESCRIPTION)
    expect(new AppInfo(Object.defineProperties(new Packager({ projectDir: tmpdir() }), {
      config: { value: config }, metadata: { value: { ...metadata as object, ...config.extraMetadata } },
    }), undefined).description).toBe(MORAN_DESCRIPTION)
    expect(appInfo.copyright).toBe(`Copyright © ${String(new Date().getFullYear())} MoRan`)
    expect(moranArtifactName(MORAN_APP_VERSION, 'mac-arm64', '-unsigned', 'dmg')).toBe(`morancode-desktop-${MORAN_APP_VERSION}-mac-arm64-unsigned.dmg`)
  })

  it('고지 두 파일을 resourcesPath 바로 아래에 싣고 macOS 번들 언어에 ko가 있다', () => {
    const config = unsignedConfig('darwin')
    for (const name of ['LICENSE', 'THIRD_PARTY_NOTICES.md']) {
      const resource = config.extraResources.find(entry => entry.to === name)
      expect(resource).toBeDefined()
      expect(existsSync(resource!.from)).toBe(true)
    }
    expect(config.mac.extendInfo.CFBundleLocalizations).toContain('ko')
    expect(config.mac.extendInfo.NSMicrophoneUsageDescription).toContain(MORAN_PRODUCT_NAME)
  })
})

describe('MoRanCode Desktop 패키징 환경', () => {
  it('로컬 unsigned macOS 환경이 MoRan 번들 id를 쓴다', () => {
    expect(localMacOSPackageEnvironment({}).DSH_DESKTOP_APP_ID).toBe(MORAN_APP_ID)
  })

  it('Windows unsigned 검증이 강제 업데이트 정책을 요구하지 않는다', () => {
    expect(() => {
      validateDesktopPackageEnvironment({ DSH_DESKTOP_APP_ID: MORAN_APP_ID }, { platform: 'win32', arch: 'x64' }, { unsigned: true })
    }).not.toThrow()
  })
})

describe('MoRan 패키지 찾기', () => {
  it('packages/moran 아래 private 패키지를 폴더 이름 순으로 찾고 private이 아니면 거부한다', () => {
    const root = mkdtempSync(join(tmpdir(), 'moran-build-packages-'))
    try {
      expect(moranPackages(root)).toEqual([])
      const write = (folder: string, manifest: object): void => {
        mkdirSync(join(root, 'packages', 'moran', folder), { recursive: true })
        writeFileSync(join(root, 'packages', 'moran', folder, 'package.json'), JSON.stringify(manifest))
      }
      write('desktop-theme', { name: '@morancode/desktop-theme', private: true })
      write('desktop-models', { name: '@morancode/desktop-models', private: true })
      mkdirSync(join(root, 'packages', 'moran', 'notes'))
      expect(moranPackages(root)).toEqual([
        { directory: 'packages/moran/desktop-models', name: '@morancode/desktop-models' },
        { directory: 'packages/moran/desktop-theme', name: '@morancode/desktop-theme' },
      ])
      write('desktop-public', { name: '@morancode/desktop-public' })
      expect(() => moranPackages(root)).toThrow('must be private')
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })
})
