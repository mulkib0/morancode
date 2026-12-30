/**
 * 수업 제작 대화 열기(`openAuthoringSession`)를 실물 에이전트 루프 · 프리셋 목록 위에서 본다: Host가 숨긴 수업 제작 프리셋으로
 * 세션을 만들고 잠그며, 그 일은 모델 요청에 새 입력을 더하지 않는다(프리셋 선택 · 잠금 사건만 남는다).
 */

import { mkdir, symlink } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import { remoteErrorOf } from '@deepseek-ai/dsh-typert-protocol'
import { SessionId } from '@deepseek-ai/dsh-session'
import SkillRegistry from '@deepseek-ai/dsh-skill'
import { afterEach, describe, expect, it } from 'vitest'
import { textResponse } from '../../../core/agent-loop/tests/mock-adapter.ts'
import { AUTHORING_PERSONA, LESSON_AUTHORING_PRESET } from '../src/authoring/preset.ts'
import { openAuthoringSession } from '../src/authoring/session.ts'
import { bootRuntime, eventsOf, L1_ID, say, type RuntimeHarness } from './runtime-harness.ts'
import type {} from '../src/remote-errors.ts'

let harness: RuntimeHarness | undefined

const PACKAGE_DIR = resolve(import.meta.dirname, '..')

/**
 * 시험 조립의 `moran-literacy` 행은 임시 폴더를 기준으로 모듈을 찾는다. 수업 제작 프리셋 행(`@deepseek-ai/*`, `@morancode/literacy/authoring`)을
 * 찾을 수 있게 그 폴더에 이 패키지의 `node_modules`와 패키지 자신을 잇는다. 앱에서는 앱의 `node_modules`가 같은 일을 한다.
 * @param paths - 조립의 학생 · 선생님 루트(둘의 부모가 임시 폴더).
 */
async function linkModules(paths: { studentRoot: string }): Promise<void> {
  const modules = join(dirname(paths.studentRoot), 'node_modules')
  await mkdir(join(modules, '@morancode'), { recursive: true })
  await symlink(join(PACKAGE_DIR, 'node_modules', '@deepseek-ai'), join(modules, '@deepseek-ai'))
  await symlink(PACKAGE_DIR, join(modules, '@morancode', 'literacy'))
}

afterEach(async () => {
  await harness?.dispose()
  harness = undefined
})

