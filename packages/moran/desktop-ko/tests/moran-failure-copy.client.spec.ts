import { describe, expect, it } from 'vitest'
import chatKo from '../src/client/dicts/chat.json' with { type: 'json' }
import conversationKo from '../src/client/dicts/conversation.json' with { type: 'json' }

describe('Korean chat failure copy', () => {
  it('provides Korean guidance for MODEL_SWITCH_COMPACTION_FAILED', () => {
    const message = chatKo['message.failure.modelSwitchCompactionFailed']
    expect(message).toBeDefined()
    expect(message).toContain('이전 모델')
    expect(message).toContain('새 대화')
    expect(message).toContain('컨텍스트 창')
  })

  it('provides Korean guidance for CONTEXT_WINDOW_EXCEEDED and ContextMeter compact copy', () => {
    const overflow = chatKo['message.failure.contextWindowExceeded']
    expect(overflow).toBeDefined()
    expect(overflow).toContain('/compact')
    expect(overflow).toContain('새 대화')

    expect(conversationKo['context.compact']).toBe('대화 압축')
    expect(conversationKo['context.compacting']).toBe('압축 중…')
    expect(conversationKo['context.compactFailed']).toContain('압축')
  })
})
