/** 터미널 명령 관리: 설치되는 이름은 morancode이고 원본 dsh의 자리와 소유 기록을 건드리지 않는다. */
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { MORAN_COMMAND_NAME as PACKAGED_NAME, MORAN_MACOS_EXECUTABLE, MORAN_WINDOWS_EXECUTABLE } from '../scripts/moran-app.mjs'
import { prepareDesktopCli } from '../scripts/prepare-cli.ts'
import { inspectFileCommand } from '../src/command-installation.ts'
import { en as upstreamEn, resolveDesktopLocale } from '../src/locale.ts'
import { moranCommandCopy } from '../src/moran/command-copy.ts'
import { MORAN_COMMAND_NAME } from '../src/moran/command-name.ts'

const source = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8')
const roots: string[] = []
afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }) })
function temp(): string {
  const root = mkdtempSync(join(tmpdir(), 'moran-command-'))
  roots.push(root)
  return root
}

describe('명령 이름', () => {
  it('셸과 패키징 스크립트가 같은 이름 morancode를 쓴다', () => {
    expect(MORAN_COMMAND_NAME).toBe('morancode')
    expect(PACKAGED_NAME).toBe(MORAN_COMMAND_NAME)
  })

  it('macOS 링크와 앱 안 실행기는 morancode이고 /usr/local/bin/dsh는 쓰지 않는다', () => {
    const entry = source('../src/command-manager-entry.ts')
    expect(entry).toContain('destination: `/usr/local/bin/${MORAN_COMMAND_NAME}`')
    expect(entry).toContain("join(resources, 'runtime', 'cli', 'bin', MORAN_COMMAND_NAME)")
    expect(entry).not.toContain('/usr/local/bin/dsh')
  })

  it('Windows 경로 검사와 로그인 셸 확인도 morancode를 본다', () => {
    const script = source('../scripts/command-path.ps1')
    expect(script.split("(Join-Path $directory 'morancode.cmd')")).toHaveLength(3)
    expect(script).toContain("('morancode' + $extension)")
    expect(script).not.toContain("'dsh.cmd'")
    expect(script).not.toContain("('dsh' + $extension)")
    const management = source('../src/command-management.ts')
    expect(management).toContain('command -v ${MORAN_COMMAND_NAME}')
    expect(management).toContain('`${MORAN_COMMAND_NAME}.cmd`')
    expect(management).not.toContain('command -v dsh')
  })
})

describe('실행기', () => {
  it('실행기는 MoRanCode Desktop 실행 파일을 띄운다', () => {
    expect(source('../cli/morancode')).toContain(`"$resources/../MacOS/${MORAN_MACOS_EXECUTABLE}" --expose-internals`)
    expect(source('../cli/morancode.cmd')).toContain(`\\${MORAN_WINDOWS_EXECUTABLE}" --expose-internals`)
    expect(source('../cli/morancode')).toContain('"$resources/runtime/cli/moran-cli.js"')
    expect(source('../cli/morancode.cmd')).toContain('"%~dp0..\\moran-cli.js"')
    // 프로필을 띄울 수 있는 Host CLI를 바로 부르지 않는다.
    for (const name of ['morancode', 'morancode.cmd']) expect(source(`../cli/${name}`)).not.toContain('dsh-desktop-host')
    expect(source('../cli/morancode.cmd')).toMatch(/\r\n/u)
  })

  it.each(['darwin', 'win32'] as const)('%s 명령 폴더에는 morancode만 놓인다', (platform) => {
    const cli = join(temp(), 'cli')
    prepareDesktopCli(cli, platform, MORAN_COMMAND_NAME)
    const name = platform === 'win32' ? 'morancode.cmd' : 'morancode'
    expect(readdirSync(join(cli, 'bin'))).toEqual([name])
    if (platform === 'darwin' && process.platform !== 'win32') expect(statSync(join(cli, 'bin', name)).mode & 0o111).not.toBe(0)
  })

  it('런타임 준비는 morancode 실행기를 고른다', () => {
    expect(source('../scripts/prepare-runtime.ts')).toContain('prepareDesktopCli(cli, platform, MORAN_COMMAND_NAME)')
  })
})

describe('소유 기록', () => {
  it('같은 폴더에 있는 원본 dsh의 기록을 읽지 않는다', async () => {
    const root = temp()
    // 읽는다면 깨진 기록 때문에 EOWNERSHIP으로 던진다.
    writeFileSync(join(root, '.dsh-desktop-command.json'), 'not a morancode record')
    const state = await inspectFileCommand({ destination: join(root, MORAN_COMMAND_NAME), launcher: join(root, 'launcher'), linkHelper: join(root, 'link-entry') })
    expect(state).toMatchObject({ kind: 'missing', managed: false, available: false })
    expect(existsSync(join(root, '.dsh-desktop-command.json'))).toBe(true)
  })

  it('morancode의 깨진 기록은 자기 것으로 읽어 거절한다', async () => {
    const root = temp()
    writeFileSync(join(root, '.morancode-desktop-command.json'), 'broken')
    await expect(inspectFileCommand({ destination: join(root, MORAN_COMMAND_NAME), launcher: join(root, 'launcher'), linkHelper: join(root, 'link-entry') }))
      .rejects.toMatchObject({ code: 'EOWNERSHIP' })
  })
})

describe('명령 관리 문구', () => {
  it.each(['ko', 'en', 'zh-CN', 'ja', 'es', 'fr', 'de', 'ru', 'pt'])('%s 문구는 dsh 대신 morancode를 말한다', (id) => {
    const { messages } = resolveDesktopLocale(id)
    const copy = Object.entries(messages).filter(([key]) => key.startsWith('cliCommand'))
    expect(copy.length).toBeGreaterThan(20)
    for (const [key, text] of copy) expect(text, key).not.toMatch(/\bdsh\b/u)
    expect(messages.cliCommandMenu).toContain('morancode')
    expect(messages.cliCommandNewTerminal).toContain('morancode --version')
  })

  it('한국어 메뉴 이름과 안내', () => {
    const { messages } = resolveDesktopLocale('ko')
    expect(messages.cliCommandMenu).toBe('morancode 명령 관리…')
    expect(messages.cliCommandNewTerminal).toBe('새 터미널을 열고 morancode --version을 실행하세요.')
  })

  it('사전 본문이 morancode를 적고, 생성기가 쓰는 치환은 cliCommand 키만 바꾼다', () => {
    expect(upstreamEn.cliCommandMenu).toBe('Manage morancode Command…')
    const swapped = moranCommandCopy({ en: { cliCommandMenu: 'Manage dsh Command…', other: 'run dsh here', cliCommandX: 'dshx and dsh' } })
    expect(swapped).toEqual({ en: { cliCommandMenu: 'Manage morancode Command…', other: 'run dsh here', cliCommandX: 'dshx and morancode' } })
  })
})
