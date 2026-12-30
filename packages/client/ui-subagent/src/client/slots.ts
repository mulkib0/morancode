/** Extension position below the root conversation's subagent catalog. */

declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface SlotMap {
    /** Child conversation embedded in the team workspace. */
    'team.child.chat': { kind: 'single'; scope: 'session' }
    /** Content below the root Session's subagent tree. */
    'conversation.session.header.actions.subagent.footer': {
      kind: 'list'
      scope: 'session'
    }
  }
}

export {}
