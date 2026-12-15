/** Desktop welcome presentation; account and credential operations stay in the preload. */
// MoRan: DeepSeek 로그인·API 키·건너뛰기 대신 MoRan 기기 로그인(기기 코드, 링크 복사, 교사 · 학생이 아닌 계정 거절)을 그린다.
// MoRan: 두 번째 단추 '연수 코드로 시작'은 코드 입력 화면을 연다(api.redeemTrainingCode). 코드는 `ABC-123` 꼴로 보이고, 한글 자판으로 친 글자도 영문 글쇠로 바꾼다.
// MoRan: 세 번째 단추 'API 키로 시작'은 로그인 없이 연다(api.skip). 키는 여기서 받지 않고 작업 창의 설정 › 모델 탭에서 넣는다.
// MoRan: 코드 입력 화면은 왼쪽 띠 없이 창 전체를 쓴다(2026-12-15 사용자가 고른 시안 02 '큰 글자'). 다음 화면에서 참여자 정보를 받고 그때 한 번만 코드를 교환한다.
// 배치(왼쪽 회색 띠 208 + 흰 판 392)는 리브랜딩 시트의 제안이고 모양은 renderer/welcome.css 끝의 MoRan 블록에 모았다.
import { useEffect, useRef, useState, type FormEvent } from 'react'
import { Toast } from '@deepseek-ai/dsh-client-ui-primitives/src/Toast.tsx'
import { StateDot } from '@deepseek-ai/dsh-client-ui-primitives/src/StateDot.tsx'
import type { MoranTrainingErrorCode, WelcomeApi, WelcomeLoginView } from '../welcome-api.ts'
import { moranMessages } from '../moran/messages.ts'
import { normalizeTrainingCode, TRAINING_CODE_LENGTH, trainingCodeInput } from '../moran/training-code.ts'
import { AFFILIATION_LIMIT, NAME_LIMIT, trainingProfile } from '../moran/training-profile.ts'

type Page = 'entry' | 'account' | 'training'

/**
 * Render the standalone welcome flow using shell-owned operations and localized copy.
 * Clearing the account attempt returns the sign-in status page to the initial choices.
 * @param props.api - isolated preload API; no account credentials reach the renderer.
 * @returns welcome pages with fixed bottom actions.
 */
