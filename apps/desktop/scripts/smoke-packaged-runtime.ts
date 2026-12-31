/** Validate the assembled application, including native Office conversion outside ASAR. */
import { join } from 'node:path'
import { parseArgs } from 'node:util'
import { desktopArtifactOutput, resolveDesktopBuildTarget, resolveDesktopTargetBuildPaths } from './desktop-build-paths.mjs'
import { readDesktopRuntime, verifyDesktopRuntime } from '../src/runtime-tree.ts'
import { verifyWindowsCode } from './windows-runtime-signature.mjs'
import { smokePrivacyEngineBinary } from './privacy-engine-packaging.ts'
import { smokePreparedRuntime } from './smoke-prepared-runtime.ts'
import { resolveDesktopPackageTarget } from './package-target.ts'
// MoRan: 앱 번들과 실행 파일 이름.
import { MORAN_MACOS_APP, MORAN_MACOS_EXECUTABLE, MORAN_WINDOWS_EXECUTABLE } from './moran-app.mjs'

const paths = resolveDesktopTargetBuildPaths()
const { values } = parseArgs({ options: { unsigned: { type: 'boolean', default: false }, 'skip-notarization': { type: 'boolean', default: false } }, allowPositionals: false })
const target = resolveDesktopBuildTarget()
const windows = target === 'win-x64'
const artifacts = desktopArtifactOutput(paths, { unsigned: values.unsigned, skipNotarization: values['skip-notarization'] }).directory
const application = windows ? join(artifacts, 'win-unpacked')
  // MoRan: 앱 번들 이름.
  : join(artifacts, target === 'mac-arm64' ? 'mac-arm64' : 'mac', MORAN_MACOS_APP, 'Contents')
const resources = join(application, windows ? 'resources' : 'Resources')
// MoRan: 실행 파일 이름.
const executable = windows ? join(application, MORAN_WINDOWS_EXECUTABLE) : join(application, 'MacOS', MORAN_MACOS_EXECUTABLE)
const descriptor = await verifyDesktopRuntime(paths.dsh, readDesktopRuntime(paths.dsh).release.version,
  resolveDesktopPackageTarget(target))
if (windows && !values.unsigned) await verifyWindowsCode(application)
await smokePreparedRuntime(join(resources, 'app.asar', 'dsh'), executable, join(resources, 'runtime'), descriptor)
await smokePrivacyEngineBinary(join(resources, 'app.asar', 'dsh'), resolveDesktopPackageTarget(target), process.env)
