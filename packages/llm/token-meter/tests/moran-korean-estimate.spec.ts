import { describe, expect, it } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import { createSystemMessage, createUserMessage, ToolCallId, createAssistantMessage } from '@deepseek-ai/dsh-llm'
import SessionStore, { SessionId, canonicalHeader } from '@deepseek-ai/dsh-session'
import SessionProjectionRegistry from '@deepseek-ai/dsh-session-projection'
import TokenMeter from '@deepseek-ai/dsh-token-meter'
import { estimateMessage, estimateSystemMessage, estimateTextTokens, estimateToolsTokens, ROLE_OVERHEAD } from '../src/estimate.ts'

describe('script-aware token estimation', () => {
  it('preserves exact Math.ceil(length / 4) pricing for pure ASCII strings', () => {
    for (const sample of ['', 'a', 'ab', 'abc', 'abcd', 'abcde', 'hello world 12345!', 'x'.repeat(1001)]) {
      expect(estimateTextTokens(sample)).toBe(Math.ceil(sample.length / 4))
    }
  })

  it('prices Hangul syllables and Jamo at ~1.5 tokens per character instead of 0.25', () => {
    const hangul = '가나다라마바사아자차카타파하'.repeat(100) // 1,400 Hangul chars
    expect(estimateTextTokens(hangul)).toBe(Math.ceil((1_400 * 6) / 4)) // 2,100 tokens
    // Single Hangul char: 6/4 = 1.5 -> ceil = 2
    expect(estimateTextTokens('한')).toBe(2)
    // Compatibility Jamo (ㄱ-ㅎ)
    expect(estimateTextTokens('ㅋㅋㅎㅎ')).toBe(6)
  })

  it('prices CJK ideographs and Kana at 1 token per character and astral emoji at 1.5 tokens', () => {
    expect(estimateTextTokens('日本語テスト漢字')).toBe(8)
    // 4 emoji surrogate pairs (8 UTF-16 code units) -> 4 * 6 / 4 = 6 tokens
    expect(estimateTextTokens('😀🎉🚀🔥')).toBe(6)
  })

  it('prices mixed Korean and ASCII prompts without severe underestimation', () => {
    const mixed = 'Git 연결하기: git init && git remote add origin https://example.com/repo.git'
    const tokens = estimateTextTokens(mixed)
    const naiveAscii = Math.ceil(mixed.length / 4)
    expect(tokens).toBeGreaterThan(naiveAscii)
  })

  it('applies script-aware estimation to system messages, tool-call arguments, tool schemas, and contextBreakdown', async () => {
    const koreanPrompt = '모란코드 시스템 프롬프트 안내문입니다. '.repeat(200)
    const sysMsg = createSystemMessage(koreanPrompt)
    expect(estimateSystemMessage(sysMsg)).toBe(estimateTextTokens(koreanPrompt) + ROLE_OVERHEAD)

    const toolArgs = JSON.stringify({ path: 'README.md', content: '한국어 본문 '.repeat(200) })
    const assistantMsg = createAssistantMessage({
      content: [{ type: 'tool-call', id: ToolCallId('c1'), name: 'write', arguments: toolArgs }],
      source: { provider: 'mock', model: 'mock' },
    })
    expect(estimateMessage(assistantMsg)).toBeGreaterThan(Math.ceil(toolArgs.length / 4))

    const header = canonicalHeader({
      config: { provider: 'mock', model: 'mock' },
      tools: [{ name: 'korean_tool', description: '한국어 도구 설명 '.repeat(100), parameters: { type: 'object' } }],
    })
    expect(estimateToolsTokens(header)).toBeGreaterThan(Math.ceil(JSON.stringify(header.tools).length / 4))

    const ctx = new Context()
    await ctx.plugin(SessionStore)
    await ctx.plugin(SessionProjectionRegistry)
    await ctx.plugin(TokenMeter)
    const session = ctx.sessions.create(SessionId('korean-breakdown'))
    session.append('request/header', { header, reason: 'initial' })
    session.append('system/message', { turn: 1, step: 1, message: sysMsg }, { surfaceOp: 'append' })
    session.append('user/message', createUserMessage({
      content: [{ type: 'text', text: '한국어로 길게 작성한 사용자 메시지입니다. '.repeat(300) }],
      source: { kind: 'user' },
    }), { surfaceOp: 'append' })

    const measurement = ctx.tokenMeter.measure(session)
    // Pure Korean text of ~6,900 chars + system ~4,400 chars + tools should price well above 15K tokens
    expect(measurement.totalTokens).toBeGreaterThan(15_000)
    await ctx.fiber.dispose()
  })
})
