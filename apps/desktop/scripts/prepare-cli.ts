/** Package terminal launch scripts that reuse the installed Electron runtime. */

import { chmodSync, copyFileSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { MORAN_COMMAND_NAME } from './moran-app.mjs'

/**
 * Copy the platform launcher into the application's public command directory.
 * @param destination - Physical runtime/cli directory prepared for the application.
 * @param platform - Target Desktop operating system.
 * @param launcher - MoRan: launcher name under `cli/` and in `bin/`; defaults to `morancode`,
 *   whose launcher starts the MoRanCode Desktop executable.
 */
export function prepareDesktopCli(destination: string, platform: 'darwin' | 'win32', launcher: string = MORAN_COMMAND_NAME): void {
  // MoRan: the launcher name is a parameter so the packaged command directory holds only `morancode`.
  const name = platform === 'win32' ? `${launcher}.cmd` : launcher
  const command = join(destination, 'bin', name)
  mkdirSync(join(destination, 'bin'), { recursive: true })
  copyFileSync(join(import.meta.dirname, '..', 'cli', name), command)
  if (platform === 'darwin') chmodSync(command, 0o755)
}
