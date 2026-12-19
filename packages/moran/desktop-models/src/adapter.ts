/**
 * MoRan 게이트웨이(`<publicUrl>/api/cli`) `LlmAdapter`.
 * 목록은 `GET /session`의 별칭, 호출은 `POST /chat/completions` SSE다. 토큰은 요청마다 `credentials.json`에서 읽어
 * `authorization` 헤더에만 싣는다.
 * @module @morancode/desktop-models/adapter
 */

import { APP_IDENTITY, attributionHeaders, CONTEXT_WINDOW_EXCEEDED_CODE, LlmAdapter, LlmError } from '@deepseek-ai/dsh-llm'
import type {
  AppIdentity, GenerateOptions, LlmModelInfo, LlmProviderInfo, LlmResolvedModelInfo, PreparedAdapterCall, StreamChunk,
} from '@deepseek-ai/dsh-llm'
import {
  aliasDescription, aliasFor, aliasInputModalities, aliasModelInfo, aliasName, FIXTURE_ALIASES, listedAliases,
  parseSessionAliases,
} from './aliases.ts'
import type { MoranAlias } from './aliases.ts'
import { readAccountCredentials } from './credentials.ts'
import type { MoranCredentials } from './credentials.ts'
import { gatewayError, MESSAGES, transportError } from './errors.ts'
import { sseData, toStreamChunks } from './stream.ts'
import { toWireRequest } from './wire.ts'
import type { WireMessage, WireRequest } from './wire.ts'

/** 이 어댑터가 맡는 프로바이더 라우트. */
export const MORAN_PROVIDER = 'moran'

/** 어댑터가 쓰는 바깥 사실. 테스트가 바꿔 끼운다. */
export interface MoranAdapterOptions {
  /** MoRan 홈(`credentials.json`이 있는 곳). */
  readonly moranHome: string
  /** 이 실행의 `DSH_HOME`. 계정별 홈 꼴이면 계정 대조를 한다. */
  readonly runtimeHome: string | undefined
  /** 서버 없이 fixture 네 개를 준다(개발 전용, {@link fixtureModeAllowed}가 정한다). */
  readonly fixture: boolean
  /** 성공한 목록을 다시 쓰는 시간(밀리초). */
  readonly catalogTtlMs: number
  /** 실패한 목록 조회를 다시 쓰는 시간(밀리초). */
  readonly failureTtlMs: number
  /** 목록에 보이는 모델이 바뀌었을 때(첫 성공 포함). */
  readonly onModelsChanged: (models: readonly LlmModelInfo[]) => void
  /** HTTP. 기본은 전역 `fetch`. */
  readonly fetch?: typeof fetch
  /** 지금 시각(밀리초). */
  readonly now?: () => number
}

/** 한 번 받은 `/session` 별칭. */
interface Snapshot {
  readonly aliases: readonly MoranAlias[]
  readonly at: number
}

/** 실패한 목록 조회. */
interface Failure {
  readonly error: LlmError
  readonly at: number
}

/** 런처가 `DSH_USER_AGENT`를 넘기지 않은 실행(웹으로 띄운 개발 실행, 테스트)의 사용자 에이전트. 앱 버전을 모르므로 런타임 버전을 쓴다. */
const FALLBACK_IDENTITY: AppIdentity = { product: 'MoRanCode-Desktop', version: APP_IDENTITY.version, url: 'https://www.moran.school' }

/**
 * MoRan 서버로 가는 요청의 머리. 사용자 에이전트는 데스크톱 앱이 `DSH_USER_AGENT`로 넘긴 값이다(`apps/desktop/src/moran/user-agent.ts`).
 * 계정 서비스의 `fetch`도 쓴다.
 * @param token - 이번 요청의 토큰.
 * @returns 귀속 헤더와 `authorization`.
 */
export function requestHeaders(token: string): Record<string, string> {
  return {
    ...attributionHeaders(process.env.DSH_USER_AGENT ? APP_IDENTITY : FALLBACK_IDENTITY),
    authorization: `Bearer ${token}`,
  }
}

/** 비-JSON 오류 응답에서 분류 보조용으로 보존하는 최대 문자 수. */
const MAX_RAW_ERROR_TEXT_CHARS = 1_024

async function readJson(response: Response): Promise<unknown> {
  try {
    return await response.json()
  } catch {
    // 본문이 JSON이 아니면 상태 코드만으로 분류한다.
    return undefined
  }
}

function parseErrorPayload(text: string): { readonly body: unknown; readonly rawText?: string } {
  try {
    return { body: JSON.parse(text) }
  } catch {
    const trimmed = text.trim()
    return trimmed === '' ? { body: undefined } : { body: undefined, rawText: trimmed.slice(0, MAX_RAW_ERROR_TEXT_CHARS) }
  }
}

function wireMessageChars(message: WireMessage): number {
  let total = message.content?.length ?? 0
  if (message.role === 'assistant') {
    total += message.reasoning_content?.length ?? 0
    for (const call of message.tool_calls ?? []) {
      total += call.function.name.length + call.function.arguments.length
    }
  }
  return total
}

