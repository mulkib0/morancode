/** Agent-owned model selection, its durable projection, and scoped switch notices.
 * @module @deepseek-ai/dsh-agent/model-selection
 */
import type { Context } from '@deepseek-ai/cordis'
import type { Model, AgentOptions, PreStepDecision } from './runtime-types.ts'
import type { ModelRoute, ModelSelection } from './types.ts'
import { boundContextSummary, createUserMessage, HarnessError, type ContextFormed } from '@deepseek-ai/dsh-llm'
import { ReasoningEffortId } from '@deepseek-ai/dsh-llm/brand'
import type { Session, EpochHeader } from '@deepseek-ai/dsh-session'
import type { ProjectionDefinition } from '@deepseek-ai/dsh-session-projection'
import { z } from 'zod'

/**
 * Durable model-selection state for one Session. An effort the adapter
 * defaulted on a recorded request is omitted, so later requests resolve the
 * default again instead of pinning it as a choice.
 */
export interface ModelSelectionProjectionState {
  /** Selection used by the latest recorded model request. */
  readonly lastUsed: ModelSelection | null
  /** Later recorded selection not yet used by a matching model request. */
  readonly pending: ModelSelection | null
  /** Route fixed by the last `model/lock` event, or null when unlocked. */
  readonly locked: ModelRoute | null
}

/**
 * A model selection for a route other than the Session's locked one. Nothing
 * was recorded. Code `MODEL_LOCKED`.
 */
export class ModelLockedError extends HarnessError {
  override readonly code = 'MODEL_LOCKED'
  /** The rejected route. */
  readonly requested: ModelRoute
  /** The Session's locked route. */
  readonly locked: ModelRoute

  /**
   * @param requested - the rejected route.
   * @param locked - the Session's locked route.
   */
  constructor(requested: ModelRoute, locked: ModelRoute) {
    super(`model "${requested.provider}/${requested.model}" cannot be selected: this session is locked to "${locked.provider}/${locked.model}"`, 'MODEL_LOCKED')
    this.name = 'ModelLockedError'
    this.requested = { provider: requested.provider, model: requested.model }
    this.locked = { provider: locked.provider, model: locked.model }
  }
}

/**
 * Build a detached selection, omitting an absent effort.
 * @param provider - provider route.
 * @param model - provider-owned model id.
 * @param reasoningEffort - explicit effort; omission follows adapter defaults.
 * @returns a detached selection.
 */
function toSelection(provider: string, model: string, reasoningEffort: ReasoningEffortId | undefined): ModelSelection {
  return { provider, model, ...reasoningEffort === undefined ? {} : { reasoningEffort } }
}

/**
 * Compare provider and model without comparing reasoning effort.
 * @param left - first selection.
 * @param right - second selection.
 * @returns whether both selections name the same route.
 */
function sameRoute(left: ModelRoute, right: ModelRoute): boolean {
  return left.provider === right.provider && left.model === right.model
}

/**
 * Compare complete selections, treating absent effort as its own value.
 * @param left - first selection, or no recorded selection.
 * @param right - second selection, or no recorded selection.
 * @returns whether both selections agree.
 */
function sameModelSelection(left: ModelSelection | null, right: ModelSelection | null): boolean {
  return left === right || (left !== null && right !== null
    && sameRoute(left, right) && left.reasoningEffort === right.reasoningEffort)
}

/** Selection a recorded request used, omitting an effort the adapter defaulted. */
function selectionOfHeader({ config, adapterDefaults }: EpochHeader): ModelSelection {
  return toSelection(config.provider, config.model, adapterDefaults?.reasoningEffort === true ? undefined : config.reasoningEffort)
}

const selectionSchema = z.object({
  provider: z.string().min(1),
  model: z.string().min(1),
  reasoningEffort: z.string().min(1).transform(ReasoningEffortId).exactOptional(),
}).nullable()

const routeSchema = z.object({ provider: z.string().min(1), model: z.string().min(1) })

/**
 * The selection the next step uses: the recorded choice, or under a lock the
 * locked route (keeping the recorded effort when the routes agree).
 * @param state - the folded selection state.
 * @returns the effective recorded selection, or null when nothing is recorded or locked.
 */
function effectiveSelection(state: ModelSelectionProjectionState): ModelSelection | null {
  const recorded = state.pending ?? state.lastUsed
  const { locked } = state
  if (locked === null || (recorded !== null && sameRoute(recorded, locked))) return recorded
  return toSelection(locked.provider, locked.model, undefined)
}

/**
 * Session selection fold: recorded selections become
 * the pending choice, and each request header retires a matching one.
 */
