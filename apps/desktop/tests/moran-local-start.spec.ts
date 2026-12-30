/** 로그인 없이 시작하기: 표시 파일, 시작 판정 세 갈래, 로컬 MoRanCode 홈, Host 환경. 파일은 임시 폴더에만 쓴다. */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { decideMoranStartup } from '../src/moran/account.ts'
import type { MoranCredentials } from '../src/moran/credentials.ts'
import {
  clearMoranLocalStart, MORAN_ACCOUNT_ROLE_ENV, MORAN_LOCAL_ENV, moranHostEnvironment, moranLocalStartPath,
  readMoranLocalStart, writeMoranLocalStart,
} from '../src/moran/local-start.ts'
import { MORAN_NAME_ENVIRONMENT } from '../src/moran/product-names.ts'

const roots: string[] = []
afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }) })

function home(): string {
  const root = mkdtempSync(join(tmpdir(), 'moran-local-start-'))
  roots.push(root)
  return join(root, 'moran-home')
}

const teacher: MoranCredentials = {
  version: 1, token: 'mrn_fixture', publicUrl: 'https://www.moran.school', username: 'teacher1', role: 'teacher', savedAt: '2026-12-01T00:00:00.000Z',
}

describe('로그인 없이 시작하기 표시', () => {
  it('쓰기 전에는 없고, 쓰면 있고, 지우면 다시 없다', () => {
    const path = moranLocalStartPath(home())
    expect(path.endsWith(join('moran-home', 'desktop-local-start.json'))).toBe(true)
    expect(readMoranLocalStart(path)).toBe(false)
    writeMoranLocalStart(path, new Date('2026-12-01T01:02:03.000Z'))
    expect(JSON.parse(readFileSync(path, 'utf8'))).toEqual({ version: 1, startedAt: '2026-12-01T01:02:03.000Z' })
    if (process.platform !== 'win32') expect(statSync(path).mode & 0o777).toBe(0o600)
    expect(readMoranLocalStart(path)).toBe(true)
    clearMoranLocalStart(path)
    expect(existsSync(path)).toBe(false)
    expect(readMoranLocalStart(path)).toBe(false)
    // 없는 파일을 지워도 던지지 않는다.
    clearMoranLocalStart(path)
  })

  it.each(['', 'not json', '[]', 'null', '{}', '{"version":2}'])('깨졌거나 꼴이 다른 내용 %j는 표시 없음이다', (content) => {
    const root = home()
    mkdirSync(root, { recursive: true })
    const path = moranLocalStartPath(root)
    writeFileSync(path, content)
    expect(readMoranLocalStart(path)).toBe(false)
  })

  it('credentials.json은 건드리지 않는다', () => {
    const root = home()
    mkdirSync(root, { recursive: true })
    const credentials = join(root, 'credentials.json')
    writeFileSync(credentials, 'kept')
    const path = moranLocalStartPath(root)
    writeMoranLocalStart(path)
    clearMoranLocalStart(path)
    expect(readFileSync(credentials, 'utf8')).toBe('kept')
  })
})

describe('시작 판정', () => {
  it('쓸 수 있는 계정이 있으면 표시가 있어도 계정 모드다', () => {
    expect(decideMoranStartup(teacher, true)).toMatchObject({ kind: 'ready', account: { info: { username: 'teacher1' } } })
  })

  it('계정이 없거나 쓸 수 없고 표시가 있으면 로컬 모드다', () => {
    expect(decideMoranStartup(undefined, true)).toEqual({ kind: 'local' })
    expect(decideMoranStartup({ ...teacher, username: ' ' }, true)).toEqual({ kind: 'local' })
    const { role: _role, ...withoutRole } = teacher
    expect(decideMoranStartup(withoutRole, true)).toEqual({ kind: 'local' })
  })

  it('둘 다 없으면 환영 창이다', () => {
    expect(decideMoranStartup(undefined, false)).toEqual({ kind: 'sign-in', reason: 'missing' })
    expect(decideMoranStartup({ ...teacher, role: 'student' }, false)).toMatchObject({ kind: 'ready', account: { info: { role: 'student' } } })
  })
})

describe('로컬 모드의 홈과 Host 환경', () => {
  it('로컬 모드면 변수를 1로 넣고, 계정 모드면 물려받은 값도 뺀다', () => {
    const inherited = { PATH: '/bin', DSH_HOME: '/h', [MORAN_LOCAL_ENV]: 'stale' }
    expect(moranHostEnvironment(inherited, true)).toEqual({ ...MORAN_NAME_ENVIRONMENT, PATH: '/bin', DSH_HOME: '/h', MORAN_DESKTOP_LOCAL: '1' })
    expect(moranHostEnvironment(inherited, false)).toEqual({ ...MORAN_NAME_ENVIRONMENT, PATH: '/bin', DSH_HOME: '/h' })
    expect(moranHostEnvironment({ PATH: '/bin' }, true)).toEqual({ ...MORAN_NAME_ENVIRONMENT, PATH: '/bin', MORAN_DESKTOP_LOCAL: '1' })
    // User-Agent는 앱 버전을 알 때만 넣고, 물려받은 값은 늘 덮거나 뺀다.
    expect(moranHostEnvironment({ DSH_USER_AGENT: 'stale' }, false)).toEqual({ ...MORAN_NAME_ENVIRONMENT })
    expect(moranHostEnvironment({ DSH_USER_AGENT: 'stale' }, false, '1.0.61'))
      .toEqual({ ...MORAN_NAME_ENVIRONMENT, DSH_USER_AGENT: 'MoRanCode-Desktop/1.0.61 (+https://www.moran.school)' })
    // 계정 역할은 계정 모드에서만 설정하고, 로컬 모드나 미지정이면 물려받은 값도 뺀다.
    expect(moranHostEnvironment({ [MORAN_ACCOUNT_ROLE_ENV]: 'teacher' }, false, '1.0.61', 'student'))
      .toEqual({ ...MORAN_NAME_ENVIRONMENT, DSH_USER_AGENT: 'MoRanCode-Desktop/1.0.61 (+https://www.moran.school)', MORAN_ACCOUNT_ROLE: 'student' })
    expect(moranHostEnvironment({ [MORAN_ACCOUNT_ROLE_ENV]: 'student' }, true, '1.0.61', 'student'))
      .toEqual({ ...MORAN_NAME_ENVIRONMENT, MORAN_DESKTOP_LOCAL: '1', DSH_USER_AGENT: 'MoRanCode-Desktop/1.0.61 (+https://www.moran.school)' })
    // 받은 환경은 바꾸지 않는다.
    expect(inherited[MORAN_LOCAL_ENV]).toBe('stale')
  })
})
