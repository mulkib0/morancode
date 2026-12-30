/**
 * Wire protocol encoder/decoder for `moran-privacy/1` (stdio NDJSON JSON-RPC 2.0).
 * Mirrors `alias/crates/privacy-protocol/src/lib.rs`.
 * @module @morancode/privacy-shield/engine/protocol
 */

import { PrivacyShieldError } from '../errors.ts'

/** Canonical protocol version negotiated during `engine.hello`. */
export const PRIVACY_PROTOCOL_VERSION = 'moran-privacy/1'

/** Maximum single NDJSON request/response line size (8 MiB). */
export const MAX_NDJSON_LINE_BYTES = 8 * 1024 * 1024

/** Outgoing JSON-RPC 2.0 request frame. */
export interface RpcRequestFrame {
  readonly jsonrpc: '2.0'
  readonly id?: number
  readonly method: string
  readonly params: unknown
}

/** Incoming JSON-RPC 2.0 error object. */
export interface RpcErrorObject {
  readonly code: number
  readonly message: string
  readonly data?: unknown
}

/** Incoming JSON-RPC 2.0 response frame. */
export interface RpcResponseFrame {
  readonly jsonrpc: '2.0'
  readonly id: number | string | null
  readonly result?: unknown
  readonly error?: RpcErrorObject
}

/**
 * Serialize a JSON-RPC 2.0 request or notification as one bounded NDJSON line.
 * @param frame - JSON-RPC frame to encode.
 * @returns UTF-8 newline-terminated payload.
 */
export function encodeRpcLine(frame: RpcRequestFrame): string {
  const line = `${JSON.stringify(frame)}\n`
  if (Buffer.byteLength(line, 'utf8') > MAX_NDJSON_LINE_BYTES) {
    throw new PrivacyShieldError('PAYLOAD_TOO_LARGE', '요청 크기가 8 MiB NDJSON 한도를 초과했습니다.')
  }
  return line
}

/**
 * Parse one incoming NDJSON line from the sidecar stdout into a validated {@link RpcResponseFrame}.
 * @param line - trimmed single line of stdout.
 * @returns parsed {@link RpcResponseFrame}.
 */
export function decodeRpcLine(line: string): RpcResponseFrame {
  let parsed: unknown
  try {
    parsed = JSON.parse(line)
  } catch (error) {
    throw new PrivacyShieldError('ENGINE_PROTOCOL_ERROR', '사이드카 응답 JSON 파싱 실패', { cause: error })
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new PrivacyShieldError('ENGINE_PROTOCOL_ERROR', '사이드카 응답 형식이 올바르지 않습니다.')
  }
  const obj = parsed as Record<string, unknown>
  if (obj.jsonrpc !== '2.0') {
    throw new PrivacyShieldError('ENGINE_PROTOCOL_ERROR', '사이드카 응답 jsonrpc 버전이 2.0이 아닙니다.')
  }
  const id = obj.id
  if (id !== null && typeof id !== 'number' && typeof id !== 'string') {
    throw new PrivacyShieldError('ENGINE_PROTOCOL_ERROR', '사이드카 응답 id 형식이 올바르지 않습니다.')
  }
  if (obj.error !== undefined && obj.error !== null) {
    if (typeof obj.error !== 'object' || Array.isArray(obj.error)) {
      throw new PrivacyShieldError('ENGINE_PROTOCOL_ERROR', '사이드카 오류 객체 형식이 올바르지 않습니다.')
    }
    const errObj = obj.error as Record<string, unknown>
    if (typeof errObj.code !== 'number' || typeof errObj.message !== 'string') {
      throw new PrivacyShieldError('ENGINE_PROTOCOL_ERROR', '사이드카 오류 코드/메시지가 누락되었습니다.')
    }
    return {
      jsonrpc: '2.0',
      id,
      error: {
        code: errObj.code,
        message: errObj.message,
        ...(errObj.data === undefined ? {} : { data: errObj.data }),
      },
    }
  }
  return {
    jsonrpc: '2.0',
    id,
    result: obj.result,
  }
}
