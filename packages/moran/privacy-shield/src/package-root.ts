/**
 * Package root discovery that resolves bundled `runtime/` and `bin/` assets
 * identically from TypeScript sources (`src/`) and bundled artifacts (`lib/`).
 * @module @morancode/privacy-shield/package-root
 */

import { existsSync, readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'

let cachedRoot: string | undefined

/**
 * Locate the root directory of `@morancode/privacy-shield`.
 * @returns absolute path to the `@morancode/privacy-shield` package root directory.
 */
export function packageRootDir(): string {
  if (cachedRoot !== undefined) return cachedRoot
  let current = resolve(import.meta.dirname)
  for (let depth = 0; depth < 6; depth += 1) {
    const pkgPath = join(current, 'package.json')
    if (existsSync(pkgPath)) {
      try {
        const raw = JSON.parse(readFileSync(pkgPath, 'utf8')) as { name?: unknown }
        if (raw.name === '@morancode/privacy-shield') {
          cachedRoot = current
          return current
        }
      } catch {
        // Ignore unreadable package.json while walking upward.
      }
    }
    if (existsSync(join(current, 'runtime', 'model-lock.json')) || existsSync(join(current, 'runtime', 'engine-lock.json'))) {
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
