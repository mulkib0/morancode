/** 작업 창의 계정 동작: 다시 로그인(모델 호출 401 뒤)과 로그아웃의 자격 증명 처리, 로컬 모드의 로그인. 파일은 임시 폴더에만 쓴다. */
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'

const ipc = vi.hoisted(() => ({
  handle: vi.fn<(channel: string, listener: unknown) => void>(),
  removeHandler: vi.fn<(channel: string) => void>(),
}))
vi.mock('electron', () => ({ ipcMain: ipc }))

const { installMoranAccountActions, runMoranSignIn, runMoranSignOut } = await import('../src/moran/account-actions.ts')
const { MORAN_IPC } = await import('../src/moran/ipc.ts')
const { moranLocalStartPath, readMoranLocalStart, writeMoranLocalStart } = await import('../src/moran/local-start.ts')
const { moranMessages } = await import('../src/moran/messages.ts')
const { moranCredentialsPath, writeMoranCredentials } = await import('../src/moran/credentials.ts')

const roots: string[] = []
afterEach(() => {
  vi.unstubAllGlobals()
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
})

function setup(stored: string | undefined, response = 0, local: { mode?: boolean; marker?: boolean } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'moran-account-actions-'))
  roots.push(root)
  const path = moranCredentialsPath(join(root, 'moran-home'))
  const localPath = moranLocalStartPath(join(root, 'moran-home'))
  if (local.marker === true) writeMoranLocalStart(localPath)
  if (stored !== undefined) {
    writeMoranCredentials({ token: 'mrn_fixture', publicUrl: 'http://127.0.0.1:9', username: stored, role: 'teacher' }, path)
  }
  const fetchMock = vi.fn(() => Promise.resolve(new Response(null, { status: 204 })))
  vi.stubGlobal('fetch', fetchMock)
  const show = vi.fn(() => Promise.resolve({ response, checkboxChecked: false }))
  const restart = vi.fn()
  const options = {
    assertSender: () => undefined,
    show,
    messages: () => moranMessages('ko').shell,
    account: () => local.mode === true ? null : { name: null, role: 'teacher' as const, username: 'teacher1', organization: null, classroom: null },
    localMode: () => local.mode === true,
    restart,
    appVersion: '1.0.51',
    credentialsPath: () => path,
    localStartPath: () => localPath,
  }
  return { path, localPath, fetchMock, show, restart, options }
}

