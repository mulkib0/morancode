/**
 * Bounded single-concurrency priority queue for {@link EngineSupervisor}.
 * Enforces priority order (`gate > tool > hwp > draft`), max depth 8 (fail-closed),
 * and automatic preemption of stale `draft` previews when a newer draft arrives.
 * @module @morancode/privacy-shield/engine/queue
 */

import { PrivacyShieldError } from '../errors.ts'
import type { PrivacyRequestPriority } from '../types.ts'

const PRIORITY_RANK: Readonly<Record<PrivacyRequestPriority, number>> = {
  gate: 0,
  tool: 1,
  hwp: 2,
  draft: 3,
}

interface QueueEntry<T> {
  readonly priority: PrivacyRequestPriority
  readonly rank: number
  readonly seq: number
  readonly run: (signal: AbortSignal) => Promise<T>
  readonly abort: AbortController
  readonly resolve: (value: T) => void
  readonly reject: (reason: unknown) => void
  readonly cleanupExternalAbort: () => void
}

/**
 * Serializes sidecar inference calls with strict priority and bounded fail-closed capacity.
 */
export class EnginePriorityQueue {
  private readonly maxDepth: number
  private readonly waiting: QueueEntry<unknown>[] = []
  private active: QueueEntry<unknown> | undefined
  private seq = 0

  /**
   * @param maxDepth - maximum queued + running requests before failing closed (default 8).
   */
  constructor(maxDepth = 8) {
    this.maxDepth = Math.max(1, maxDepth)
  }

  /**
   * Total number of in-flight plus queued requests.
   * @returns current queue depth.
   */
  depth(): number {
    return this.waiting.length + (this.active === undefined ? 0 : 1)
  }

  /**
   * Enqueue a cancellable sidecar task with priority ordering.
   * Submitting a new `draft` job cancels any older waiting or active `draft` job.
   * @param priority - request priority class.
   * @param run - work function receiving a combined cancellation signal.
   * @param signal - optional caller cancellation signal.
   * @returns task result promise.
   */
  enqueue<T>(
    priority: PrivacyRequestPriority,
    run: (signal: AbortSignal) => Promise<T>,
    signal?: AbortSignal,
  ): Promise<T> {
    if (signal?.aborted) {
      return Promise.reject(new PrivacyShieldError('ENGINE_CANCELLED', '요청이 취소되었습니다.'))
    }

    if (priority === 'draft') {
      this.cancelDraftJobs()
    }

    if (this.depth() >= this.maxDepth) {
      return Promise.reject(
        new PrivacyShieldError('ENGINE_OVERLOADED', `검사 대기열이 가득 찼습니다(최대 ${String(this.maxDepth)}건, fail-closed).`),
      )
    }

    const abort = new AbortController()
    return new Promise<T>((resolve, reject) => {
      const onExternalAbort = (): void => {
        abort.abort(new PrivacyShieldError('ENGINE_CANCELLED', '요청이 취소되었습니다.'))
        const idx = this.waiting.findIndex(item => item.abort === abort)
        if (idx !== -1) {
          const [removed] = this.waiting.splice(idx, 1)
          removed?.cleanupExternalAbort()
          reject(new PrivacyShieldError('ENGINE_CANCELLED', '요청이 취소되었습니다.'))
        }
      }
      signal?.addEventListener('abort', onExternalAbort, { once: true })
      const cleanupExternalAbort = (): void => {
        signal?.removeEventListener('abort', onExternalAbort)
      }

      const entry: QueueEntry<T> = {
        priority,
        rank: PRIORITY_RANK[priority],
        seq: ++this.seq,
        run,
        abort,
        resolve,
        reject,
        cleanupExternalAbort,
      }
      this.insertSorted(entry as QueueEntry<unknown>)
      this.pump()
    })
  }

  /**
   * Cancel every queued and active task (used on shutdown or fatal reset).
   * @param reason - error delivered to cancelled tasks.
   */
  cancelAll(reason: PrivacyShieldError): void {
    const queued = this.waiting.splice(0, this.waiting.length)
    for (const item of queued) {
      item.cleanupExternalAbort()
      item.abort.abort(reason)
      item.reject(reason)
    }
    if (this.active !== undefined) {
      this.active.abort.abort(reason)
    }
  }

  private cancelDraftJobs(): void {
    for (let i = this.waiting.length - 1; i >= 0; i -= 1) {
      const item = this.waiting[i]
      if (item?.priority === 'draft') {
        this.waiting.splice(i, 1)
        item.cleanupExternalAbort()
        item.abort.abort(new PrivacyShieldError('ENGINE_CANCELLED', '새 초안 미리보기 요청으로 이전 요청을 취소했습니다.'))
        item.reject(new PrivacyShieldError('ENGINE_CANCELLED', '새 초안 미리보기 요청으로 이전 요청을 취소했습니다.'))
      }
    }
    if (this.active?.priority === 'draft') {
      this.active.abort.abort(new PrivacyShieldError('ENGINE_CANCELLED', '새 초안 미리보기 요청으로 이전 요청을 취소했습니다.'))
    }
  }

  private insertSorted(entry: QueueEntry<unknown>): void {
    let idx = this.waiting.length
    while (idx > 0) {
      const prev = this.waiting[idx - 1]
      if (prev === undefined || prev.rank < entry.rank || (prev.rank === entry.rank && prev.seq < entry.seq)) {
        break
      }
      idx -= 1
    }
    this.waiting.splice(idx, 0, entry)
  }

  private pump(): void {
    if (this.active !== undefined) return
    const next = this.waiting.shift()
    if (next === undefined) return
    this.active = next
    void next.run(next.abort.signal).then(
      (value) => {
        next.cleanupExternalAbort()
        this.active = undefined
        next.resolve(value)
        this.pump()
      },
      (error: unknown) => {
        next.cleanupExternalAbort()
        this.active = undefined
        next.reject(error)
        this.pump()
      },
    )
  }
}
