// @vitest-environment jsdom
/** 환영 창의 '연수 코드로 시작': 첫 화면 단추, 코드 입력 화면(`ABC-123` 표기), 실패 문구, 여는 중 상태, 기간 끝남 알림, 실패 화면의 처음으로. */
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Welcome } from '../src/client/WelcomePage.tsx'
import { resolveDesktopLocale } from '../src/locale.ts'
import { moranMessages } from '../src/moran/messages.ts'
import type { SignInAttemptId } from '@deepseek-ai/dsh-deepseek-account/types'
import type { MoranTrainingErrorCode, WelcomeApi, WelcomeLoginView, WelcomeNotice, WelcomeTrainingResult } from '../src/welcome-api.ts'

afterEach(cleanup)

const signedOut: WelcomeLoginView = { status: 'signed-out', attempt: null }
const ko = moranMessages('ko').welcome

function mount(options: {
  redeem?: (code: string) => Promise<WelcomeTrainingResult>
  notice?: WelcomeNotice
  language?: 'ko' | 'en'
  training?: boolean
} = {}) {
  let publish: (state: WelcomeLoginView) => void = () => {}
  const redeem = vi.fn(options.redeem ?? (() => Promise.resolve<WelcomeTrainingResult>({ ok: true })))
  const startSignIn = vi.fn(() => Promise.resolve(signedOut))
  const language = options.language ?? 'ko'
  const api: WelcomeApi = {
    ...resolveDesktopLocale(language),
    moran: moranMessages(language).welcome,
    analyticsEnabled: () => Promise.resolve(false),
    takeNotice: () => Promise.resolve(options.notice),
    startSignIn,
    cancelSignIn: vi.fn(() => Promise.resolve(signedOut)),
    copySignInLink: vi.fn(() => Promise.resolve()),
    saveApiKey: vi.fn(() => Promise.resolve({ ok: false as const })),
    skip: vi.fn(() => Promise.resolve()),
    ...options.training === false ? {} : { redeemTrainingCode: redeem },
    onAccountState: (listener) => { publish = listener; return () => {} },
  }
  render(<Welcome api={api} />)
  const visible = (id: string): boolean => document.getElementById(id)?.closest('[hidden]') === null
  const input = () => document.getElementById('training-code') as HTMLInputElement
  const cells = () => [...document.querySelectorAll('.mr-code-cell')].map(cell => cell.textContent)
  const submit = () => document.getElementById('training-submit') as HTMLButtonElement
  const type = (value: string) => { fireEvent.change(input(), { target: { value } }) }
  const submitForm = async () => { await act(async () => { fireEvent.submit(document.getElementById('training-form')!); await Promise.resolve() }) }
  const send = async () => {
    if (visible('training-code')) await submitForm()
    if (!visible('training-code')) {
      fireEvent.change(screen.getByLabelText(ko.affiliation), { target: { value: ' 모란초등학교 ' } })
      fireEvent.change(screen.getByLabelText(ko.participant), { target: { value: ' 김하늘 ' } })
      await submitForm()
    }
  }
  const push = (state: WelcomeLoginView) => { act(() => { publish(state) }) }
  return { api, redeem, startSignIn, visible, input, cells, submit, type, send, submitForm, publish: push }
}

