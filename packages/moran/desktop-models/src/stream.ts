/**
 * OpenAI 호환 chat completions SSE → MoRanCode `StreamChunk`.
 * 글·추론(`reasoning_content` 또는 `reasoning`)·도구 호출 조각·사용량·끝난 까닭을 옮긴다.
 * @module @morancode/desktop-models/stream
 */

import { EMPTY_RESPONSE_CODE, LlmError, ToolCallId } from '@deepseek-ai/dsh-llm'
import type { ContentBlock, FinishReason, StreamChunk, TokenUsage } from '@deepseek-ai/dsh-llm'
import { gatewayError, MESSAGES } from './errors.ts'

/**
 * SSE 본문을 `data:` 값 단위로 읽는다. 여러 줄 `data:`는 줄바꿈으로 잇는다.
 * @param body - 응답 본문.
 * @returns 이벤트마다 `data` 글.
 */
export async function* sseData(body: ReadableStream<Uint8Array>): AsyncGenerator<string> {
  const decoder = new TextDecoder()
  let buffer = ''
  let data: string[] = []
  const reader = body.getReader()
  try {
    for (;;) {
      const { value, done } = await reader.read()
      buffer += done ? decoder.decode() : decoder.decode(value, { stream: true })
      let newline: number
      while ((newline = buffer.search(/\r?\n|\r/)) >= 0) {
        const line = buffer.slice(0, newline)
        buffer = buffer.slice(newline + (buffer.startsWith('\r\n', newline) ? 2 : 1))
        if (line === '') {
          if (data.length > 0) yield data.join('\n')
          data = []
        } else if (line.startsWith('data:')) {
          data.push(line.slice(line.startsWith('data: ') ? 6 : 5))
        }
        // 주석(`:`)과 event·id·retry 필드는 쓰지 않는다.
      }
      if (done) break
    }
    if (buffer.startsWith('data:')) data.push(buffer.slice(buffer.startsWith('data: ') ? 6 : 5))
    if (data.length > 0) yield data.join('\n')
  } finally {
    reader.releaseLock()
  }
}

interface ChunkToolCall {
  index?: number
  id?: string
  function?: { name?: string; arguments?: string }
}

interface ChunkChoice {
  delta?: { content?: string | null; reasoning_content?: string | null; reasoning?: string | null; tool_calls?: ChunkToolCall[] }
  finish_reason?: string | null
}

interface WireUsage {
  prompt_tokens?: number
  completion_tokens?: number
  total_tokens?: number
  cache_read_input_tokens?: number
  cache_creation_input_tokens?: number
  prompt_tokens_details?: { cached_tokens?: number; cache_creation_tokens?: number }
  completion_tokens_details?: { reasoning_tokens?: number }
}

function count(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : undefined
}

/**
 * OpenAI 사용량 → MoRanCode 사용량. 캐시 읽기·쓰기는 `prompt_tokens`와 겹치지 않게 분리한다.
 * @param usage - 응답 `usage`.
 * @returns MoRanCode 사용량.
 */
export function mapUsage(usage: WireUsage): TokenUsage {
  const prompt = count(usage.prompt_tokens) ?? 0
  const output = count(usage.completion_tokens) ?? 0
  const cached = Math.min(
    count(usage.prompt_tokens_details?.cached_tokens) ?? count(usage.cache_read_input_tokens) ?? 0,
    prompt,
  )
  const cacheWrite = count(usage.prompt_tokens_details?.cache_creation_tokens)
    ?? count(usage.cache_creation_input_tokens)
    ?? 0
  const uncachedAfterRead = prompt - cached
  const inputTokens = cacheWrite > 0 && uncachedAfterRead >= cacheWrite
    ? uncachedAfterRead - cacheWrite
    : uncachedAfterRead
  const total = count(usage.total_tokens)
  const reasoning = count(usage.completion_tokens_details?.reasoning_tokens)
  return {
    inputTokens,
    outputTokens: output,
    ...total === undefined ? {} : { totalTokens: total },
    ...cached > 0 ? { cacheReadTokens: cached } : {},
    ...cacheWrite > 0 ? { cacheWriteTokens: cacheWrite } : {},
    ...reasoning === undefined ? {} : { reasoningTokens: reasoning },
  }
}

/** 열린 블록 하나. */
type OpenBlock =
  | { index: number; kind: 'text' | 'reasoning'; text: string }
  | { index: number; kind: 'tool-call'; id: string; name: string; arguments: string }

/**
 * 게이트웨이 SSE를 MoRanCode 청크로 바꾼다. 글과 추론은 종류가 바뀔 때 블록을 닫고, 도구 호출은 `tool_calls[].index`마다
 * 블록 하나를 연다. 끝에는 `usage`(받았으면) 다음 `finish`를 낸다.
 * @param data - {@link sseData}의 `data` 글.
 * @param token - 이번 요청의 토큰(스트림 안 오류 글에서 지운다).
 * @returns 청크.
 * @throws {LlmError} 스트림 안 오류(`gatewayError`), 깨진 JSON(`MALFORMED_RESPONSE`), 끝 없이 닫힘(`STREAM_CLOSED`).
 */
