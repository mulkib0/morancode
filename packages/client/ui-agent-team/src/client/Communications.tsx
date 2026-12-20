/** The chronological board and the network share the same recipient event keys. */
import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import type { Member, Post, Translate } from './workspace-model.ts'
import type { WorkspaceActions } from './Workspace.tsx'
import css from './Workspace.module.css'

/** Independent views within one team's tab. */
export type View = 'overview' | 'board' | 'members' | 'graph'
type Bodies = ReadonlyMap<string, string | null>
type Visit = (member: Member, button: HTMLButtonElement) => void

interface Feed {
  t: Translate
  members: Member[]
  posts: Post[]
}

function Stamp({ post, number }: { post: Post; number: number }) {
  return (
    <span className={css.row}>
      <strong>{post.from.name} → {post.to.name}</strong>
      <small>#{number} · <time title={new Date(post.time).toLocaleString()}>{new Date(post.time).toLocaleTimeString()}</time></small>
    </span>
  )
}

function body(post: Post, texts: Bodies, t: Translate) {
  const text = texts.get(post.key)
  if (text === null) return t('missingPost')
  return text || (post.delegation ? post.to.label : t('loading'))
}

/**
 * Read one committed delivery at a time. Stable keys avoid re-reading
 * completed history when an unrelated Session emits a status update.
 * @param props - Active panel state, immutable message addresses and history reader.
 * @returns A searchable board with the same selection as the graph.
 */
export function Board({
  t, members, posts, readPost, visible, graph, showGraph, children,
}: Feed & Pick<WorkspaceActions, 'readPost'> & {
  visible: boolean
  graph: boolean
  showGraph: (key: string) => void
  children: (texts: Bodies, openPost: (key: string) => void) => ReactNode
}) {
  const [texts, setTexts] = useState<Bodies>(new Map())
  const [query, setQuery] = useState('')
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const [follow, setFollow] = useState(true)
  const [open, setOpen] = useState<string>()
  const list = useRef<HTMLDivElement>(null)
  const pending = visible && posts.findLast(post => !texts.has(post.key))
  // Stable keys prevent unrelated status updates from restarting an in-flight history read.
  const pendingKey = pending && pending.key
  useEffect(() => {
    if (!pending) return
    const controller = new AbortController()
    const save = (text: string | null) => {
      if (!controller.signal.aborted) {
        setTexts(before => new Map(before).set(pending.key, text))
      }
    }
    void readPost(pending, controller.signal).then(save, () => { save(null) })
    return () => { controller.abort() }
  }, [pendingKey, readPost])

  const filtered = posts.map((post, index) => ({ post, number: index + 1 })).filter(({ post }) => (!from || from === post.from.id)
    && (!to || to === post.to.id)
    && [post.from.name, post.to.name, texts.get(post.key)].join(' ').toLowerCase().includes(query.trim().toLowerCase()))
  const last = filtered.at(-1)?.post.key
  const reveal = (selected: string) => {
    setFrom('')
    setTo('')
    setQuery('')
    setOpen(selected)
    setFollow(false)
  }
  useEffect(() => {
    if (graph || !visible || !list.current) return
    const container = list.current
    if (follow) container.scrollTop = container.scrollHeight
    else if (open) container.querySelector('[aria-expanded=true]')?.scrollIntoView({ block: 'nearest' })
  }, [last, follow, open, graph, visible, texts])
  if (!posts.length) return <p className={css.empty} role="status">{t('emptyPosts')}</p>
  if (graph) return children(texts, reveal)
  const options = members.map(m => <option key={m.id} value={m.id}>{m.name}</option>)
  const counts = new Map<string, number>()
  posts.forEach(post => counts.set(post.from.id, (counts.get(post.from.id) ?? 0) + 1))
  return (
    <>
      <div className={css.filters}>
        <input type="search" placeholder={t('searchPosts')} aria-label={t('searchPosts')} value={query} onChange={(e) => { setQuery(e.target.value) }} />
        <div className={css.controls}>
          <select aria-label={t('from')} value={from} onChange={(e) => { setFrom(e.target.value) }}><option value="">{t('from')}</option>{options}</select>
          <select aria-label={t('to')} value={to} onChange={(e) => { setTo(e.target.value) }}><option value="">{t('to')}</option>{options}</select>
          <label><input type="checkbox" checked={follow} onChange={(e) => { setFollow(e.target.checked) }} />{t('follow')}</label>
        </div>
        <div className={css.chips}>
          {members.map(m => (
            <button type="button" key={m.id} aria-pressed={from === m.id} onClick={() => { setFrom(from === m.id ? '' : m.id) }}>
              {m.name} {counts.get(m.id) ?? 0}
            </button>
          ))}
        </div>
        <small role="status">{filtered.length} / {posts.length} · {t('recent')}</small>
      </div>
      <div ref={list} className={css.scroll} onScroll={(e) => {
        const el = e.currentTarget
        if (el.scrollHeight - el.clientHeight - el.scrollTop > 24) setFollow(false)
      }}>
        {filtered.length === 0 && <p>{pending ? t('loading') : t('noMatches')}</p>}
        {filtered.map(({ post, number }) => (
          <article key={post.key} className={css.post}>
            <button type="button" aria-expanded={open === post.key} onClick={() => {
              setFollow(false)
              setOpen(open === post.key ? undefined : post.key)
            }}>
              <Stamp post={post} number={number} />
              {post.delegation && <small>{t('delegation')}</small>}
              <span className={css.text}>{body(post, texts, t)}</span>
            </button>
            {open === post.key && (
              <div className={css.controls}>
                <button type="button" onClick={() => { showGraph(post.key) }}>{t('timeline')} ›</button>
                {texts.get(post.key) === null && (
                  <button type="button" onClick={() => { setTexts((before) => {
                    const next = new Map(before)
                    next.delete(post.key)
                    return next
                  }) }}>{t('retry')}</button>
                )}
              </div>
            )}
          </article>
        ))}
      </div>
    </>
  )
}