describe('로컬 모드(로그인 없이 연 실행)', () => {
  it.each(['sign-out', 'switch', 'reauthenticate'] as const)('%s는 대화상자 없이 아무것도 지우지 않는다', async (kind) => {
    // CLI가 그 사이 로그인해 credentials.json이 생겼더라도 이 실행의 계정이 아니다.
    const { path, localPath, fetchMock, show, restart, options } = setup('teacher1', 0, { mode: true, marker: true })
    await expect(runMoranSignOut(options, kind)).resolves.toBe('cancelled')
    expect(show).not.toHaveBeenCalled()
    expect(fetchMock).not.toHaveBeenCalled()
    expect(existsSync(path)).toBe(true)
    expect(readMoranLocalStart(localPath)).toBe(true)
    expect(restart).not.toHaveBeenCalled()
  })

  it('로그인을 확인하면 표시만 지우고 재시작한다', async () => {
    const { path, localPath, fetchMock, show, restart, options } = setup(undefined, 0, { mode: true, marker: true })
    await expect(runMoranSignIn(options)).resolves.toBe('restarting')
    expect(show).toHaveBeenCalledWith(expect.objectContaining({ type: 'question', message: 'MoRan 계정으로 로그인할까요?', buttons: ['다시 시작하고 로그인', '취소'] }))
    expect(readMoranLocalStart(localPath)).toBe(false)
    expect(existsSync(path)).toBe(false)
    expect(fetchMock).not.toHaveBeenCalled()
    expect(restart).toHaveBeenCalledOnce()
  })

  it('로그인을 취소하면 표시가 남는다', async () => {
    const { localPath, restart, options } = setup(undefined, 1, { mode: true, marker: true })
    await expect(runMoranSignIn(options)).resolves.toBe('cancelled')
    expect(readMoranLocalStart(localPath)).toBe(true)
    expect(restart).not.toHaveBeenCalled()
  })

  it('계정 모드에서 로그인은 대화상자 없이 끝난다', async () => {
    const { show, restart, options } = setup('teacher1')
    await expect(runMoranSignIn(options)).resolves.toBe('cancelled')
    expect(show).not.toHaveBeenCalled()
    expect(restart).not.toHaveBeenCalled()
  })

  it('작업 창 처리기에 로그인 채널이 있고 다섯 채널을 함께 뗀다', () => {
    const { options } = setup(undefined, 0, { mode: true })
    const { handle, removeHandler: remove } = ipc
    handle.mockClear()
    remove.mockClear()
    const dispose = installMoranAccountActions(options)
    expect(handle.mock.calls.map(([channel]) => channel).sort()).toEqual(Object.values(MORAN_IPC).sort())
    expect(Object.values(MORAN_IPC)).toContain('moran-desktop:sign-in')
    dispose()
    expect(remove.mock.calls.map(([channel]) => channel).sort()).toEqual(Object.values(MORAN_IPC).sort())
  })

  it('사이드바와 설정에 변경 번호만 보낸다', () => {
    const { options } = setup(undefined, 0, { mode: true })
    ipc.handle.mockClear()
    const dispose = installMoranAccountActions({ ...options, appVersion: '1.0.147' })
    const listener = ipc.handle.mock.calls.find(([channel]) => channel === MORAN_IPC.appVersion)?.[1] as (event: unknown) => unknown
    expect(listener({})).toBe('R0147')
    dispose()
  })

  it('저장소 쓰기 채널은 보낸 쪽을 검사한 뒤 그 창 세션의 저장소를 디스크에 쓴다', async () => {
    const { options } = setup(undefined, 0, { mode: true })
    const assertSender = vi.fn()
    const { handle } = ipc
    handle.mockClear()
    const dispose = installMoranAccountActions({ ...options, assertSender })
    const listener = handle.mock.calls.find(([channel]) => channel === MORAN_IPC.flushStorage)?.[1] as (event: unknown) => unknown
    const flushStorageData = vi.fn()
    const event = { sender: { session: { flushStorageData } } }
    await listener(event)
    expect(assertSender).toHaveBeenCalledWith(event)
    expect(flushStorageData).toHaveBeenCalledOnce()
    dispose()
  })
})

describe('계정이 사라지는 동작은 로그인 없이 시작하기 표시도 지운다', () => {
  it('로그아웃 뒤 다음 실행이 환영 창으로 가도록 표시를 지운다', async () => {
    const { path, localPath, restart, options } = setup('teacher1', 0, { marker: true })
    await expect(runMoranSignOut(options, 'sign-out')).resolves.toBe('restarting')
    expect(existsSync(path)).toBe(false)
    expect(readMoranLocalStart(localPath)).toBe(false)
    expect(restart).toHaveBeenCalledOnce()
  })

  it('다시 로그인에서 로그인 정보가 이미 없어도 표시를 지우고 재시작한다', async () => {
    const { localPath, restart, options } = setup(undefined, 0, { marker: true })
    await expect(runMoranSignOut(options, 'reauthenticate')).resolves.toBe('restarting')
    expect(readMoranLocalStart(localPath)).toBe(false)
    expect(restart).toHaveBeenCalledOnce()
  })
})

