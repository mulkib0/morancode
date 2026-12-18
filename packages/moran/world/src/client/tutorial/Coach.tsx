/**
 * 나란히 실습의 모모 안내 카드. 실제 대화 입력창 바로 위(`conversation.input.dock`)에 붙어, 지금 걸음에서 무엇을 쓰고 누를지
 * 알려 준다. 입력창과 보내기는 제품의 것을 그대로 쓴다: 이 카드는 초안을 읽고(체크), 문장을 덧붙이고(칩·예시), 보내기를 부를 뿐이다.
 *
 * 첫 프롬프트는 세 단계다: 목표 쓰기 → 기능 덧붙이기 → 보내기 전 확인. 앞의 두 단계에서 Enter는 보내지 않고 다음 단계로 넘어간다.
 * 쓰던 문장과 커서는 걸음마다 튜토리얼 저장소에 남겨, 마을에 다녀오거나 앱을 다시 열어도 이어 쓴다.
 */
import { useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import momoUrl from '../assets/momo-wave.webp'
import { LineIcon } from '../icons.tsx'
import type { CoachProps } from './contract.ts'
import { chapterOf, stepAt, type ChipId } from './course.ts'
import { firstMissing, readAsk } from './judge.ts'
import type { TutorialKey } from './locales/index.ts'
import css from './Studio.module.css'
import { coachHeadline, coachScene, placeKey } from './talk.ts'

/** 커서 자리를 남기는 간격(ms). */
const CARET_SAVE_DELAY = 300

/** 칩이 이미 들어갔다고 보는 첫 프롬프트 항목. */
const CHIP_PART: Partial<Record<ChipId, 'timer' | 'count'>> = { timer: 'timer', plus: 'count' }

/**
 * 안내 카드. 튜토리얼 실습 대화가 아니거나 튜토리얼이 진행 중이 아니면 아무것도 그리지 않는다.
 * @param props - 대화, 입력창 상태와 동작, 튜토리얼 저장소와 동작, 문구.
 * @returns 입력창 위 카드.
 */
export function Coach(props: CoachProps): ReactNode {
  const { sessionId, useTutorial } = props
  const mine = useTutorial(state => state.status === 'active' && state.sessionId === sessionId)
  return mine ? <CoachCard {...props} /> : null
}

function CoachCard(props: CoachProps): ReactNode {
  const {
    t, useTutorial, useLive, useInput, inputActions,
    saveDraft, noteSubmitted, setAskPhase, openApp, openInBrowser, confirmStep, exhibit, clearTrouble, openDialog, jump, setMode,
    focusInput,
  } = props
  const state = useTutorial(now => now)
  const live = useLive(now => now)
  const draft = useInput(input => input.draft)
  const phase = useInput(input => input.phase)
  const item = stepAt(state.step)
  const chapter = chapterOf(item)
  const scene = coachScene(state, live)
  const writing = scene.kind === 'ask' || scene.kind === 'write' || scene.kind === 'trouble'
  const saved = state.drafts[item.key] ?? ''
  const [nudge, setNudge] = useState<TutorialKey | null>(null)
  const key = item.key

  // 걸음이 바뀌면 지난 걸음의 안내 한 줄을 걷는다.
  useEffect(() => { setNudge(null) }, [key, state.askPhase])

  /** 커서를 글의 한 자리로 옮긴다(빈 글을 그 자리에 넣으면 입력창이 커서를 거기 둔다). */
  const caretTo = (at: number): void => {
    inputActions.insertText('', { start: at, end: at, draftRev: inputActions.captureInsertion().draftRev })
  }
  /** 입력창의 글을 통째로 바꾸고 커서를 끝에 둔다. */
  const replace = (text: string): void => {
    inputActions.setDraft(text)
    caretTo(text.length)
    setNudge(null)
    focusInput()
  }
  /** 쓰던 글 끝에 덧붙인다. 앞 글과 커서 뒤의 되돌리기 이력은 그대로 두고, 커서는 덧붙인 글 끝으로 간다. */
  const append = (addition: string): void => {
    const span = inputActions.captureInsertion()
    if (!inputActions.insertText(addition, { start: draft.length, end: draft.length, draftRev: span.draftRev })) {
      inputActions.setDraft(`${draft}${addition}`)
    }
    setNudge(null)
    focusInput()
  }
  /** 문장 하나를 새 줄에 덧붙인다. 같은 문장이 이미 있으면 그대로 둔다. */
  const addSentence = (sentence: string): void => {
    if (draft.includes(sentence)) { focusInput(); return }
    append(draft.trim() === '' || draft.endsWith('\n') ? sentence : `\n${sentence}`)
  }

  // ---- 쓰던 문장 되살리기: 입력창이 비어 있는데 이 걸음에 남긴 글이 있으면 넣고, 마지막 커서 자리로 간다. ----
  const restored = useRef('')
  useEffect(() => {
    if (!writing || restored.current === key) return
    restored.current = key
    const caret = state.carets[key]
    if (draft === '' && saved !== '') inputActions.setDraft(saved)
    else if (draft !== saved) return
    if (caret === undefined) return
    const now = inputActions.captureInsertion()
    if (now.start === caret[0] && now.end === caret[1]) return
    // 고른 범위는 되살리지 않고, 그 끝에 커서만 둔다.
    caretTo(Math.min(caret[1], saved.length))
  }, [key, writing])

  // 요청이 실패했거나 멈췄으면 보낸 문장을 입력창에 되돌려 놓는다(안내대로 문장이 그대로 남아 있게).
  const returned = useRef('')
  useEffect(() => {
    const mark = state.trouble === 'failed' || state.trouble === 'cancelled' ? `${key}:${state.trouble}` : ''
    if (mark === returned.current) return
    returned.current = mark
    if (mark !== '' && draft === '' && saved !== '' && phase === 'plain') replace(saved)
  }, [key, state.trouble])

  // ---- 입력창 → 저장소: 글이 바뀔 때마다, 그리고 커서가 옮겨질 때 조금 뒤에 남긴다. 보내는 중에는 남기지 않는다. ----
  const sent = useRef<string | null>(null)
  const before = useRef(phase)
  useEffect(() => {
    const was = before.current
    before.current = phase
    if (!writing && scene.kind !== 'running') return
    if (phase !== 'plain') {
      // 보내기에 들어갔다: 지금 글을 보낸 글로 잡아 둔다.
      if (was === 'plain' && draft.trim() !== '') sent.current = draft
      return
    }
    if (sent.current !== null) {
      // 보내기가 끝났다. 입력창이 비었으면 Host가 받은 것이고, 글이 남았으면 받지 못한 것이다(글은 입력창에 그대로 있다).
      if (draft === '') {
        noteSubmitted(key, sent.current)
        sent.current = null
        return
      }
      if (draft !== sent.current) sent.current = null
    }
    // 보낸 뒤 비워진 입력창이 남겨 둔 문장을 지우지 않게 한다.
    if (draft === '' && (state.pending !== null || state.trouble !== null)) return
    if (draft === saved) return
    const span = inputActions.captureInsertion()
    saveDraft(key, draft, [span.start, span.end])
  }, [draft, phase, key, writing])
  const latest = useRef({ draft, phase })
  latest.current = { draft, phase }
  useEffect(() => {
    if (!writing) return
    let timer: ReturnType<typeof setTimeout> | undefined
    const keep = (): void => {
      const now = latest.current
      if (now.phase !== 'plain' || now.draft === '') return
      const span = inputActions.captureInsertion()
      saveDraft(key, now.draft, [span.start, span.end])
    }
    const onSelection = (): void => {
      if (document.activeElement?.closest('[data-composer-input]') == null) return
      clearTimeout(timer)
      timer = setTimeout(keep, CARET_SAVE_DELAY)
    }
    document.addEventListener('selectionchange', onSelection)
    return () => {
      document.removeEventListener('selectionchange', onSelection)
      clearTimeout(timer)
      // 화면을 떠날 때(마을로, 다른 대화로) 마지막 커서를 남긴다.
      keep()
    }
  }, [key, writing])

  // ---- 첫 프롬프트의 단계 ----
  const parts = readAsk(draft)
  const advance = (): void => {
    if (scene.kind !== 'ask' || scene.phase === 2) return
    if (draft.trim() === '') { setNudge('tutorial.ask.empty'); focusInput(); return }
    if (scene.phase === 0) {
      const next = firstMissing(parts) === null ? 2 : 1
      setAskPhase(next)
      // 쓴 문장은 그대로 두고 다음 줄에서 이어 쓴다.
      if (next === 1 && !draft.endsWith('\n')) { append('\n'); return }
    } else {
      setAskPhase(2)
    }
    focusInput()
  }
  const advanceRef = useRef(advance)
  advanceRef.current = advance
  const guarding = scene.kind === 'ask' && scene.phase < 2
  useEffect(() => {
    if (!guarding) return
    // 앞의 두 단계에서 Enter는 보내지 않고 다음 단계로 넘어간다. 한글 조합 중이거나 보조 키를 같이 누른 Enter는 그대로 둔다.
    const onKeyDown = (event: KeyboardEvent): void => {
      // oxlint-disable-next-line typescript/no-deprecated -- Some IMEs report composition only through keyCode 229.
      if (event.key !== 'Enter' || event.isComposing || event.keyCode === 229) return
      if (event.shiftKey || event.metaKey || event.ctrlKey || event.altKey) return
      if (!(event.target instanceof Element) || event.target.closest('[data-composer-input]') === null) return
      // 명령·참조 고르기 목록이 열려 있으면 Enter는 그 목록의 것이다.
      if (document.querySelector('[data-composer-overlay] [role="listbox"], [data-composer-overlay] [role="menu"]') !== null) return
      event.preventDefault()
      event.stopPropagation()
      advanceRef.current()
    }
    document.addEventListener('keydown', onKeyDown, true)
    return () => { document.removeEventListener('keydown', onKeyDown, true) }
  }, [guarding])

  const send = (): void => {
    if (draft.trim() === '') { setNudge(scene.kind === 'ask' ? 'tutorial.ask.empty' : 'tutorial.write.empty'); focusInput(); return }
    inputActions.submit()
  }

  const chips = (item.chips ?? []).map((chip) => {
    const text = t(`tutorial.chip.${chip}.text`)
    const part = CHIP_PART[chip]
    const added = part === undefined ? draft.includes(text) : parts[part]
    return (
      <button key={chip} type="button" className={css.chip} disabled={added} data-added={added || undefined}
        onClick={() => { addSentence(text) }}>
        <LineIcon name={added ? 'check' : 'plus'} size={14} /><span>{t(`tutorial.chip.${chip}.label`)}</span>
      </button>
    )
  })

  const [title, tip] = coachHeadline(scene, item)
  const place = t(placeKey(chapter.site))
  const who = scene.kind === 'ask'
    ? t('tutorial.coach.first', { n: scene.phase + 1, name: t(`tutorial.ask.part.${scene.phase}`) })
    : t('tutorial.coach.place', { place, short: t(`tutorial.step.${item.key}.short`) })
  const missing = scene.kind === 'ask' && scene.phase === 2 ? firstMissing(parts) : null
  const confirmLabel = (item.kind === 'try' || item.kind === 'confirm') ? t(`tutorial.step.${item.key}.confirm` as TutorialKey) : ''
  const askAi = (): void => { replace(t(`tutorial.step.${item.key}.ask` as TutorialKey)) }

  let body: ReactNode = null
  if (scene.kind === 'ask' && scene.phase === 0) {
    body = (
      <>
        <div className={css.starter}>
          <span className={css.starterTag}>{t('tutorial.ask.example')}</span>
          <p>{t('tutorial.ask.sample')}</p>
          <button type="button" className={css.chip} aria-label={t('tutorial.ask.insertLabel')} title={t('tutorial.ask.insertLabel')}
            disabled={draft.includes(t('tutorial.ask.sample'))} onClick={() => { addSentence(t('tutorial.ask.sample')) }}>
            <LineIcon name="plus" size={14} /><span>{t('tutorial.ask.insert')}</span>
          </button>
        </div>
        <div className={css.row}>
          <span className={css.space} />
          <button type="button" className={css.primary} data-ready={parts.topic || undefined} onClick={advance}>
            {t(firstMissing(parts) === null ? 'tutorial.ask.next.2' : 'tutorial.ask.next.1')}<LineIcon name="arrow" size={16} />
          </button>
        </div>
      </>
    )
  } else if (scene.kind === 'ask' && scene.phase === 1) {
    body = (
      <>
        <div className={css.chips}>{chips}<small>{t('tutorial.ask.addHint')}</small></div>
        <div className={css.row}>
          <button type="button" className={css.plain} onClick={() => { setAskPhase(0); focusInput() }}>
            <LineIcon name="left" size={14} />{t('tutorial.ask.back')}
          </button>
          <span className={css.space} />
          <button type="button" className={css.primary} data-ready={firstMissing(parts) === null || undefined} onClick={advance}>
            {t('tutorial.ask.next.2')}<LineIcon name="arrow" size={16} />
          </button>
        </div>
      </>
    )
  } else if (scene.kind === 'ask') {
    body = (
      <>
        <p className={css.review} data-unsure={missing !== null || undefined}>
          {missing === null && <LineIcon name="check" size={17} />}
          <span>{t(missing === null ? 'tutorial.ask.ready' : `tutorial.ask.unsure.${missing}`)}</span>
        </p>
        <div className={css.row}>
          <button type="button" className={css.plain} onClick={() => { setAskPhase(1); focusInput() }}>
            <LineIcon name="left" size={14} />{t('tutorial.ask.back')}
          </button>
          <span className={css.space} />
          <button type="button" className={css.primary} data-ready="" data-coach-send="" disabled={phase !== 'plain'} onClick={send}>
            {t('tutorial.write.send')}<LineIcon name="up" size={16} />
          </button>
        </div>
      </>
    )
  } else if (scene.kind === 'write') {
    body = (
      <>
        {chips.length > 0 && <div className={css.chips}>{chips}<small>{t('tutorial.ask.addHint')}</small></div>}
        <div className={css.row}>
          {item.sample === true && (
            <button type="button" className={css.plain}
              onClick={() => { addSentence(t(`tutorial.step.${item.key}.sample` as TutorialKey)) }}>
              <LineIcon name="bulb" size={15} />{t('tutorial.write.example')}
            </button>
          )}
          <span className={css.space} />
          <button type="button" className={css.primary} data-ready={draft.trim() !== '' || undefined} data-coach-send=""
            disabled={phase !== 'plain'} onClick={send}>
            {t('tutorial.write.send')}<LineIcon name="up" size={16} />
          </button>
        </div>
      </>
    )
  } else if (scene.kind === 'trouble') {
    body = (
      <div className={css.row}>
        {draft === '' && saved !== '' && scene.trouble !== 'nofile' && (
          <button type="button" className={css.primary} data-ready="" onClick={() => { replace(saved); clearTrouble() }}>
            {t('tutorial.trouble.retry')}<LineIcon name="reset" size={15} />
          </button>
        )}
      </div>
    )
  } else if (scene.kind === 'open') {
    body = (
      <div className={css.row}>
        <button type="button" className={css.primary} data-ready="" data-coach-open="" onClick={openApp}>
          {t('tutorial.open.cta')}<LineIcon name="external" size={16} />
        </button>
      </div>
    )
  } else if (scene.kind === 'try' || scene.kind === 'exhibit') {
    body = (
      <>
        {!state.opened && <p className={css.review} data-unsure="">{t('tutorial.try.first')}</p>}
        {state.opened && !live.interactive && (
          <p className={css.review} data-unsure="">
            <span>{t('tutorial.open.static')}</span>
            <button type="button" className={css.plain} onClick={openInBrowser}>{t('tutorial.open.browser')}</button>
          </p>
        )}
        <div className={css.row}>
          <button type="button" className={state.opened ? css.soft : css.primary} data-ready={state.opened ? undefined : ''} data-coach-open=""
            onClick={openApp}>
            {t(state.opened ? 'tutorial.open.again' : 'tutorial.open.cta')}<LineIcon name="external" size={16} />
          </button>
          {scene.kind === 'try' && (
            <button type="button" className={css.plain} onClick={askAi}><LineIcon name="chat" size={15} />{t('tutorial.confirm.ask')}</button>
          )}
          <span className={css.space} />
          {scene.kind === 'try'
            ? (
              <button type="button" className={css.primary} data-ready={state.opened || undefined} data-coach-confirm=""
                disabled={!state.opened} onClick={confirmStep}>
                {confirmLabel}<LineIcon name="check" size={16} />
              </button>
            )
            : (
              <button type="button" className={css.primary} data-ready={state.opened || undefined} data-coach-exhibit=""
                disabled={!state.opened} onClick={exhibit}>
                {t('tutorial.exhibit.cta')}<LineIcon name="arrow" size={16} />
              </button>
            )}
        </div>
      </>
    )
  } else if (scene.kind === 'confirm') {
    body = (
      <div className={css.row}>
        <button type="button" className={css.plain} onClick={askAi}><LineIcon name="chat" size={15} />{t('tutorial.confirm.ask')}</button>
        <span className={css.space} />
        <button type="button" className={css.primary} data-ready="" data-coach-confirm="" onClick={confirmStep}>
          {confirmLabel}<LineIcon name="check" size={16} />
        </button>
      </div>
    )
  } else if (scene.kind === 'end') {
    body = (
      <div className={css.row}>
        <span className={css.space} />
        <button type="button" className={css.primary} data-ready="" onClick={() => { openDialog('end') }}>
          {t('tutorial.cta.result')}<LineIcon name="arrow" size={16} />
        </button>
      </div>
    )
  }

  return (
    <section className={css.coach} aria-label={t('tutorial.coach.label')} data-tutorial-coach={scene.kind}
      data-tutorial-step={item.key} data-ask-phase={scene.kind === 'ask' ? scene.phase : undefined}>
      <div className={css.intro} aria-live="polite">
        <span className={css.momo} style={{ backgroundImage: `url("${momoUrl}")` }} aria-hidden="true" />
        <div className={css.introText}>
          <div className={css.who}><b>{t('resident.cat')}</b><span>{who}</span></div>
          <h2>{t(title)}</h2>
          <p>{t(tip)}</p>
        </div>
      </div>
      {nudge !== null && <p className={css.nudge} role="alert">{t(nudge)}</p>}
      {scene.kind === 'running' && <div className={css.working} aria-hidden="true"><i /><i /><i /></div>}
      {body}
      <div className={css.helper}>
        <button type="button" className={css.plain} onClick={() => { openDialog('hint') }}>
          <LineIcon name="bulb" size={15} />{t('tutorial.help.hint')}
        </button>
        <button type="button" className={css.plain} onClick={() => { openDialog('check') }}>
          <LineIcon name="check" size={15} />{t('tutorial.help.check')}
        </button>
        <span className={css.space} />
        {item.index > 0 && scene.kind !== 'running' && (
          <button type="button" className={css.plain} onClick={() => { jump(state.chapterEnd ? item.index : item.index - 1) }}>
            <LineIcon name="left" size={13} />{t('tutorial.help.prev')}
          </button>
        )}
        <button type="button" className={css.plain} onClick={() => { setMode('town') }}>
          <LineIcon name="village" size={14} />{t('tutorial.help.town')}
        </button>
      </div>
    </section>
  )
}