export function Welcome({ api }: { api: WelcomeApi }) {
  const { messages: m } = api
  // MoRan: preload가 준 문구, 없으면 로케일 id로 고른 문구.
  const t = api.moran ?? moranMessages(api.id).welcome
  const [expiryNotice, setExpiryNotice] = useState(false)
  // MoRan: 저장된 연수 코드 자격의 기간이 끝나 환영 창으로 온 실행의 알림.
  const [trainingNotice, setTrainingNotice] = useState(false)
  const [page, setPage] = useState<Page>('entry')
  const pageRef = useRef<Page>('entry')
  const [attempt, setAttempt] = useState<WelcomeLoginView['attempt']>(null)
  const attemptRef = useRef<WelcomeLoginView['attempt']>(null)
  const [starting, setStarting] = useState(false)
  const [cancelling, setCancelling] = useState(false)
  // MoRan: 로그인 없이 시작하기를 고른 뒤 작업 창이 뜰 때까지의 상태와 저장 실패 알림.
  const [localStarting, setLocalStarting] = useState(false)
  const localRef = useRef(false)
  const [localFailed, setLocalFailed] = useState(false)
  // MoRan: 연수 코드 입력 화면. 교환 중에는 단추를 잠그고, 성공하면 작업 창이 뜰 때까지 여는 중 상태다.
  const [trainingCode, setTrainingCode] = useState('')
  const [profileStep, setProfileStep] = useState(false)
  const [affiliation, setAffiliation] = useState('')
  const [name, setName] = useState('')
  const affiliationInput = useRef<HTMLInputElement>(null)
  const profile = trainingProfile({ affiliation, name })
  const [trainingError, setTrainingError] = useState<MoranTrainingErrorCode | null>(null)
  const [trainingBusy, setTrainingBusy] = useState(false)
  const [trainingStarting, setTrainingStarting] = useState(false)
  const trainingRef = useRef(false)
  const composing = useRef(false)
  const trainingInput = useRef<HTMLInputElement>(null)
  const [copyFeedback, setCopyFeedback] = useState<{ status: 'idle' | 'busy' | 'copied' | 'failed' }>({ status: 'idle' })
  const copyState = copyFeedback.status
  const mounted = useRef(true)
  const revision = useRef(0)

  function navigate(next: Page) {
    pageRef.current = next
    setPage(next)
  }
  function showAccount(state: WelcomeLoginView) {
    // MoRan: 로그인 없이 시작하기·연수 코드가 진행 중이거나 코드 입력 화면이면 로그인 상태가 화면을 되돌리지 않는다.
    if (localRef.current || trainingRef.current || pageRef.current === 'training') return
    if (state.attempt === null && pageRef.current === 'entry') return
    attemptRef.current = state.attempt
    setAttempt(state.attempt)
    setStarting(false)
    setCopyFeedback({ status: 'idle' })
    navigate(state.attempt === null || state.attempt.phase === 'cancelled' ? 'entry' : 'account')
  }

  useEffect(() => {
    mounted.current = true
    document.documentElement.lang = api.id
    document.title = t.windowTitle
    const takeNotice = (): void => {
      void api.takeNotice().then((notice) => {
        if (mounted.current && notice === 'session-expired') setExpiryNotice(true)
        if (mounted.current && notice === 'training-expired') setTrainingNotice(true)
      }).catch((_closedChannel: unknown) => {
        // A closed Welcome IPC channel must not interrupt the sign-in page.
      })
    }
    takeNotice()
    const stop = api.onAccountState((state) => {
      revision.current++
      takeNotice()
      showAccount(state)
    })
    return () => { mounted.current = false; stop() }
  }, [api, t.windowTitle])

  useEffect(() => {
    if (page === 'training') (profileStep ? affiliationInput : trainingInput).current?.focus()
  }, [page, profileStep])

  useEffect(() => {
    if (copyState !== 'copied' && copyState !== 'failed') return
    const timer = setTimeout(() => { setCopyFeedback({ status: 'idle' }) }, 2000)
    return () => { clearTimeout(timer) }
  }, [copyFeedback])

  async function start() {
    navigate('account')
    setStarting(true)
    setAttempt(null)
    attemptRef.current = null
    const current = ++revision.current
    try {
      const state = await api.startSignIn()
      if (mounted.current && revision.current === current) showAccount(state)
    } catch {
      if (mounted.current && revision.current === current) setStarting(false)
    }
  }
  // MoRan: 로그인 없이 시작하기. 표시 저장이 끝나면 main이 작업 창을 띄우고 이 창을 닫는다.
  async function startLocal() {
    if (localRef.current) return
    localRef.current = true
    setLocalFailed(false)
    setLocalStarting(true)
    navigate('account')
    try {
      await api.skip()
    } catch {
      if (!mounted.current) return
      localRef.current = false
      setLocalStarting(false)
      setLocalFailed(true)
      navigate('entry')
    }
  }
  // MoRan: 첫 화면으로 돌아간다(코드 입력 화면, 로그인 실패·시간 초과 화면).
  function backToEntry() {
    if (trainingBusy || trainingRef.current) return
    if (profileStep) {
      setProfileStep(false)
      return
    }
    setName('')
    setAffiliation('')
    attemptRef.current = null
    setAttempt(null)
    setTrainingError(null)
    navigate('entry')
  }
  function openTraining() {
    setTrainingError(null)
    navigate('training')
  }
  function typeTrainingCode(value: string) {
    // 한글 자판으로 조합 중인 글자는 조합이 끝난 뒤(compositionend) 바꾼다. 조합 중에 값을 바꾸면 조합이 깨진다.
    setTrainingCode(composing.current ? value : trainingCodeInput(value))
    setTrainingError(null)
  }
  // 글자 칸에는 삽입점이 다음 빈 칸에만 보이므로, 눌러도 실제 삽입점을 끝에 둔다. 조합 중에 옮기면 조합이 깨진다.
  function caretToEnd({ currentTarget: input }: { currentTarget: HTMLInputElement }) {
    if (!composing.current) input.setSelectionRange(input.value.length, input.value.length)
  }
  // MoRan: 연수 코드를 낸다. 성공하면 main이 작업 창을 띄우고 이 창을 닫는다.
  async function submitTraining(event: FormEvent) {
    event.preventDefault()
    if (api.redeemTrainingCode === undefined || trainingBusy || trainingRef.current) return
    if (normalizeTrainingCode(trainingCode) === undefined || composing.current) return
    if (!profileStep) {
      setTrainingError(null)
      setProfileStep(true)
      return
    }
    if (profile === undefined) return
    trainingRef.current = true
    setTrainingBusy(true)
    setTrainingError(null)
    let error: MoranTrainingErrorCode | null
    try {
      const result = await api.redeemTrainingCode(trainingCode, profile)
      error = result.ok ? null : result.error
    } catch {
      error = 'server'
    }
    if (!mounted.current) return
    setTrainingBusy(false)
    if (error !== null) {
      trainingRef.current = false
      setTrainingError(error)
      setProfileStep(false)
      return
    }
    setTrainingStarting(true)
  }
  async function cancel() {
    if (cancelling || attemptRef.current === null) return
    setCancelling(true)
    const current = ++revision.current
    try {
      const state = await api.cancelSignIn(attemptRef.current.id)
      if (mounted.current && revision.current === current) showAccount(state)
    } catch {
      // The current attempt remains visible so cancellation can be retried.
    } finally {
      if (mounted.current) setCancelling(false)
    }
  }
  async function copyLink() {
    const current = attemptRef.current
    if (current?.phase !== 'waiting-browser' || (copyState === 'busy' || copyState === 'copied')) return
    setCopyFeedback({ status: 'busy' })
    try {
      await api.copySignInLink(current.id)
      if (mounted.current && attemptRef.current === current) setCopyFeedback({ status: 'copied' })
    } catch {
      if (mounted.current && attemptRef.current === current) setCopyFeedback({ status: 'failed' })
    }
  }

  const phase = localStarting || starting ? 'initializing' : attempt?.phase ?? 'failed'
  const waiting = phase === 'waiting-browser'
  const denied = phase === 'failed' && attempt?.errorCode === 'role-denied'
  const failed = phase === 'expired' || phase === 'failed'
  const progress = !waiting && !failed
  const title = localStarting ? t.localOpening : waiting ? t.waitingTitle : denied ? t.deniedTitle : phase === 'expired' ? t.expiredTitle
    : phase === 'failed' ? t.failedTitle : phase === 'initializing' ? t.opening : t.completing
  const description = denied ? t.deniedBody : phase === 'expired' ? t.expiredBody : phase === 'failed' ? t.failedBody : ''
  // 거절 화면은 왼쪽 띠의 로그인 대상 안내(`teacherOnly`: 교사 · 학생 계정)와 겹치므로 배지를 따로 달지 않는다.
  const badge = phase === 'expired' ? t.expiredBadge : ''
  const heading = page === 'entry' ? 'welcome-heading' : page === 'training' ? 'training-heading' : 'auth-status'
  const trainingReady = normalizeTrainingCode(trainingCode) !== undefined && (!profileStep || profile !== undefined)
  const participant = profileStep ? name.trim() : ''
  const label = !participant ? t.teacher
    : api.id === 'ko' && participant.endsWith(t.teacher) ? participant : t.teacherName.replace('{name}', () => participant)
  // 조합 중인 한글도 칸에는 영문 글쇠로 보인다.
  const trainingChars = trainingCodeInput(trainingCode).replace('-', '')
  const trainingCurrent = Math.min(trainingChars.length, TRAINING_CODE_LENGTH - 1)
  const trainingState = trainingError !== null ? 'error' : trainingBusy || trainingStarting ? 'busy' : undefined

  return <>
    {expiryNotice && <Toast text={m.welcomeSessionExpired} onDone={() => { setExpiryNotice(false) }} />}
    {localFailed && <Toast text={t.localFailed} onDone={() => { setLocalFailed(false) }} />}
    {trainingNotice && <Toast text={t.trainingExpired} onDone={() => { setTrainingNotice(false) }} />}
    <div className={page === 'training' ? 'mr-welcome mr-welcome-focus' : 'mr-welcome'}>
      <aside className="mr-band" aria-label={t.brand} hidden={page === 'training'}>
        <div className="titlebar" aria-hidden="true" />
        <img className="brand" src="assets/welcome-brand.svg" alt={t.brand} width="176" height="40" />
        <span className="mr-badge mr-badge-accent">{t.badge}</span>
        <p className="mr-band-note">{t.teacherOnly}</p>
      </aside>
      <main className="mr-panel" aria-labelledby={heading}>
        <div className="titlebar" aria-hidden="true" hidden={page === 'training'} />
        <section className="mr-page" hidden={page !== 'entry'}>
          <h1 id="welcome-heading" className="mr-title">{t.title}</h1>
          <p className="mr-lead">{t.subtitle}</p>
        </section>
        <section id="training-page" className="mr-focus-page" hidden={page !== 'training'}>
          <div className="mr-village" aria-hidden="true">
            <div className="mr-hero"><span className="mr-name" title={label}>{label}</span></div>
            <div className="mr-momo" />
          </div>
          <h1 id="training-heading" className="mr-title">{profileStep ? t.profileTitle : t.trainingTitle}</h1>
          {/* 보이는 것은 글자 칸이고, 입력은 그 위에 겹친 투명한 칸 하나가 받는다(붙여넣기·한글 조합·화면 낭독기). */}
          <form id="training-form" noValidate
            onSubmit={(event) => { void submitTraining(event) }}>
            {profileStep ? <div className="mr-profile">
              <p className="mr-lead">{t.profileHelp}</p>
              <label>{t.affiliation}
                <input ref={affiliationInput} autoComplete="off" maxLength={AFFILIATION_LIMIT} required
                  value={affiliation} readOnly={trainingBusy || trainingStarting}
                  onChange={(event) => { setAffiliation(event.target.value) }} />
              </label>
              <label>{t.participant}
                <input autoComplete="off" maxLength={NAME_LIMIT} required value={name} readOnly={trainingBusy || trainingStarting}
                  onChange={(event) => { setName(event.target.value) }} />
              </label>
            </div> : <div className="mr-code-field" data-state={trainingState}>
              <div className="mr-code-cells" aria-hidden="true">
                {Array.from({ length: TRAINING_CODE_LENGTH }, (_, index) => <span key={index} className="mr-code-cell"
                  data-filled={index < trainingChars.length || undefined}
                  data-current={index === trainingCurrent || undefined}>{trainingChars[index]}</span>)}
              </div>
              <input id="training-code" ref={trainingInput} className="mr-code-input" type="text" value={trainingCode}
                placeholder={t.trainingPlaceholder} autoComplete="off" autoCapitalize="characters" spellCheck={false}
                aria-labelledby="training-heading"
                aria-invalid={trainingError === null ? undefined : true}
                aria-describedby={trainingError === null ? undefined : 'training-error'}
                readOnly={trainingBusy || trainingStarting}
                onFocus={caretToEnd} onClick={caretToEnd}
                onCompositionStart={() => { composing.current = true }}
                onCompositionEnd={(event) => { composing.current = false; typeTrainingCode(event.currentTarget.value) }}
                onChange={(event) => { typeTrainingCode(event.currentTarget.value) }} />
            </div>}
          </form>
          <div className="mr-focus-message">
            {trainingError !== null && <p id="training-error" className="mr-error" role="alert">{t.trainingErrors[trainingError]}</p>}
            <p id="training-status" className="mr-lead" role="status">{trainingStarting ? t.localOpening : ''}</p>
          </div>
        </section>
        <section id="auth-page" className="mr-page" hidden={page !== 'account'} aria-live="polite">
          {badge !== '' && <span className="mr-badge mr-badge-warn">{badge}</span>}
          <h1 id="auth-status" className={progress ? 'mr-status' : 'mr-title'}>{title}</h1>
          {progress && <StateDot state="ongoing" size={16} className="mr-progress" />}
          {waiting && attempt?.userCode !== undefined && <div className="mr-code">
            <span className="mr-code-head"><span className="mr-label">{t.codeLabel}</span><StateDot state="ongoing" size={12} className="mr-progress" /></span>
            <output className="mr-code-value" aria-label={t.codeLabel}>{attempt.userCode}</output>
          </div>}
          {waiting && <p className="mr-lead">{t.waitingBody}</p>}
          {description !== '' && <p className="mr-lead">{description}</p>}
          {waiting && <div className="mr-link">
            <p className="mr-help">{t.copyHelp}</p>
            {attempt?.verificationUrl !== undefined && <p className="mr-address">
              <span className="mr-label">{t.addressLabel}</span>
              <span className="mr-address-value">{attempt.verificationUrl.replace(/^https?:\/\//, '')}</span>
            </p>}
            <button id="auth-copy" className="mr-button mr-secondary mr-small" type="button"
              disabled={copyState === 'busy' || copyState === 'copied'} onClick={() => { void copyLink() }}>
              {copyState === 'copied' ? t.copied : copyState === 'failed' ? t.copyFailed : t.copyLink}
            </button>
          </div>}
        </section>
        <div className="mr-actions">
          <div id="entry-actions" className="mr-action-stack" hidden={page !== 'entry'}>
            <button id="sign-in" className="mr-button mr-primary" type="button" onClick={() => { void start() }}>{t.signIn}</button>
            <p className="mr-help">{t.cliHelp}</p>
            {api.redeemTrainingCode !== undefined && <>
              <button id="start-training" className="mr-button mr-secondary" type="button" onClick={openTraining}>{t.trainingStart}</button>
              <p className="mr-help">{t.trainingHelp}</p>
            </>}
            <button id="start-local" className="mr-button mr-secondary" type="button" onClick={() => { void startLocal() }}>{t.localStart}</button>
            <p className="mr-help">{t.localHelp}</p>
          </div>
          <div id="training-actions" className="mr-focus-actions" hidden={page !== 'training'}>
            <button id="training-back" className="mr-text-button" type="button" disabled={trainingBusy || trainingStarting}
              onClick={backToEntry}>{profileStep ? t.profileBack : t.back}</button>
            <button id="training-submit" className="mr-button mr-primary" type="submit" form="training-form"
              disabled={!trainingReady || trainingBusy || trainingStarting}>
              {trainingBusy ? t.trainingChecking : profileStep ? t.profileSave : t.trainingSubmit}
            </button>
          </div>
          <div id="auth-actions" className="mr-action-stack" hidden={page !== 'account'}>
            <button id="auth-retry" className="mr-button mr-primary" type="button" hidden={!failed}
              onClick={() => { void start() }}>{denied ? t.deniedAction : t.retry}</button>
            {/* MoRan: 실패·시간 초과 화면에서도 다른 시작 방법(연수 코드, API 키)을 고를 수 있게 첫 화면으로 돌아간다. */}
            <button id="auth-back" className="mr-button mr-secondary" type="button" hidden={!failed}
              onClick={backToEntry}>{t.back}</button>
            <button id="auth-cancel" className="mr-button mr-secondary" type="button" hidden={failed || localStarting}
              disabled={cancelling || phase === 'committing' || phase === 'succeeded' || (phase === 'initializing' && !attempt?.id)}
              onClick={() => { void cancel() }}>{t.cancel}</button>
          </div>
        </div>
      </main>
    </div>
  </>
}