describe('다시 로그인', () => {
  it('확인하면 서버 토큰을 끊지 않고 로그인 정보를 지운 뒤 재시작한다', async () => {
    const { path, fetchMock, show, restart, options } = setup('teacher1')
    await expect(runMoranSignOut(options, 'reauthenticate')).resolves.toBe('restarting')
    expect(show).toHaveBeenCalledWith(expect.objectContaining({ type: 'warning', buttons: ['다시 로그인', '취소'] }))
    expect(fetchMock).not.toHaveBeenCalled()
    expect(existsSync(path)).toBe(false)
    expect(restart).toHaveBeenCalledOnce()
  })

  it('취소하면 아무것도 지우지 않는다', async () => {
    const { path, restart, options } = setup('teacher1', 1)
    await expect(runMoranSignOut(options, 'reauthenticate')).resolves.toBe('cancelled')
    expect(existsSync(path)).toBe(true)
    expect(restart).not.toHaveBeenCalled()
  })

  it('그 사이 다른 계정으로 바뀐 로그인 정보는 지우지 않고 재시작만 한다', async () => {
    const { path, restart, options } = setup('teacher2')
    await expect(runMoranSignOut(options, 'reauthenticate')).resolves.toBe('restarting')
    expect(existsSync(path)).toBe(true)
    expect(restart).toHaveBeenCalledOnce()
  })

  it('로그인 정보가 이미 없으면 재시작만 한다', async () => {
    const { restart, options } = setup(undefined)
    await expect(runMoranSignOut(options, 'reauthenticate')).resolves.toBe('restarting')
    expect(restart).toHaveBeenCalledOnce()
  })
  const trainingAccount = (expiresAt: string | null) => ({
    name: null, role: 'teacher' as const, username: 'teacher1', organization: '12월 WOW 직무연수', classroom: null, training: { expiresAt },
  })

  it('연수 코드 기간이 지난 실행은 기간이 끝났다는 문구로 묻고, 확인하면 로그인 정보를 지우고 재시작한다', async () => {
    const { path, fetchMock, show, restart, options } = setup('teacher1')
    const expired = { ...options, account: () => trainingAccount('2026-12-01T00:00:00.000Z'), now: () => Date.parse('2026-12-11T00:00:00.000Z') }
    await expect(runMoranSignOut(expired, 'reauthenticate')).resolves.toBe('restarting')
    const shell = moranMessages('ko').shell
    expect(show).toHaveBeenCalledWith(expect.objectContaining({
      type: 'warning', message: shell.trainingExpiredTitle, detail: shell.trainingExpiredBody, buttons: [shell.trainingExpiredConfirm, '취소'],
    }))
    expect(fetchMock).not.toHaveBeenCalled()
    expect(existsSync(path)).toBe(false)
    expect(restart).toHaveBeenCalledOnce()
  })

  it.each([
    ['기간이 남은', '2027-01-10T00:00:00.000Z'],
    ['끝나는 때를 모르는', null],
  ])('%s 연수 코드 실행(해지된 코드 등)은 보통 다시 로그인 문구다', async (_label, expiresAt) => {
    const { show, options } = setup('teacher1', 1)
    const running = { ...options, account: () => trainingAccount(expiresAt), now: () => Date.parse('2026-12-11T00:00:00.000Z') }
    await expect(runMoranSignOut(running, 'reauthenticate')).resolves.toBe('cancelled')
    expect(show).toHaveBeenCalledWith(expect.objectContaining({ message: '다시 로그인해야 해요', buttons: ['다시 로그인', '취소'] }))
  })
})

describe('로그아웃', () => {
  it('서버 토큰을 끊고 로그인 정보를 지운 뒤 재시작한다', async () => {
    const { path, fetchMock, restart, options } = setup('teacher1')
    await expect(runMoranSignOut(options, 'sign-out')).resolves.toBe('restarting')
    expect(fetchMock).toHaveBeenCalledWith('http://127.0.0.1:9/api/cli/tokens/self', expect.objectContaining({ method: 'DELETE' }))
    expect(existsSync(path)).toBe(false)
    expect(restart).toHaveBeenCalledOnce()
  })
})
