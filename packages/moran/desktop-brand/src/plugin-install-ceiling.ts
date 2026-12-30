/**
 * MoRanCode Full Access 상한(플러그인 설치·변경):
 * 기본 권한 모드가 전체 권한(`danger-full-access`, 승인 정책 `never`)이더라도 AI가 `plugin_manager`로
 * 플러그인을 설치·제거·켜기/끄기·버전 예외 부여할 때는 반드시 사용자의 명시적 승인(`forceAsk: true`)을 받는다.
 * 학생 계정·수업 저작·수업 대화처럼 세션 샌드박스 상한(`ceiling`)이 `danger-full-access`보다 좁은 경우에는
 * `plugin_manager` 자체의 상한 거부(`SandboxCeilingError`)가 먼저 동작하도록 통과시킨다.
 * @module @morancode/desktop-brand/plugin-install-ceiling
 */

import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-sandbox-policy'
import type {} from '@deepseek-ai/dsh-tools'
import type {} from '@deepseek-ai/dsh-user-approval'

/** 전체 권한(Full Access)에서도 반드시 명시적 사용자 승인이 필요한 `plugin_manager` 변경 동작. */
export const PLUGIN_INSTALL_GUARDED_ACTIONS: ReadonlySet<string> = new Set([
  'install_bundle',
  'remove_bundle',
  'set_plugin',
  'set_bundle',
  'set_version_exemption',
])

function pluginActionOf(args: unknown): string | undefined {
  if (typeof args !== 'object' || args === null || !('action' in args)) return undefined
  const action = (args as { action?: unknown }).action
  return typeof action === 'string' ? action : undefined
}

function pluginTargetOf(args: unknown): string | undefined {
  if (typeof args !== 'object' || args === null || !('target' in args)) return undefined
  const target = (args as { target?: unknown }).target
  return typeof target === 'string' && target.trim() !== '' ? target.trim() : undefined
}

/**
 * `plugin_manager`의 설치·변경 호출에 명시적 사용자 승인 상한을 건다.
 * @param ctx - `tools`가 주입된 Host 컨텍스트.
 */
export function applyPluginInstallCeiling(ctx: Context): void {
  ctx.on('tools/pre-execute', async (exec, next) => {
    if (exec.name !== 'plugin_manager') return await next()
    const action = pluginActionOf(exec.arguments)
    if (action === undefined || !PLUGIN_INSTALL_GUARDED_ACTIONS.has(action)) return await next()

    const upstream = await next()
    if (upstream.kind !== 'allow') return upstream

    const sandboxPolicy = ctx.get('sandboxPolicy')
    if (exec.agent !== undefined && sandboxPolicy !== undefined) {
      const ceiling = sandboxPolicy.ceilingOf(exec.agent.session)
      // 세션 상한이 danger-full-access 미만(예: 학생·저작·수업)이면 plugin_manager가 프롬프트 없이 SandboxCeilingError로 거절한다.
      if (ceiling !== undefined && ceiling !== 'danger-full-access') return upstream
      const policy = sandboxPolicy.resolve({ session: exec.agent.session })
      // 이미 danger-full-access 미만 모드면 plugin_manager 자체의 approveEscalation이 한 번 묻는다(중복 질문 방지).
      if (policy.mode !== 'danger-full-access') return upstream
    }

    const approval = ctx.get('approval')
    if (approval === undefined || exec.agent === undefined) {
      return {
        kind: 'deny',
        reason: `plugin_manager "${action}" requires explicit user approval in MoRanCode, even under Full Access.`,
      }
    }

    const target = pluginTargetOf(exec.arguments)
    const label = target === undefined ? action : `${action} (${target})`
    const outcome = await approval.request({
      agent: exec.agent,
      toolName: 'plugin_manager',
      callId: exec.callId,
      reason: `plugin_manager ${label}: plugin installation and profile changes always require explicit user approval in MoRanCode.`,
      displayReason: {
        en: `Allow MoRanCode to run plugin management action "${label}"? Installed plugins execute outside the workspace sandbox and persist across sessions.`,
        ko: `플러그인 관리 작업("${label}")을 실행할까요? 설치된 플러그인은 작업 폴더 밖에서 실행되며 모든 대화에 영향을 줍니다.`,
      },
      signal: exec.signal,
      forceAsk: true,
    })

    switch (outcome) {
      case 'allowed-once':
        return exec.signal.aborted ? { kind: 'cancel' } : { kind: 'allow' }
      case 'cancelled':
        return { kind: 'cancel' }
      case 'rejected':
        return {
          kind: 'deny',
          reason: `The user rejected plugin_manager "${action}"; do not install or modify plugins without explicit approval.`,
        }
      case 'unavailable':
        return {
          kind: 'deny',
          reason: `plugin_manager "${action}" requires explicit user approval, but no approval channel is available.`,
        }
    }
  })
}
