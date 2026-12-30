/** Source-safe task-board browser registration. */

import type { Context as ClientContext } from '@deepseek-ai/cordis'
import type { SessionBinding } from '@deepseek-ai/dsh-api-session-controller/client'
import type {} from '@deepseek-ai/dsh-client-ui-commands/client'
import { IconUsersOutlineRegular } from '@deepseek-ai/dsh-client-ui-primitives'
import type {} from '@deepseek-ai/dsh-client-ui-subagent/client'
import type {} from '@deepseek-ai/dsh-client-ui-conversation/client'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-api-remotes/client'
import type {} from '@deepseek-ai/dsh-client-ui-model-selection/client'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { TeamDisableConfirmation, type TeamDisableConfirmationInjected, type TeamDisableRequest } from './TeamDisableConfirmation.tsx'
import { TeamModeToggle, type TeamModeToggleInjected } from './TeamModeToggle.tsx'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar-right/client'
import type {} from '@deepseek-ai/dsh-api-session-controller/remote'
import { TeamShortcut, TeamWorkspace, type WorkspaceActions } from './Workspace.tsx'
import { postText } from './workspace-model.ts'
import { TeamBoard } from './TeamBoard.tsx'
import { TeamCommandRow } from './TeamCommandRow.tsx'
import { en, ja, es, fr, de, ru, pt, NS, zh, type TeamKey } from './locales.ts'

declare module '@deepseek-ai/dsh-api-session-controller/client' {
  interface SessionReferenceSourceMap {
    teamWorkspace: unknown
  }
}

declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface LocaleNamespaceMap {
    /** Shared task-board copy. */
    'agent-team': TeamKey
  }
}

/** Required browser services for slots and localized copy. */
export const inject = ['slots', 'locale']

async function saveTeamMode(scope: ClientContext, sessionId: SessionId, enabled: boolean): Promise<string | null> {
  const response = await scope.remote.agentTeams.setEnabled(sessionId, enabled)
  return response.ok ? null : response.error.message
}

/**
 * Register the task-board dictionaries and subagent catalog sections.
 * The panel reads the root Session’s `agentTeam` projection through standard Session hooks.
 * @param ctx - Client Context carrying the injected locale and slot services.
 */
export function registerAgentTeamUi(ctx: ClientContext): void {
  ctx.effect(() => ctx.locale.register(NS, { zh, en, ja, es, fr, de, ru, pt }), 'client-ui-agent-team: dictionaries')
  ctx.inject(['sessions', 'sidebarRightTabs', 'sidebarRight', 'remote', 'remote.session'], (scope) => {
    const id = '@deepseek-ai/dsh-client-ui-agent-team'
    const kind = 'team-workspace'
    const t = scope.locale.bind(NS)
    scope.effect(() => scope.sidebarRightTabs.register({
      id, kind, priority: 'builtin', title: () => t('team'), keepMounted: true,
    }), 'agent-team: workspace')
    scope.inject(['commandUi', 'conversation', 'remote.agentTeams'], (commands) => {
      const pending = new Set<SessionBinding>()
      const enable = async (sessionId: SessionId) => {
        const binding = commands.sessions.binding(sessionId)
        if (!binding || pending.has(binding)) return
        pending.add(binding)
        try {
          const team = commands.sessions.list.getSnapshot().projectionsBySession[sessionId]?.values.agentTeam
          if (!team?.enabled) {
            const failure = await saveTeamMode(commands, sessionId, true)
            if (failure !== null) throw new Error(failure)
          }
          // A later selection must never receive the originating conversation's dock.
          if (pending.has(binding) && commands.sessions.binding(sessionId) === binding
            && commands.sidebarRight.mounted.getSnapshot() === sessionId) {
            commands.sidebarRight.openTab(kind)
          }
        } catch (error) {
          if (pending.has(binding) && commands.sessions.binding(sessionId) === binding) {
            const message = error instanceof Error ? error.message : String(error)
            commands.conversation.input.for(binding.ctx).notify('error', t('mode.failed', { message }))
          }
        } finally {
          pending.delete(binding)
        }
      }
      commands.effect(() => () => { pending.clear() }, 'agent-team: cancel pending panel opens')
      commands.effect(() => commands.commandUi.register({
        name: 'swarm',
        label: () => t('command.title'),
        description: () => t('swarm.description'),
        icon: IconUsersOutlineRegular,
        available: ({ sessionId }) => {
          const list = commands.sessions.list.getSnapshot()
          const values = list.projectionsBySession[sessionId]?.values
          return values?.agentTeam !== undefined && values.modelSelection !== undefined
            && list.byId[sessionId]?.origin !== 'subagent' && commands.sessions.subagentAddress(sessionId) === undefined
        },
        ui: { kind: 'action', run: ({ sessionId }) => { void enable(sessionId) } },
      }), 'agent-team: /swarm')
    })
    scope.slots.inject('conversation.session.header.actions', () => scope.slots.register({
      name: 'conversation.session.header.actions', id, order: 11, locale: NS,
      inject: () => ({ openTeam: () => { scope.sidebarRight.openTab(kind) } }),
    }, TeamShortcut))
    scope.slots.inject('sidebar.right.pane.tab', () => scope.slots.register({
      name: 'sidebar.right.pane.tab', key: id, locale: NS,
      children: { 'team.child.chat': { kind: 'single', scope: 'session' } },
      inject: (sessionId): WorkspaceActions => ({
        refresh: id => scope.sessions.refreshProjections(id),
        retainChild: address => scope.sessions.retain(address, { source: 'teamWorkspace' }),
        async readPost(post, signal) {
          const address = post.to.address
          const result = await scope.remote.session.events({
            address: address ? { kind: 'subagent', ...address } : { kind: 'session', sessionId },
            throughSeq: post.seq, maxMessages: 1,
          }, signal)
          const record = result.ok && result.value.records.at(-1)
          return record ? postText(post, record.event) : null
        },
      }),
    }, TeamWorkspace))
  })
  ctx.slots.inject('conversation.chat.commandview', () => ctx.slots.register({
    name: 'conversation.chat.commandview', key: 'team', locale: NS,
  }, TeamCommandRow))
  ctx.inject(['remote', 'remote.agentTeams'], (scope) => {
    scope.slots.inject('shell.overlay', function* () {
      const disableRequest = createSnapshotStore<TeamDisableRequest | null>(null)
      yield () => { disableRequest.set(null) }
      yield scope.slots.register({
        name: 'shell.overlay', id: 'agent-team.disable', locale: NS,
        inject: (): TeamDisableConfirmationInjected => ({
          hooks: { disableRequest },
          cancelDisable: (sessionId) => {
            if (disableRequest.getSnapshot()?.sessionId === sessionId) disableRequest.set(null)
          },
          disableTeam: sessionId => saveTeamMode(scope, sessionId, false),
        }),
      }, TeamDisableConfirmation)
      yield scope.slots.inject('conversation.input.model.options', () => scope.slots.register({
        name: 'conversation.input.model.options',
        id: 'agent-team',
        locale: NS,
        inject: (sessionId): TeamModeToggleInjected => ({
          selectTeamMode: enabled => saveTeamMode(scope, sessionId, enabled),
          requestDisableConfirmation: () => { disableRequest.set({ sessionId }) },
        }),
      }, TeamModeToggle))
    })
  })
  ctx.slots.inject('conversation.session.header.actions.subagent.footer', () => ctx.slots.register({
    name: 'conversation.session.header.actions.subagent.footer', id: 'agent-team', locale: NS,
  }, TeamBoard))
}
