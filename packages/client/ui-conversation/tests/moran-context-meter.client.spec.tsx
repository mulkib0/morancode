// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render } from '@testing-library/react'
import { makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import { ContextMeter, type ContextMeterProps } from '../src/client/skeleton/ContextMeter.tsx'
import { en, zh, ja, es, fr, de, ru, pt } from '../src/client/locales.ts'

afterEach(cleanup)

const COMMON_NUMBERS = { 'number.thousand': '{value}K', 'number.million': '{value}M' }
const tEn = makeTranslate(en, COMMON_NUMBERS) as ContextMeterProps['t']

function projections(values: Record<string, unknown>): ContextMeterProps['useProjection'] {
  return (key: string) => values[key]
}

describe('ContextMeter hardening', () => {
  it('falls back to contextBreakdown total when capacity is known before the first provider usage sample', () => {
    const view = render(
      <ContextMeter
        useProjection={projections({
          contextPressure: { contextWindow: 128_000 },
          contextBreakdown: { systemTokens: 10_000, toolsTokens: 15_000, messageTokens: 71_000 },
        })}
        t={tEn}
      />,
    )
    const trigger = view.getByRole('button', { name: '75% of context used' })
    expect(trigger.getAttribute('data-pressure')).toBe('warning')
    fireEvent.click(trigger)
    expect(view.getByRole('dialog').textContent).toContain('~96K / 128K')
  })

  it('applies warning (>= 75%) and critical (>= 90%) pressure attributes without coloring normal usage', () => {
    const normal = render(
      <ContextMeter
        useProjection={projections({ contextPressure: { pressureTokens: 50_000, contextWindow: 100_000 } })}
        t={tEn}
      />,
    )
    expect(normal.getByRole('button').getAttribute('data-pressure')).toBeNull()
    cleanup()

    const warn = render(
      <ContextMeter
        useProjection={projections({ contextPressure: { pressureTokens: 80_000, contextWindow: 100_000 } })}
        t={tEn}
      />,
    )
    expect(warn.getByRole('button').getAttribute('data-pressure')).toBe('warning')
    cleanup()

    const critical = render(
      <ContextMeter
        useProjection={projections({ contextPressure: { pressureTokens: 92_000, contextWindow: 100_000 } })}
        t={tEn}
      />,
    )
    expect(critical.getByRole('button').getAttribute('data-pressure')).toBe('critical')
  })

  it('invokes one-click compact, disables while running, and closes the panel on success', async () => {
    let resolveCompact!: () => void
    const onCompact = vi.fn(() => new Promise<void>((resolve) => { resolveCompact = resolve }))
    const view = render(
      <ContextMeter
        useProjection={projections({ contextPressure: { pressureTokens: 95_000, contextWindow: 100_000 } })}
        t={tEn}
        onCompact={onCompact}
      />,
    )
    fireEvent.click(view.getByRole('button', { name: '95% of context used' }))
    const button = view.getByRole('button', { name: 'Compact conversation' }) as HTMLButtonElement
    expect(button.disabled).toBe(false)

    fireEvent.click(button)
    expect(onCompact).toHaveBeenCalledTimes(1)
    expect(button.disabled).toBe(true)
    expect(button.textContent).toBe('Compacting…')

    await act(async () => {
      resolveCompact()
      await Promise.resolve()
    })
    expect(view.queryByRole('dialog')).toBeNull()
  })

  it('shows an inline alert and stays open when one-click compact rejects', async () => {
    const onCompact = vi.fn(async () => { throw new Error('failed') })
    const view = render(
      <ContextMeter
        useProjection={projections({ contextPressure: { pressureTokens: 95_000, contextWindow: 100_000 } })}
        t={tEn}
        onCompact={onCompact}
      />,
    )
    fireEvent.click(view.getByRole('button', { name: '95% of context used' }))
    await act(async () => {
      fireEvent.click(view.getByRole('button', { name: 'Compact conversation' }))
      await Promise.resolve()
    })
    expect(view.getByRole('alert').textContent).toBe('Could not compact conversation')
    expect(view.queryByRole('dialog')).not.toBeNull()
  })

  it('defines compact action copy across all built-in conversation locales', () => {
    for (const dict of [zh, en, ja, es, fr, de, ru, pt]) {
      expect(dict['context.compact'].trim().length).toBeGreaterThan(0)
      expect(dict['context.compacting'].trim().length).toBeGreaterThan(0)
      expect(dict['context.compactFailed'].trim().length).toBeGreaterThan(0)
    }
    expect(makeTranslate(zh, COMMON_NUMBERS)('context.compact')).toBe('压缩对话')
  })
})