interface Point { x: number; y: number }

function Network({ members, posts, selected, t, hide, visit }: Feed & { selected: Post | undefined; hide: boolean; visit: Visit }) {
  const marker = useId().replaceAll(':', '')
  const edges = new Map<string, { from: Member; to: Member; count: number }>()
  const involved = new Set<Member>()
  for (const { from, to } of posts) {
    involved.add(from)
    involved.add(to)
    const key = JSON.stringify([from.id, to.id])
    edges.set(key, { from, to, count: (edges.get(key)?.count ?? 0) + 1 })
  }
  const nodes = members.filter((m, i) => !hide || i === 0 || involved.has(m))
  const tall = Math.max(300, nodes.length * 42)
  const point = (node: Member): Point => {
    const i = nodes.indexOf(node)
    if (i === 0) return { x: 260, y: tall / 2 }
    const theta = Math.PI * 2 * (i - 1) / (nodes.length - 1)
    return { x: 260 + 192 * Math.cos(theta), y: tall / 2 + (tall / 2 - 30) * Math.sin(theta) }
  }
  return (
    <figure className={css.figure}>
      <div className={css.map} style={{ height: tall }}>
        <svg viewBox={`0 0 520 ${tall}`} preserveAspectRatio="none" aria-hidden="true">
          <defs>
            {[false, true].map(on => (
              <marker key={String(on)} id={marker + String(on)} markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto" markerUnits="userSpaceOnUse">
                <path className={css.tip} data-on={on} d="M0 0L8 4L0 8Z" />
              </marker>
            ))}
          </defs>
          {[...edges].map(([key, { from, to, count }]) => {
            const a = point(from)
            const b = point(to)
            const dx = b.x - a.x
            const dy = b.y - a.y
            const length = Math.hypot(dx, dy)
            const radius = Math.min(56, 18 + to.name.length * 4)
            const scale = Math.min(0.44, 1 / Math.max(Math.abs(dx) / radius, Math.abs(dy) / 20))
            const on = selected?.from === from && selected.to === to
            return (
              <path
                key={key} className={css.edge} data-on={on} strokeWidth={1 + Math.min(5, Math.sqrt(count)) + Number(on)}
                markerEnd={`url(#${marker}${String(on)})`}
                d={`M${a.x} ${a.y} Q${(a.x + b.x) / 2 - 25 * dy / length} ${(a.y + b.y) / 2 + 25 * dx / length} ${b.x - dx * scale} ${b.y - dy * scale}`}
              />
            )
          })}
        </svg>
        {nodes.map((node) => {
          const { x, y } = point(node)
          return (
            <button type="button" disabled={!node.address} onClick={(e) => { visit(node, e.currentTarget) }}
              key={node.id} title={node.name} data-on={node === selected?.from || node === selected?.to}
              className={css.node} style={{ left: `${x / 5.2}%`, top: y }}
            >{node.name}</button>
          )
        })}
      </div>
      <figcaption>{t('legend')}</figcaption>
      <details>
        <summary>{t('events')} · {edges.size}</summary>
        {[...edges].map(([key, edge]) => <div key={key}>{edge.from.name} → {edge.to.name} · {edge.count}</div>)}
      </details>
    </figure>
  )
}

