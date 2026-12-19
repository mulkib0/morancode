// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest'
import { cleanup, render } from '@testing-library/react'
import { makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import { SessionSeq } from '@deepseek-ai/dsh-session/types'
import { TurnErrorItem } from '../src/client/chat/MessageItem.tsx'
import { de, en, es, fr, ja, pt, ru, zh } from '../src/client/locale.ts'
import type { ChatViewSlotProps } from '../src/client/contract/slots.ts'
import type { TurnErrorNode } from '../src/client/contract/snapshot.ts'

afterEach(() => {
  cleanup()
})

function renderTurnError(dict: Readonly<Record<string, string>>, code: string, rawMessage: string) {
  const t: ChatViewSlotProps['t'] = makeTranslate(dict)
  const node: TurnErrorNode = {
    kind: 'turn-error',
    seq: SessionSeq(1),
    time: 1,
    turn: 1,
    step: 1,
    code,
    message: rawMessage,
  }
  return render(<TurnErrorItem node={node} t={t} />)
}

describe('MODEL_SWITCH_COMPACTION_FAILED localized chat rendering', () => {
  it('renders localized message instead of raw backend error text in English and Chinese', () => {
    const raw = 'Cannot switch to moran/superfast: context compaction failed: no safe compaction range'
    const enView = renderTurnError(en, 'MODEL_SWITCH_COMPACTION_FAILED', raw)
    expect(enView.getByRole('status').textContent).toContain(en['message.failure.modelSwitchCompactionFailed'])
    expect(enView.getByRole('status').textContent).not.toContain('no safe compaction range')
    expect(enView.getByRole('status').textContent).toContain('MODEL_SWITCH_COMPACTION_FAILED')
    cleanup()

    const zhView = renderTurnError(zh, 'MODEL_SWITCH_COMPACTION_FAILED', raw)
    expect(zhView.getByRole('status').textContent).toContain(zh['message.failure.modelSwitchCompactionFailed'])
    expect(zhView.getByRole('status').textContent).not.toContain('no safe compaction range')
  })

  it('defines message.failure.modelSwitchCompactionFailed across all built-in chat locales', () => {
    for (const dict of [zh, en, ja, es, fr, de, ru, pt]) {
      expect(dict['message.failure.modelSwitchCompactionFailed'].trim().length).toBeGreaterThan(0)
    }
  })

  it('renders localized message for CONTEXT_WINDOW_EXCEEDED across all built-in chat locales', () => {
    const raw = 'prompt is too long: 215000 tokens > 200000 maximum'
    const enView = renderTurnError(en, 'CONTEXT_WINDOW_EXCEEDED', raw)
    expect(enView.getByRole('status').textContent).toContain(en['message.failure.contextWindowExceeded'])
    expect(enView.getByRole('status').textContent).not.toContain('215000 tokens')
    expect(enView.getByRole('status').textContent).toContain('CONTEXT_WINDOW_EXCEEDED')
    cleanup()

    for (const dict of [zh, en, ja, es, fr, de, ru, pt]) {
      expect(dict['message.failure.contextWindowExceeded'].trim().length).toBeGreaterThan(0)
    }
  })
})
