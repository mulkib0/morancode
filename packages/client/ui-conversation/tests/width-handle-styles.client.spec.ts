import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const conversationCss = readFileSync(fileURLToPath(new URL(
  '../src/client/skeleton/ConversationRoot.module.css',
  import.meta.url,
)), 'utf8')

/** Return one stylesheet rule body for an exact class selector. */
function rule(css: string, selector: string): string {
  const match = new RegExp(`\\${selector}\\s*\\{([^}]*)\\}`, 's').exec(css)
  expect(match, `missing ${selector} rule`).not.toBeNull()
  return match?.[1] ?? ''
}

describe('conversation width handle styles', () => {
  it('keeps the gutter hit target narrow', () => {
    const handle = rule(conversationCss, '.widthHandle')
    expect(handle).toMatch(/width:\s*min\(\s*10px/)
  })

  it('keeps the hover indicator compact', () => {
    const indicator = rule(conversationCss, '.widthHandle::after')
    expect(indicator).toMatch(/width:\s*2px/)
    expect(indicator).toContain('var(--dsw-alias-scrollbar-bg-l1)')
    expect(indicator).not.toContain('var(--dsw-alias-scrollbar-hover-l1)')
    expect(indicator).toContain('var(--dsh-width-handle-pointer-y, 50%) - 36px')
    expect(indicator).toContain('var(--dsh-width-handle-pointer-y, 50%) + 36px')
  })

  it('keeps one stacking rank below the composer in every drag state', () => {
    expect(rule(conversationCss, '.widthHandle')).toMatch(/z-index:\s*0;/)
    expect(conversationCss).not.toMatch(/\.widthHandle\[[^\]]*\][^{]*\{[^}]*z-index/s)
  })

  it('keeps the continuously varying width inputs on the body and publishes a resolved width to descendants', () => {
    // Registered without inheritance: a resize that changes them every frame does not restyle the transcript.
    const registered = Object.fromEntries([...conversationCss.matchAll(/@property\s+(--[\w-]+)\s*\{([^{}]*)\}/g)]
      .map((match): [string, string] => [match[1] ?? '', (match[2] ?? '').replace(/\s+/g, ' ').trim()]))
    expect(registered).toEqual({
      '--dsh-conversation-column-width': "syntax: '<length>'; inherits: false; initial-value: 0px;",
      '--dsh-chat-user-width': "syntax: '*'; inherits: false;",
      '--dsh-chat-content-width-resolved': "syntax: '<length>'; inherits: false; initial-value: 0px;",
    })
    const body = rule(conversationCss, '.body').replace(/\s+/g, ' ')
    expect(body).toContain(
      '--dsh-chat-content-width-resolved: var( --dsh-chat-user-width, clamp(680px, calc(var(--dsh-conversation-column-width) * 0.64), 920px) );',
    )
    expect(body).toContain('--dsh-chat-content-width: var(--dsh-chat-content-width-resolved);')
  })
})
