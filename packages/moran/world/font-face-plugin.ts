/**
 * Build-time source of the square's `@font-face` stylesheet. Resolves the virtual module `moran:world-font-face` to a
 * default-exported CSS string with the two Galmuri11 faces (regular 400, bold 700), each `src` a base64 data URI from
 * the package's `fonts/` (OFL in `fonts/Galmuri-OFL.txt`). Client plugin assets cannot carry fonts (the asset route
 * serves images only), so the faces ship inside the bundle, as desktop-theme ships KoPub and Fredoka.
 * The family name belongs to this package alone: only text inside the square uses it.
 */
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { WORLD_FONT_FAMILY } from './src/client/font-family.ts'

/** Virtual module id imported by the client entry. */
export const FONT_FACE_MODULE = 'moran:world-font-face'

const RESOLVED = `\0${FONT_FACE_MODULE}`

/**
 * Create the rolldown plugin that emits the face stylesheet.
 * @param packageDir - the package directory holding `fonts/`.
 * @returns a rolldown plugin answering {@link FONT_FACE_MODULE}.
 */
export function galmuriFontFacePlugin(packageDir: string) {
  const faces = [
    { file: join(packageDir, 'fonts', 'Galmuri11.woff2'), weight: 400 },
    { file: join(packageDir, 'fonts', 'Galmuri11-Bold.woff2'), weight: 700 },
  ]
  return {
    name: 'moran-world-font-face',
    resolveId(source: string) {
      return source === FONT_FACE_MODULE ? RESOLVED : null
    },
    async load(this: { addWatchFile(id: string): void }, id: string) {
      if (id !== RESOLVED) return null
      let css = ''
      for (const face of faces) {
        this.addWatchFile(face.file)
        const base64 = (await readFile(face.file)).toString('base64')
        css += `@font-face{font-family:'${WORLD_FONT_FAMILY}';src:url(data:font/woff2;base64,${base64}) format('woff2');`
          + `font-weight:${face.weight};font-style:normal;font-display:swap}`
      }
      return `export default ${JSON.stringify(css)};`
    },
  }
}
