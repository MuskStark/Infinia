import type { ChatPort, Clock } from '@infinia/v2-protocol'

import type { ModelCatalog } from '../context/index.js'
import { withSessionStartContext } from '../hooks/index.js'
import { TurnMachine } from '../turn/machine.js'
import { withPlanModePromptLine } from '../tools/plan-mode/index.js'
import { TODO_STORE_KEY_PREFIX, todoUpdatedAtOf } from '../tools/system/index.js'

import { historyFromState } from './history.js'
import { resolveTurnModel } from './context-policy.js'
import { withEconomyPromptLine } from './economy-prompt.js'
import { resolveTools } from './session-wiring.js'
import type { OutboxEntry, SessionRuntime, SessionServiceOptions } from './session-wiring.js'

/**
 * The turn-machine construction of the session orchestrator (S-01/S-04,
 * card R1.6), extracted from `service-orchestrator.ts` so that file stays
 * under the 500-line gate (card C26) — and the home of the C26〔2026-12-04
 * 补〕production wiring of the R39 stale-todo cadence: every machine this
 * service builds carries a `todoLastChangedAt` resolver over the session's
 * stored todo value (`todo:<sessionId>` under the shared `StorePort`).
 */

/**
 * Runtimes whose session was removed (S-04 R21〔2026-12-13 补 · 代码审查〕):
 * their frame sink drops everything, so a turn winding down after `remove`
 * cannot recreate the deleted log. Weak — the set never keeps a runtime alive.
 */
const closedRuntimes = new WeakSet<SessionRuntime>()

/** Marks the runtime closed and drops its machine's pending items (R21). */
export function closeRuntime(runtime: SessionRuntime): void {
  closedRuntimes.add(runtime)
  runtime.machine.dispose()
}

/** Everything the builder needs from the live `SessionService` instance. */
export interface MachineBuilderDeps {
  options: SessionServiceOptions
  catalog: ModelCatalog
  /** The fallback chat port (used when no per-session factory is wired). */
  chat: ChatPort
  clock: Clock
  /** The orchestrator's append → publish pipeline (S-04 R2). */
  enqueue: (runtime: SessionRuntime, entry: OutboxEntry) => Promise<void>
  /** Turn-terminal observer; the service continues its recovered queue (R15). */
  onTerminal: (runtime: SessionRuntime) => void
}

/**
 * Builds the one turn machine of a session runtime. Options mirror the
 * service options verbatim; `todoLastChangedAt` is always wired (the store
 * is a required service option) — see {@link todoLastChangedAtOf}.
 */
