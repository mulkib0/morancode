import { useState, type ReactNode } from 'react'
import { LineIcon, PixelIcon } from '../icons.tsx'
import { Book, Card, observations, Picker, Pills, ReviewRow, type Observation } from './Book.tsx'
import type { TutorialActions } from './contract.ts'
import { activePassed, type TutorialState } from './state.ts'
import { chapterIndexOf, chapterOf, stepAt, stepIndexOf } from './course.ts'
import { InterviewSimPractice } from './InterviewSimPractice.tsx'
import type { QuestTranslate } from './quest.ts'
import css from './Atlas.module.css'

/** The interactive right side of a lesson. No service credentials or student data are needed. */
export function Practice({ t, state, practice, updateSimInterview, exhibit, openGallery, jump }: {
  t: QuestTranslate
  state: TutorialState
} & Pick<TutorialActions, 'practice' | 'updateSimInterview' | 'exhibit' | 'openGallery' | 'jump'>) {
  const step = stepAt(state.step)
  const { key } = step
  const ok = activePassed(state)[key] === true
  const interviewChapter = chapterIndexOf('interview')
  const hasApprovedSimPrd = state.simInterview.approvedVersion >= 1
  const simMemo = state.simInterview.memoText || (hasApprovedSimPrd ? t('tutorial.interview.memoPromptColor') : '')
  const showSimMemoGuidance = step.chapter >= interviewChapter && simMemo !== ''
  const data = state.atlas
  const model = observations(t, data)
  const { own, rows, types, places, seasons, group, record } = model
  const teams = rows.slice(0, 2)
  const [checks, setChecks] = useState<number[]>([])
  const [wrong, setWrong] = useState(false)
  const [permission, setPermission] = useState(-1)
  const [text, setText] = useState(() => {
    switch (key) {
      case 'commit': return data.commit || t('tutorial.atlas.v1')
      case 'garden': return data.garden || record('bug').note
      case 'pond': return data.pond || record('frog').note
      case 'question': return data.question || t('tutorial.atlas.defaultQuestion')
      default: return own.note
    }
  })
  const [title, setTitle] = useState(data.title || t('tutorial.atlas.title'))
  const paper = (name: string, content: ReactNode, sub?: string, icon = chapterOf(step).icon) => (
    <div className={css.paper}>
      <div className={css.appTitle}><PixelIcon name={icon} size={23} /><h3>{name}</h3>{sub && <small>{sub}</small>}</div>
      {content}
      {wrong && <p className={css.task} role="alert">{t(`tutorial.step.${key}.hint`)}</p>}
    </div>
  )
  const result = <p className={css.result}><LineIcon name="check" />{t(`tutorial.step.${key}.feedback`)}</p>
  const pass = (): void => { setWrong(false); practice({}, true) }
  const choices = (options: string[][], correct: number[], label: string) => <>
    <div className={css.choices}>{options.map(([name, detail], i) => {
      const selected = (ok ? correct : checks).includes(i)
      return <button type="button" key={i} className={selected ? css.picked : undefined} disabled={ok} aria-pressed={selected}
        onClick={() => { setChecks(selected ? checks.filter(v => v !== i) : [...checks, i]); setWrong(false) }}>
        <span className={css.checkbox}>{selected && <LineIcon name="check" size={15} />}</span>
        <span>{name}<small>{detail}</small></span><LineIcon name="list" />
      </button>
    })}</div>
    {ok ? result : <button type="button" className={`${css.solid} ${css.full}`} onClick={() => {
      if (checks.length === correct.length && correct.every(i => checks.includes(i))) pass()
      else setWrong(true)
    }}>{label}</button>}
  </>
  const quiz = (options: string[], correct: number) => <div className={css.choices}>{options.map((label, i) => (
    <button type="button" key={label} disabled={ok} className={ok && i === correct ? css.picked : undefined}
      onClick={() => { if (correct === i) pass(); else setWrong(true) }}><span className={css.opt}>{i + 1}</span>
      {label}{ok && correct === i && <LineIcon name="check" />}</button>
  ))}</div>
  const repository = 'school-atlas'
  const account = 'my-class'
  const versions = ['v1', 'v2']
  const file = state.appPath?.split(/[\\/]/).pop() || 'index.html'
  const repo = <><div className={css.tiny}>{account} / {repository}</div><div className={css.fileline}>{file}<span>{t('tutorial.atlas.code')}</span></div></>
  const memo = <label className={css.phoneNote}>{t('tutorial.atlas.memo')}
    {showSimMemoGuidance && <span className={css.tiny} data-testid="sim-memo-guidance">{simMemo}</span>}
    <textarea rows={2} maxLength={key === 'second' || key === 'compare' ? 150 : 65} value={text}
      onChange={(e) => { setText(e.target.value); if (key === 'second' || key === 'compare') practice({ memo: e.target.value }) }} /></label>
  const mobile = (row: Observation, i: number) => {
    const editing = (key === 'garden' || key === 'pond') && !ok
    const submitted = (data.submitted & (1 << i)) !== 0
    return <div key={i} className={css.phone}><div className={css.phonehead}>school-atlas.example</div>
      <b>{group(i + 1)}</b><img className={css.photo} src={row.src} alt={row.name} />
      <strong>{row.name}</strong><small>{places[row.place]}</small>
      {editing ? memo : <p>{row.note}</p>}
      {editing ? <button type="button" disabled={!text.trim()} className={`${css.solid} ${css.full}`}
        onClick={() => { practice(i === 0 ? { garden: text.trim() } : { pond: text.trim() }, true) }}>{t('tutorial.atlas.localSave')}</button>
        : key === 'submit' && !submitted ? <button type="button" className={`${css.solid} ${css.full}`} onClick={() => {
          const sent = data.submitted | (1 << i)
          practice({ submitted: sent }, sent === 3)
        }}>{t('tutorial.atlas.submit')}</button>
          : <div className={css.stamp}>{key === 'submit' ? t('tutorial.atlas.pending') : t('tutorial.atlas.count', { n: 1 })}</div>}
    </div>
  }
  const showFileStep = (index: number) => <button type="button" className={css.outline} onClick={() => { jump(index) }}>
    {t('tutorial.open.missing')}<LineIcon name="left" /></button>
  switch (key) {
    case 'ask': case 'open': case 'edit': case 'exhibit': case 'feature': {
      if (key === 'feature' && ok) break
      const location = key === 'exhibit' || key === 'feature' || (key === 'edit' && ok)
      return <div className={css.specimen}>{paper(t('tutorial.chapter.first.title'), <>
        <div className={css.detailPhoto}><img className={css.photo} src={own.src} alt={own.name} /><span>{t('tutorial.atlas.date')}</span></div>
        <div className={css.singleName}><h2>{own.name}</h2>{location && data.place >= 0 && <span>{places[data.place]}</span>}</div>
        {key === 'open' && <>
          <div className={css.fieldname}>{t('tutorial.atlas.change')}</div>
          <Picker t={t} value={data.photo} choose={(photo) => {
            if (photo === data.photo) { setWrong(!ok); return }
            setWrong(false)
            practice({ photo, place: -1, memo: '' }, true)
          }} /></>}
        {location && <><div className={css.fieldname}>{t('tutorial.atlas.place')}</div>
          <Pills labels={places} selected={data.place} choose={(place) => { if (place !== data.place) practice({ place }) }} /></>}
        {key === 'exhibit' && (state.appPath === null ? showFileStep(0) :
          <button type="button" disabled={data.place < 0} className={`${css.solid} ${css.full}`} onClick={ok ? openGallery : exhibit}>
            <PixelIcon name="star" size={17} />{t(ok ? 'tutorial.end.gallery' : 'tutorial.exhibit.cta')}</button>)}
      </>, key === 'ask' && !ok ? t('tutorial.atlas.example') : t('tutorial.atlas.mine'), 'leaf')}
      {key === 'ask' && !ok && <p className={css.caption}>{t('tutorial.atlas.caption')}</p>}
      </div>
    }
    case 'prep': return paper(t('tutorial.atlas.files'), <>
      <div className={css.tiny}>{account} / {repository} · {t('tutorial.atlas.private')}</div>
      {choices([[file, t('tutorial.atlas.code')], [t('tutorial.atlas.roster'), t('tutorial.atlas.names')],
        [t('tutorial.atlas.originals'), t('tutorial.atlas.gps')], ['.env.local', t('tutorial.atlas.secret')]], [0], t('tutorial.atlas.checkFiles'))}
    </>, 'GitHub')
    case 'commit': return paper(t('tutorial.atlas.commit'), <>{repo}{ok ? result : <>
      <label><span className={css.fieldname}>{t('tutorial.atlas.description')}</span>
        <input maxLength={50} value={text} onChange={(e) => { setText(e.target.value) }} /></label>
      <button type="button" disabled={!text.trim()} className={`${css.solid} ${css.full}`}
        onClick={() => { practice({ commit: text.trim() }, true) }}>{t('tutorial.atlas.keepOne')}</button></>}</>, t('tutorial.atlas.private'))
    case 'memo': case 'second': case 'compare': {
      const editing = key === 'second' || (key === 'compare' ? data.version === 2 : ok)
      return paper(t('tutorial.atlas.mine'), <>
        {key === 'compare' && <Pills labels={['v1 · ' + t('tutorial.atlas.first'), 'v2 · ' + t('tutorial.atlas.v2')]}
          selected={data.version - 1} choose={(i) => {
            practice({ version: i + 1, compared: i === 0 || data.compared }, (i === 1 && data.compared) || ok)
          }} />}
        <div className={css.obs}><img className={css.photo} src={own.src} alt={own.name} />
          <div><small>{types[own.type]} · {places[own.place]}</small><strong>{own.name}</strong></div></div>
        {editing && memo}
        {key === 'second' && !ok ? <button type="button" className={`${css.solid} ${css.full}`} disabled={!text.trim()}
          onClick={() => { practice({ memo: text.trim() }, true) }}>{t('tutorial.atlas.keepTwo')}</button>
          : <div className={css.versions}><div><i />{versions[0]}　{data.commit || t('tutorial.atlas.v1')}<LineIcon name="check" /></div>
            {editing && key !== 'memo' && <div><i />{versions[1]}　{t('tutorial.atlas.v2')}<LineIcon name="check" /></div>}</div>}
      </>, key === 'compare' ? t('tutorial.atlas.compare') : file)
    }
    case 'deploy': return paper(t('tutorial.atlas.address'), <>{repo}{ok ? <div className={css.tiny}>school-atlas.example</div>
      : choices([['school-atlas · v2', t('tutorial.atlas.latest')], [t('tutorial.atlas.scope'), t('tutorial.atlas.public')]],
        [0, 1], t('tutorial.atlas.deploy'))}</>, 'Vercel')
    case 'garden': case 'pond': return <div className={css.phoneSolo}>{teams.map((row, i) => i === (key === 'garden' ? 0 : 1) ? mobile(row, i) : null)}</div>
    case 'devices': return paper(t('tutorial.atlas.devices'), <><div className={css.duo}>{teams.map(mobile)}</div>
      {quiz([t('tutorial.atlas.urls'), t('tutorial.atlas.connect'), t('tutorial.atlas.colors')], 1)}</>, t('tutorial.atlas.compare'))
    case 'introSkill': case 'enableInterview': case 'interview': case 'draftPrd': case 'approvePrd': case 'usePrd':
      return <InterviewSimPractice t={t} state={state} stepKey={key} practice={practice} updateSimInterview={updateSimInterview} />
    case 'table': return paper(t('tutorial.atlas.table'), <>
      <div className={css.tiny}>{repository} · {t('tutorial.atlas.oneRow')}</div>
      {choices([[t('tutorial.atlas.fields'), t('tutorial.atlas.fromCard')], [t('tutorial.atlas.privateFields'), t('tutorial.atlas.names')],
        [t('tutorial.atlas.path'), t('tutorial.atlas.storage')], [t('tutorial.atlas.status'), t('tutorial.atlas.review')]],
      [0, 2, 3], t('tutorial.atlas.checkTable'))}</>, 'Supabase')
    case 'permission': return paper(t('tutorial.atlas.access'), <>
      {hasApprovedSimPrd && (
        <div className={css.urlCard}>
          <b>{t('tutorial.interview.approvedSummaryBadge', { v: state.simInterview.approvedVersion })}</b>
          <span data-testid="sim-perm-guidance">{simMemo}</span>
        </div>
      )}
      <div className={css.gridTable}>
        <div><b>{t('tutorial.atlas.action')}</b><b>{t('tutorial.atlas.student')}</b><b>{t('tutorial.atlas.teacher')}</b></div>
        <div><span>{t('tutorial.atlas.submit')}</span><span>{t('tutorial.atlas.ownTeam')}</span><span>✓</span></div>
        <div><span>{t('tutorial.atlas.review')}</span><span>{t('tutorial.atlas.ownTeam')}</span><span>{t('tutorial.atlas.all')}</span></div>
        <div><span>{t('tutorial.atlas.publicCards')}</span><span>{t('tutorial.atlas.class')}</span><span>{t('tutorial.atlas.class')}</span></div>
      </div>
      <p className={css.fieldname}>{t('tutorial.atlas.who')}</p>
      <Pills labels={[t('tutorial.atlas.anyone'), t('tutorial.atlas.ownTeam'), t('tutorial.atlas.onlyTeacher')]}
        selected={ok ? 2 : permission} choose={(i) => { if (!ok) { setPermission(i); setWrong(false) } }} />
      {ok ? result : <button type="button" className={`${css.solid} ${css.full}`}
        onClick={() => { if (permission === 2) pass(); else setWrong(true) }}>{t('tutorial.atlas.redeploy')}</button>}
    </>, 'Supabase')
    case 'submit': return paper(t('tutorial.atlas.teamSubmit'), <>
      {simMemo !== '' && <div className={css.tiny} data-testid="sim-submit-guidance">{simMemo}</div>}
      <div className={css.duo}>{teams.map(mobile)}</div>
      <p className={css.result}>{t('tutorial.atlas.inbox')} {data.submitted === 3 ? 2 : data.submitted === 0 ? 0 : 1} · {t('tutorial.atlas.publicCards')} 0</p></>, t('tutorial.atlas.student'))
    case 'student': return paper(t('tutorial.atlas.shared'), <>
      {teams.slice(0, 1).map(row => <Card key={row.src} row={row} model={model} t={t} wide />)}
      <div className={css.tiny}>{record('frog').name} · {t('tutorial.atlas.pending')}</div>
      <b className={css.fieldname}>{t('tutorial.atlas.howMany')}</b>{quiz(['0', '1', '2'], 1)}
    </>, group(2), 'book')
    case 'approve': case 'publish': {
      if (key === 'publish' && ok) return paper(t('tutorial.atlas.shared'), <div className={css.duo}>
        {[1, 2].map(n => <div key={n}><b>{group(n)}</b><div className={css.stack}>{teams.map(row => (
          <Card key={row.src} row={row} model={model} t={t} />))}</div></div>)}</div>, t('tutorial.atlas.count', { n: 2 }), 'book')
      const count = key === 'approve' ? Number(ok) : Math.max(data.approved, 1)
      return paper(t('tutorial.atlas.inbox'), <>{teams.map((row, i) => <div key={row.src} className={css.reviewItem}>
        <ReviewRow row={row} model={model} />
        {i < count ? <div className={css.stamp}>{t('tutorial.atlas.publicCards')}</div>
          : <button type="button" className={`${css.outline} ${css.full}`} onClick={() => {
            if (key === 'approve' && i !== 0) { setWrong(true); return }
            setWrong(false)
            practice({ approved: i + 1 }, i === 0)
          }}>{t('tutorial.atlas.approve', { place: places[row.place] ?? '' })}</button>}
      </div>)}{count === 2 && <button type="button" className={`${css.solid} ${css.full}`} onClick={pass}>{t('tutorial.atlas.viewStudent')}</button>}</>,
      t('tutorial.atlas.review') + ' ' + String(2 - count))
    }
    case 'own': return ok ? <Book t={t} data={data} memoGuidance={simMemo} showDistinctCounts /> : paper(t('tutorial.atlas.shared'), <>
      <div className={css.urlCard}>
        <b>{t('tutorial.interview.ch7ExtendPrdTitle')}</b>
        <span>{t('tutorial.interview.ch7ExtendPrdBody')}</span>
        {!state.simInterview.ch7ExtendedApproved ? (
          <button
            type="button"
            className={css.solid}
            onClick={() => { updateSimInterview({ ch7ExtendedApproved: true, approvedVersion: 2 }) }}
          >
            {t('tutorial.interview.approveV2Btn')}
          </button>
        ) : (
          <span className={css.result}><LineIcon name="check" />{t('tutorial.interview.approvedV2Badge')}</span>
        )}
      </div>
      {teams.map(row => <ReviewRow key={row.src} row={row} model={model} />)}
    </>, t('tutorial.atlas.count', { n: 2 }), 'leaf')
    case 'explore': return <Book t={t} data={data} memoGuidance={simMemo} showDistinctCounts explore={(zone, season) => { practice({ zone, season }, zone === 0 && season === 0) }} />
    case 'interpret': return paper([places[0], seasons[0]].join(' · '), <>
      <div className={css.cards}>{rows.filter(r => r.place === 0 && r.season === 0).map(row => (
        <Card key={row.src} row={row} t={t} model={model} />))}</div>
      <div className={css.tiny}>{t('tutorial.interview.c8Caution')}</div>
      <p className={css.fieldname}>{t('tutorial.atlas.distinct')}</p>{quiz([t('tutorial.atlas.oneName'), t('tutorial.atlas.twoNames')], 0)}
    </>, t('tutorial.atlas.compare'), 'leaf')
    case 'question': return ok ? <Book data={data} t={t} memoGuidance={simMemo} showDistinctCounts /> : paper(t('tutorial.atlas.custom'), <>
      <label><span className={css.fieldname}>{t('tutorial.atlas.bookTitle')}</span><input maxLength={36} value={title} onChange={(e) => { setTitle(e.target.value) }} /></label>
      <label><span className={css.fieldname}>{t('tutorial.atlas.question')}</span><textarea maxLength={120} rows={3} value={text} onChange={(e) => { setText(e.target.value) }} /></label>
      <button type="button" className={`${css.solid} ${css.full}`} disabled={!title.trim() || text.trim().length < 5}
        onClick={() => { practice({ title: title.trim(), question: text.trim() }, true) }}>{t('tutorial.atlas.apply')}</button>
    </>, undefined, 'leaf')
    case 'save': return <>
      <div className={css.finalBar}><Card row={own} t={t} model={model} inspect={() => { practice({ inspected: true }) }} />
        {state.appPath === null ? showFileStep(stepIndexOf('own')) : <button type="button" disabled={!data.inspected} className={css.solid}
          onClick={ok ? openGallery : exhibit}><PixelIcon name="star" size={16} />{t(ok ? 'tutorial.end.gallery' : 'tutorial.exhibit.cta')}</button>}</div>
      <Book data={data} t={t} memoGuidance={simMemo} showDistinctCounts inspect={() => { practice({ inspected: true }) }} />
    </>
    case 'test': case 'bug': case 'verify': break
  }
  const broken = key === 'test' || (key === 'bug' && !ok)
  const adding = key === 'test' && !data.added
  const cards = [own, ...(['bug', 'flower', 'frog', 'bird'] as const).filter(id => id !== data.photo).map(record)].slice(0, adding ? 1 : 3)
  const indexes = [-1, ...Array.from(new Set(cards.map(r => r.type))).sort()]
  const filter = key === 'feature' || adding ? -1 : data.filter
  const visible = cards.filter(r => broken || filter === -1 || r.type === filter)
  return paper(t('tutorial.atlas.mine'), <>
    <Pills labels={indexes.map(i => types[i] ?? t('tutorial.atlas.all'))} selected={indexes.indexOf(filter)}
      choose={(i) => {
        const next = indexes[i] ?? -1
        if (key === 'test') practice({ filter: next }, ok || (!adding && next === 0))
        else if (key === 'verify') practice({ filter: next, tested: data.tested || next === 0 }, ok || (next === -1 && data.tested))
        else practice({ filter: next })
      }} />
    <div className={css.cards}>{visible.map(row => <Card key={row.src} t={t} row={row} model={model} />)}</div>
    {adding && <button type="button" className={`${css.outline} ${css.full}`} onClick={() => { practice({ added: true, filter: -1 }) }}>
      <LineIcon name="plus" />{t('tutorial.atlas.addTwo')}</button>}
    {key === 'verify' && data.tested && !ok && <p className={css.result}>{t('tutorial.atlas.allAgain')}</p>}
  </>, t('tutorial.atlas.count', { n: visible.length }), 'leaf')
}