describe('환영 창: 연수 코드로 시작', () => {
  it.each([
    ['ko', '연수 코드로 시작', '가입 없이 30일 동안 쓸 수 있어요.'],
    ['en', 'Start with a training code', 'Use it for 30 days, no account needed.'],
  ] as const)('%s: 로그인 단추와 API 키 단추 사이에 보조 단추와 도움말이 있다', (language, label, help) => {
    mount({ language })
    const buttons = [...document.querySelectorAll('#entry-actions button')].map(button => button.id)
    expect(buttons).toEqual(['sign-in', 'start-training', 'start-local'])
    expect(document.getElementById('start-training')?.textContent).toBe(label)
    expect(document.getElementById('start-training')?.className).toContain('mr-secondary')
    expect(screen.getByText(help)).toBeTruthy()
  })

  it('누르면 코드 입력 화면이 열리고 칸에 초점이 간다', () => {
    const view = mount()
    fireEvent.click(document.getElementById('start-training')!)
    expect(view.visible('training-page')).toBe(true)
    expect(view.visible('entry-actions')).toBe(false)
    expect(document.getElementById('training-heading')?.textContent).toBe(ko.trainingTitle)
    expect(document.querySelector('main')?.getAttribute('aria-labelledby')).toBe('training-heading')
    expect(document.activeElement).toBe(view.input())
    expect(view.input().placeholder).toBe('ABC-123')
    expect(view.input().getAttribute('aria-labelledby')).toBe('training-heading')
  })

  it('코드 입력 화면에서는 왼쪽 로고 띠를 걷고, 처음으로를 누르면 되돌린다', () => {
    mount()
    const band = () => document.querySelector('aside')!.hidden
    expect(band()).toBe(false)
    fireEvent.click(document.getElementById('start-training')!)
    expect(band()).toBe(true)
    expect(document.querySelector('.mr-welcome')?.className).toContain('mr-welcome-focus')
    fireEvent.click(document.getElementById('training-back')!)
    expect(band()).toBe(false)
    expect(document.querySelector('.mr-welcome')?.className).not.toContain('mr-welcome-focus')
  })

  it('친 글자를 여섯 칸에 하나씩 보이고 다음 칸을 가리킨다', () => {
    const view = mount()
    fireEvent.click(document.getElementById('start-training')!)
    const current = () => [...document.querySelectorAll('.mr-code-cell')].findIndex(cell => cell.hasAttribute('data-current'))
    expect(view.cells()).toEqual(['', '', '', '', '', ''])
    expect(current()).toBe(0)
    view.type('k7q2')
    expect(view.cells()).toEqual(['K', '7', 'Q', '2', '', ''])
    expect(current()).toBe(4)
    view.type('k7q2mp')
    expect(view.cells()).toEqual(['K', '7', 'Q', '2', 'M', 'P'])
    expect(current()).toBe(5)
  })

  it('누르면 삽입점을 끝에 두고, 한글을 조합하는 동안에는 건드리지 않는다', () => {
    const view = mount()
    fireEvent.click(document.getElementById('start-training')!)
    view.type('abc1')
    view.input().setSelectionRange(1, 1)
    fireEvent.compositionStart(view.input())
    fireEvent.click(view.input())
    expect(view.input().selectionStart).toBe(1)
    fireEvent.compositionEnd(view.input())
    fireEvent.click(view.input())
    expect(view.input().selectionStart).toBe('ABC-1'.length)
  })

  it('입력을 ABC-123 꼴로 보이고 6자가 차야 시작 단추가 풀린다', () => {
    const view = mount()
    fireEvent.click(document.getElementById('start-training')!)
    expect(view.submit().disabled).toBe(true)
    view.type('ab c1')
    expect(view.input().value).toBe('ABC-1')
    expect(view.submit().disabled).toBe(true)
    view.type('abc-1234')
    expect(view.input().value).toBe('ABC-123')
    expect(view.submit().disabled).toBe(false)
    expect(view.submit().textContent).toBe(ko.trainingSubmit)
  })

  it('한글 자판으로 조합하는 동안은 그대로 두고 조합이 끝나면 영문 글쇠로 바꾼다', () => {
    const view = mount()
    fireEvent.click(document.getElementById('start-training')!)
    fireEvent.compositionStart(view.input())
    view.type('뮻')
    expect(view.input().value).toBe('뮻')
    expect(view.cells()).toEqual(['A', 'B', 'C', '', '', ''])
    fireEvent.compositionEnd(view.input(), { data: '뮻' })
    expect(view.input().value).toBe('ABC')
  })

  it('6자가 덜 찼으면 Enter로 내도 부르지 않는다', async () => {
    const view = mount()
    fireEvent.click(document.getElementById('start-training')!)
    view.type('abc12')
    await view.send()
    expect(view.redeem).not.toHaveBeenCalled()
  })

  it('코드를 소비하기 전에 두 칸을 확인하고, 이전으로 갔다 와도 입력한 이름을 유지한다', async () => {
    const view = mount()
    fireEvent.click(document.getElementById('start-training')!)
    view.type('ABC123')
    await view.submitForm()
    expect(view.redeem).not.toHaveBeenCalled()
    expect(document.activeElement).toBe(screen.getByLabelText(ko.affiliation))
    fireEvent.change(screen.getByLabelText(ko.participant), { target: { value: '이수진' } })
    expect(screen.getByText('이수진 선생님')).toBeTruthy()
    fireEvent.change(screen.getByLabelText(ko.affiliation), { target: { value: '   ' } })
    expect(view.submit().disabled).toBe(true)
    await view.submitForm()
    expect(view.redeem).not.toHaveBeenCalled()
    fireEvent.click(document.getElementById('training-back')!)
    expect(view.input().value).toBe('ABC-123')
    await view.submitForm()
    expect((screen.getByLabelText(ko.participant) as HTMLInputElement).value).toBe('이수진')
  })

  it('한 번만 내고, 확인하는 동안 단추를 잠근 뒤, 성공하면 여는 중 상태를 보인다', async () => {
    const reply = Promise.withResolvers<WelcomeTrainingResult>()
    const view = mount({ redeem: () => reply.promise })
    fireEvent.click(document.getElementById('start-training')!)
    view.type('abc123')
    await view.send()
    await view.send()
    expect(view.redeem).toHaveBeenCalledExactlyOnceWith('ABC-123', { affiliation: '모란초등학교', name: '김하늘' })
    expect(view.submit().disabled).toBe(true)
    expect(view.submit().textContent).toBe(ko.trainingChecking)
    expect((document.getElementById('training-back') as HTMLButtonElement).disabled).toBe(true)
    await act(async () => { reply.resolve({ ok: true }); await Promise.resolve() })
    expect(view.visible('training-page')).toBe(true)
    expect(document.getElementById('training-status')?.textContent).toBe(ko.localOpening)
    expect((screen.getByLabelText(ko.participant) as HTMLInputElement).readOnly).toBe(true)
    expect(view.submit().disabled).toBe(true)
    expect((document.getElementById('training-back') as HTMLButtonElement).disabled).toBe(true)
    // 그 사이 온 로그인 상태가 화면을 되돌리지 않는다.
    view.publish(signedOut)
    expect(view.visible('training-page')).toBe(true)
    expect(document.getElementById('training-status')?.textContent).toBe(ko.localOpening)
  })

  it.each(['invalid_code', 'code_closed', 'code_full', 'rate_limited', 'network', 'server', 'storage'] as const)(
    '%s 실패는 칸 아래 한 줄로 보이고, 고치면 사라지며 다시 낼 수 있다', async (error: MoranTrainingErrorCode) => {
      const redeem = vi.fn<(code: string) => Promise<WelcomeTrainingResult>>()
        .mockResolvedValueOnce({ ok: false, error }).mockResolvedValue({ ok: true })
      const view = mount({ redeem })
      fireEvent.click(document.getElementById('start-training')!)
      view.type('abc123')
      await view.send()
      const line = document.getElementById('training-error')
      expect(line?.textContent).toBe(ko.trainingErrors[error])
      expect(line?.getAttribute('role')).toBe('alert')
      expect(view.input().getAttribute('aria-invalid')).toBe('true')
      expect(view.input().value).toBe('ABC-123')
      expect(view.submit().disabled).toBe(false)
      view.type('abc124')
      expect(document.getElementById('training-error')).toBeNull()
      await view.send()
      expect(redeem).toHaveBeenCalledTimes(2)
    },
  )

  it('IPC가 실패하면 server 문구를 보인다', async () => {
    const view = mount({ redeem: () => Promise.reject(new Error('closed')) })
    fireEvent.click(document.getElementById('start-training')!)
    view.type('abc123')
    await view.send()
    expect(document.getElementById('training-error')?.textContent).toBe(ko.trainingErrors.server)
  })

  it('처음으로를 누르면 첫 화면으로 돌아가고 실패 문구를 지운다', async () => {
    const view = mount({ redeem: () => Promise.resolve({ ok: false, error: 'code_full' }) })
    fireEvent.click(document.getElementById('start-training')!)
    view.type('abc123')
    await view.send()
    fireEvent.click(document.getElementById('training-back')!)
    expect(view.visible('entry-actions')).toBe(true)
    expect(view.visible('training-page')).toBe(false)
    fireEvent.click(document.getElementById('start-training')!)
    expect(document.getElementById('training-error')).toBeNull()
  })

  it('저장된 연수 코드 기간이 끝나 열린 창은 알림을 한 번 띄운다', async () => {
    mount({ notice: 'training-expired' })
    expect(await screen.findByText(ko.trainingExpired)).toBeTruthy()
  })

  it('API에 연수 코드 교환이 없으면 단추를 그리지 않는다', () => {
    mount({ training: false })
    expect(document.getElementById('start-training')).toBeNull()
  })
})

