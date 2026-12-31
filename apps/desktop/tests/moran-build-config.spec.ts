import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { AppInfo, Packager } from 'app-builder-lib'
import { describe, expect, it } from 'vitest'
import { createElectronBuilderConfig } from '../scripts/electron-builder-config.mjs'
import { localMacOSPackageEnvironment, validateDesktopPackageEnvironment } from '../scripts/desktop-package-environment.mjs'
import { readInstallerLocales, renderInstallerStrings } from '../scripts/installer-locales.mjs'
import {
  MORAN_APP_ID, MORAN_APP_VERSION, MORAN_DESCRIPTION, MORAN_PACKAGE_NAME, MORAN_PRODUCT_NAME, moranArtifactName,
} from '../scripts/moran-app.mjs'
import { moranPackages } from '../scripts/moran-packages.ts'
import { desktopRuntimeFileExclusion } from '../scripts/runtime-file-policy.ts'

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

  it('제품 이름·스킴·발행자·산출물 이름이 MoRanCode다', () => {
    const config = unsignedConfig('darwin')
    expect(config.protocols).toEqual([{ name: MORAN_PRODUCT_NAME, schemes: ['morancode'] }])
    expect(config.artifactName.startsWith('morancode-${version}-${os}-${arch}')).toBe(true)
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
    expect(MORAN_DESCRIPTION).toBe('MoRanCode')
    expect(config.extraMetadata.description).toBe(MORAN_DESCRIPTION)
    expect(new AppInfo(Object.defineProperties(new Packager({ projectDir: tmpdir() }), {
      config: { value: config }, metadata: { value: { ...metadata as object, ...config.extraMetadata } },
    }), undefined).description).toBe(MORAN_DESCRIPTION)
    expect(appInfo.copyright).toBe(`Copyright © ${String(new Date().getFullYear())} MoRan`)
    expect(moranArtifactName(MORAN_APP_VERSION, 'mac-arm64', '-unsigned', 'dmg')).toBe(`morancode-${MORAN_APP_VERSION}-mac-arm64-unsigned.dmg`)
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

  it('Windows 설치기·제거기는 영어 기본 fallback과 한국어를 함께 싣는다', () => {
    const config = unsignedConfig('win32')
    expect(config.nsis.installerLanguages).toEqual(['en_US', 'ko_KR'])
    const require = createRequire(import.meta.url)
    const { LangConfigurator, createAddLangsMacro } = require('app-builder-lib/out/targets/nsis/nsisLang.js') as {
      LangConfigurator: new (options: { installerLanguages: readonly string[] }) => object
      createAddLangsMacro: (generator: { macro: (name: string, lines: string[]) => void }, languages: object) => void
    }
    let emitted: string[] = []
    createAddLangsMacro({ macro: (_name, lines) => { emitted = lines } },
      new LangConfigurator({ installerLanguages: config.nsis.installerLanguages }))
    expect(emitted).toEqual(['!insertmacro MUI_LANGUAGE "English"', '!insertmacro MUI_LANGUAGE "Korean"'])
    const strings = renderInstallerStrings(readInstallerLocales())
    expect(strings).toContain('!ifdef LANG_ENGLISH\n')
    expect(strings).toContain('!ifdef LANG_KOREAN\n')
  })

  it('대상 플랫폼 밖의 libreoffice-kit frame-forwarding prebuild를 런타임에서 뺀다', () => {
    const win = { platform: 'win32' as const, arch: 'x64' }
    const mac = { platform: 'darwin' as const, arch: 'arm64' }
    expect(desktopRuntimeFileExclusion(
      '@deepseek-ai/libreoffice-kit/frame-forwarding/prebuilds/darwin-arm64/frame-forwarding.node', win, 'win32-x64',
    )).toBeDefined()
    expect(desktopRuntimeFileExclusion(
      '@deepseek-ai/libreoffice-kit/frame-forwarding/prebuilds/darwin-x64/frame-forwarding.node', win, 'win32-x64',
    )).toBeDefined()
    expect(desktopRuntimeFileExclusion(
      '@deepseek-ai/libreoffice-kit/frame-forwarding/prebuilds/win32-arm64/frame-forwarding.node', win, 'win32-x64',
    )).toBeDefined()
    expect(desktopRuntimeFileExclusion(
      '@deepseek-ai/libreoffice-kit/frame-forwarding/prebuilds/darwin-arm64', win, 'win32-x64',
    )).toBeDefined()
    expect(desktopRuntimeFileExclusion(
      'outer\\node_modules\\@deepseek-ai\\libreoffice-kit\\frame-forwarding\\prebuilds\\darwin-x64\\frame-forwarding.node', win, 'win32-x64',
    )).toBeDefined()
    expect(desktopRuntimeFileExclusion(
      '@deepseek-ai/libreoffice-kit/frame-forwarding/prebuilds', win, 'win32-x64',
    )).toBeUndefined()
    expect(desktopRuntimeFileExclusion(
      '@deepseek-ai/libreoffice-kit/frame-forwarding/prebuilds/win32-x64/frame-forwarding.node', win, 'win32-x64',
    )).toBeUndefined()
    expect(desktopRuntimeFileExclusion(
      '@deepseek-ai/libreoffice-kit/frame-forwarding/index.mjs', win, 'win32-x64',
    )).toBeUndefined()
    expect(desktopRuntimeFileExclusion(
      '@deepseek-ai/libreoffice-kit/frame-forwarding/prebuilds/darwin-arm64/frame-forwarding.node', mac, 'darwin-arm64',
    )).toBeUndefined()
    expect(desktopRuntimeFileExclusion(
      '@deepseek-ai/libreoffice-kit/frame-forwarding/prebuilds/win32-x64/frame-forwarding.node', mac, 'darwin-arm64',
    )).toBeDefined()
    expect(desktopRuntimeFileExclusion(
      '@deepseek-ai/libreoffice-kit/frame-forwarding/prebuilds/darwin-x64/frame-forwarding.node', mac, 'darwin-arm64',
    )).toBeDefined()
  })

  it('Windows 제거 스크립트가 업데이트 가드 뒤에서 소유권이 맞는 morancode:// 프로토콜 키만 지운다', () => {
    const script = readFileSync(new URL('../installer/uninstall.nsh', import.meta.url), 'utf8')
    expect(script).toContain('Function un.CleanProtocol')
    expect(script).toContain('ReadRegStr $0 HKCU "Software\\Classes\\morancode\\shell\\open\\command" ""')
    expect(script).toContain('${APP_EXECUTABLE_FILENAME}')
    expect(script).toContain('DeleteRegKey HKCU "Software\\Classes\\morancode"')
    const cleanDataStart = script.indexOf('Function un.CleanData')
    const cleanData = script.slice(cleanDataStart)
    const updatedGuard = cleanData.indexOf('${If} ${isUpdated}')
    const keepDataGuard = cleanData.indexOf('"/KEEP_APP_DATA"')
    const protocolCall = cleanData.indexOf('Call un.CleanProtocol')
    expect(cleanDataStart).toBeGreaterThan(-1)
    expect(updatedGuard).toBeGreaterThan(-1)
    expect(keepDataGuard).toBeGreaterThan(updatedGuard)
    expect(protocolCall).toBeGreaterThan(keepDataGuard)
  })

  it('Windows 설치·제거 스크립트가 이전 <=1.0.150 설치본(MoRanCode Desktop) 업데이트·정리 호환을 지킨다', () => {
    const pathScript = readFileSync(new URL('../installer/path.nsh', import.meta.url), 'utf8')
    expect(pathScript).toContain('!if "${APP_EXECUTABLE_FILENAME}" == "MoRanCode.exe"')
    expect(pathScript).toContain('$INSTDIR\\MoRanCode Desktop.exe')

    const installerScript = readFileSync(new URL('../scripts/installer.nsh', import.meta.url), 'utf8')
    expect(installerScript).toContain('!insertmacro InstallerCheckExecutableRunning "$INSTDIR\\MoRanCode Desktop.exe"')
    expect(installerScript).toContain('WinShell::UninstShortcut "$oldStartMenuLink"')
    expect(installerScript).toContain('WinShell::UninstShortcut "$oldDesktopLink"')

    const uninstallScript = readFileSync(new URL('../installer/uninstall.nsh', import.meta.url), 'utf8')
    expect(uninstallScript).toContain('!if "${PRODUCT_FILENAME}" == "MoRanCode"')
    expect(uninstallScript).toContain('StrCpy $UnTarget "$APPDATA\\MoRanCode Desktop"')
    expect(uninstallScript).toContain('StrCpy $UnTarget "$APPDATA\\morancode-desktop"')
    expect(uninstallScript).toContain('StrCpy $UnTarget "$LOCALAPPDATA\\morancode-desktop-updater"')
    expect(uninstallScript).toContain('!insertmacro un.DeleteProtocolIfMatches "MoRanCode Desktop.exe"')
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

it.each(['darwin', 'win32'] as const)('unpacks the %s privacy sidecar without adding a model by default', (platform) => {
  const config = unsignedConfig(platform)
  const key = platform === 'darwin' ? 'darwin-arm64' : 'win32-x64'
  expect(config.asarUnpack).toEqual(expect.arrayContaining([
    '**/moran-privacy-engine', '**/moran-privacy-engine.exe', `**/node_modules/@morancode/privacy-shield/bin/${key}/**/*`,
  ]))
  expect(config.extraResources.some(entry => entry.to.startsWith('models/'))).toBe(false)
  const env = {
    DSH_DESKTOP_APP_ID: MORAN_APP_ID, DSH_DESKTOP_UNSIGNED: '1', MORAN_PRIVACY_BUNDLE_MODEL: '0',
    MORAN_PRIVACY_BUNDLED_MODEL_DIR: join(tmpdir(), 'missing-privacy-model'),
  }
  const arch = platform === 'darwin' ? 'arm64' : 'x64'
  expect(createElectronBuilderConfig(env, platform, arch).extraResources).toEqual(config.extraResources)
  expect(() => createElectronBuilderConfig({ ...env, MORAN_PRIVACY_BUNDLE_MODEL: '1' }, platform, arch)).toThrow('missing-privacy-model')
})
