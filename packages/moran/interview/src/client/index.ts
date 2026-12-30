/**
 * Browser plugin entry for `@morancode/interview`.
 * Registers the client Remote declaration, 9-language dictionaries, shared `ctx.interview`
 * service, and conversation banner / header / toolbar UI slots.
 * @module @morancode/interview/client
 */

import type {} from '@deepseek-ai/dsh-api-remotes/client'
import type {} from '@deepseek-ai/dsh-api-session-controller/remote'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { Context as ClientContext } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-client-ui-slots'
import remote from '@morancode/interview/remote'
import { InterviewDraft, InterviewHeaderButton, InterviewStatus, type InterviewLauncherInjected } from './InterviewLauncher.tsx'
import { InterviewPanel, type InterviewPanelInjected } from './InterviewPanel.tsx'
import { de, en, es, fr, ja, ko, NS, pt, ru, zh, type InterviewLocaleKey } from './locales/index.ts'
import {
  createInterviewClientService,
  type InterviewClientService,
  type InterviewRemoteClient,
  type SessionPromptSender,
} from './service.ts'

export type { InterviewLocaleKey } from './locales/index.ts'
export type { InterviewClientService, InterviewClientSnapshot } from './service.ts'

declare module '@deepseek-ai/cordis' {
  interface Context {
    /** Optional Interview workflow client service provided when `@morancode/interview` is active. */
    interview?: InterviewClientService
  }
}

declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface LocaleNamespaceMap {
    /** Interview plugin UI dictionary. */
    'moran-interview': InterviewLocaleKey
  }
}

/** Required client services for `@morancode/interview`. */
export const inject = ['slots', 'remote', 'locale'] as const

/**
 * Mount the Interview browser plugin onto the Cordis client context.
 * @param ctx - Client plugin context.
 */
export function apply(ctx: ClientContext): void {
  ctx.effect(() => ctx.locale.register(NS, { zh, en, ko, ja, es, fr, de, ru, pt }), 'moran-interview: dictionaries')

  ctx.inject(['remote'], (scope) => {
    let unmount: (() => Promise<void>) | undefined
    let gone = false
    scope.remote.$mount(remote).then(
      (off) => {
        if (gone) void off()
        else unmount = off
      },
      (error: unknown) => {
        console.error('moran-interview: mounting interview remote failed', error)
      },
    )
    scope.effect(() => () => {
      gone = true
      unmount?.().catch((error: unknown) => {
        console.error('moran-interview: withdrawing interview remote failed', error)
      })
    }, 'moran-interview: remote')
  })

  let remoteInterview: InterviewRemoteClient | undefined
  ctx.inject(['remote', 'remote.interview'], (scope) => {
    remoteInterview = scope.remote.interview
    scope.effect(() => () => {
      remoteInterview = undefined
    }, 'moran-interview: clear remote handle')
  })

  let sessionSender: SessionPromptSender | undefined
  ctx.inject(['remote', 'remote.session'], (scope) => {
    sessionSender = scope.remote.session
    scope.effect(() => () => {
      sessionSender = undefined
    }, 'moran-interview: clear session remote')
  })

  const service = createInterviewClientService(
    () => remoteInterview,
    () => sessionSender,
  )
  ctx.effect(() => ctx.reflect.provide('interview', service), 'moran-interview: client service')

  const launcherProps: InterviewLauncherInjected = { service }
  const panelProps: InterviewPanelInjected = {
    service,
    setPlaceholder: (id, text) => ctx.get('conversation')?.placeholders.set(id, text),
  }

  ctx.slots.inject('conversation.input.left', () => ctx.slots.register({
    name: 'conversation.input.left',
    id: 'moran-interview-status',
    order: 240,
    locale: NS,
    inject: () => launcherProps,
  }, InterviewStatus))

  ctx.slots.inject('conversation.input.right', () => ctx.slots.register({
    name: 'conversation.input.right',
    id: 'moran-interview-draft',
    order: 240,
    locale: NS,
    inject: () => launcherProps,
  }, InterviewDraft))

  ctx.slots.inject('conversation.session.header.actions', () => ctx.slots.register({
    name: 'conversation.session.header.actions',
    id: 'moran-interview-header-action',
    order: 240,
    locale: NS,
    inject: () => launcherProps,
  }, InterviewHeaderButton))

  ctx.slots.inject('conversation.input.banner', () => ctx.slots.register({
    name: 'conversation.input.banner',
    id: 'moran-interview-dock',
    order: 90,
    locale: NS,
    inject: () => panelProps,
  }, InterviewPanel))
}
