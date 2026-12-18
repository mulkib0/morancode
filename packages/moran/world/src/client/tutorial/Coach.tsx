import { useEffect, useId, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import momo from '../assets/momo-wave.webp'
import square from '../assets/square.webp'
import { WORLD_FONT_FAMILY } from '../font-family.ts'
import { LineIcon, PixelIcon } from '../icons.tsx'
import type { CoachProps } from './contract.ts'
import { chapterOf, stepAt, STEPS, type ChipId } from './course.ts'
import { promptFor } from './judge.ts'
import { Practice } from './Practice.tsx'
import { LivePractice } from './LivePractice.tsx'
import { PromptIcon } from './PromptIcon.tsx'
import { targetOf } from './quest.ts'
import { activeDone, activePassed } from './state.ts'
import { placeKey } from './talk.ts'
import css from './Atlas.module.css'

/** Keep the session's actual editor mounted for submission, permissions, history and file previews. */
export function Coach(props: CoachProps): ReactNode {
  const { useTutorial, children, sessionId } = props
  const mine = useTutorial(state => state.status === 'active' && state.sessionId === sessionId)
  return mine ? <Studio {...props} /> : children
}

function Studio(props: CoachProps) {
  const { t, children, useLive, useTutorial, useInput, useBlock, showChat, openDialog, jump, setMode, setTrack, confirmStep,
    retry, saveDraft, inputActions, clearTrouble, openApp, openInBrowser, dismissV2Notice } = props
  const state = useTutorial(now => now)
  const live = useLive(now => now)
  const input = useInput(now => now)
  const block = useBlock(now => now)
  const [nudge, setNudge] = useState(false)
  const box = useRef<HTMLTextAreaElement>(null)
  const id = useId()
  const item = stepAt(state.step)
  const chapter = chapterOf(item)
  const { key, index, order } = item
  const passed = activePassed(state)[key] === true
  const writing = item.kind === 'write' && !passed
  const busy = live.running || state.pending !== null
  const chat = live.chat === true || busy
  const draft = state.drafts[key] ?? (key === 'ask' ? t('tutorial.atlas.starter') : '')
  const prompt = promptFor(item, draft, t)
  const { x, y } = targetOf(item, []).badge
  const art = {
    '--map': `url("${square}")`, '--x': `${(x / 14.4 - 16) / 0.68}%`, '--y': `${y / 7.2}%`,
    '--gal': `'${WORLD_FONT_FAMILY}', sans-serif`,
  } as CSSProperties
  useEffect(() => {
    setNudge(false)
    const caret = state.carets[key]
    if (caret && !chat) box.current?.setSelectionRange(...caret)
  }, [key, chat])
  const insert = (part: ChipId | 'example'): void => {
    const text = prompt.append(part)
    if (text === draft) return
    if (text.length > 4000) { setNudge(true); return }
    saveDraft(key, text, [text.length, text.length])
    setNudge(false)
    requestAnimationFrame(() => {
      const el = box.current
      if (!el) return
      el.focus({ preventScroll: true })
      el.setSelectionRange(text.length, text.length)
      el.scrollTop = el.scrollHeight
    })
  }
  const send = (): void => {
    if (!writing || busy || input.phase !== 'plain') return
    if (!prompt.ready) { setNudge(true); box.current?.focus(); return }
    if (block || input.draft.trim() !== '' || input.attachmentIds.length > 0) { showChat(true); return }
    clearTrouble()
    saveDraft(key, draft)
    inputActions.setDraft(draft)
    inputActions.submit()
  }
  const chips: (ChipId | 'example')[] = [...(item.chips ?? []), 'example']
  const words = chips.map((part) => {
    const example = part === 'example'
    const added = prompt.added(part)
    const label = example ? t('tutorial.ask.example') : t(`tutorial.chip.${part}.label`)
    return <button type="button" key={part} className={css.insertWord} aria-disabled={added} data-key={part}
      onClick={() => { insert(part) }}><PromptIcon name={part} />
      <span>{example && chips.length > 1 ? t(added ? 'tutorial.atlas.completed' : 'tutorial.atlas.complete')
        : t(added ? 'tutorial.atlas.added' : 'tutorial.atlas.add', { label })}</span>
      <i><LineIcon name={added ? 'check' : 'plus'} size={18} /></i></button>
  })
  const task = passed ? t(`tutorial.step.${key}.feedback`)
    : writing && prompt.ready ? t('tutorial.atlas.ready')
      : writing && prompt.missing.length > 0 && prompt.missing.length < chips.length - 1
        ? t('tutorial.atlas.missing', { label: prompt.missing.map(c => t(`tutorial.chip.${c}.label`)).join(' · ') })
        : t(`tutorial.step.${key}.check`)
  const last = order === chapter.steps.length - 1
  const chatButton = <button type="button" className={css.txt} onClick={() => { showChat(true) }}>
    <LineIcon name="chat" size={15} />{t('tutorial.atlas.chat')}</button>
  return <>
    <div className={css.transcript} hidden={!chat}>
      <div className={`${css.surface} ${css.returnBar}`}>
        <span>{busy ? t('tutorial.run.title') : t(`tutorial.step.${key}.title`)}</span>
        <button type="button" className={css.light} disabled={busy} onClick={() => { showChat(false) }}>{t('tutorial.dialog.back')}</button>
      </div>
      <div className={css.resident}>{children}</div>
    </div>
    {!chat && <div className={css.frame}><main className={`${css.surface} ${css.studio}`} key={key} data-tutorial-step={key}>
      <section className={css.coach} data-tutorial-coach={item.kind} aria-label={t('tutorial.coach.label')}>
        <div className={css.shead} data-tutorial-head="">
          <div className={css.line}><PixelIcon name={chapter.icon} size={23} />
            {t('tutorial.info.chapter', { n: item.chapter + 1, title: t(`tutorial.chapter.${chapter.id}.title`) })}
            <small>{t('tutorial.atlas.step', { order: order + 1, count: chapter.steps.length })}</small></div>
          <nav className={css.steps}>{STEPS.filter(s => s.chapter === item.chapter).map((s) => {
            const done = activeDone(state)[s.key] !== undefined
            return <button type="button" key={s.key} className={s === item ? css.active : done ? css.checked : undefined}
              aria-current={s === item ? 'step' : undefined} title={t(`tutorial.step.${s.key}.title`)}
              aria-label={t(`tutorial.step.${s.key}.short`)} onClick={() => { jump(s.index) }}>
              <i>{done ? <LineIcon name="check" size={14} /> : s.order + 1}</i><span>{t(`tutorial.step.${s.key}.short`)}</span></button>
          })}</nav>
        </div>
        <div className={css.scroll}>
          <div className={css.vista} style={art} data-tutorial-art=""><span>{t(placeKey(chapter.site))}</span></div>
          <div className={css.lesson}>
            <div className={css.guide}>
              <span className={css.momo} aria-hidden="true" style={{ backgroundImage: `url("${momo}")` }} />
              <div><div className={css.mName}>{t('resident.cat')}<span>{t(`tutorial.step.${key}.short`)}</span></div>
                <h2>{t(`tutorial.step.${key}.title`)}</h2></div>
            </div>
            <p>{t(`tutorial.step.${key}.tip`)}</p>
            {state.trouble && <p role="alert">{t(`tutorial.trouble.${state.trouble}.tip`)}</p>}
            {writing && <>
              <div className={`${css.promptExtras} ${css['count' + String(chips.length)]}`} role="group" aria-label={t('tutorial.ask.addHint')}>{words}</div>
              <div className={css.composer}>
                <label htmlFor={id}>{t('tutorial.atlas.ask')}</label>
                <textarea value={draft} ref={box} rows={3} id={id} maxLength={4000}
                  placeholder={t('tutorial.atlas.placeholder')}
                  onChange={(e) => { setNudge(false); saveDraft(key, e.target.value, [e.target.selectionStart, e.target.selectionEnd]) }}
                  onSelect={(e) => { const el = e.currentTarget; saveDraft(key, el.value, [el.selectionStart, el.selectionEnd]) }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && (e.metaKey || e.ctrlKey) && !e.nativeEvent.isComposing) { e.preventDefault(); send() }
                  }} />
                <div className={`${css.row} ${css.tags}`}>{chatButton}
                  <button type="button" className={css.send} data-coach-send="" onClick={send} disabled={input.phase !== 'plain'}>
                    {t('tutorial.write.send')}<LineIcon name="up" size={16} /></button></div>
              </div>
              {block && <p role="alert">{block.reason}</p>}
              {nudge && <p role="alert">{draft.length > 3800 ? t('tutorial.atlas.long') : t(`tutorial.step.${key}.hint`)}</p>}
            </>}
            <div className={writing ? css.promptActionRow : undefined}>
              <div className={`${css.task} ${passed || (writing && prompt.ready) ? css.success : ''}`} role="status">
                <LineIcon name={passed ? 'check' : 'locate'} size={18} /><span>{task}</span></div>
              <div className={`${css.line} ${css.helpbar}`}>
                <button type="button" className={css.txt} onClick={() => { openDialog('hint') }}>
                  <LineIcon name="bulb" size={16} />{t('tutorial.hint.title')}</button>
                {!writing && chatButton}
                {passed && (item.kind === 'write' || key === 'question') && <button type="button" className={css.txt}
                  onClick={retry}><LineIcon name="reset" size={14} />{t('tutorial.atlas.retry')}</button>}
              </div>
            </div>
            {state.v2CompleterNeedsCh5 && state.v2MigratedNotice && (
              <div className={css.task}>
                <span>{t('tutorial.v2.completerNotice')}</span>
                <button type="button" className={css.txt} onClick={dismissV2Notice}>
                  {t('dialog.close')}
                </button>
              </div>
            )}
            {state.appPath !== null && <div className={css.row}>
              <button type="button" data-coach-open="" className={css.outline} onClick={openApp}>
                <LineIcon name="external" size={15} />{t('tutorial.atlas.file')}</button>
              {!live.interactive && <button type="button" className={css.txt} onClick={openInBrowser}>{t('tutorial.open.browser')}</button>}
            </div>}
          </div>
        </div>
        <div className={css.sfoot}>
          <button type="button" className={css.light} onClick={() => { if (index === 0) setMode('town'); else jump(index - 1) }}>
            <LineIcon name="left" size={15} />{t(index === 0 ? 'view.world' : 'tutorial.help.prev')}</button>
          <button type="button" className={css.primary} data-coach-confirm="" disabled={!passed}
            onClick={() => { if (state.chapterEnd) openDialog('end'); else confirmStep() }}>
            {t(last ? 'tutorial.atlas.end' : 'tutorial.atlas.next')}<LineIcon name="arrow" size={16} /></button>
        </div>
      </section>
      <section className={css.preview}>
        <div className={css.previewHead}><b><LineIcon name="eye" size={18} />
          {chapter.id === 'github' || chapter.id === 'vercel' || chapter.id === 'interview' || chapter.id === 'supabase'
            ? t(state.track === 'live' ? 'tutorial.live.serviceHead' : 'tutorial.atlas.simulation', {
              service: { github: 'GitHub', vercel: 'Vercel', interview: t('tutorial.chapter.interview.serviceName'), supabase: 'Supabase' }[chapter.id],
            })
            : t('tutorial.atlas.preview')}</b>
        <div className={css.line}>
          <div className={css.trackSwitch} role="group" aria-label={t('tutorial.live.trackSwitchLabel')}>
            <button type="button" aria-pressed={state.track === 'live'} onClick={() => { setTrack('live') }}>
              {t('tutorial.live.trackLive')}
            </button>
            <button type="button" aria-pressed={state.track === 'sim'} onClick={() => { setTrack('sim') }}>
              {t('tutorial.live.trackSim')}
            </button>
          </div>
          <button type="button" className={css.txt} onClick={() => { openDialog('demo') }}>
            {t('tutorial.atlas.demo')}<LineIcon name="external" size={14} />
          </button>
        </div>
        </div>
        <div className={css.sandbox}><div className={`${css.play} ${key === 'devices' ? css.devices : ''}`}>
          {state.track === 'live'
            ? <LivePractice {...props} state={state} live={live} />
            : <Practice {...props} state={state} />}
        </div></div>
        <div className={css.notice}>{t(state.track === 'live' ? 'tutorial.live.noticeLive' : 'tutorial.atlas.notice')}</div>
      </section>
    </main></div>}
  </>
}
