import { readInstallerLocales, renderInstallerStrings } from './installer-locales.mjs'
import { officePackageDirectories } from '../../../scripts/libreoffice-packages.mjs'
import { createHash, X509Certificate } from 'node:crypto'
import { lstatSync, readdirSync, readFileSync } from 'node:fs'
import { readFile, writeFile } from 'node:fs/promises'
import { dirname, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import {
  resolveDesktopAppId,
  resolveMacOSNotarizationEnvironment,
  resolveMacOSSigningEnvironment,
} from './desktop-release-environment.mjs'
import { notarizeMacOSDiskImageArtifact } from './notarize-macos-disk-images.mjs'
import { verifyMacOSDiskImageSignature, verifyMacOSSignatureAfterSign } from './verify-macos-signature.mjs'
import {
  createWindowsTokenSigner,
  installWindowsNsisBootstrapSigner,
  resolveWindowsUpdatePublisher,
  scrubWindowsSigningEnvironment,
  windowsSignerOptions,
} from './windows-sign.mjs'
import { resolveDesktopBuildCommit } from './desktop-build-commit.mjs'
import { desktopArtifactOutput, desktopTargetBuildPaths, resolveDesktopBuildTarget } from './desktop-build-paths.mjs'
import { installWindowsDirectoryInstaller } from './windows-directory-installer.mjs'
import { preserveWindowsRuntimeSignature, signWindowsCode } from './windows-runtime-signature.mjs'
// MoRan: 요금이 붙는 서명 방식에서는 빌더 서명 앞에 서명 캐시를 둔다.
import { createWindowsBuildSigner, openWindowsSignatureCache, windowsSigningIsMetered } from './windows-build-signer.mjs'
import { prepareWindowsAsarUnpack, verifyWindowsAsarUnpack } from './windows-asar-unpack.mjs'
import { recordPackagingEvent } from './packaging-run.mjs'
import {
  resolveMacOSAppUpdateFeed,
  verifyMacOSAppUpdateConfig,
  writeMacOSAppUpdateConfig,
} from './macos-app-update-config.mjs'
// MoRan: 식별 정보와 앱 버전을 한곳(moran-app.mjs)에서 읽는다.
import {
  MORAN_APP_VERSION, MORAN_ARTIFACT_PREFIX, MORAN_DESCRIPTION, MORAN_MICROPHONE_USAGE, MORAN_PACKAGE_NAME, MORAN_PRODUCT_NAME,
  MORAN_PUBLISHER, MORAN_URL_SCHEME,
} from './moran-app.mjs'
// MoRan: 자동 업데이트 피드 주소.
import { resolveMoranUpdateFeed } from './moran-update-feed.mjs'

/**
 * Verify the complete optional model directory before electron-builder copies it.
 * @param {NodeJS.ProcessEnv} env - Packaging environment.
 * @param {string} repoRoot - Checkout containing the trusted model lock.
 * @returns {{from: string, to: string}[]} Verified model resources for this build.
 */
export function resolvePrivacyEngineExtraResources(env, repoRoot = resolve(import.meta.dirname, '../../..')) {
  if (env.MORAN_PRIVACY_BUNDLE_MODEL !== '1') return []
  const pkg = join(repoRoot, 'packages/moran/privacy-shield')
  const lock = JSON.parse(readFileSync(join(pkg, 'runtime/model-lock.json'), 'utf8'))
  const safeName = name => typeof name === 'string' && /^[a-zA-Z0-9_][a-zA-Z0-9_.-]*$/u.test(name)
  if (lock.schema !== 'moran-privacy-model-lock/1' || !safeName(lock.modelName)
    || lock.files.filter(file => file.requiredOffline === true).length !== 4) {
    throw new Error('Privacy Shield: invalid model-lock.json')
  }
  const from = resolve(env.MORAN_PRIVACY_BUNDLED_MODEL_DIR || join(pkg, 'models', lock.modelName))
  const pins = new Map()
  const folders = new Set()
  for (const pin of lock.files) {
    const parts = pin.path.split('/')
    if (!parts.every(safeName) || pins.has(pin.path)) throw new Error('Privacy Shield: unsafe model path')
    pins.set(pin.path, pin)
    for (let i = 1; i < parts.length; i++) folders.add(parts.slice(0, i).join('/'))
  }
  // The builder copies the whole tree. Reject unlisted files and check each directory before descending.
  function verifyDirectory(path, prefix) {
    if (!lstatSync(path).isDirectory()) throw new Error(`Privacy Shield: invalid model directory or symlink: ${path}`)
    for (const name of readdirSync(path)) {
      const key = prefix + name
      const file = join(path, name)
      if (folders.has(key)) {
        verifyDirectory(file, `${key}/`)
        continue
      }
      const pin = pins.get(key)
      const stat = lstatSync(file)
      if (!pin || !stat.isFile()) throw new Error(`Privacy Shield: unexpected model file or symlink: ${key}`)
      if (stat.size !== pin.bytes || createHash('sha256').update(readFileSync(file)).digest('hex') !== pin.sha256) {
        throw new Error(`Privacy Shield: model size or SHA-256 mismatch: ${key}`)
      }
      pins.delete(key)
    }
  }
  verifyDirectory(from, '')
  for (const pin of pins.values()) {
    if (pin.requiredOffline) throw new Error(`Privacy Shield: missing model file: ${pin.path}`)
  }
  return [{ from, to: `models/${lock.modelName}` }]
}

/**
 * Create electron-builder configuration from one release environment.
 * @param {NodeJS.ProcessEnv} env - Packaging environment.
 * @param {NodeJS.Platform} hostPlatform - Build-host platform used when no explicit target is present.
 * @param {string} hostArch - Build-host architecture used when no explicit target is present.
 * @param {string | undefined} preparedRuntime - Verified private dsh tree for installed-update qualification; ordinary releases use the target tree.
 * @param {string | undefined} preparedRuntimeVersion - Version that private tree declares, which qualification rewrites away from the product version.
 * @returns {object} electron-builder configuration.
 */
export function createElectronBuilderConfig(
  env = process.env,
  hostPlatform = process.platform,
  hostArch = process.arch,
  preparedRuntime = undefined,
  preparedRuntimeVersion = undefined,
) {
  const appId = resolveDesktopAppId(env)
  const targetPlatform = env.DSH_DESKTOP_TARGET_PLATFORM
  const resolvedPlatform = targetPlatform ?? hostPlatform
  const resolvedArch = env.DSH_DESKTOP_TARGET_ARCH ?? hostArch
  if (env.DSH_DESKTOP_UNSIGNED !== undefined && !['0', '1'].includes(env.DSH_DESKTOP_UNSIGNED)) {
    throw new Error('desktop package: DSH_DESKTOP_UNSIGNED must be 0 or 1')
  }
  const unsigned = env.DSH_DESKTOP_UNSIGNED === '1'
  const skipNotarization = env.DSH_DESKTOP_MACOS_SKIP_NOTARIZATION === '1'
  if (env.DSH_DESKTOP_MACOS_SKIP_NOTARIZATION !== undefined && !['0', '1'].includes(env.DSH_DESKTOP_MACOS_SKIP_NOTARIZATION)) {
    throw new Error('desktop package: DSH_DESKTOP_MACOS_SKIP_NOTARIZATION must be 0 or 1')
  }
  if (skipNotarization && (unsigned || resolvedPlatform !== 'darwin')) throw new Error('Skipping notarization requires a signed macOS build')
  const packagesMacOS = targetPlatform === 'darwin' || (targetPlatform === undefined && hostPlatform === 'darwin')
  const packagesWindows = resolvedPlatform === 'win32'
  // MoRan: DeepSeek 강제 업데이트 정책을 어떤 빌드에도 싣지 않는다. 정책 환경 변수 없이 빌드된다.
  const policy = undefined
  if (resolvedPlatform === 'win32') installWindowsDirectoryInstaller()
  const macOSSigning = packagesMacOS && !unsigned ? resolveMacOSSigningEnvironment(env) : undefined
  if (packagesMacOS && !unsigned && !skipNotarization) resolveMacOSNotarizationEnvironment(env)
  const buildPaths = desktopTargetBuildPaths(resolveDesktopBuildTarget(env, hostPlatform, hostArch), env)
  const output = desktopArtifactOutput(buildPaths, { unsigned, skipNotarization })
  let primaryRuntimeDestination
  let dshDestination
  let windowsCode = []
  const unpack = ['**/*.{node,dylib,dll,so,exe}', '**/*.so.*', '**/spawn-helper', '**/@vscode/ripgrep-*/bin/rg',
    '**/rhwp', '**/rhwp.exe',
    '**/moran-privacy-engine', '**/moran-privacy-engine.exe',
    `**/node_modules/@morancode/privacy-shield/bin/${resolvedPlatform}-${resolvedArch}/**/*`,
    `**/node_modules/@deepseek-ai/libreoffice-kit-${resolvedPlatform}-${resolvedArch}/**/*`,
    // LaunchServices opens the Computer Use helper as an application, so every file of its bundles stays on disk.
    // Both architectures ship: they form one notarized payload whose manifest staging verifies as a whole.
    '**/node_modules/@deepseek-ai/dsh-experimental-cua-macos/native/bin/**/*']
  const preserveSignature = async path => {
    for (const [sourceRoot, destinationRoot] of [[join(buildPaths.runtime, 'primary-runtime'), primaryRuntimeDestination], [buildPaths.dsh, dshDestination]]) {
      if (destinationRoot !== undefined && await preserveWindowsRuntimeSignature(path, {
        sourceRoot, destinationRoot, runDirectory: env.DSH_DESKTOP_PACKAGING_RUN_DIR,
      })) return true
    }
    return false
  }
  // MoRan: SSL.com eSigner 는 서명마다 요금이 붙는다. 그 방식에서는 빌더가 서명하는 파일도 서명 캐시에서 꺼내 쓴다
  // (Electron 의 dll, elevate.exe, 7za.exe 는 판이 바뀌어도 바이트가 같다). 이 빌드가 새로 만드는 산출물(앱 실행 파일,
  // 설치 파일, 제거 프로그램)은 같은 커밋을 다시 만들어도 바이트가 달라 캐시에 맞을 일이 없고(예행 49255854372) 캐시만
  // 불리므로 캐시 없이 서명한다. USB 토큰은 업스트림 그대로다.
  const metered = packagesWindows && !unsigned && windowsSigningIsMetered(env.DSH_DESKTOP_WINDOWS_SIGNER)
  let applicationExecutable
  const sameFile = (left, right) => resolve(left).toLowerCase() === resolve(right).toLowerCase()
  const builtByThisBuild = path => (applicationExecutable !== undefined && sameFile(path, applicationExecutable))
    || sameFile(dirname(path), output.directory)
  const directWindowsSigner = packagesWindows && !unsigned
    ? createWindowsTokenSigner({ ...windowsSignerOptions(env), ...(metered ? {} : { preserveSignature }) })
    : undefined
  const windowsSigner = directWindowsSigner !== undefined && metered
    ? createWindowsBuildSigner({
        sign: directWindowsSigner, preserve: preserveSignature, uncached: builtByThisBuild,
        open: () => openWindowsSignatureCache({ environment: env, sign: directWindowsSigner,
          record: event => recordPackagingEvent(env.DSH_DESKTOP_PACKAGING_RUN_DIR, event) }),
      })
    : directWindowsSigner
  // MoRan: 부트스트랩 서명은 빌드 기계의 코드 무결성 정책 때문에 하는 것이고 임시 파일에만 붙는다. 호스팅 러너에는 그런 정책이
  // 없으므로(unsigned 빌드가 같은 임시 파일을 서명 없이 돌린다) 요금이 붙는 방식에서는 하지 않는다.
  if (windowsSigner !== undefined && !metered) {
    installWindowsNsisBootstrapSigner({ sign: windowsSigner })
  }
  // MoRan: download.deepseek.com 피드는 싣지 않는다. 서명된 Windows 빌드는 dl.moran.school 피드를 싣고,
  // 서명된 macOS는 MORAN_DESKTOP_UPDATE_FEED_URL을 줄 때만 싣는다(서명 없는 빌드를 비롯해 그 밖에는 app-update.yml 쓰기·검증도 건너뛴다). scripts/moran-update-feed.mjs
  const update = resolveMoranUpdateFeed(env, resolvedPlatform, resolvedArch, unsigned)
  if (preparedRuntime !== undefined) buildPaths.dsh = preparedRuntime
  // electron-builder merges extraMetadata into the packaged manifest, so a build version here reaches
  // the artifact names, the update feed, and the installed app.getVersion() the updater compares against.
  const productVersion = JSON.parse(readFileSync(fileURLToPath(new URL('../package.json', import.meta.url)), 'utf8')).version
  const packaged = resolveDesktopBuildCommit(env)
  return {
    appId,
    // MoRan: 제품 이름과 스킴.
    protocols: [{ name: MORAN_PRODUCT_NAME, schemes: [MORAN_URL_SCHEME] }],
    extraMetadata: {
      dshDesktopAppId: appId,
      dshDesktopUpdateChannel: update?.channel ?? 'nightly',
      ...(policy === undefined ? {} : { dshMandatoryUpdatePolicy: policy }),
      // MoRan: 앱 버전은 dsh 버전과 따로 간다. dsh 쪽 검사는 런타임 설명서의 dsh 버전(productVersion)을 본다.
      name: MORAN_PACKAGE_NAME,
      version: MORAN_APP_VERSION,
      description: MORAN_DESCRIPTION,
      ...packaged === undefined ? {} : { dshBuildCommit: packaged.commit, dshBuildDirty: packaged.dirty },
    },
    // MoRan: 제품 이름과 발행자.
    productName: MORAN_PRODUCT_NAME,
    copyright: `Copyright © ${new Date().getFullYear()} ${MORAN_PUBLISHER}`,
    // Unsigned builds carry their own suffix so a shared file can never pass for a release artifact.
    // MoRan: 산출물 이름.
    artifactName: `${MORAN_ARTIFACT_PREFIX}-\${version}-\${os}-\${arch}${output.suffix}.\${ext}`,
    directories: { output: output.directory },
    asar: true,
    electronDist: buildPaths.electron,
    electronFuses: { runAsNode: true },
    beforeBuild: async () => {
      if (resolvedPlatform !== 'win32') return true
      await promisify(execFile)('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File',
        fileURLToPath(new URL('./prepare-windows-installer.ps1', import.meta.url)),
        '-OutputDirectory', join(buildPaths.root, 'installer-ui')], {
        env: scrubWindowsSigningEnvironment(env), windowsHide: true,
      })
      await writeFile(join(buildPaths.root, 'installer-ui', 'strings.nsh'), renderInstallerStrings(readInstallerLocales()), 'utf8')
      if (windowsSigner !== undefined) {
        await windowsSigner({ path: join(buildPaths.root, 'installer-ui', 'window-frame.dll'), hash: 'sha256', isNest: false })
      }
      // A falsy result tells electron-builder to omit its production node_modules collection.
      return true
    },
    files: [
      'lib/main.js',
      'lib/operation-report-worker.js',
      'lib/welcome/**/*',
      'lib/preload-app.cjs',
      'lib/preload-mandatory.cjs',
      'lib/preload-platform-account.cjs',
      'lib/preload-update-dialog.cjs',
      'lib/preload-welcome.cjs',
      'renderer/**/*',
      'package.json',
      '!node_modules/**/*.{js,cjs,mjs,ts,cts,mts,css}.map',
      '!node_modules/**/*.tsbuildinfo',
      { from: buildPaths.dsh, to: 'dsh', filter: ['**/*'] },
      // electron-builder excludes a source directory's root node_modules.
      { from: join(buildPaths.dsh, 'node_modules'), to: 'dsh/node_modules', filter: ['**/*'] },
    ],
    asarUnpack: unpack,
    extraResources: [
      { from: buildPaths.runtime, to: 'runtime' },
      { from: fileURLToPath(new URL('../resources/icon-windows.png', import.meta.url)), to: 'icon.png' },
      // Windows tray bitmaps; macOS keeps the Dock and ships no menu bar icon.
      ...(packagesWindows ? [{ from: fileURLToPath(new URL('../resources/tray-windows.ico', import.meta.url)), to: 'tray.ico' }] : []),
      // MoRan: 저장소 루트의 MIT 고지와 제3자 고지를 resourcesPath 바로 아래에 싣는다.
      { from: fileURLToPath(new URL('../../../LICENSE', import.meta.url)), to: 'LICENSE' },
      { from: fileURLToPath(new URL('../../../THIRD_PARTY_NOTICES.md', import.meta.url)), to: 'THIRD_PARTY_NOTICES.md' },
      ...resolvePrivacyEngineExtraResources(env),
    ],
    mac: {
      // MoRan: 16·32px 칸을 따로 그린 .icns(apps/desktop/scripts/moran-icons.ts). 1024 PNG에서 줄이면 작은 칸의 점이 메워진다.
      icon: fileURLToPath(new URL('../resources/icon-macos.icns', import.meta.url)),
      category: 'public.app-category.developer-tools',
      // macOS matches the application locale against this bundle, not Electron Framework resources.
      extendInfo: {
        // MoRan: 한국어 번들 언어와 마이크 사용 설명.
        CFBundleLocalizations: ['en', 'ko', 'zh_CN', 'ja', 'es', 'fr', 'de', 'ru', 'pt'],
        NSMicrophoneUsageDescription: MORAN_MICROPHONE_USAGE,
      },
      // Ad-hoc signing keeps the modified Electron executable runnable without a Developer ID.
      identity: unsigned ? '-' : macOSSigning?.signingIdentity,
      forceCodeSigning: !unsigned,
      hardenedRuntime: true,
      entitlements: fileURLToPath(new URL('./macos-entitlements.plist', import.meta.url)),
      entitlementsInherit: fileURLToPath(new URL('./macos-entitlements.plist', import.meta.url)),
      // Prepared runtime files retain their signatures; PAK resources are sealed by their enclosing bundle.
      signIgnore: ['/Contents/Resources/app\\.asar\\.unpacked/dsh(?:/|$)', '/Contents/Resources/runtime/primary-runtime(?:/|$)', '\\.pak$'],
      notarize: !unsigned && !skipNotarization,
      target: unsigned ? ['dmg'] : ['dmg', 'zip'],
    },
    dmg: {
      format: 'ULMO',
      sign: !unsigned,
      writeUpdateInfo: false,
    },
    beforePack: async context => {
      const office = await officePackageDirectories(buildPaths.dsh, { platform: resolvedPlatform, arch: resolvedArch })
      const patterns = office.map(directory => `**/${relative(buildPaths.dsh, directory).split(sep).join('/')}/**/*`)
      const existing = context.packager.config.asarUnpack ?? []
      context.packager.config.asarUnpack = [...(typeof existing === 'string' ? [existing] : existing), ...patterns]
      if (packagesWindows) windowsCode = await prepareWindowsAsarUnpack(context, buildPaths.dsh)
      if (windowsSigner !== undefined) {
        applicationExecutable = join(context.appOutDir, `${context.packager.appInfo.productFilename}.exe`)
        primaryRuntimeDestination = join(context.appOutDir, 'resources', 'runtime', 'primary-runtime')
        dshDestination = join(context.appOutDir, 'resources', 'app.asar.unpacked', 'dsh')
      }
      if (policy === undefined) return
      const { resolveDesktopPolicyConfig } = await import('../lib/types/mandatory-update-policy.js')
      resolveDesktopPolicyConfig(policy)
    },
    afterPack: async context => {
      const { verifyDesktopRuntime } = await import('../lib/types/runtime-tree.js')
      const resourcesDir = context.packager.getResourcesDir(context.appOutDir)
      if (resolvedPlatform === 'darwin' && update !== undefined) {
        await writeMacOSAppUpdateConfig(resourcesDir, resolveMacOSAppUpdateFeed(context.packager.config.publish),
          context.packager.appInfo.updaterCacheDirName)
      }
      // The bundled runtime declares whichever version prepared it: the product version for an ordinary
      // release, and a rewritten one for installed-update qualification.
      await verifyDesktopRuntime(buildPaths.dsh,
        preparedRuntimeVersion ?? productVersion, { platform: resolvedPlatform, arch: resolvedArch })
      // Unsigned Windows builds skip electron-builder's afterSign hook.
      if (packagesWindows && unsigned) await verifyWindowsAsarUnpack(buildPaths.dsh, resourcesDir, windowsCode)
    },
    afterSign: async context => {
      if (windowsSigner !== undefined) {
        await signWindowsCode(context.appOutDir, {
          thumbprint: new X509Certificate(await readFile(env.DSH_DESKTOP_WINDOWS_CER_FILE)).fingerprint.replaceAll(':', ''),
          sign: windowsSigner,
          record: event => recordPackagingEvent(env.DSH_DESKTOP_PACKAGING_RUN_DIR, event),
        })
        await verifyWindowsAsarUnpack(buildPaths.dsh, context.packager.getResourcesDir(context.appOutDir), windowsCode)
      }
      if (context.electronPlatformName !== 'darwin' || unsigned) return
      const appPath = join(context.appOutDir, `${context.packager.appInfo.productFilename}.app`)
      if (update !== undefined) {
        await verifyMacOSAppUpdateConfig(appPath, resolveMacOSAppUpdateFeed(context.packager.config.publish),
          context.packager.appInfo.updaterCacheDirName)
      }
      verifyMacOSSignatureAfterSign(context, macOSSigning ?? resolveMacOSSigningEnvironment(env))
    },
    artifactBuildCompleted: artifact => {
      if (unsigned || !artifact.file.endsWith('.dmg')) return
      if (skipNotarization) {
        verifyMacOSDiskImageSignature(artifact.file, macOSSigning ?? resolveMacOSSigningEnvironment(env))
        return
      }
      return notarizeMacOSDiskImageArtifact(
        artifact,
        env,
        macOSSigning ?? resolveMacOSSigningEnvironment(env),
      )
    },
    win: {
      // MoRan: 16~32px 칸을 따로 그린 .ico(apps/desktop/scripts/moran-icons.ts).
      icon: fileURLToPath(new URL('../resources/icon-windows.ico', import.meta.url)),
      forceCodeSigning: !unsigned,
      signtoolOptions: {
        sign: windowsSigner,
        publisherName: windowsSigner === undefined ? undefined : resolveWindowsUpdatePublisher(env.DSH_DESKTOP_WINDOWS_CER_FILE),
        signingHashAlgorithms: ['sha256'],
      },
      target: ['nsis'],
    },
    linux: {
      category: 'Development',
      target: ['AppImage'],
    },
    nsis: {
      uninstallDisplayName: '${productName}',
      installerSidebar: join(buildPaths.root, 'installer-ui', 'uninstaller-sidebar.bmp'),
      uninstallerSidebar: join(buildPaths.root, 'installer-ui', 'uninstaller-sidebar.bmp'),
      include: fileURLToPath(new URL('./installer.nsh', import.meta.url)),
      oneClick: false,
      perMachine: false,
      allowElevation: false,
      allowToChangeInstallationDirectory: false,
      // MoRan: 설치기·제거기는 영어·한국어를 함께 낸다(한국어 Windows는 한국어, 영문 심사 VM 및 그 밖의 Windows는 영어).
      installerLanguages: ['en_US', 'ko_KR'],
      differentialPackage: true,
    },
    detectUpdateChannel: false,
    publish: update === undefined ? null : [{ provider: 'generic', url: update.publicUrl, channel: update.channel }],
  }
}