describe('openAuthoringSession', () => {
  it('숨긴 수업 제작 프리셋으로 세션을 만들고 잠그며, 모델 요청에는 선생님 말만 더해진다', async () => {
    harness = await bootRuntime({ script: [textResponse('네, 함께 만들어요.')], before: linkModules })
    const { ctx, teacherRoot, adapter } = harness
    // 수업 제작 프리셋의 스킬 행이 쓰는 스킬 목록(실물). 수업 대화 조립에는 없다.
    await ctx.plugin(SkillRegistry)
    // 묻기 도구 · 압축 명령 행이 기다리는 서비스. 이 시험은 묻기 도구와 명령을 부르지 않는다.
    ctx.provide('userQuestions', {} as never)
    ctx.provide('commands', { register: () => () => undefined } as never)
    const rows = await ctx.agentPresets.list()
    expect(rows.find(row => row.id === LESSON_AUTHORING_PRESET)).toMatchObject({ hidden: true, localizedName: { ko: '수업 제작' } })
    expect(() => { ctx.agentPresets.requireListed(LESSON_AUTHORING_PRESET) }).toThrow()

    const opened = await openAuthoringSession(ctx, teacherRoot, L1_ID)
    expect(harness.workspaces).toEqual([join(teacherRoot, L1_ID)])
    const agent = ctx.agents.get(SessionId(opened.sessionId))!
    expect(ctx.agentPresets.presetForSession(agent.session)).toBe(LESSON_AUTHORING_PRESET)
    expect(ctx.agentPresets.lockedOf(agent.session)).toBe(LESSON_AUTHORING_PRESET)
    expect(ctx.sandboxPolicy.ceilingOf(agent.session)).toBe('workspace-write')
    expect(eventsOf(agent, 'sandbox/ceiling').at(-1)?.data).toEqual({ mode: 'workspace-write' })
    expect(eventsOf(agent, 'approval/policy').at(-1)?.data).toEqual({ policy: 'ask' })
    expect(eventsOf(agent, 'agent-preset/lock').map(event => event.data)).toEqual([{ agentPreset: LESSON_AUTHORING_PRESET }])
    expect(eventsOf(agent, 'user/message')).toEqual([])

    await say(ctx, agent, '수업을 만들어 줘')
    const request = adapter.requests[0]!
    const system = request.messages.filter(message => message.role === 'system')
    expect(system).toHaveLength(1)
    expect(JSON.stringify(system[0])).toContain(JSON.stringify(AUTHORING_PERSONA.split('\n')[1]).slice(1, -1))
    // 선생님 말 하나 뒤에는 대화마다 붙는 runtime context(작업 폴더 · 스킬 목록 · 시각)뿐이다. 세션 열기 · 잠금은 모델 입력을 더하지 않는다.
    const sources = request.messages.flatMap(message => message.role === 'user' ? [(message as { source?: { kind: string } }).source?.kind] : [])
    expect(sources.filter(kind => kind === 'user')).toHaveLength(1)
    expect(JSON.stringify(request.messages)).toContain('수업을 만들어 줘')
    expect(JSON.stringify(request.messages)).not.toContain('agent-preset')
    expect(request.tools?.map(tool => tool.name)).toEqual(expect.arrayContaining(['check_lesson', 'read', 'write', 'skill', 'ask_user_question']))

    // 같은 수업을 다시 열면 작업 공간은 다시 쓰고 새 대화를 만든다.
    const again = await openAuthoringSession(ctx, teacherRoot, L1_ID)
    expect(again.workspaceId).toBe(opened.workspaceId)
    expect(again.sessionId).not.toBe(opened.sessionId)
    await expect(openAuthoringSession(ctx, teacherRoot, '없는-수업')).rejects.toSatisfy(error => remoteErrorOf(error)?.code === 'literacy/lesson-not-found')
  })

  it('서비스가 없거나 만든 세션을 찾지 못하면 거절한다', async () => {
    const bare = new Context()
    await expect(openAuthoringSession(bare, '/lp', 'a')).rejects.toSatisfy(error => (
      remoteErrorOf(error)?.code === 'literacy/authoring-unavailable'
      && JSON.stringify(remoteErrorOf(error)?.details) === JSON.stringify({ missing: ['sessionController', 'workspaceRegistry', 'agentPresets'] })
    ))
    bare.provide('agentPresets', {} as never)
    await expect(openAuthoringSession(bare, '/lp', 'a')).rejects.toSatisfy(error => (
      JSON.stringify(remoteErrorOf(error)?.details) === JSON.stringify({ missing: ['sessionController', 'workspaceRegistry'] })
    ))
    harness = await bootRuntime()
    const ctx = new Context()
    const { teacherRoot } = harness
    ctx.provide('sessionController', {
      create: () => Promise.resolve({ sessionId: 'gone' }),
      resolveAgent: () => Promise.resolve({ error: { code: 'session/not-found' } }),
    } as never)
    await expect(openAuthoringSession(ctx, teacherRoot, L1_ID)).rejects.toSatisfy(error => (
      remoteErrorOf(error)?.code === 'literacy/authoring-unavailable'
      && JSON.stringify(remoteErrorOf(error)?.details) === JSON.stringify({ missing: ['workspaceRegistry', 'agentPresets'] })
    ))
    ctx.provide('workspaceRegistry', { resolveByPath: () => Promise.resolve({ id: 'w1' }) } as never)
    await expect(openAuthoringSession(ctx, teacherRoot, L1_ID)).rejects.toSatisfy(error => (
      JSON.stringify(remoteErrorOf(error)?.details) === JSON.stringify({ missing: ['agentPresets'] })
    ))
    ctx.provide('agentPresets', {} as never)
    await expect(openAuthoringSession(ctx, teacherRoot, L1_ID)).rejects.toSatisfy(error => (
      remoteErrorOf(error)?.code === 'literacy/session-unavailable'
      && JSON.stringify(remoteErrorOf(error)?.details) === JSON.stringify({ sessionId: 'gone', reason: 'session/not-found' })
    ))
  })
})
