import { useEffect, useId, useState, type ReactNode } from 'react'
import { Modal } from '@deepseek-ai/dsh-client-ui-primitives'
import bug from '../assets/atlas-bug.webp'
import bug2 from '../assets/atlas-bug2.webp'
import bird from '../assets/atlas-bird.webp'
import flower from '../assets/atlas-flower.webp'
import frog from '../assets/atlas-frog.webp'
import butterfly from '../assets/atlas-butterfly.webp'
import { LineIcon, PixelIcon } from '../icons.tsx'
import type { QuestTranslate } from './quest.ts'
import { PHOTOS, type AtlasProgress, type Photo } from './atlas.ts'
import { Campus } from './Campus.tsx'
import css from './Atlas.module.css'

/** The photos, authors and terms travel with the lesson, including in offline builds. */
export const photos = {
  bug: { src: bug, type: 0, place: 0, season: 0, group: 1, author: 'KKPCW (Kyu3)', file: 'Coccinella septempunctata on the leaf - 1.jpg', license: 'CC BY-SA 4.0' },
  bug2: { src: bug2, type: 0, place: 0, season: 0, group: 3, author: 'Kaldari', file: 'Kaldari Coccinella septempunctata 01.jpg', license: 'CC0 1.0' },
  bird: { src: bird, type: 3, place: 2, season: 2, group: 2, author: 'Arnstein Rønning', file: 'Passer montanus no.JPG', license: 'CC BY 3.0' },
  frog: { src: frog, type: 2, place: 1, season: 1, group: 2, author: 'Warehadokuro', file: 'Japanese tree frog (Hyla japonica), green.jpg', license: 'CC BY-SA 4.0' },
  flower: { src: flower, type: 1, place: 2, season: 0, group: 3, author: 'Kollibri1969', file: 'Dandelion (Taraxacum officinale) blossom.jpg', license: 'CC0 1.0' },
  butterfly: { src: butterfly, type: 0, place: 0, season: 1, group: 1, author: 'Fentriss', file: 'Baypierisrapaesmall072023.jpg', license: 'CC0 1.0' },
} as const

/** Shared labels and records for practice and the gallery. */
export function observations(t: QuestTranslate, data: AtlasProgress) {
  const places = [t('tutorial.atlas.bed'), t('tutorial.atlas.pond'), t('tutorial.atlas.field')]
  const seasons = [t('tutorial.atlas.spring'), t('tutorial.atlas.summer'), t('tutorial.atlas.autumn'), t('tutorial.atlas.winter')]
  const types = [t('tutorial.atlas.insect'), t('tutorial.atlas.plant'), t('tutorial.atlas.amphibian'), t('tutorial.atlas.birdType'), t('tutorial.atlas.other')]
  const group = (n: number): string => n === 0 ? t('tutorial.atlas.teacherCard') : t('tutorial.atlas.group', { n })
  function record(id: Photo): Observation {
    const { src, type, place, season, group } = photos[id]
    return { src, type, place, season, group, name: t(`tutorial.atlas.${id}`), note: t(`tutorial.atlas.${id}Note`) }
  }
  const first = record(data.photo)
  const own = { ...first, group: 0, season: 1, place: data.place < 0 ? first.place : data.place, note: data.memo || first.note }
  const teams = [record('bug'), record('frog')]
  const rows = [...teams.map((r, i) => ({ ...r, note: (i === 0 ? data.garden : data.pond) || r.note })),
    record('bug2'), record('flower'), record('bird'), record('butterfly'), own]
  return { places, seasons, types, group, record, own, rows }
}

/** One observation. The user's picture, if any, is held in memory only. */
export interface Observation {
  src: string
  name: string
  type: number
  place: number
  season: number
  group: number
  note: string
}

