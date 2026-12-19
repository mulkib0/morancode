/**
 * Run from the release directory after smoke tests, once per versioned installer.
 * node <repo>/apps/desktop/scripts/sign-moran-update.mjs <installer> <private-key-path>
 * Upload the resulting .sig beside the matching installer before changing latest/VERSION.
 */
import { createHash, sign } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { readFile, writeFile } from 'node:fs/promises'
import { basename } from 'node:path'
import { MORAN_APP_VERSION } from './moran-app.mjs'

const [, , file, key] = process.argv
const name = basename(file)
if (!['win-x64.exe', 'mac-arm64.dmg'].some(target => name === `morancode-desktop-${MORAN_APP_VERSION}-${target}`)) {
  throw new Error('Expected the versioned public installer filename')
}
const hash = createHash('sha256')
for await (const chunk of createReadStream(file)) hash.update(chunk)
const digest = hash.digest('hex')
const signature = sign(null, Buffer.from(`${digest}  ${name}\n`), await readFile(key))
await writeFile(`${file}.sig`, `${digest} ${signature.toString('base64')}`)
