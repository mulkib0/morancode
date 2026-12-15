/** The Desktop account bridge adapter: one read into a sign-in state, the restart actions, and the avatar initial. */
import { describe, expect, it, vi } from 'vitest'
import {
  accountDisplayName, accountInitial, loadAccount, runAccountAction, trainingDaysLeft, type MoranAccountActions, type MoranDesktopApi,
} from '../src/client/account.ts'

function api(account: MoranDesktopApi['account']): MoranDesktopApi {
  return { account, signIn: vi.fn(), signOut: vi.fn(), switchAccount: vi.fn(), reauthenticate: vi.fn(), appVersion: vi.fn() }
}

describe('loadAccount', () => {
  it('publishes the account the bridge returns', async () => {
    const publish = vi.fn()
    loadAccount(api(async () => ({ name: '모란 선생님', role: 'teacher', username: 'moran', organization: null, classroom: null })), publish)
    await vi.waitFor(() => {
      expect(publish).toHaveBeenCalledWith({
        kind: 'account', account: { name: '모란 선생님', role: 'teacher', username: 'moran', organization: null, classroom: null },
      })
    })
  })

  it('publishes a run without an account when the bridge has none', async () => {
    const publish = vi.fn()
    loadAccount(api(async () => null), publish)
    await vi.waitFor(() => { expect(publish).toHaveBeenCalledWith({ kind: 'local' }) })
  })

  it('publishes an unknown state when the main process refuses the caller', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const publish = vi.fn()
    loadAccount(api(async () => { throw new Error('untrusted sender') }), publish)
    await vi.waitFor(() => { expect(publish).toHaveBeenCalledWith({ kind: 'unknown' }) })
    expect(error).toHaveBeenCalledWith('moran-shell: account bridge failed', expect.any(Error))
    error.mockRestore()
  })
})

describe('runAccountAction', () => {
  function actions() {
    return {
      signIn: vi.fn(async () => 'cancelled' as const),
      signOut: vi.fn(async () => 'restarting' as const),
      switchAccount: vi.fn(async () => 'cancelled' as const),
    } satisfies MoranAccountActions
  }

  it('starts exactly the requested shell action', () => {
    const shell = actions()
    runAccountAction(shell, 'signIn')
    expect(shell.signIn).toHaveBeenCalledOnce()
    runAccountAction(shell, 'switch')
    expect(shell.switchAccount).toHaveBeenCalledOnce()
    runAccountAction(shell, 'signOut')
    expect(shell.signOut).toHaveBeenCalledOnce()
  })

  it('logs a refused action instead of throwing', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const shell = actions()
    shell.signOut.mockRejectedValueOnce(new Error('untrusted sender'))
    runAccountAction(shell, 'signOut')
    await vi.waitFor(() => { expect(error).toHaveBeenCalledWith('moran-shell: account action failed', expect.any(Error)) })
    error.mockRestore()
  })
})

describe('accountDisplayName', () => {
  it('prefers the trimmed name and falls back to the user id', () => {
    expect(accountDisplayName({ name: ' 모란 선생님 ', role: 'teacher', username: 'moran', organization: null, classroom: null })).toBe('모란 선생님')
    expect(accountDisplayName({ name: null, role: 'teacher', username: ' kim ', organization: null, classroom: null })).toBe('kim')
  })
  it('names a training-code run by the training, falling back to the user id', () => {
    const training = { expiresAt: null }
    expect(accountDisplayName({ name: null, role: 'teacher', username: 'training-0a1b', organization: ' 12월 WOW 직무연수 ', classroom: null, training }))
      .toBe('12월 WOW 직무연수')
    expect(accountDisplayName({ name: null, role: 'teacher', username: 'training-0a1b', organization: null, classroom: null, training })).toBe('training-0a1b')
    expect(accountInitial({ name: null, role: 'teacher', username: 'training-0a1b', organization: '12월 연수', classroom: null, training })).toBe('1')
  })
})

describe('trainingDaysLeft', () => {
  const now = Date.parse('2026-12-11T03:00:00.000Z')
  it.each([
    ['2027-01-10T03:00:00.000Z', 30],
    ['2026-12-12T03:00:00.000Z', 1],
    ['2026-12-12T03:00:00.001Z', 2],
    ['2026-12-11T03:00:01.000Z', 1],
  ])('counts %s as %i days, rounding a partial day up', (expiresAt, days) => {
    expect(trainingDaysLeft({ expiresAt }, now)).toBe(days)
  })

  it.each([null, '2026-12-11T03:00:00.000Z', '2026-12-01T00:00:00.000Z', 'later'])('has no count for %s', (expiresAt) => {
    expect(trainingDaysLeft({ expiresAt }, now)).toBeNull()
  })
})

describe('accountInitial', () => {
  it('takes the first grapheme of the name, then of the user id', () => {
    expect(accountInitial({ name: '모란 선생님', role: 'teacher', username: 'moran', organization: null, classroom: null })).toBe('모')
    expect(accountInitial({ name: '  ', role: 'teacher', username: 'kim', organization: null, classroom: null })).toBe('k')
    expect(accountInitial({ name: null, role: 'student', username: '', organization: null, classroom: null })).toBe('')
  })
})
