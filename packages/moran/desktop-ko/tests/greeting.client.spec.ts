/** 홈 제목 인사말: 교사 이름을 넣고, 이름이 없거나 교사가 아니면 사전 값을 그대로 둔다. */
import { describe, expect, it, vi } from 'vitest'
import { registerGreeting, teacherHeadline, type GreetingAccount } from '../src/client/greeting.ts'

const dict = { 'hero.headline': '안녕하세요', 'hero.preview': 'MoRanCode' }

describe('teacherHeadline', () => {
  it('adds the teacher title once', () => {
    expect(teacherHeadline({ name: '김모란', role: 'teacher' })).toBe('안녕하세요, 김모란 선생님')
    expect(teacherHeadline({ name: ' 모란 선생님 ', role: 'teacher' })).toBe('안녕하세요, 모란 선생님')
  })

  it('keeps the dictionary value without a teacher name', () => {
    expect(teacherHeadline(null)).toBeUndefined()
    expect(teacherHeadline({ name: null, role: 'teacher' })).toBeUndefined()
    expect(teacherHeadline({ name: '  ', role: 'teacher' })).toBeUndefined()
    expect(teacherHeadline({ name: '김학생', role: 'student' })).toBeUndefined()
  })
})

describe('registerGreeting', () => {
  function registry() {
    const live: Record<string, string>[] = []
    const register = vi.fn((entries: Record<string, string>) => {
      live.push(entries)
      return () => { live.splice(live.indexOf(entries), 1) }
    })
    return { live, register }
  }

  it('re-registers the dictionary with the name once the account answers', async () => {
    const { live, register } = registry()
    registerGreeting(register, dict, { account: async (): Promise<GreetingAccount> => ({ name: '김모란', role: 'teacher' }) })
    expect(live).toEqual([dict])
    await vi.waitFor(() => { expect(live).toEqual([{ ...dict, 'hero.headline': '안녕하세요, 김모란 선생님' }]) })
  })

  it('updates the greeting after a profile edit and unsubscribes on dispose', async () => {
    const { live, register } = registry()
    let publish: (account: GreetingAccount) => void = () => {}
    const stop = vi.fn()
    const dispose = registerGreeting(register, dict, {
      account: async () => ({ name: '김하늘', role: 'teacher' }),
      onAccountChanged: (listener) => { publish = listener; return stop },
    })
    await Promise.resolve()
    publish({ name: '이수진', role: 'teacher' })
    expect(live).toEqual([{ ...dict, 'hero.headline': '안녕하세요, 이수진 선생님' }])
    dispose()
    expect(stop).toHaveBeenCalledOnce()
  })

  it('keeps the dictionary without a bridge and removes it on dispose', () => {
    const { live, register } = registry()
    const dispose = registerGreeting(register, dict, undefined)
    expect(live).toEqual([dict])
    dispose()
    expect(live).toEqual([])
  })

  it('does not register after dispose', async () => {
    const { live, register } = registry()
    let answer: (account: GreetingAccount) => void = () => {}
    const dispose = registerGreeting(register, dict, { account: () => new Promise((resolve) => { answer = resolve }) })
    dispose()
    answer({ name: '김모란', role: 'teacher' })
    await Promise.resolve()
    expect(live).toEqual([])
    expect(register).toHaveBeenCalledTimes(1)
  })

  it('keeps the dictionary when the bridge fails', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const { live, register } = registry()
    registerGreeting(register, dict, { account: async () => { throw new Error('untrusted sender') } })
    await vi.waitFor(() => { expect(error).toHaveBeenCalledWith('moran-ko: account bridge failed', expect.any(Error)) })
    expect(live).toEqual([dict])
    error.mockRestore()
  })
})
