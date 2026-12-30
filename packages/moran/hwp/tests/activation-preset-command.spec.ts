import { describe, expect, it, vi } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import { buildHwpAgentPreset, HWP_AGENT_PRESET_ID, HWP_PRESET_PLUGIN } from '../src/presets/agent-preset.ts'
import { HwpToolActivation } from '../src/tools/activation.ts'
import { HWP_TOOL_NAMES } from '../src/types.ts'

describe('HwpToolActivation and hwp agent preset', () => {
  it('keeps standard mode inactive until an hwp skill loads or /hwp activates it', () => {
    const activation = new HwpToolActivation()
    const fakeAgent = {
      session: {
        id: 's1',
        requestHeader: () => ({ tools: [] }),
      },
    } as never
    const signal = new AbortController().signal
    const modelSelection = { provider: 'mock', model: 'mock' } as never

    expect(activation.isActive({ agent: fakeAgent, modelSelection, signal })).toBe(false)
    activation.activate(fakeAgent)
    expect(activation.isActive({ agent: fakeAgent, modelSelection, signal })).toBe(true)

    const resumedAgent = {
      session: {
        id: 's2',
        requestHeader: () => ({ tools: [{ name: 'hwp_inspect' }] }),
      },
    } as never
    expect(activation.isActive({ agent: resumedAgent, modelSelection, signal })).toBe(true)
  })

  it('activates on hwp* skill tool results and skill-invocation events', () => {
    const ctx = new Context()
    const activation = new HwpToolActivation()
    const handlers = new Map<string, (...args: unknown[]) => void>()
    const fakeCtx = {
      effect: (fn: () => () => void) => { fn() },
      on: (event: string, fn: (...args: unknown[]) => void) => {
        handlers.set(event, fn)
        return () => { handlers.delete(event) }
      },
      get: (name: string) => name === 'agents' ? { get: (id: string) => id === 's-ev' ? evAgent : undefined } : undefined,
    } as Context
    void ctx

    const skillAgent = { session: { id: 's-skill', requestHeader: () => ({ tools: [] }) } } as never
    const evSession = { id: 's-ev', requestHeader: () => ({ tools: [] }) }
    const evAgent = { session: evSession } as never
    const signal = new AbortController().signal
    const modelSelection = { provider: 'mock', model: 'mock' } as never

    activation.attachListeners(fakeCtx)
    handlers.get('tools/result')?.({ agent: skillAgent, name: 'skill', arguments: { name: 'hwp-form' } }, { isError: false })
    expect(activation.isActive({ agent: skillAgent, modelSelection, signal })).toBe(true)

    handlers.get('session/event')?.(evSession, { type: 'user/message', data: { source: { kind: 'skill-invocation', name: 'hwp' } } })
    expect(activation.isActive({ agent: evAgent, modelSelection, signal })).toBe(true)
  })

  it('defines the hwp agent preset with 9 locales, eager preset plugin, and trimmed developer tools', () => {
    const preset = buildHwpAgentPreset()
    expect(preset.id).toBe(HWP_AGENT_PRESET_ID)
    expect(preset.hidden).toBe(false)
    expect(preset.localizedName?.ko).toBe('한글 문서')
    expect(preset.localizedName?.en).toBe('HWP Document')
    expect(Object.keys(preset.localizedName ?? {})).toHaveLength(9)
    expect(Object.keys(preset.localizedDescription ?? {})).toHaveLength(9)

    const pluginNames = preset.plugins.map(p => p.name)
    expect(pluginNames).toContain(HWP_PRESET_PLUGIN)
    expect(pluginNames).toContain('@deepseek-ai/dsh-tool-office')
    expect(pluginNames).not.toContain('@deepseek-ai/dsh-plugin-manager/tools')
    expect(pluginNames).not.toContain('@deepseek-ai/dsh-tool-workflow')
    expect(pluginNames).not.toContain('@deepseek-ai/dsh-tool-subagent')
    expect(HWP_TOOL_NAMES).toHaveLength(8)
    void vi
  })
})
