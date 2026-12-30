/**
 * Internal host hook facade decoupling `src/guard/*` modules from {@link PrivacyShieldService}.
 * @module @morancode/privacy-shield/guard/runtime-face
 */

import type { Context } from '@deepseek-ai/cordis'
import type {
  PrivacyInspectParams,
  PrivacyInspectResponse,
  PrivacyRequestPriority,
  PrivacySettings,
} from '../types.ts'
import type { InspectionLedger, ReviewLedger } from './ledger.ts'

/** Internal capabilities exposed by `PrivacyShieldService` to its Host protection hooks. */
export interface PrivacyGuardRuntime {
  readonly ctx: Context
  readonly ledger: InspectionLedger
  readonly reviews: ReviewLedger
  readonly interactiveReview: boolean
  readonly interactiveReviewForced?: boolean
  readonly requireNer: boolean
  getSettings(): PrivacySettings
  getPolicyDigest(): string
  getEngineGeneration(): number
  inspectText(
    params: PrivacyInspectParams,
    options?: { readonly priority?: PrivacyRequestPriority; readonly signal?: AbortSignal },
  ): Promise<PrivacyInspectResponse>
}
