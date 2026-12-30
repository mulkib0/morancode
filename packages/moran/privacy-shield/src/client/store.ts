/** Plugin-scoped observation of the local guard and its pending decisions. */
import { useEffect, useState } from 'react'
import { createSnapshotStore, type ObservableSnapshot } from '@deepseek-ai/dsh-client-store'
import type { PendingInteractionPublisher } from '@deepseek-ai/dsh-client-ui-session/client'
import type { PrivacyShieldSnapshot } from '../types.ts'
import { PendingPrivacyReview } from './pending-review.ts'
import type { PrivacyShieldClientApi, PrivacyShieldClientBridge } from './remote-face.ts'

/** Shared, read-only snapshot and action bridge injected into each slot. */
export interface ShieldStore extends PrivacyShieldClientBridge, ObservableSnapshot<PrivacyShieldSnapshot | undefined> {}

/**
 * Observe the current snapshot and catch changes between render and subscription.
 * @param store - Shared service, absent for a standalone settings panel.
 * @returns Latest available state.
 */
export function useShieldSnapshot(store?: ShieldStore): PrivacyShieldSnapshot | undefined {
  const [value, setValue] = useState(() => store?.getSnapshot())
  useEffect(() => {
    if (!store) return
    const read = (): void => { setValue(store.getSnapshot()) }
    const unsubscribe = store.subscribe(read)
    read()
    return unsubscribe
  }, [store])
  return value
}

/**
 * Create one stream owner for the plugin lifetime.
 * @param publish - Session domain publisher with review precedence.
 * @returns Observable slot bridge and a Remote binding with teardown.
 */
export function createPrivacyShieldClientStore(publish: PendingInteractionPublisher<PendingPrivacyReview>): ShieldStore & {
  connect: (api: PrivacyShieldClientApi) => () => void
} {
  const snapshots = createSnapshotStore<PrivacyShieldSnapshot | undefined>(undefined, { flush: 'sync' })
  let current: PrivacyShieldClientApi | undefined

  function connect(api: PrivacyShieldClientApi): () => void {
    current = api
    const controller = new AbortController()
    const { signal } = controller
    const pending = new Map<string, { remove: () => void; edit: () => Promise<void> }>()
    let retry: ReturnType<typeof setTimeout> | undefined
    let delay = 500

    function receive(next: PrivacyShieldSnapshot): void {
      const reviews = next.pendingReviews ?? []
      const ids = new Set(reviews.map(item => item.reviewId))
      for (const [id, item] of pending) {
        if (ids.has(id)) continue
        item.remove()
        pending.delete(id)
      }
      snapshots.set(next)
      for (const review of reviews) {
        const { reviewId } = review
        if (pending.has(reviewId)) continue
        let settlement: Promise<void> | undefined
        const edit = (): Promise<void> => {
          settlement ??= api.resolveReview({ reviewId, decision: { kind: 'edit' } })
            .then(() => {}, () => { /* The Host also cancels on final stream disconnect. */ })
          return settlement
        }
        const remove = publish(new PendingPrivacyReview(review), edit)
        pending.set(reviewId, { remove, edit })
      }
    }

    async function observe(): Promise<void> {
      try {
        const stream = api.followInteractive(signal)
        for await (const next of stream) {
          if (signal.aborted) return
          receive(next)
          delay = 500
        }
      } catch {
        // Both a broken transport and a clean stream end need a fresh subscription.
      }
      if (signal.aborted) return
      retry = setTimeout(() => { void observe() }, delay)
      delay = Math.min(delay * 2, 30_000)
    }

    void observe()
    return () => {
      clearTimeout(retry)
      for (const { edit, remove } of pending.values()) {
        void edit()
        remove()
      }
      pending.clear()
      controller.abort()
      if (current === api) {
        current = undefined
        snapshots.set(undefined)
      }
    }
  }

  return {
    connect,
    getApi: () => current,
    subscribe: (fn: () => void) => snapshots.subscribe(fn),
    getSnapshot: () => snapshots.getSnapshot(),
  }
}