export async function* toStreamChunks(data: AsyncIterable<string>, token: string): AsyncGenerator<StreamChunk> {
  let nextIndex = 0
  let current: Extract<OpenBlock, { kind: 'text' | 'reasoning' }> | undefined
  const tools = new Map<number, Extract<OpenBlock, { kind: 'tool-call' }>>()
  const blocks: ContentBlock[] = []
  let usage: TokenUsage | undefined
  let finishReason: string | undefined
  let done = false

  const closeCurrent = function* (): Generator<StreamChunk> {
    if (current === undefined) return
    const block: ContentBlock = { type: current.kind, text: current.text }
    blocks.push(block)
    yield { type: 'block-end', index: current.index, block }
    current = undefined
  }
  const appendText = function* (kind: 'text' | 'reasoning', text: string): Generator<StreamChunk> {
    if (text === '') return
    if (current?.kind !== kind) {
      yield* closeCurrent()
      current = { index: nextIndex++, kind, text: '' }
      yield { type: 'block-start', index: current.index, blockType: kind }
    }
    current.text += text
    yield kind === 'text'
      ? { type: 'text-delta', index: current.index, text }
      : { type: 'reasoning-delta', index: current.index, text }
  }

  for await (const raw of data) {
    if (raw.trim() === '[DONE]') {
      done = true
      break
    }
    let chunk: { choices?: ChunkChoice[]; usage?: WireUsage | null; error?: unknown }
    try {
      chunk = JSON.parse(raw) as typeof chunk
    } catch {
      // 조각 하나가 JSON이 아니면 응답 전체를 믿을 수 없다. 재시도 대상 코드로 알린다.
      throw new LlmError(MESSAGES.malformed, 'MALFORMED_RESPONSE')
    }
    if (chunk.error !== undefined && chunk.error !== null) throw gatewayError('chat', undefined, chunk, token)
    if (chunk.usage !== undefined && chunk.usage !== null) usage = mapUsage(chunk.usage)
    for (const choice of chunk.choices ?? []) {
      const delta = choice.delta ?? {}
      const reasoning = delta.reasoning_content ?? delta.reasoning
      if (typeof reasoning === 'string') yield* appendText('reasoning', reasoning)
      if (typeof delta.content === 'string') yield* appendText('text', delta.content)
      for (const call of delta.tool_calls ?? []) {
        const key = call.index ?? 0
        let open = tools.get(key)
        if (open === undefined) {
          yield* closeCurrent()
          open = { index: nextIndex++, kind: 'tool-call', id: call.id || `call_${key}`, name: call.function?.name ?? '', arguments: '' }
          tools.set(key, open)
          yield { type: 'block-start', index: open.index, blockType: 'tool-call' }
        } else if (call.function?.name && open.name === '') {
          open.name = call.function.name
        }
        const argumentsDelta = call.function?.arguments ?? ''
        open.arguments += argumentsDelta
        yield {
          type: 'tool-call-delta',
          index: open.index,
          id: ToolCallId(open.id),
          ...open.name === '' ? {} : { name: open.name },
          argumentsDelta,
        }
      }
      if (typeof choice.finish_reason === 'string' && choice.finish_reason !== '') finishReason = choice.finish_reason
    }
  }
  if (!done && finishReason === undefined) throw new LlmError(MESSAGES.streamClosed, 'STREAM_CLOSED')

  yield* closeCurrent()
  for (const open of [...tools.values()].sort((a, b) => a.index - b.index)) {
    let args = open.arguments.trim() === '' ? '{}' : open.arguments
    try {
      JSON.parse(args)
    } catch {
      // 길이 제한으로 잘린 인자는 조립기가 버린다. 그 밖의 깨진 인자는 재시도한다.
      if (finishReason !== 'length') throw new LlmError(`Tool call "${open.name}" has malformed JSON arguments`, 'MALFORMED_RESPONSE')
      args = open.arguments
    }
    const block: ContentBlock = { type: 'tool-call', id: ToolCallId(open.id), name: open.name, arguments: args }
    blocks.push(block)
    yield { type: 'block-end', index: open.index, block }
  }
  if (usage !== undefined) yield { type: 'usage', usage }
  yield { type: 'finish', reason: finishOf(finishReason, blocks, tools.size > 0) }
}

function finishOf(reason: string | undefined, blocks: readonly ContentBlock[], hasToolCalls: boolean): FinishReason {
  switch (reason) {
    case 'length':
      return { kind: 'max-tokens' }
    case 'content_filter':
      return { kind: 'error', failure: { message: 'MoRan 모델이 이 응답을 거절했어요.', code: 'CONTENT_REFUSED' } }
    case 'tool_calls':
    case 'function_call':
      return { kind: 'tool-calls' }
    default:
      // `stop`, 서버별 다른 값, `[DONE]`만 온 경우.
      if (hasToolCalls) return { kind: 'tool-calls' }
      if (blocks.length === 0) {
        return { kind: 'error', failure: { message: 'MoRan 모델이 빈 응답을 보냈어요.', code: EMPTY_RESPONSE_CODE } }
      }
      return { kind: 'stop' }
  }
}