/** 민감 본문 없이 컨텍스트 초과 원인 진단용 크기 요약만 기록한다. */
function logContextOverflowDiagnostics(
  body: WireRequest,
  payloadBytes: number,
  status: number | 'stream',
  requestId: string | undefined,
): void {
  let systemChars = 0
  let nonSystemMessageChars = 0
  let largestMessageRole: WireMessage['role'] | 'none' = 'none'
  let largestMessageChars = 0
  for (const message of body.messages) {
    const chars = wireMessageChars(message)
    if (message.role === 'system') systemChars += chars
    else nonSystemMessageChars += chars
    if (chars > largestMessageChars) {
      largestMessageChars = chars
      largestMessageRole = message.role
    }
  }
  const toolsCount = body.tools?.length ?? 0
  const toolsChars = toolsCount === 0 ? 0 : JSON.stringify(body.tools).length
  console.warn('[moran-models] context window exceeded', {
    model: body.model,
    status,
    ...requestId === undefined ? {} : { requestId },
    bodyBytes: payloadBytes,
    messageCount: body.messages.length,
    systemChars,
    nonSystemMessageChars,
    largestMessageRole,
    largestMessageChars,
    toolsCount,
    toolsChars,
    ...body.max_tokens === undefined ? {} : { maxTokens: body.max_tokens },
  })
}

/** MoRan 게이트웨이 어댑터. */
export class MoranAdapter extends LlmAdapter {
  private snapshot: Snapshot | undefined
  private failure: Failure | undefined
  private loading: Promise<Snapshot> | undefined
  private published: string | undefined
  private readonly fetchImpl: typeof fetch
  private readonly now: () => number

  /** @param options - 바깥 사실. */
  constructor(private readonly options: MoranAdapterOptions) {
    super()
    this.fetchImpl = options.fetch ?? ((input, init) => globalThis.fetch(input, init))
    this.now = options.now ?? Date.now
  }

  override providerInfo(provider: string): LlmProviderInfo {
    return { id: provider, name: 'MoRan' }
  }

  override async listModels(provider: string): Promise<readonly LlmModelInfo[]> {
    const snapshot = await this.aliases()
    return listedAliases(snapshot.aliases).map(alias => aliasModelInfo(provider, alias))
  }

  override async resolveModel(provider: string, model: string, signal?: AbortSignal): Promise<LlmResolvedModelInfo> {
    return this.resolveWith((await this.aliases(signal)).aliases, provider, model)
  }

  override async prepareCall(provider: string, model: string, signal?: AbortSignal): Promise<PreparedAdapterCall> {
    const snapshot = await this.aliases(signal)
    return {
      model: this.resolveWith(snapshot.aliases, provider, model),
      stream: options => this.streamWith(snapshot.aliases, options),
    }
  }

  stream(options: GenerateOptions): AsyncIterable<StreamChunk> {
    return this.streamLater(options)
  }

  private async *streamLater(options: GenerateOptions): AsyncGenerator<StreamChunk> {
    yield* this.streamWith((await this.aliases(options.signal)).aliases, options)
  }

  /**
   * 별칭 목록. 성공은 `catalogTtlMs`, 실패는 `failureTtlMs` 동안 다시 쓴다. 동시에 들어온 조회는 한 요청을 나눠 쓴다.
   * @param signal - 이 조회의 취소. 나눠 쓰는 요청 자체는 끊지 않는다.
   * @returns 스냅숏.
   * @throws {LlmError} 자격 증명 없음·계정 바뀜·네트워크·HTTP 실패.
   */
  private async aliases(signal?: AbortSignal): Promise<Snapshot> {
    signal?.throwIfAborted()
    const now = this.now()
    if (this.snapshot !== undefined && now - this.snapshot.at < this.options.catalogTtlMs) return this.snapshot
    if (this.failure !== undefined && now - this.failure.at < this.options.failureTtlMs) throw this.failure.error
    this.loading ??= this.load().finally(() => { this.loading = undefined })
    return await this.loading
  }

  private async load(): Promise<Snapshot> {
    try {
      const aliases = this.options.fixture ? FIXTURE_ALIASES : await this.fetchSession()
      const snapshot = { aliases, at: this.now() }
      this.snapshot = snapshot
      this.failure = undefined
      this.publish(listedAliases(aliases).map(alias => aliasModelInfo(MORAN_PROVIDER, alias)))
      return snapshot
    } catch (error) {
      const failure = error instanceof LlmError ? error : new LlmError(MESSAGES.sessionFailed(0), 'UNKNOWN')
      this.failure = { error: failure, at: this.now() }
      // 실패한 뒤에는 앞의 목록을 버린다. 401·계정 바뀜 뒤에 옛 모델을 계속 보이지 않게.
      this.snapshot = undefined
      this.publish([])
      throw failure
    }
  }

