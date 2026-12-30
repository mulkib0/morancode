/**
 * Per-tab reactive state store shared between the HWP preview body, direct-edit view,
 * and header toolbar action slot. Created inside `apply(ctx)` (never at module scope).
 * @module @morancode/hwp/client/preview/store
 */

import { defineStore, type EngineStoreHandle } from '@deepseek-ai/dsh-client-store'
import type { HwpDocumentInspectResult } from '../../types.ts'

/** Per-tab state shared across HWP preview body and toolbar actions. */
export interface HwpTabState {
  readonly revision?: number
  readonly pageIndex: number
  readonly zoom: number
  readonly inspect?: HwpDocumentInspectResult
  readonly refreshedAt?: number | undefined
  readonly password?: string | undefined
  readonly errorCode?: string | undefined
  readonly errorMessage?: string | undefined
}

/** Root store state keyed by right-sidebar tab id. */
export interface HwpPreviewStoreState {
  readonly byTab: Readonly<Record<string, HwpTabState>>
}

const DEFAULT_TAB_STATE: HwpTabState = {
  pageIndex: 0,
  zoom: 100,
}

/** Mutable draft state for `createHwpPreviewStore` actions. */
export type HwpPreviewStoreActions = {
  readonly setPage: (draft: HwpPreviewStoreState & { byTab: Record<string, HwpTabState> }, tabId: string, pageIndex: number) => void
  readonly setZoom: (draft: HwpPreviewStoreState & { byTab: Record<string, HwpTabState> }, tabId: string, zoom: number) => void
  readonly setInspect: (
    draft: HwpPreviewStoreState & { byTab: Record<string, HwpTabState> },
    tabId: string,
    revision: number,
    inspect: HwpDocumentInspectResult,
    refreshed: boolean,
  ) => void
  readonly setError: (
    draft: HwpPreviewStoreState & { byTab: Record<string, HwpTabState> },
    tabId: string,
    revision: number,
    errorCode: string,
    errorMessage: string,
  ) => void
  readonly setPassword: (
    draft: HwpPreviewStoreState & { byTab: Record<string, HwpTabState> },
    tabId: string,
    password: string | undefined,
  ) => void
}

/**
 * Instantiate the HWP preview store scoped to one plugin activation lifetime.
 * @returns typed {@link EngineStoreHandle} instance.
 */
export function createHwpPreviewStore(): EngineStoreHandle<HwpPreviewStoreState, HwpPreviewStoreActions> {
  return defineStore({
    init: (): HwpPreviewStoreState => ({ byTab: {} }),
    actions: {
      setPage: (draft: HwpPreviewStoreState & { byTab: Record<string, HwpTabState> }, tabId: string, pageIndex: number): void => {
        const prev = draft.byTab[tabId] ?? { ...DEFAULT_TAB_STATE }
        draft.byTab[tabId] = { ...prev, pageIndex: Math.max(0, pageIndex) }
      },
      setZoom: (draft: HwpPreviewStoreState & { byTab: Record<string, HwpTabState> }, tabId: string, zoom: number): void => {
        const prev = draft.byTab[tabId] ?? { ...DEFAULT_TAB_STATE }
        draft.byTab[tabId] = { ...prev, zoom: Math.min(400, Math.max(25, zoom)) }
      },
      setInspect: (
        draft: HwpPreviewStoreState & { byTab: Record<string, HwpTabState> },
        tabId: string,
        revision: number,
        inspect: HwpDocumentInspectResult,
        refreshed: boolean,
      ): void => {
        const prev = draft.byTab[tabId] ?? { ...DEFAULT_TAB_STATE }
        const maxPage = Math.max(0, inspect.pageCount - 1)
        draft.byTab[tabId] = {
          ...prev,
          revision,
          pageIndex: Math.min(prev.pageIndex, maxPage),
          inspect,
          errorCode: undefined,
          errorMessage: undefined,
          ...(refreshed ? { refreshedAt: Date.now() } : {}),
        }
      },
      setError: (
        draft: HwpPreviewStoreState & { byTab: Record<string, HwpTabState> },
        tabId: string,
        revision: number,
        errorCode: string,
        errorMessage: string,
      ): void => {
        const prev = draft.byTab[tabId] ?? { ...DEFAULT_TAB_STATE }
        draft.byTab[tabId] = {
          ...prev,
          revision,
          errorCode,
          errorMessage,
        }
      },
      setPassword: (
        draft: HwpPreviewStoreState & { byTab: Record<string, HwpTabState> },
        tabId: string,
        password: string | undefined,
      ): void => {
        const prev = draft.byTab[tabId] ?? { ...DEFAULT_TAB_STATE }
        draft.byTab[tabId] = { ...prev, password }
      },
    },
  })
}

/** Concrete type of the HWP preview store returned by {@link createHwpPreviewStore}. */
export type HwpPreviewStore = ReturnType<typeof createHwpPreviewStore>