export function buildTurnMachine(
  deps: MachineBuilderDeps,
  runtime: SessionRuntime,
  seeds: { firstTurnNumber: number; firstMessageNumber: number },
): TurnMachine {
  const options = deps.options
  const state = runtime.state
  // specs/projects R4 (card P2): the session's own root — hooks (turn-level
  // cwd and the SessionStart context) run against it, not the host binding.
  const workspaceRoot = runtime.workspaceRoot ?? options.workspaceRoot ?? ''
  const machine = new TurnMachine({
    sessionId: state.id,
    chat: options.chatForSession !== undefined ? options.chatForSession(state.id) : deps.chat,
    clock: deps.clock,
    runner: runtime.runner,
    onFrame: (frame) => {
      if (closedRuntimes.has(runtime)) return
      // S-04 R7〔2026-12-13 补 · 代码审查〕fail closed: once a frame could not
      // be appended the active turn is cancelled — approval and tool frames
      // of the rest of the turn could never reach the log, so no tool may
      // run on. The terminal frame still goes through the same pipeline.
      deps.enqueue(runtime, { kind: 'frame', frame }).catch((error: unknown) => {
        runtime.logger.error('session frame append failed; cancelling the active turn', {
          sessionId: state.id,
          turnId: frame.turnId,
          type: frame.type,
          message: error instanceof Error ? error.message : String(error),
        })
        if (runtime.machine.status !== 'idle') runtime.machine.cancel()
      })
    },
    resolveModel: () => resolveTurnModel(options, deps.catalog, runtime.state),
    // R36〔2026-12-04 补〕: the machine re-reads the session's reasoning
    // effort at every turn start, so a PATCH between turns applies then.
    reasoningEffort: () => runtime.state.reasoningEffort,
    // R40〔2026-12-04 补〕: per-request chat facts (model compat + default
    // effort) resolved with this session's own R11 model leg; absent option
    // → requests carry neither field.
    ...(options.resolveChatFacts === undefined
      ? {}
      : {
          chatFacts: () =>
            options.resolveChatFacts!(runtime.state.model ?? options.defaultModelId?.() ?? null),
        }),
    // R41〔2026-12-04 补〕: the folded mode is the prompt snapshot's variant.
    sessionMode: () => runtime.state.mode,
    sessionEconomy: () => runtime.state.economy,
    logger: runtime.logger,
    tools: resolveTools(options, state.id),
    // C28: the turn-level hook runtime + its spawn cwd (specs/hooks R12/R13).
    ...(options.hooks === undefined ? {} : { hooks: options.hooks }),
    workspaceRoot,
    ...(options.systemPrompt === undefined
      ? {}
      : {
          // C28 R14: the SessionStart hook runs once at this runtime's first
          // prompt render; its `updatedInput.context` is appended to the
          // system prompt the snapshot then freezes (record-only otherwise).
          // R41: the base render gains the plan-mode line while the session
          // is in plan (the mode is read at render time).
          systemPrompt: withSessionStartContext(options.hooks, {
            sessionId: state.id,
            cwd: workspaceRoot,
            turnCount: () => Object.keys(state.turnStartedAt).length,
            log: runtime.logger,
          }, () =>
            withEconomyPromptLine(
              () => withPlanModePromptLine(() => options.systemPrompt!(state.id) ?? null, () => runtime.state.mode),
              () => runtime.state.economy,
            ),
          ),
        }),
    // S-01 R34 (宿主接线收尾): the compaction recovery-context provider.
    ...(options.recoveryContext === undefined ? {} : { recoveryContext: options.recoveryContext }),
    // specs/context R27 (上下文设置接线): the compression model's port resolver.
    ...(options.compactionChat === undefined ? {} : { compactionChat: options.compactionChat }),
    // C26〔2026-12-04 补〕(R39 生产接线 (b)): the stale-todo cadence reads the
    // write timestamp the todo tool stamps into its stored value.
    todoLastChangedAt: () => todoLastChangedAtOf(options, state.id),
    ...(options.attachmentLoader !== undefined ? { attachmentLoader: options.attachmentLoader } : {}),
    ...(options.mentionMaxBytes !== undefined ? { mentionMaxBytes: options.mentionMaxBytes } : {}),
    initialHistory: historyFromState(state),
    initialUsage: { ...state.usage },
    firstTurnNumber: seeds.firstTurnNumber,
    firstMessageNumber: seeds.firstMessageNumber,
    ...(options.maxToolRounds !== undefined ? { maxToolRounds: options.maxToolRounds } : {}),
    ...(options.wallClockLimitMs !== undefined ? { wallClockLimitMs: options.wallClockLimitMs } : {}),
    onTurnTerminal: () => {
      // Machine-internal pending items dequeue on their own; the restored
      // queue continues once the machine is idle with an empty pending list.
      void machine.whenSettled().then(() => deps.onTerminal(runtime))
    },
  })
  return machine
}

/**
 * The R39 host resolver: epoch-ms of the session's last todo write, read
 * from the KV value the `todo` tool stores (`{ items, updatedAt }`; legacy
 * bare-array values → epoch 0, absent key → null = never remind). A store
 * failure degrades to null — a reminder must never fail the turn.
 */
export async function todoLastChangedAtOf(
  options: SessionServiceOptions,
  sessionId: string,
): Promise<string | number | null> {
  try {
    const stored = await options.store.get(`${TODO_STORE_KEY_PREFIX}${sessionId}`)
    return todoUpdatedAtOf(stored)
  } catch {
    return null
  }
}