describe('환영 창: 로그인 실패 화면의 처음으로', () => {
  it('실패한 기기 로그인에서 첫 화면으로 돌아가 다른 시작 방법을 고를 수 있다', async () => {
    const view = mount()
    await act(async () => { fireEvent.click(document.getElementById('sign-in')!); await Promise.resolve() })
    view.publish({ status: 'signed-out', attempt: { id: 'a1' as SignInAttemptId, phase: 'failed', errorCode: 'network' } })
    expect(view.visible('auth-back')).toBe(true)
    expect(document.getElementById('auth-back')?.textContent).toBe(ko.back)
    fireEvent.click(document.getElementById('auth-back')!)
    expect(view.visible('entry-actions')).toBe(true)
    expect(view.visible('start-training')).toBe(true)
  })

  it('기다리는 동안에는 처음으로 대신 취소가 보인다', async () => {
    const view = mount()
    await act(async () => { fireEvent.click(document.getElementById('sign-in')!); await Promise.resolve() })
    view.publish({ status: 'signed-out', attempt: { id: 'a1' as SignInAttemptId, phase: 'waiting-browser', userCode: 'WDJB-MJHT' } })
    expect(view.visible('auth-back')).toBe(false)
    expect(view.visible('auth-cancel')).toBe(true)
  })
})
