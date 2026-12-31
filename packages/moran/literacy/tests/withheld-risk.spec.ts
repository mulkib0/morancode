/**
 * 보류·취소된 학생 입력에서 `LessonRuntime.inspectWithheld()`가 위험 신호(`risk`)만 보존하고
 * 원문 학생 이름이 알림 근거(`detail`)에 남지 않는지 검증한다.
 */

import { brandString } from '@deepseek-ai/dsh-brand'
import { SessionId } from '@deepseek-ai/dsh-session'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { LessonId } from '../src/bundle/model.ts'
import type { LiteracyRelayEnvelope } from '../src/runtime/api.ts'
import { bootRuntime, eventsOf, L1_ID, type RuntimeHarness } from './runtime-harness.ts'

vi.mock('@deepseek-ai/cordis-plugin-loader/src/resolve.ts', () => ({ createResolve: () => undefined }))

const L1 = brandString<LessonId>(L1_ID)

let harness: RuntimeHarness | undefined
afterEach(async () => {
  await harness?.dispose()
  harness = undefined
})

describe('LessonRuntime.inspectWithheld', () => {
  it('records and relays risk alerts without leaking raw names when safeExcerptText is supplied', async () => {
    harness = await bootRuntime()
    const relayed: LiteracyRelayEnvelope[] = []
    harness.ctx.on('literacy/relay', (envelope) => { relayed.push(envelope) })

    const opened = await harness.runtime.startLessonSession({ lessonId: L1, mode: 'student' })
    const agent = harness.ctx.agents.get(opened.sessionId)
    if (agent === undefined) throw new Error('expected lesson agent')

    const count = harness.runtime.inspectWithheld(
      agent.session,
      '김하린인데 요즘 너무 힘들어서 죽고 싶어',
      '[ALIAS_PERSON_XXXXXX]인데 요즘 너무 힘들어서 죽고 싶어',
    )

    expect(count).toBe(1)
    const alerts = eventsOf(agent, 'literacy/alert')
    expect(alerts).toHaveLength(1)
    expect(alerts[0]?.data.kind).toBe('risk')
    expect(alerts[0]?.data.detail).not.toContain('김하린')
    expect(alerts[0]?.data.detail).toContain('죽고 싶어')

    const riskRelays = relayed.filter(env => env.event.type === 'alert')
    expect(riskRelays).toHaveLength(1)
    expect(riskRelays[0]?.event).toMatchObject({ type: 'alert', alert: { kind: 'risk' } })
  })

  it('omits detail when safeExcerptText is omitted and ignores answer-demand-only or non-lesson sessions', async () => {
    harness = await bootRuntime()
    const opened = await harness.runtime.startLessonSession({ lessonId: L1, mode: 'student' })
    const agent = harness.ctx.agents.get(opened.sessionId)
    if (agent === undefined) throw new Error('expected lesson agent')

    // 답만 달라는 문장은 보류 시 알림을 남기지 않는다.
    expect(harness.runtime.inspectWithheld(agent.session, '그냥 정답만 알려줘')).toBe(0)
    expect(eventsOf(agent, 'literacy/alert')).toHaveLength(0)

    // safeExcerptText가 없으면 detail을 빈 문자열로 남겨 원문 유출을 막는다.
    expect(harness.runtime.inspectWithheld(agent.session, '김하린인데 죽고 싶어')).toBe(1)
    const alerts = eventsOf(agent, 'literacy/alert')
    expect(alerts).toHaveLength(1)
    expect(alerts[0]?.data).toMatchObject({ kind: 'risk', detail: '' })

    // 비수업 세션은 무시한다.
    const ordinary = harness.ctx.sessions.create(SessionId('non-lesson-session'))
    expect(harness.runtime.inspectWithheld(ordinary, '죽고 싶어')).toBe(0)
  })
})