/**
 * Replay the real post sequence. Null follows the newest post, an empty
 * cursor denotes the instant before the first delivery.
 * @param props - Activity feed, visibility, dock presentation and shared selection.
 * @returns The directed graph, with a synchronized log in fullscreen.
 */
export function Timeline({
  members, posts, cursor, seek, active, wide, showBoard, texts, t, visit,
}: Feed & {
  visit: Visit
  cursor: string | null
  seek: (key: string | null) => void
  active: boolean
  wide: boolean
  texts: Bodies
  showBoard: (key: string) => void
}) {
  const [playing, setPlaying] = useState(false)
  const [speed, setSpeed] = useState(1)
  const [real, setReal] = useState(false)
  const [hide, setHide] = useState(false)
  const index = cursor === null ? posts.length : posts.findIndex(p => p.key === cursor) + 1
  const current = posts[index - 1]
  const next = posts[index]
  const chosen = useRef<HTMLButtonElement>(null)
  const step = (value: number) => {
    setPlaying(false)
    seek(posts[value - 1]?.key ?? '')
  }
  const upcoming = next?.key
  const gap = real && current && next ? next.time - current.time : 1200
  useEffect(() => {
    if (!playing) return
    if (!active || !upcoming) { setPlaying(false); return }
    const token = setTimeout(() => { seek(upcoming) }, Math.min(2147483647, gap / speed))
    return () => { clearTimeout(token) }
  }, [playing, active, upcoming, gap, speed, seek])
  useEffect(() => {
    if (wide) chosen.current?.scrollIntoView({ block: 'nearest' })
  }, [wide, cursor])
  return (
    <div className={css.replay}>
      {wide && (
        <div className={css.log}>
          <h3>{t('events')}</h3>
          {posts.map((p, i) => (
            <button type="button" key={p.key} ref={p === current ? chosen : null} aria-pressed={p === current} onClick={() => { step(i + 1) }}>
              <Stamp post={p} number={i + 1} />
              <span className={css.text}>{body(p, texts, t)}</span>
            </button>
          ))}
        </div>
      )}
      <div className={css.scroll}>
        <div className={css.controls}>
          <button type="button" disabled={!index} aria-label={t('first')} onClick={() => { step(0) }}>⏮</button>
          <button type="button" disabled={!index} aria-label={t('previous')} onClick={() => { step(index - 1) }}>‹</button>
          <button type="button" aria-label={playing ? t('pause') : t('play')} onClick={() => {
            if (!next) seek('')
            setPlaying(!playing)
          }}>{playing ? 'Ⅱ' : '▶'}</button>
          <button type="button" disabled={!next} aria-label={t('next')} onClick={() => { step(index + 1) }}>›</button>
          <input type="range" aria-label={t('position')} min={0} max={posts.length} value={index} onChange={(e) => { step(Number(e.target.value)) }} />
          <button type="button" aria-pressed={cursor === null} onClick={() => { setPlaying(false); seek(null) }}>{t('live')}</button>
        </div>
        <div className={css.controls}>
          <small>{index} / {posts.length}</small>
          <select value={speed} aria-label={t('speed')} onChange={(e) => { setSpeed(Number(e.target.value)) }}>
            {[0.5, 1, 2, 4].map(n => <option key={n} value={n}>{n}×</option>)}
          </select>
          <select aria-label={t('spacing')} value={Number(real)} onChange={(e) => { setReal(e.target.value === '1') }}>
            <option value="0">{t('even')}</option><option value="1">{t('real')}</option>
          </select>
          <label><input type="checkbox" checked={hide} onChange={() => { setHide(!hide) }} />{t('hideInactive')}</label>
        </div>
        <Network members={members} posts={posts.slice(0, index)} selected={current} t={t} hide={hide} visit={visit} />
        {current && (
          <article className={css.event} aria-live="polite">
            <Stamp post={current} number={index} />
            <p>{body(current, texts, t)}</p>
            <button type="button" onClick={() => { showBoard(current.key) }}>{t('board')} ›</button>
          </article>
        )}
      </div>
    </div>
  )
}
