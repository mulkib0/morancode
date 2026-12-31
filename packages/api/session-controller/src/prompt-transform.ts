/**
 * Asynchronous prompt content transforms: Host plugins may inspect, rewrite, or refuse
 * submitted prompt content (and queued text edits) before anything enters the Agent inbox
 * or consumes staged file-upload receipts.
 * @module @deepseek-ai/dsh-api-session-controller/prompt-transform
 */

import type { ContentBlock, MessageId, MessageSource } from '@deepseek-ai/dsh-llm'
import type { Session } from '@deepseek-ai/dsh-session'
import { RemoteError } from '@deepseek-ai/dsh-typert-protocol'
import type { SessionRequestId } from './types.ts'

/** One prompt or queued text edit presented to registered content transforms. */
export interface PromptTransformRequest {
  /** Session that would receive the prompt content. */
  readonly session: Session
  /** Message source the accepted message records. */
  readonly source: MessageSource
  /** Submission or queue-edit path invoking the transform. */
  readonly mode: 'queue' | 'steer' | 'edit'
  /** Caller request identifier when present (omitted for queue edits). */
  readonly requestId?: SessionRequestId
  /** Queued message identifier when editing an existing pending message. */
  readonly messageId?: MessageId
  /** Ordered content blocks after attachment admission (for prompts) or edit validation. */
  readonly content: readonly ContentBlock[]
  /** Optional caller cancellation signal. */
  readonly signal?: AbortSignal
}

/** Decision returned by a {@link PromptContentTransform}. */
export type PromptTransformDecision =
  | {
    /** Admit the prompt, optionally replacing its content blocks. */
    readonly kind: 'allow'
    /** Replacement content passed to subsequent transforms and then into the inbox. */
    readonly content?: readonly ContentBlock[]
  }
  | {
    /** Refuse the prompt without inserting into the inbox or binding file receipts. */
    readonly kind: 'refuse'
    /** Stable machine-routable refusal code owned by the refusing plugin. */
    readonly reason: string
    /** Guidance returned on `session/prompt-refused`. */
    readonly message: string
  }

/**
 * Inspect, rewrite, or refuse prompt content before it enters the Agent inbox.
 * Returning `undefined` leaves the content unchanged.
 * @param request - target session, source, mode, content blocks, and cancellation signal.
 * @returns an allow/refuse decision, or `undefined` to pass through unchanged.
 */
export type PromptContentTransform = (
  request: PromptTransformRequest,
) => PromptTransformDecision | undefined | Promise<PromptTransformDecision | undefined>

/** Ordered registry of asynchronous prompt content transforms. */
export class PromptTransforms {
  private readonly transforms = new Set<{ readonly transform: PromptContentTransform }>()

  /**
   * Register one prompt content transform.
   * @param transform - callback invoked in registration order.
   * @returns disposer removing exactly this registration.
   */
  add(transform: PromptContentTransform): () => void {
    const entry = { transform }
    this.transforms.add(entry)
    return () => { this.transforms.delete(entry) }
  }

  /**
   * Run every registered transform sequentially over `request.content`.
   * @param request - candidate prompt submission or queue edit.
   * @returns the final content blocks to admit.
   * @throws `RemoteError` `session/prompt-refused` when any transform refuses the content.
   */
  async apply(request: PromptTransformRequest): Promise<ContentBlock[]> {
    let content: ContentBlock[] = [...request.content]
    if (this.transforms.size === 0) return content
    for (const { transform } of [...this.transforms]) {
      request.signal?.throwIfAborted()
      const decision = await transform({ ...request, content })
      request.signal?.throwIfAborted()
      if (decision === undefined) continue
      if (decision.kind === 'refuse') {
        throw new RemoteError('session/prompt-refused', decision.message, {
          sessionId: request.session.id,
          reason: decision.reason,
        })
      }
      if (decision.content !== undefined) {
        content = [...decision.content]
      }
    }
    return content
  }
}