  /** 보이는 모델 목록이 바뀌었을 때만 알린다. */
  private publish(models: readonly LlmModelInfo[]): void {
    const signature = JSON.stringify(models)
    if (signature === this.published) return
    const first = this.published === undefined
    this.published = signature
    if (first && models.length === 0) return
    this.options.onModelsChanged(models)
  }

  /**
   * 이번 요청의 자격 증명. 파일을 매번 다시 읽고, 계정별 홈이면 계정 키를 대조한다.
   * @returns 자격 증명.
   * @throws {LlmError} `ACCOUNT_SIGN_IN_REQUIRED`가 아니라 `ACCOUNT_TOKEN_INVALID`로 낸다(UI가 DeepSeek 고정 문구로 바꾸지 않는 코드).
   */
  private async credentials(): Promise<MoranCredentials> {
    const read = await readAccountCredentials(this.options.moranHome, this.options.runtimeHome)
    switch (read.kind) {
      case 'ok': return read.credentials
      case 'signed-out': throw new LlmError(MESSAGES.signedOut, 'ACCOUNT_TOKEN_INVALID')
      case 'account-changed': throw new LlmError(MESSAGES.accountChanged, 'ACCOUNT_TOKEN_INVALID')
    }
  }

  private async fetchSession(): Promise<readonly MoranAlias[]> {
    const { token, origin } = await this.credentials()
    let response: Response
    try {
      response = await this.fetchImpl(`${origin}/api/cli/session`, { method: 'GET', headers: requestHeaders(token) })
    } catch {
      // 원인(undici 오류)은 버린다: 안내 글은 원점만 담는다.
      throw transportError(origin, undefined)
    }
    const body = await readJson(response)
    if (!response.ok) throw gatewayError('session', response.status, body, token, response.headers)
    const aliases = typeof body === 'object' && body !== null ? parseSessionAliases(body as Record<string, unknown>) : undefined
    if (aliases === undefined || listedAliases(aliases).length === 0) throw new LlmError(MESSAGES.emptySession, 'INVALID_RESPONSE')
    return aliases
  }

  private resolveWith(aliases: readonly MoranAlias[], provider: string, model: string): LlmResolvedModelInfo {
    const alias = aliasFor(aliases, model)
    if (alias === undefined) return { provider, id: model, name: aliasName(model), inputModalities: aliasInputModalities() }
    return {
      provider,
      id: model,
      name: aliasName(alias.alias),
      description: aliasDescription(alias),
      inputModalities: aliasInputModalities(),
      ...alias.contextWindow === undefined ? {} : { context: { contextWindow: alias.contextWindow } },
    }
  }

  private async *streamWith(aliases: readonly MoranAlias[], options: GenerateOptions): AsyncGenerator<StreamChunk> {
    if (this.options.fixture) throw new LlmError(MESSAGES.fixtureCall, 'MODEL_UNSUPPORTED')
    const { token, origin } = await this.credentials()
    const body = toWireRequest(options, aliasFor(aliases, options.model)?.alias ?? options.model)
    const payload = JSON.stringify(body)
    const payloadBytes = Buffer.byteLength(payload, 'utf8')
    let response: Response
    try {
      response = await this.fetchImpl(`${origin}/api/cli/chat/completions`, {
        method: 'POST',
        headers: { ...requestHeaders(token), 'content-type': 'application/json', accept: 'text/event-stream' },
        body: payload,
        ...options.signal === undefined ? {} : { signal: options.signal },
      })
    } catch {
      // 원인 객체에는 요청 정보가 남을 수 있어 붙이지 않는다.
      throw transportError(origin, options.signal)
    }
    if (!response.ok) {
      const { body: errorBody, rawText } = parseErrorPayload(await response.text().catch(() => ''))
      const error = gatewayError('chat', response.status, errorBody, token, response.headers, rawText)
      if (error.code === 'ACCOUNT_TOKEN_INVALID') this.invalidate()
      if (error.code === CONTEXT_WINDOW_EXCEEDED_CODE) {
        logContextOverflowDiagnostics(body, payloadBytes, response.status, error.failure.requestId)
      }
      throw error
    }
    if (response.body === null) throw new LlmError(MESSAGES.streamClosed, 'STREAM_CLOSED')
    try {
      yield* toStreamChunks(sseData(response.body), token)
    } catch (error) {
      if (options.signal?.aborted === true) throw new LlmError(MESSAGES.aborted, 'ABORTED')
      if (error instanceof LlmError) {
        if (error.code === CONTEXT_WINDOW_EXCEEDED_CODE) {
          logContextOverflowDiagnostics(body, payloadBytes, 'stream', error.failure.requestId)
        }
        throw error
      }
      throw new LlmError(MESSAGES.streamFailed, 'TRANSPORT')
    }
  }

  /** 다음 목록 조회가 서버에 다시 묻게 한다(401 뒤). */
  private invalidate(): void {
    this.snapshot = undefined
    this.failure = undefined
  }
}
