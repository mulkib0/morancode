// @vitest-environment jsdom
/** The account settings section for a signed-in run and for a run that started without signing in. */
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { MoranAccountState } from '../src/client/account.ts'
import { AccountSection } from '../src/client/AccountSection.tsx'
import type { MoranAccountSectionProps } from '../src/client/contract.ts'
import { ko, type MoranShellKey } from '../src/client/locales.ts'

afterEach(() => { cleanup() })

function t(key: MoranShellKey, params?: Record<string, string>): string {
  return ko[key].replace(/\{(\w+)\}/g, (_m, name: string) => params?.[name] ?? '')
}

function setup(state: MoranAccountState) {
  const accountActions = {
    updateProfile: vi.fn(async () => true),
    signIn: vi.fn(async () => 'cancelled' as const),
    signOut: vi.fn(async () => 'cancelled' as const),
    switchAccount: vi.fn(async () => 'cancelled' as const),
  }
  const props = {
    close: vi.fn(),
    accountActions,
    useAccount: <R,>(select: (value: MoranAccountState) => R) => select(state),
    t,
  }
  render(<AccountSection {...(props as never as MoranAccountSectionProps)} />)
  return accountActions
}

describe('AccountSection', () => {
  it('shows who is signed in with the role and school', () => {
    setup({ kind: 'account', account: { name: '모란 선생님', role: 'teacher', username: 'moran', organization: '모란고등학교', classroom: null } })
    const section = screen.getByRole('region', { name: '계정' })
    expect(section.textContent).toContain('모란 선생님')
    expect(screen.getByText('교사 · 모란고등학교')).toBeTruthy()
    expect(screen.getByText('모')).toBeTruthy()
  })

  it('shows the user id and the role alone when the server sent no name or school', () => {
    setup({ kind: 'account', account: { name: null, role: 'student', username: 'kim', organization: null, classroom: null } })
    expect(screen.getByText('kim')).toBeTruthy()
    expect(screen.getByText('학생')).toBeTruthy()
  })

  it('shows a student with the school and classroom', () => {
    setup({ kind: 'account', account: { name: '김모란', role: 'student', username: 'kim', organization: '모란중학교', classroom: '2학년 3반' } })
    expect(screen.getByText('학생 · 모란중학교 · 2학년 3반')).toBeTruthy()
  })

  it('shows a student with the classroom when the server sent no school', () => {
    setup({ kind: 'account', account: { name: '김모란', role: 'student', username: 'kim', organization: null, classroom: '2학년 3반' } })
    expect(screen.getByText('학생 · 2학년 3반')).toBeTruthy()
  })

  it('shows a training-code run by the training name with the days left', () => {
    vi.useFakeTimers({ now: Date.parse('2026-12-11T03:00:00.000Z') })
    try {
      setup({ kind: 'account', account: {
        name: null, role: 'teacher', username: 'training-0a1b', organization: '12월 WOW 직무연수', classroom: null,
        training: { expiresAt: '2027-01-10T03:00:00.000Z' },
      } })
    } finally {
      vi.useRealTimers()
    }
    expect(screen.getByText('12월 WOW 직무연수')).toBeTruthy()
    expect(screen.getByText('연수 코드 · 30일 남음')).toBeTruthy()
    expect(screen.queryByText(/교사/)).toBeNull()
  })

  it('shows the training-code label alone when the end is unknown', () => {
    setup({ kind: 'account', account: {
      name: null, role: 'teacher', username: 'training-0a1b', organization: '12월 WOW 직무연수', classroom: null, training: { expiresAt: null },
    } })
    expect(screen.getByText('연수 코드')).toBeTruthy()
  })

  it('shows the participant separately from the course and saves a trimmed edit', async () => {
    const actions = setup({ kind: 'account', account: {
      name: '김하늘', role: 'teacher', username: 'training-a', organization: '겨울 연수', classroom: null,
      training: { expiresAt: null, affiliation: '모란초등학교' },
    } })
    expect(screen.getByText('김하늘')).toBeTruthy()
    expect(screen.getByText('모란초등학교')).toBeTruthy()
    expect(screen.getByText('참여 연수 · 겨울 연수')).toBeTruthy()
    fireEvent.click(screen.getByText('프로필 수정'))
    fireEvent.change(screen.getByLabelText('성명'), { target: { value: ' 이수진 ' } })
    fireEvent.click(screen.getByText('취소'))
    expect(actions.updateProfile).not.toHaveBeenCalled()
    fireEvent.click(screen.getByText('프로필 수정'))
    fireEvent.change(screen.getByLabelText('성명'), { target: { value: ' 이수진 ' } })
    actions.updateProfile.mockResolvedValueOnce(false)
    fireEvent.click(screen.getByText('저장'))
    expect(await screen.findByRole('alert')).toBeTruthy()
    fireEvent.click(screen.getByText('저장'))
    expect(await screen.findByText('프로필 수정')).toBeTruthy()
    expect(actions.updateProfile).toHaveBeenCalledWith({ name: '이수진', affiliation: '모란초등학교' })
  })

  it('starts switch-account and sign-out through the shell', () => {
    const actions = setup({ kind: 'account', account: { name: '모란 선생님', role: 'teacher', username: 'moran', organization: null, classroom: null } })
    expect(screen.getByText('로그아웃해도 데이터는 지워지지 않아요. 같은 계정으로 다시 로그인할 수 있어요.')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '계정 전환' }))
    expect(actions.switchAccount).toHaveBeenCalledOnce()
    fireEvent.click(screen.getByRole('button', { name: '로그아웃' }))
    expect(actions.signOut).toHaveBeenCalledOnce()
    expect(actions.signIn).not.toHaveBeenCalled()
  })

  it('prompts a run that started without signing in to sign in', () => {
    const actions = setup({ kind: 'local' })
    expect(screen.getByText('로그인하지 않았어요')).toBeTruthy()
    expect(screen.queryByRole('button', { name: '로그아웃' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'moran.school 계정으로 로그인' }))
    expect(actions.signIn).toHaveBeenCalledOnce()
  })
})
