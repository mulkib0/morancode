import { describe, expect, it } from 'vitest'
import chatKo from '../src/client/dicts/chat.json' with { type: 'json' }

describe('Korean chat failure copy', () => {
  it('provides Korean guidance for MODEL_SWITCH_COMPACTION_FAILED', () => {
    const message = chatKo['message.failure.modelSwitchCompactionFailed']
    expect(message).toBeDefined()
    expect(message).toContain('이전 모델')
    expect(message).toContain('새 대화')
    expect(message).toContain('컨텍스트 창')
  })
})