/** Toggle group shared by filters, places, versions and permissions. */
export function Pills({ labels, selected, choose }: {
  labels: readonly string[]
  selected: number
  choose: (index: number) => void
}) {
  return <div className={css.pills}>{labels.map((label, i) => (
    <button type="button" key={label} aria-pressed={i === selected} className={i === selected ? css.sel : undefined}
      onClick={() => { choose(i) }}>{label}</button>
  ))}</div>
}

/** Alternate example pictures. */
export function Picker({ t, value, choose, more = false }: {
  t: QuestTranslate
  value: Photo | null
  choose: (id: Photo) => void
  more?: boolean
}) {
  return <div className={css.picker}>{PHOTOS.slice(0, more ? 5 : 4).map(id => (
    <button type="button" key={id} className={id === value ? css.chosen : undefined} aria-pressed={id === value}
      onClick={() => { choose(id) }}><img className={css.photo} src={photos[id].src} alt={t(`tutorial.atlas.${id}`)} /></button>
  ))}</div>
}

/** One row for a reviewer. */
export function ReviewRow({ row, model }: { row: Observation; model: ReturnType<typeof observations> }) {
  return <div className={css.obs}>
    <img className={css.photo} src={row.src} alt={row.name} />
    <div><small>{model.group(row.group)} · {model.places[row.place]} · {model.seasons[row.season]}</small>
      <strong>{row.name}</strong><p>{row.note}</p></div>
  </div>
}

/** A card opens a local detail view without disturbing the active filters. */
export function Card({ row, t, model, inspect, wide }: {
  row: Observation
  t: QuestTranslate
  model: ReturnType<typeof observations>
  inspect?: () => void
  wide?: boolean
}) {
  const [open, setOpen] = useState(false)
  const picture = <img className={css.photo} src={row.src} alt={row.name} />
  return <>
    <button type="button" className={`${css.card} ${wide ? css.wide : ''}`} onClick={() => { setOpen(true); inspect?.() }}>
      {picture}<div className={css.meta}><strong>{row.name}</strong><div>{model.types[row.type]} · {model.places[row.place]}</div>
        {row.group === 0 && <div className={css.owned}>{model.group(0)}</div>}</div>
    </button>
    {open && <Modal open headless onClose={() => { setOpen(false) }} title={row.name} className={`${css.surface} ${css.detail}`}>
      <div className={css.bigdetail}>{picture}<h2>{row.name}</h2>
        <p>{model.types[row.type]} · {model.places[row.place]} · {model.seasons[row.season]} · {model.group(row.group)}</p>
        <p>{row.note}</p></div>
      <button type="button" className={css.light} onClick={() => { setOpen(false) }}>{t('dialog.close')}</button>
    </Modal>}
  </>
}

interface BookProps {
  t: QuestTranslate
  data: AtlasProgress
  full?: boolean
  memoGuidance?: string
  showDistinctCounts?: boolean
  explore?: (zone: number, season: number) => void
  inspect?: (() => void) | undefined
}