export const modelSelectionProjectionDefinition: Required<ProjectionDefinition<'modelSelection', ModelSelectionProjectionState>> = {
  key: 'modelSelection',
  stateVersion: 4,
  stateSchema: z.object({ lastUsed: selectionSchema, pending: selectionSchema, locked: routeSchema.nullable() }),
  init: () => ({ lastUsed: null, pending: null, locked: null }),
  apply: (state, event) => {
    if (event.type === 'model/lock') {
      const { route } = event.data
      if (route === null ? state.locked === null : state.locked !== null && sameRoute(state.locked, route)) return state
      return { ...state, locked: route === null ? null : { provider: route.provider, model: route.model } }
    }
    if (event.type === 'model/selection') {
      return sameModelSelection(state.pending, event.data) ? state : { ...state, pending: event.data }
    }
    if (event.type === 'turn/end') {
      if (
        event.data.reason.kind === 'error'
        && event.data.reason.error.code === 'MODEL_SWITCH_COMPACTION_FAILED'
        && state.lastUsed !== null
        && state.pending !== null
      ) {
        return { ...state, pending: null }
      }
      return state
    }
    if (event.type !== 'request/header') return state
    const lastUsed = selectionOfHeader(event.data.header)
    const pending = sameModelSelection(state.pending, lastUsed) ? null : state.pending
    return sameModelSelection(state.lastUsed, lastUsed) && pending === state.pending ? state : { ...state, lastUsed, pending }
  },
  wire: {
    viewSchema: z.object({ lastUsed: selectionSchema, next: selectionSchema, locked: routeSchema.exactOptional() }),
    view: state => ({
      lastUsed: state.lastUsed,
      next: effectiveSelection(state),
      ...state.locked === null ? {} : { locked: state.locked },
    }),
  },
}

/**
 * Read and record one Agent's model choices without resolving adapter defaults.
 * @param readState - driver-owned reader for this Session's selection projection.
 * @param session - Session receiving durable model selections.
 * @param options - live route fallback until a selection or request is recorded.
 */
export class AgentModel implements Model {
  constructor(
    private readonly readState: () => ModelSelectionProjectionState,
    private readonly session: Session,
    private readonly options: AgentOptions,
  ) {}

  current(): Readonly<ModelSelection> | undefined {
    const recorded = this.recordedSelection()
    if (recorded !== null) return { ...recorded }
    const { provider, model, reasoningEffort } = this.options
    return provider && model ? toSelection(provider, model, reasoningEffort) : undefined
  }

  select(selection: Readonly<ModelSelection>): void {
    const { locked } = this.readState()
    if (locked !== null && !sameRoute(locked, selection)) throw new ModelLockedError(selection, locked)
    if (sameModelSelection(this.recordedSelection(), selection)) return
    this.session.append('model/selection', toSelection(selection.provider, selection.model, selection.reasoningEffort))
  }

  locked(): Readonly<ModelRoute> | undefined {
    const { locked } = this.readState()
    return locked === null ? undefined : { provider: locked.provider, model: locked.model }
  }

  lock(route: Readonly<ModelRoute> | null): void {
    const { locked } = this.readState()
    if (route === null ? locked === null : locked !== null && sameRoute(locked, route)) return
    this.session.append('model/lock', { route: route === null ? null : { provider: route.provider, model: route.model } })
  }

  private recordedSelection(): ModelSelection | null {
    return effectiveSelection(this.readState())
  }
}

declare module '@deepseek-ai/dsh-llm' {
  interface MessageSourceMap {
    'model-selection': { kind: 'model-selection' } & ContextFormed
  }
}

function routeLabel(route: ModelSelection, other: ModelSelection): string {
  return route.provider === other.provider ? route.model : `${route.provider}/${route.model}`
}

function modelSwitchNotice(previous: ModelSelection, selected: ModelSelection) {
  const from = routeLabel(previous, selected)
  const to = routeLabel(selected, previous)
  return createUserMessage({
    content: [{
      type: 'text',
      text: `[model changed: assistant turns above this point were generated by ${from}; the session continues with ${to}]`,
    }],
    source: {
      kind: 'model-selection',
      form: 'notice',
      summary: boundContextSummary(`${from} → ${to}`),
    },
  })
}

/**
 * Add a model-switch notice when the step's fixed route differs from the
 * last request header. The notice follows the step's input and precedes any
 * context snapshot, so it stays adjacent to the history it describes. Effort-only
 * changes and empty no-request decisions add no notice; a failure before header
 * persistence repeats it on the next step.
 * Install in the selected Agent's unpublished setup scope.
 * @param agentCtx - The selected Agent's scoped context.
 * @returns Disposer for the scoped pre-step listener.
 */
export function installModelSelection(agentCtx: Context): () => void {
  return agentCtx.on(
    'agent/pre-step',
    async ({ agent, messages, signal, step, modelSelection }, next): Promise<PreStepDecision> => {
      const decision = await next()
      if (decision.kind === 'reject' || signal.aborted) return decision
      // The loop skips an empty first step and an emptied offered continuation.
      if (decision.messages.length === 0 && (step === 1 || messages.length > 0)) return decision
      const previous = agent.session.requestHeader()?.config
      if (
        previous === undefined
        || (modelSelection.provider === previous.provider && modelSelection.model === previous.model)
      ) return decision
      const admitted = decision.messages
      // Context snapshots (runtime, time, tmux) trail the input; the notice goes before the first one.
      const snapshot = admitted.findIndex(message => 'form' in message.source && message.source.form === 'snapshot')
      const at = snapshot === -1 ? admitted.length : snapshot
      return { ...decision, messages: [...admitted.slice(0, at), modelSwitchNotice(previous, modelSelection), ...admitted.slice(at)] }
    },
    { prepend: true },
  )
}
