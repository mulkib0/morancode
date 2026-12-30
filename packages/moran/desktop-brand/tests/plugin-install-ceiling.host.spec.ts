/** MoRanCode Full Access 상한: `plugin_manager` 설치·변경 동작은 전체 권한에서도 명시적 사용자 승인을 요구한다. */
import { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import { ToolCallId } from '@deepseek-ai/dsh-llm'
import { Session, SessionId } from '@deepseek-ai/dsh-session'
import type { PreToolDecision, ToolExecution } from '@deepseek-ai/dsh-tools'
import type { ApprovalOutcome, ApprovalRequest } from '@deepseek-ai/dsh-user-approval'
import { describe, expect, it, vi } from 'vitest'
import { applyPluginInstallCeiling, PLUGIN_INSTALL_GUARDED_ACTIONS } from '../src/plugin-install-ceiling.ts'

interface HarnessOptions {
  readonly mode?: 'read-only' | 'workspace-write' | 'danger-full-access'
  readonly ceiling?: 'read-only' | 'workspace-write' | 'danger-full-access' | undefined
  readonly approvalOutcome?: ApprovalOutcome | 'missing'
}

function createHarness(options: HarnessOptions = {}) {
  const ctx = new Context()
  const session = Session.create(SessionId('plugin-ceiling-sess'))
  const agent = { session } as Agent
  const mode = options.mode ?? 'danger-full-access'
  const requests: ApprovalRequest[] = []

  ctx.provide('sandboxPolicy', {
    ceilingOf: () => options.ceiling,
    resolve: () => ({ mode, workspaceRoot: '/workspace' }),
  } as never)

  if (options.approvalOutcome !== 'missing') {
    const outcome = options.approvalOutcome ?? 'allowed-once'
    ctx.provide('approval', {
      request: vi.fn(async (req: ApprovalRequest) => {
        requests.push(req)
        return outcome
      }),
    } as never)
  }

  applyPluginInstallCeiling(ctx)

  async function runPreExecute(name: string, args: unknown): Promise<PreToolDecision> {
    const exec: ToolExecution = {
      name,
      callId: ToolCallId('call-pm-1'),
      arguments: args,
      agent,
      signal: new AbortController().signal,
    } as never
    return await ctx.waterfall('tools/pre-execute', exec, () => Promise.resolve<PreToolDecision>({ kind: 'allow' }))
  }

  return { ctx, requests, runPreExecute }
}

describe('plugin_manager Full Access 상한', () => {
  it.each([...PLUGIN_INSTALL_GUARDED_ACTIONS])('전체 권한에서 %s 호출은 forceAsk 명시적 승인을 요구한다', async (action) => {
    const allowed = createHarness({ approvalOutcome: 'allowed-once' })
    expect(await allowed.runPreExecute('plugin_manager', { action, target: '@morancode/demo' })).toEqual({ kind: 'allow' })
    expect(allowed.requests).toHaveLength(1)
    expect(allowed.requests[0]).toMatchObject({
      toolName: 'plugin_manager',
      forceAsk: true,
    })

    const rejected = createHarness({ approvalOutcome: 'rejected' })
    expect(await rejected.runPreExecute('plugin_manager', { action, target: '@morancode/demo' })).toMatchObject({
      kind: 'deny',
      reason: expect.stringContaining(action) as string,
    })

    const unavailable = createHarness({ approvalOutcome: 'unavailable' })
    expect(await unavailable.runPreExecute('plugin_manager', { action })).toMatchObject({ kind: 'deny' })

    const noService = createHarness({ approvalOutcome: 'missing' })
    expect(await noService.runPreExecute('plugin_manager', { action })).toMatchObject({ kind: 'deny' })
  })

  it('읽기 전용 plugin_manager 동작과 다른 도구는 승인 창 없이 통과시킨다', async () => {
    const h = createHarness({ approvalOutcome: 'rejected' })
    expect(await h.runPreExecute('plugin_manager', { action: 'list_plugins' })).toEqual({ kind: 'allow' })
    expect(await h.runPreExecute('plugin_manager', { action: 'list_bundles' })).toEqual({ kind: 'allow' })
    expect(await h.runPreExecute('bash', { command: 'ls' })).toEqual({ kind: 'allow' })
    expect(h.requests).toHaveLength(0)
  })

  it('세션 상한이 workspace-write/read-only이거나 모드가 이미 낮으면 중복 질문하지 않고 plugin_manager에 넘긴다', async () => {
    const capped = createHarness({ ceiling: 'workspace-write', mode: 'danger-full-access', approvalOutcome: 'allowed-once' })
    expect(await capped.runPreExecute('plugin_manager', { action: 'install_bundle', target: 'x' })).toEqual({ kind: 'allow' })
    expect(capped.requests).toHaveLength(0)

    const lowerMode = createHarness({ mode: 'workspace-write', approvalOutcome: 'allowed-once' })
    expect(await lowerMode.runPreExecute('plugin_manager', { action: 'install_bundle', target: 'x' })).toEqual({ kind: 'allow' })
    expect(lowerMode.requests).toHaveLength(0)
  })
})