/** The same school map is used for the final lesson, standalone tour and saved exhibits. */
export function Book({ t, data, full, memoGuidance, showDistinctCounts = false, explore, inspect }: BookProps) {
  const model = observations(t, data)
  const { places, seasons, types, rows } = model
  const [list, setList] = useState(false)
  const [filters, setFilters] = useState({ zone: -1, season: -1, category: -1 })
  const { zone, season, category } = explore ? { ...filters, zone: data.zone, season: data.season } : filters
  const select = (z: number, s: number, c = category): void => {
    setFilters({ zone: z, season: s, category: c })
    explore?.(z, s)
  }
  const [review, setReview] = useState(false)
  const [entry, setEntry] = useState(false)
  const [items, setItems] = useState<Array<{ row: Observation; approved: boolean }>>([])
  const pending = items.filter(item => !item.approved)
  const byTime = [...rows, ...items.filter(item => item.approved).map(item => item.row)]
    .filter(row => (season < 0 || row.season === season) && (category < 0 || row.type === category))
  const visible = byTime.filter(row => zone < 0 || row.place === zone)
  const speciesTotal = new Set(visible.map(row => row.name)).size
  const all = t('tutorial.atlas.all')
  if (entry) {
    return (
      <Registration
        t={t}
        model={model}
        {...(memoGuidance ? { memoGuidance } : {})}
        back={() => { setEntry(false) }}
        submit={(row) => {
          setItems([{ row, approved: false }, ...items])
          setReview(true)
          setEntry(false)
        }}
      />
    )
  }
  return <div className={`${css.atlas} ${css.paper} ${full ? css.fullbook : ''}`}>
    <div className={css.appTitle}>
      <PixelIcon name="leaf" size={24} /><h3>{data.title || t('tutorial.atlas.title')}</h3>
      {full && <button type="button" className={css.solid} onClick={() => { setEntry(true) }}>
        <LineIcon name="plus" size={15} />{t('tutorial.atlas.register')}</button>}
    </div>
    <p className={css.question}>{data.question || t('tutorial.atlas.defaultQuestion')}</p>
    {full && <Pills labels={[t('tutorial.atlas.shared'), t('tutorial.atlas.inbox') + ` (${pending.length})`]}
      selected={review ? 1 : 0} choose={(i) => { setReview(i === 1) }} />}
    {review ? <>
      {pending.length === 0 && <p className={css.empty}>{t('tutorial.atlas.noPending')}</p>}
      {pending.map((item, i) => <div key={i} className={css.reviewItem}>
        <ReviewRow row={item.row} model={model} />
        <div className={`${css.row} ${css.end}`}>
          <button type="button" className={css.light} onClick={() => { setItems(items.filter(other => other !== item)) }}>{t('tutorial.atlas.reject')}</button>
          <button type="button" className={css.solid} onClick={() => {
            setItems(items.map(other => other === item ? { ...item, approved: true } : other))
            setReview(false)
            select(-1, -1, -1)
          }}>{t('tutorial.atlas.accept')}</button>
        </div>
      </div>)}
    </> : <>
      <div className={css.booktools}>
        <Pills labels={[t('tutorial.atlas.map'), t('tutorial.atlas.list')]} selected={list ? 1 : 0}
          choose={(i) => { setList(i === 1); select(-1, season, -1) }} />
        <Pills labels={[all, ...seasons]} selected={season + 1} choose={(i) => { select(zone, i - 1) }} />
      </div>
      {list ? <Pills labels={[all, ...types]} selected={category + 1} choose={(i) => { select(-1, season, i - 1) }} />
        : <div className={css.campus}><Campus />
          {places.map((place, i) => <button key={place} type="button" aria-pressed={i === zone}
            className={i === zone ? css.current : undefined} style={{ left: ['18%', '14%', '80%'][i], top: ['79%', '45%', '57%'][i] }}
            onClick={() => { select(i === zone ? -1 : i, season) }}>{place}<b>{byTime.filter(row => row.place === i).length}</b></button>)}
        </div>}
      <div className={css.stat}><span>{places[zone] ?? t('tutorial.atlas.school')} · {seasons[season] ?? t('tutorial.atlas.allSeasons')}</span>
        <b>
          {showDistinctCounts
            ? t('tutorial.interview.distinctSummary', { count: visible.length, species: speciesTotal })
            : t('tutorial.atlas.count', { n: visible.length })}
        </b>
        {(zone >= 0 || season >= 0 || category >= 0) && <button type="button" className={css.txt}
          onClick={() => { select(-1, -1, -1) }}><LineIcon name="reset" size={13} />{t('tutorial.atlas.clear')}</button>}
      </div>
      {showDistinctCounts && <p className={css.tiny}>{t('tutorial.interview.c8Caution')}</p>}
      <div className={css.cards}>{visible.map((row, i) => <Card key={i} row={row} model={model} t={t}
        {...(row.group === 0 && inspect ? { inspect } : {})} />)}</div>
      {visible.length === 0 && <p className={css.empty}>{t('tutorial.atlas.empty')}</p>}
    </>}
  </div>
}

