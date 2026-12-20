/**
 * 수업 제작 대화 열기: 수업 폴더를 작업 공간으로 잇고, 그 작업 공간에 수업 제작 프리셋으로 세션을 만들어 프리셋을 잠근다.
 * 수업 제작 프리셋은 프리셋 목록에서 숨겨져 있어(`hidden`) Client가 회선으로 이름을 대면 거절되므로 Host가 세션을 만든다.
 * 모델이 보는 입력은 더하지 않는다. 세션 로그에는 프리셋 선택과 잠금 사건만 남는다.
 * @module @morancode/literacy/authoring/session
 */

import { join } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-agent-preset-registry'
import type {} from '@deepseek-ai/dsh-api-session-controller'
import type {} from '@deepseek-ai/dsh-permission-presets'
import type {} from '@deepseek-ai/dsh-sandbox-policy'
import type {} from '@deepseek-ai/dsh-user-approval'
import type {} from '@deepseek-ai/dsh-workspace'
import { RemoteError } from '@deepseek-ai/dsh-typert-protocol'
import type { AuthoringSessionOpened } from './model.ts'
import { readLessonDraft } from './save.ts'
import { LESSON_AUTHORING_PRESET } from './preset.ts'
import type {} from '../remote-errors.ts'

/**
 * 수업 제작 대화를 연다. 수업 폴더가 없거나 이름이 틀리면 읽기 오류로 거절한다.
 * @param ctx - 세션 컨트롤러 · 작업 공간 목록 · 프리셋 목록을 읽을 Host 컨텍스트.
 * @param lessonsRoot - 선생님 수업 묶음 루트.
 * @param id - 수업 폴더 이름.
 * @returns 만든 세션과 작업 공간.
 * @throws `RemoteError` `literacy/authoring-unavailable`(서비스 없음), `literacy/session-unavailable`(만든 세션을 찾지 못함),
 *   `literacy/lesson-id-invalid` · `literacy/lesson-not-found`(수업 폴더).
 */
export async function openAuthoringSession(ctx: Context, lessonsRoot: string, id: string): Promise<AuthoringSessionOpened> {
  const sessions = ctx.get('sessionController')
  const registry = ctx.get('workspaceRegistry')
  const presets = ctx.get('agentPresets')
  if (sessions === undefined || registry === undefined || presets === undefined) {
    const missing = [
      ...sessions === undefined ? ['sessionController'] : [],
      ...registry === undefined ? ['workspaceRegistry'] : [],
      ...presets === undefined ? ['agentPresets'] : [],
    ]
    throw new RemoteError('literacy/authoring-unavailable', `lesson authoring needs ${missing.join(', ')}`, { missing })
  }
  const draft = await readLessonDraft(lessonsRoot, id)
  const path = join(lessonsRoot, id)
  const workspace = await registry.resolveByPath(path) ?? await registry.create(path, draft.detail.summary.name)
  const { sessionId } = await sessions.create({ workspaceId: workspace.id, agentPreset: LESSON_AUTHORING_PRESET })
  const resolved = await sessions.resolveAgent(sessionId)
  if ('error' in resolved) {
    throw new RemoteError('literacy/session-unavailable', `session "${sessionId}" is unavailable`, { sessionId, reason: resolved.error.code })
  }
  await presets.lock(resolved.agent, LESSON_AUTHORING_PRESET)
  // 수업 제작 대화는 전체 권한(Full Access)에서도 작업 공간 쓰기(workspace-write) + 승인 요청(ask)을 상한으로 둔다.
  const sandbox = ctx.get('sandboxPolicy')
  sandbox?.setCeiling(resolved.agent.session, 'workspace-write')
  const permissions = ctx.get('permissionPresets')
  if (permissions?.names.includes('workspace-write')) {
    permissions.set(resolved.agent.session, 'workspace-write')
  } else if (sandbox !== undefined || ctx.get('approval') !== undefined) {
    resolved.agent.session.append('approval/policy', { policy: 'ask' })
  }
  return { sessionId, workspaceId: workspace.id }
}
