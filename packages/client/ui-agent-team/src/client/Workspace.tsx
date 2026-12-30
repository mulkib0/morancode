/** Session-owned collaboration view for the existing right dock. */
import { useEffect, useMemo, useRef, useState } from 'react'
import type { SessionReference } from '@deepseek-ai/dsh-api-session-controller/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { SubagentAddress } from '@deepseek-ai/dsh-subagent/client'
import type { PropsLocale, PropsRenderSlots, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import type { TeamTaskView } from '@deepseek-ai/dsh-agent-team/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar-right/client'
import type {} from '@deepseek-ai/dsh-client-ui-subagent/client'
import type {} from '@deepseek-ai/dsh-goal/client'
import { IconUsersOutlineRegular, StateDot } from '@deepseek-ai/dsh-client-ui-primitives'
import { taskStages, workspaceModel, type Member, type Post, type Translate } from './workspace-model.ts'
import { Timeline, Board } from './Communications.tsx'
import type { NS } from './locales.ts'
import css from './Workspace.module.css'

/** Workspace operations scoped by the dock's session and the active peer. */
export interface WorkspaceActions {
  refresh: (id: SessionId) => Promise<void>
  retainChild: (address: SubagentAddress) => SessionReference
  readPost: (post: Post, signal: AbortSignal) => Promise<string | null>
}

type PanelProps = PropsRuntime<'sidebar.right.pane.tab'> & PropsRenderSlots<'team.child.chat'>
  & PropsLocale<typeof NS> & WorkspaceActions

type HeaderProps = PropsRuntime<'conversation.session.header.actions'> & PropsLocale<typeof NS> & { openTeam: () => void }

/**
 * Keep the entry point available even before the first task arrives.
 * @param props - Current conversation and session-bound dock action.
 * @returns The root's collaboration shortcut while team mode is enabled.
 */
export function TeamShortcut({ useProjection, useSession, openTeam, t }: HeaderProps) {
  const team = useProjection('agentTeam')
  const child = useSession(state => state.subagent)
  if (!team?.enabled || child) return null
  return (
    <button type="button" className={css.shortcut} title={t('command.title')} aria-label={t('command.title')} onClick={openTeam}>
      <IconUsersOutlineRegular size={16} />
      <span>{t('team')}</span>
      {team.tasks.length > 0 && <small>{team.tasks.filter(task => task.status === 'completed').length}/{team.tasks.length}</small>}
    </button>
  )
}

function Worker({ member, address, onBack, panel }: { member: Member; address: SubagentAddress; onBack: () => void; panel: PanelProps }) {
  const { SessionProvider, renderSlot, retainChild, t } = panel
  const [reference, setReference] = useState<SessionReference>()
  const [failed, setFailed] = useState(false)
  const { childSessionId, parentSessionId, mode } = address
  useEffect(() => {
    const held = retainChild({ childSessionId, parentSessionId, mode })
    let active = true
    void held.ready.then(() => { if (active) setReference(held) }, () => { if (active) setFailed(true) })
    return () => { active = false; held.release() }
  }, [retainChild, childSessionId, parentSessionId, mode])
  return (
    <>
      <div className={css.workerHeader}>
        <button autoFocus type="button" onClick={onBack}>‹ {t('back')}</button>
        <strong>{member.name}</strong>
      </div>
      <div className={css.workerChat} data-team-child="">
        {reference
          ? <SessionProvider session={reference}>{renderSlot('team.child.chat', {})}</SessionProvider>
          : <p role="status">{failed ? t('unavailable') : t('loading')}</p>}
      </div>
    </>
  )
}

type Team = ReturnType<typeof workspaceModel>
type TeamProps = { data: Team; tasks: TeamTaskView[]; t: Translate; visit: (member: Member, button: HTMLButtonElement) => void }

function Overview({ data, tasks, t, visit, goal }: TeamProps & { goal: string }) {
  const finished = tasks.filter(task => task.status === 'completed').length
  return (
    <>
      {goal && (
        <div className={css.goal}>
          <div className={css.row}>
            <small>{t('goal')}</small>
            <small>{t('progress.active', { count: tasks.filter(task => task.status === 'in_progress').length })}</small>
          </div>
          <strong>{goal}</strong>
        </div>
      )}
      {tasks.length ? (
        <>
          <div className={css.row}>
            <strong>{t('tasks')}</strong>
            <span>{finished} / {tasks.length} · {Math.round(finished * 100 / tasks.length)}%</span>
          </div>
          <progress aria-label={t('tasks')} value={finished} max={tasks.length} />
          {taskStages(tasks).map((stage, index) => (
            <section key={index} className={css.stage}>
              <h3>{t('stage', { count: index + 1 })} · {stage.length > 1 ? t('parallel') : t('tasks')}</h3>
              {stage.map((task) => {
                const owner = task.ownerId && data.lookup.get(task.ownerId)
                const blocked = task.status === 'pending' && !task.ready
                return (
                  <details key={task.id} className={css.task}>
                    <summary>
                      <StateDot state={blocked ? 'warning' : task.status === 'completed' ? 'done' : task.status === 'in_progress' ? 'ongoing' : 'idle'} />
                      <span><strong>{task.subject}</strong><small>{blocked ? t('blocked') : t(task.status === 'completed' ? 'status.completed' : task.status === 'in_progress' ? 'status.in_progress' : 'status.pending')}</small></span>
                      <small>{owner?.name ?? task.ownerName ?? task.ownerId ?? t('unowned')}</small>
                    </summary>
                    <div className={css.detail}>
                      <p>{task.description}</p>
                      {task.blockedBy.length > 0 && <div>{t('requires')} · {task.blockedBy.map(id => tasks.find(item => item.id === id)?.subject ?? id).join(', ')}</div>}
                      {task.writeScopes.map(scope => <code key={scope}>{scope}</code>)}
                      {task.writeScopeWarnings.map(warning => <p key={warning} role="status">{warning}</p>)}
                      {owner?.address && (
                        <button type="button" onClick={(e) => { visit(owner, e.currentTarget) }}>{owner.name} · {t('chat')} ›</button>
                      )}
                    </div>
                  </details>
                )
              })}
            </section>
          ))}
        </>
      ) : <p role="status">{t('empty')}</p>}
      <h3>{t('members')} · {data.members.length}</h3>
      <div className={css.chips}>{data.members.map(m => (
        <button type="button" key={m.id} disabled={!m.address} onClick={(e) => { visit(m, e.currentTarget) }}>
          <StateDot state={m.running ? 'ongoing' : 'idle'} /> {m.name}
        </button>
      ))}</div>
    </>
  )
}

function Roster({ data, tasks, t, visit }: TeamProps) {
  const [filter, setFilter] = useState('')
  const members = data.members.filter(m => [m.name, m.label, m.model].join(' ').toLowerCase().includes(filter.trim().toLowerCase()))
  return (
    <>
      <input type="search" aria-label={t('searchMember')} placeholder={t('searchMember')} value={filter} onChange={(e) => { setFilter(e.target.value) }} />
      {!members.length && <p role="status">{t('noMatches')}</p>}
      {members.map((m) => {
        const current = tasks.find(task => task.ownerId === m.id && task.status === 'in_progress')
        const state = m.running ? t('command.running') : m.completed === true ? t('command.done')
          : m.completed === false ? t('stopped') : t('idle')
        return (
          <button key={m.id} type="button" className={css.member} disabled={!m.address} onClick={(e) => { visit(m, e.currentTarget) }}>
            <StateDot state={m.running ? 'ongoing' : m.completed ? 'done' : 'idle'} />
            <span>
              <span className={css.row}><strong>{m.name}</strong><small>{m.model}</small></span>
              <span>{m.label}</span>
              <small>{state}{current && <> · {current.subject}</>}</small>
            </span>
            {m.address && <span aria-hidden="true">›</span>}
          </button>
        )
      })}
    </>
  )
}

const views = ['overview', 'board', 'members', 'graph'] as const

/**
 * Render the existing sidebar page using the surrounding Session, never the global selection.
 * @param panel - Live tab, projection selectors and bounded remote operations.
 * @returns A docked workspace or its embedded addressed child conversation.
 */
export function TeamWorkspace(panel: PanelProps) {
  const { sessionId, useProjection, useSessions, useSessionStatus, useTabInfo, t, refresh } = panel
  const { tab, sidebar } = useTabInfo()
  const team = useProjection('agentTeam')
  const objective = useProjection('goal')?.goal.objective
  const sessions = useSessions(s => s)
  const statuses = useSessionStatus(s => s)
  const data = useMemo(() => workspaceModel(sessionId, sessions, id => statuses.get(id)?.running, t('lead')), [sessionId, sessions, statuses, t])
  const [view, setView] = useState<typeof views[number]>('overview')
  const [worker, setWorker] = useState<SessionId>()
  const previous = useRef<HTMLElement | null>(null)
  const member = worker ? data.lookup.get(worker) : undefined
  const [cursor, seek] = useState<string | null>(null)
  const active = tab.visible && team?.enabled === true
  const missing = data.members.find((m) => {
    const status = sessions.projectionsBySession[m.id]?.state
    return m.address && (status === undefined || status === 'idle')
  })?.id
  useEffect(() => {
    if (active && missing) void refresh(missing)
  }, [active, missing, refresh])
  useEffect(() => {
    if (!worker) previous.current?.focus()
  }, [worker])
  if (!team?.enabled) return <p className={css.empty}>{t('unavailable')}</p>
  const tasks = team.tasks.filter(task => task.status !== 'deleted')
  const visit = (m: Member, button: HTMLButtonElement) => {
    previous.current = button
    setWorker(m.id)
  }
  const shared = { data, tasks, t, visit }
  return (
    <div className={css.host} data-team-workspace="">
      {member?.address && (
        <Worker address={member.address} key={member.id} member={member} panel={panel} onBack={() => { setWorker(undefined) }} />
      )}
      <div hidden={!!member} className={css.workspace}>
        <div className={css.tabs} role="group" aria-label={t('command.title')}>
          {views.map(key => (
            <button type="button" key={key} aria-pressed={view === key} onClick={() => { setView(key) }}>
              {t(key)} {key === 'members' ? data.members.length : key === 'board' ? data.posts.length : null}
            </button>
          ))}
        </div>
        {team.failure && <p role="alert">{t('failure', { message: team.failure })}</p>}
        {view === 'overview' && <div className={css.scroll}><Overview {...shared} goal={objective ?? sessions.byId[sessionId]?.title ?? ''} /></div>}
        {view === 'members' && <div className={css.scroll}><Roster {...shared} /></div>}
        {(view === 'board' || view === 'graph') && (
          <Board
            members={data.members} posts={data.posts} t={t} readPost={panel.readPost}
            visible={active && !member} graph={view === 'graph'}
            showGraph={(key) => { seek(key); setView('graph') }}
          >
            {(texts, reveal) => (
              <Timeline texts={texts}
                t={t} members={data.members} posts={data.posts} cursor={cursor} seek={seek} visit={visit}
                active={active && !member && view === 'graph'} wide={sidebar.fullscreen}
                showBoard={(key) => { reveal(key); setView('board') }}
              />
            )}
          </Board>
        )}
      </div>
    </div>
  )
}
