import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { AppInfo, Packager } from 'app-builder-lib'
import { describe, expect, it } from 'vitest'
import { createElectronBuilderConfig } from '../scripts/electron-builder-config.mjs'
import { localMacOSPackageEnvironment, validateDesktopPackageEnvironment } from '../scripts/desktop-package-environment.mjs'
import {
  MORAN_APP_ID, MORAN_APP_VERSION, MORAN_ARTIFACT_PREFIX, MORAN_DESCRIPTION, MORAN_INSTALLER_NAME, MORAN_LEGACY_PRODUCT_NAME,
  MORAN_MACOS_APP, MORAN_PACKAGE_NAME, MORAN_PRODUCT_NAME, MORAN_WINDOWS_EXECUTABLE, moranArtifactName,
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

describe('MoRanCode 빌더 설정', () => {
  it('dsh 버전은 그대로 두고 앱 버전만 extraMetadata로 넣는다', () => {
    expect(desktopManifest.version).toBe(rootManifest.version)
    expect(MORAN_APP_VERSION).not.toBe(desktopManifest.version)
    const config = unsignedConfig('darwin')
    expect(config.extraMetadata).toMatchObject({ version: MORAN_APP_VERSION, name: MORAN_PACKAGE_NAME, dshDesktopAppId: MORAN_APP_ID })
  })

  it.each(['darwin', 'win32'] as const)('%s unsigned 빌드는 정책 환경 변수 없이 만들어지고 업데이트 피드·정책을 싣지 않는다', (platform) => {
    const config = unsignedConfig(platform)
    expect(config.publish).toBeNull()
    expect(config.extraMetadata).not.toHaveProperty('dshMandatoryUpdatePolicy')
    expect(JSON.stringify(config)).not.toContain('deepseek.com')
  })

  it('제품 이름·스킴·발행자는 MoRanCode, 설치 파일 이름은 MoRanCode Installer다', () => {
    const config = unsignedConfig('darwin')
    expect(config.protocols).toEqual([{ name: MORAN_PRODUCT_NAME, schemes: ['morancode'] }])
    expect(MORAN_PRODUCT_NAME).toBe('MoRanCode')
    expect(MORAN_MACOS_APP).toBe('MoRanCode.app')
    expect(MORAN_WINDOWS_EXECUTABLE).toBe('MoRanCode.exe')
    expect(MORAN_INSTALLER_NAME).toBe('MoRanCode Installer')
    expect(MORAN_ARTIFACT_PREFIX).toBe('MoRanCode-Installer')
    expect(config.artifactName.startsWith('MoRanCode-Installer-${version}-${os}-${arch}')).toBe(true)
    const packager = new Packager({ projectDir: tmpdir() })
    const metadata: unknown = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'))
    Object.defineProperties(packager, {
      config: { value: config },
      metadata: { value: metadata },
    })
    const appInfo = new AppInfo(packager, undefined)
    expect(appInfo.productName).toBe(MORAN_PRODUCT_NAME)
    expect(appInfo.companyName).toBe('MoRan')
    // 제거기 FileDescription과 바로가기 설명은 병합된 manifest의 description이다(apps/desktop/package.json 값이 아니다).
    expect(MORAN_DESCRIPTION).toBe('MoRanCode')
    expect(config.extraMetadata.description).toBe(MORAN_DESCRIPTION)
    expect(new AppInfo(Object.defineProperties(new Packager({ projectDir: tmpdir() }), {
      config: { value: config }, metadata: { value: { ...metadata as object, ...config.extraMetadata } },
    }), undefined).description).toBe(MORAN_DESCRIPTION)
    expect(appInfo.copyright).toBe(`Copyright © ${String(new Date().getFullYear())} MoRan`)
    expect(moranArtifactName(MORAN_APP_VERSION, 'mac-arm64', '-unsigned', 'dmg')).toBe(`MoRanCode-Installer-${MORAN_APP_VERSION}-mac-arm64-unsigned.dmg`)
  })

  it('userData 폴더를 정하는 패키지 이름은 제품 이름을 줄인 뒤에도 그대로다', () => {
    expect(MORAN_PACKAGE_NAME).toBe('morancode-desktop')
  })

  it('Windows 설치기는 줄이기 전 이름으로 깐 설치본을 알아보고, 자기 이름을 제품 이름에서 만든다', () => {
    const installer = readFileSync(new URL('../scripts/installer.nsh', import.meta.url), 'utf8')
    expect(MORAN_LEGACY_PRODUCT_NAME).toBe('MoRanCode Desktop')
    expect(installer).toContain(`!define /ifndef MORAN_LEGACY_PRODUCT_FILENAME "${MORAN_LEGACY_PRODUCT_NAME}"`)
    expect(installer).toContain('Caption "${PRODUCT_NAME} Installer"')
    expect(MORAN_INSTALLER_NAME).toBe(`${MORAN_PRODUCT_NAME} Installer`)
    // 등록된 설치 폴더에 옛 실행 파일만 있어도 덮어쓸 수 있어야 한다.
    expect(readFileSync(new URL('../installer/path.nsh', import.meta.url), 'utf8'))
      .toContain('${OrIf} ${FileExists} "$INSTDIR\\${MORAN_LEGACY_PRODUCT_FILENAME}.exe"')
    // 제품 이름과 같은 APPDATA 폴더는 다른 MoRan 도구의 것일 수 있어 제거기가 건드리지 않는다.
    expect(readFileSync(new URL('../installer/uninstall.nsh', import.meta.url), 'utf8')).not.toContain('$APPDATA\\${PRODUCT_FILENAME}')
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

describe('MoRanCode 패키징 환경', () => {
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