function Registration({ t, model, memoGuidance, back, submit }: {
  t: QuestTranslate
  model: ReturnType<typeof observations>
  memoGuidance?: string
  back: () => void
  submit: (row: Observation) => void
}): ReactNode {
  const [id, setId] = useState<Photo | null>('bug')
  const [row, setRow] = useState(model.record('bug'))
  const [error, setError] = useState(false)
  const [file, setFile] = useState<File>()
  const input = useId()
  useEffect(() => {
    if (file === undefined) return
    let active = true
    const reader = new FileReader()
    reader.onload = () => {
      const img = new Image()
      img.onload = () => {
        if (!active) return
        setId(null)
        setRow(old => ({ ...old, name: '', note: '', type: 4, src: img.src }))
      }
      img.onerror = () => { if (active) setError(true) }
      if (typeof reader.result === 'string') img.src = reader.result
    }
    reader.onerror = () => { if (active) setError(true) }
    reader.readAsDataURL(file)
    return () => { active = false; reader.abort() }
  }, [file])
  const fields = [
    ['type', t('tutorial.atlas.type'), model.types],
    ['place', t('tutorial.atlas.place'), model.places],
    ['season', t('tutorial.atlas.season'), model.seasons],
    ['group', t('tutorial.atlas.team'), [1, 2, 3, 4].map(model.group)],
  ] as const
  return <form className={css.registration} onSubmit={(event) => {
    event.preventDefault()
    if (row.name.trim() && row.note.trim() && !error) submit(row)
  }}>
    <h3>{t('tutorial.atlas.register')}</h3><p>{t('tutorial.atlas.privacy')}</p>
    <Picker t={t} value={id} more choose={(key) => { setId(key); setFile(undefined); setError(false); setRow(model.record(key)) }} />
    <label className={css.upload} htmlFor={input}><LineIcon name="plus" />{t('tutorial.atlas.upload')}
      <input id={input} type="file" accept="image/jpeg,image/png,image/webp" onChange={(event) => {
        const selected = event.target.files?.[0]
        event.target.value = ''
        if (!selected) return
        const ok = ['image/jpeg', 'image/png', 'image/webp'].includes(selected.type) && selected.size <= 10 * 1024 * 1024
        setError(!ok)
        setFile(ok ? selected : undefined)
      }} /></label>
    {error && <p role="alert">{t('tutorial.atlas.badPhoto')}</p>}
    {id === null && <img className={css.uploaded} src={row.src} alt={t('tutorial.atlas.upload')} />}
    <div className={css.formGrid}>
      <label>{t('tutorial.atlas.name')}<input required maxLength={28} value={row.name}
        onChange={(e) => { setRow({ ...row, name: e.target.value }) }} /></label>
      {fields.map(([key, label, values]) => <label key={key}>{label}
        <select value={row[key]} onChange={(e) => { setRow({ ...row, [key]: Number(e.target.value) }) }}>
          {values.map((text, i) => <option key={text} value={key === 'group' ? i + 1 : i}>{text}</option>)}
        </select></label>)}
    </div>
    <label>{t('tutorial.atlas.memo')}
      {memoGuidance && <span className={css.tiny} data-testid="book-memo-guidance">{memoGuidance}</span>}
      <textarea required maxLength={120} rows={2} value={row.note}
        onChange={(e) => { setRow({ ...row, note: e.target.value }) }} /></label>
    <div className={`${css.row} ${css.end}`}>
      <button type="button" className={css.light} onClick={back}>{t('tutorial.dialog.back')}</button>
      <button type="submit" className={css.solid} disabled={error || !row.name.trim() || !row.note.trim()}>{t('tutorial.atlas.sendReview')}</button>
    </div>
  </form>
}
