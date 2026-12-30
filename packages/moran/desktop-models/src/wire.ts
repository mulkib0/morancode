/**
 * MoRanCode 요청(`GenerateOptions`) → OpenAI 호환 chat completions 본문.
 * 꼴은 MoRan CLI가 게이트웨이에 보내는 것과 같다(`stream_options.include_usage`, 대화 묶음용 `session_id`,
 * 어시스턴트 추론 글을 `reasoning_content`로 돌려보냄).
 * @module @morancode/desktop-models/wire
 */

import { LlmError } from '@deepseek-ai/dsh-llm'
import type { ContentBlock, GenerateOptions, RequestMessage } from '@deepseek-ai/dsh-llm'

/** OpenAI 도구 호출 하나. */
export interface WireToolCall {
  id: string
  type: 'function'
  function: { name: string; arguments: string }
}

/** OpenAI 메시지 하나. */
export type WireMessage =
  | { role: 'system'; content: string }
  | { role: 'user'; content: string }
  | { role: 'assistant'; content: string | null; tool_calls?: WireToolCall[]; reasoning_content?: string }
  | { role: 'tool'; tool_call_id: string; content: string }

/** 게이트웨이에 보내는 본문. */
export interface WireRequest {
  model: string
  messages: WireMessage[]
  stream: true
  stream_options: { include_usage: true }
  tools?: { type: 'function'; function: { name: string; description: string; parameters: Record<string, unknown> } }[]
  max_tokens?: number
  temperature?: number
  stop?: string[]
  session_id?: string
}

/**
 * 글 블록만 이어 붙인다. 이미지·파일 블록은 런타임이 이미 글로 바꿔 보낸다(이 라우트는 `text`만 받는다고 알린다).
 * @param role - 오류 글에 넣을 역할.
 * @param content - 블록.
 * @returns 이은 글.
 */
function textOf(role: string, content: readonly ContentBlock[]): string {
  let text = ''
  for (const block of content) {
    switch (block.type) {
      case 'text':
        text += block.text
        break
      case 'image':
      case 'file':
        throw new LlmError(`MoRan route cannot send ${block.type} content in a ${role} message`, 'UNSUPPORTED_CONTENT')
      default:
        // reasoning·tool-call은 어시스턴트 변환이, tool-addition·tool-removal은 런타임 투영이 맡는다.
        break
    }
  }
  return text
}

function systemReminder(text: string): WireMessage {
  return { role: 'user', content: `<system-reminder>\n${text.replaceAll('</system-reminder>', '<\\/system-reminder>')}\n</system-reminder>` }
}

function assistantOf(message: Extract<RequestMessage, { role: 'assistant' }>): WireMessage {
  let text = ''
  let reasoning = ''
  const toolCalls: WireToolCall[] = []
  for (const block of message.content) {
    switch (block.type) {
      case 'text':
        text += block.text
        break
      case 'reasoning':
        reasoning += block.text
        break
      case 'tool-call':
        toolCalls.push({ id: block.id, type: 'function', function: { name: block.name, arguments: block.arguments } })
        break
      default:
        // 어시스턴트 쪽 다른 블록(이미지 등)은 이 라우트가 만들지 않는다.
        break
    }
  }
  return {
    role: 'assistant',
    // 추론만 있고 글이 없으면 ''를 보낸다(CLI와 같다: 일부 호환 서버가 null + reasoning_content를 거절한다).
    content: text || (reasoning ? '' : null),
    ...toolCalls.length === 0 ? {} : { tool_calls: toolCalls },
    ...reasoning ? { reasoning_content: reasoning } : {},
  }
}

/**
 * 요청 본문을 만든다. 맨 앞의 system 메시지와 `options.system`은 첫 `system` 메시지 하나로 합치고,
 * 중간의 system·developer 글은 `<system-reminder>` user 메시지로 보낸다.
 * @param options - 런타임이 투영한 요청.
 * @param wireModel - 게이트웨이 별칭(가상 id를 바꾼 뒤).
 * @returns 본문.
 */
export function toWireRequest(options: GenerateOptions, wireModel: string): WireRequest {
  const messages: WireMessage[] = []
  const leading = [options.system ?? '']
  let index = 0
  for (; index < options.messages.length; index++) {
    const message = options.messages[index] as RequestMessage
    if (message.role !== 'system') break
    leading.push(textOf('system', message.content))
  }
  const system = leading.filter(Boolean).join('\n\n')
  if (system !== '') messages.push({ role: 'system', content: system })
  for (const message of options.messages.slice(index)) {
    switch (message.role) {
      case 'system':
      case 'developer': {
        const text = textOf(message.role, message.content)
        if (text !== '') messages.push(systemReminder(text))
        break
      }
      case 'user':
        messages.push({ role: 'user', content: textOf('user', message.content) })
        break
      case 'assistant':
        messages.push(assistantOf(message))
        break
      case 'tool':
        messages.push({ role: 'tool', tool_call_id: message.toolCallId, content: textOf('tool', message.content) || '(no output)' })
        break
    }
  }
  // 이 라우트는 `toolUpdate`를 알리지 않아 런타임이 늘 완전한 도구 목록을 준다.
  const tools = options.tools
  return {
    model: wireModel,
    messages,
    stream: true,
    stream_options: { include_usage: true },
    ...tools === undefined || tools.length === 0
      ? {}
      : { tools: tools.map(tool => ({ type: 'function' as const, function: { name: tool.name, description: tool.description, parameters: tool.parameters } })) },
    ...options.maxTokens === undefined ? {} : { max_tokens: options.maxTokens },
    ...options.temperature === undefined ? {} : { temperature: options.temperature },
    ...options.stop === undefined || options.stop.length === 0 ? {} : { stop: options.stop },
    ...options.sessionId === undefined ? {} : { session_id: options.sessionId },
  }
}
