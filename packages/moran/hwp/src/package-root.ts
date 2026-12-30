/**
 * Package root discovery that resolves bundled `assets/`, `skills/`, and `bin/`
 * identically from TypeScript sources (`src/`) and bundled artifacts (`lib/`).
 * @module @morancode/hwp/package-root
 */

import { existsSync, readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'

let cachedRoot: string | undefined

/**
 * Locate the root directory of `@morancode/hwp`.
 * Walks upward from `import.meta.dirname` until finding the owning `package.json`
 * (or an ancestor containing `assets/presets` or `skills`).
 * @returns absolute path to the `@morancode/hwp` package root directory.
 */
export function packageRootDir(): string {
  if (cachedRoot !== undefined) return cachedRoot
  let current = resolve(import.meta.dirname)
  for (let depth = 0; depth < 6; depth += 1) {
    const pkgPath = join(current, 'package.json')
    if (existsSync(pkgPath)) {
      try {
        const raw = JSON.parse(readFileSync(pkgPath, 'utf8')) as { name?: unknown }
        if (raw.name === '@morancode/hwp') {
          cachedRoot = current
          return current
        }
      } catch {
        // Ignore unreadable package.json while walking up ancestors.
      }
    }
    if (existsSync(join(current, 'assets', 'presets')) || existsSync(join(current, 'skills'))) {
      cachedRoot = current
      return current
    }
    const parent = dirname(current)
    if (parent === current) break
    current = parent
  }
  cachedRoot = resolve(import.meta.dirname, '..')
  return cachedRoot
}
