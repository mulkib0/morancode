import type { Context } from '@deepseek-ai/cordis'
import { PrivacyShieldError } from '../errors.ts'
import type { HwpApplyCopyMaskResult, HwpProtectionCoverageSummary, HwpReviewLocation } from '../types.ts'

/** Structural Host contract for editable locations in the optional document plugin. */
export type HwpUnit = { readonly id: string; readonly text: string } & (
  | (Extract<HwpReviewLocation, { kind: 'field' }> & { readonly selector: string })
  | (Extract<HwpReviewLocation, { kind: 'cell' }> & { readonly multiLine: boolean })
  | (Extract<HwpReviewLocation, { kind: 'paragraph' }> & { readonly editableText: string })
)

/** Raw snapshot restricted to the Host process. */
export interface HwpSource {
  readonly sourcePath: string
  readonly sourceSha256: string
  readonly pageCount: number
  readonly readOnly: boolean
  readonly units: readonly HwpUnit[]
  readonly coverage: HwpProtectionCoverageSummary
}

/** The only document operations required by the privacy service. */
export interface HwpKitHostBridge {
  extractProtectionSourceForHost(sessionId: string, path: string, options: {
    readonly signal: AbortSignal
    readonly password?: string
  }): Promise<HwpSource>
  createProtectedCopyForHost(request: {
    readonly sessionId: string
    readonly sourcePath: string
    readonly expectedSourceSha256: string
    readonly outputPath: string
    readonly password?: string
    readonly steps: readonly Readonly<Record<string, unknown>>[]
    readonly buildNextSteps?: (
      intermediate: HwpSource,
    ) => Promise<readonly Readonly<Record<string, unknown>>[]> | readonly Readonly<Record<string, unknown>>[]
  }, verify: (source: HwpSource) => Promise<void>, signal: AbortSignal): Promise<Omit<HwpApplyCopyMaskResult, 'maskedCount'>>
}

function isBridge(value: unknown): value is HwpKitHostBridge {
  return typeof value === 'object' && value !== null
    && 'extractProtectionSourceForHost' in value && typeof value.extractProtectionSourceForHost === 'function'
    && 'createProtectedCopyForHost' in value && typeof value.createProtectedCopyForHost === 'function'
}

/**
 * Resolve the optional Host integration without importing the document package.
 * @param ctx - live service registry.
 * @returns document services, or a safe failure when unavailable.
 */
export function resolveHwpKitBridge(ctx: Context): HwpKitHostBridge {
  const kit: unknown = ctx.get('hwpKit')
  if (!isBridge(kit)) throw new PrivacyShieldError('PRIVACY_BLOCKED', '한글 문서 보호 서비스를 사용할 수 없습니다.')
  return kit
}
