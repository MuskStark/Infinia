import type { ChatTool, Event, Logger, StorePort } from '@infinia/v2-protocol'

import {
  SUBAGENT_EMPTY_TEXT,
  SUBAGENT_ERROR_CODES,
  SessionService,
  subagentSessionTitle,
  subagentToolViolations,
} from '@infinia/v2-agent'
import type {
  ToolRegistry,
  TurnOutcome,
} from '@infinia/v2-agent'
import type { StartedTurn, SubagentRunInput, SubagentRunResult, SubagentRunner, SubagentToolInfo } from '@infinia/v2-agent'

/**
 * Host subagent runner (specs/subagents/SPEC.md R11–R14, card C15): the
 * `SubagentRunner` port implemented over the EXISTING `SessionService`. A
 * `task` call creates an ordinary child session — title prefixed `[task] `,
 * the parent's model and sandbox, approval policy `never` so a child tool
 * call that needs approval is denied instead of prompting — starts one turn
 * with the prompt and resolves when that turn reaches a terminal state.
 * No new event types, no core changes: the child emits the ordinary
 * session/turn events into its own log and the shared bus.
 */

/** The event channel the runner counts child rounds on (the shared bus). */
export type EventSubscribe = (handler: (event: Event) => void) => () => void

export interface SessionSubagentRunnerDeps {
  /** The orchestrator the child sessions live in. */
  sessions: SessionService
  /** The same store the log service wraps; used to read the child's frames. */
  store: StorePort
  /** The shared registry; backs `catalog()` (R7). */
  registry: ToolRegistry
  /** Live event subscription; the composition root passes `bus.subscribe`. */
  subscribe: EventSubscribe
  /** Shared logger; absent → silent. */
  logger?: Logger
}

/** Sentinel for the abort-vs-done race (never shown to anyone). */
class WaitAborted extends Error {
  constructor() {
    super('subagent wait aborted')
    this.name = 'WaitAborted'
  }
}

/** English developer message of an unknown thrown error. */
function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/**
 * The runner. `toolsForSession` is the per-session tool-filter half (R12):
 * the composition root wraps `SessionServiceOptions.tools` with it, so the
 * child's machine is only ever offered the requested names while every other
 * session sees the full snapshot. Filters live for the process lifetime —
 * the child stays a task child even if the user continues it from the
 * sidebar (its `[task] ` title is the persistent marker).
 */
export class SessionSubagentRunner implements SubagentRunner {
  private readonly filters = new Map<string, readonly string[]>()
  /** R15〔2026-12-04 补 · card C34〕: child ids that must stay in plan mode. */
  private readonly planLocked = new Set<string>()

  constructor(private readonly deps: SessionSubagentRunnerDeps) {}

  /**
   * R15〔2026-12-04 补 · card C34〕: whether this session is a task child that
   * inherited its parent's `plan` mode — the composition root's mode port
   * reads this to hand such sessions a `locked` port, and `exit-plan-mode`
   * then refuses with `PLAN_MODE_LOCKED`. Same process lifetime as the tool
   * filters (R12).
   */
  isPlanLocked(sessionId: string): boolean {
    return this.planLocked.has(sessionId)
  }

  /** R7: registry facts for the tool's defaults, validation and capability. */
  catalog(): readonly SubagentToolInfo[] {
    return this.deps.registry.snapshot().map((entry) => ({
      name: entry.name,
      effect: entry.capability.effect,
    }))
  }

  /**
   * R12: the filtered model-facing list for one session; non-child sessions
   * get the list through untouched.
   */
  toolsForSession(sessionId: string, all: readonly ChatTool[]): readonly ChatTool[] {
    const allowed = this.filters.get(sessionId)
    if (allowed === undefined) return all
    const names = new Set(allowed)
    return all.filter((tool) => names.has(tool.name))
  }

  /** R3/R5: validate, then run the child (unexpected throws → SUBAGENT_FAILED). */
  async run(input: SubagentRunInput, signal: AbortSignal): Promise<SubagentRunResult> {
    const violations = subagentToolViolations(input.tools, this.catalog())
    if (violations.length > 0) {
      return {
        ok: false,
        code: SUBAGENT_ERROR_CODES.invalidTools,
        message: `unknown or not allowed for a child agent: ${violations.join(', ')}`,
      }
    }
    try {
      return await this.runChild(input, signal)
    } catch (error) {
      return { ok: false, code: SUBAGENT_ERROR_CODES.failed, message: errorMessage(error) }
    }
  }

  // --- one delegation -----------------------------------------------------------

  private async runChild(input: SubagentRunInput, signal: AbortSignal): Promise<SubagentRunResult> {
    // 〔2026-12-13 · S-10 R22〕a run-caused delegation (the engine passes the
    // run id as the parent) has no session parent to inherit from — the child
    // follows the service defaults, and its log is marked `origin:"run"`
    // before its turn starts so the usage fold attributes its spend to the
    // run's `run.usage` frames instead of counting it twice.
    const isRunParent = input.parentSessionId.startsWith('r_')
    // R11: inherit the parent's model and sandbox when its record carries
    // them; null stays null so the service defaults decide for the child
    // exactly as they would for the parent. specs/projects R4 (card P2): the
    // child also inherits the parent's project, so its turn runs against the
    // parent's project directory (a legacy parent stays host-bound, R8).
    const parent = isRunParent ? null : this.deps.sessions.get(input.parentSessionId)
    const child = await this.deps.sessions.createSession(parent?.projectId ?? undefined)
    this.filters.set(child.id, [...input.tools])
    if (isRunParent) {
      await this.deps.store.append(child.id, {
        ts: child.createdAt ?? new Date().toISOString(),
        sessionId: child.id,
        turnId: null,
        type: 'session.updated',
        payload: { sessionId: child.id, patch: { origin: 'run' } },
      })
    }
    // R15〔2026-12-04 补 · card C34〕: a parent in plan mode delegates INTO
    // plan mode — the child is created `plan` and locked out of exit-plan-mode.
    const inheritsPlan = parent?.mode === 'plan'
    if (inheritsPlan) this.planLocked.add(child.id)
    await this.deps.sessions.update(child.id, {
      title: subagentSessionTitle(input.title, input.prompt),
      approvalPolicy: 'never',
      ...(parent?.model != null ? { model: parent.model } : {}),
      ...(parent?.sandbox != null ? { sandbox: parent.sandbox } : {}),
      ...(inheritsPlan ? { mode: 'plan' as const } : {}),
    })

    // R10: one `usage.updated` frame per model round — the (maxTurns+1)-th
    // cancels the child turn and latches the limit for the final code.
    let rounds = 0
    let limitHit = false
    const onEvent = (event: Event): void => {
      if (event.sessionId !== child.id || event.turnId === null || event.type !== 'usage.updated') return
      rounds += 1
      if (rounds > input.maxTurns && !limitHit) {
        limitHit = true
        this.cancelQuietly(child.id)
      }
    }
    const unsubscribe = this.deps.subscribe(onEvent)

    try {
      let started: StartedTurn
      try {
        started = await this.deps.sessions.startTurn(child.id, { text: input.prompt })
      } catch (error) {
        // R13: a child that never started leaves no empty session behind.
        this.filters.delete(child.id)
        this.planLocked.delete(child.id)
        await this.deps.sessions.remove(child.id).catch(() => undefined)
        return {
          ok: false,
          code: SUBAGENT_ERROR_CODES.failed,
          message: `child session could not start: ${errorMessage(error)}`,
        }
      }
      const outcome = await this.waitForTurn(started.done, signal, child.id)
      if (outcome.status === 'completed') {
        const usage = outcome.usage ?? { inputTokens: 0, outputTokens: 0 }
        // S-10 R22: the billed model rides the result when the parent pinned
        // one (the child inherited it); a run parent pins none.
        const modelId = parent?.model
        return {
          ok: true,
          text: await this.finalText(child.id),
          sessionId: child.id,
          usage,
          ...(modelId != null ? { modelId } : {}),
        }
      }
      if (limitHit) {
        return {
          ok: false,
          code: SUBAGENT_ERROR_CODES.limit,
          message: `child session ${child.id} hit the maxTurns cap (${input.maxTurns})`,
        }
      }
      if (outcome.status === 'cancelled') {
        return {
          ok: false,
          code: SUBAGENT_ERROR_CODES.cancelled,
          message: `child session ${child.id} was cancelled`,
        }
      }
      return {
        ok: false,
        code: SUBAGENT_ERROR_CODES.failed,
        message: `child session ${child.id} failed: ${outcome.error?.message ?? 'unknown error'}`,
      }
    } finally {
      unsubscribe()
    }
  }

  /** Abort-vs-done race: an aborted signal cancels the child, done wins ties. */
  private async waitForTurn(
    done: Promise<TurnOutcome>,
    signal: AbortSignal,
    childId: string,
  ): Promise<TurnOutcome> {
    const aborted = new Promise<never>((_resolve, reject) => {
      if (signal.aborted) {
        reject(new WaitAborted())
        return
      }
      signal.addEventListener('abort', () => { reject(new WaitAborted()) }, { once: true })
    })
    try {
      return await Promise.race([done, aborted])
    } catch (error) {
      if (!(error instanceof WaitAborted)) throw error
      this.cancelQuietly(childId)
      return await done
    }
  }

  /** Cancel that tolerates an already-terminal turn (S-01 R17 raises). */
  private cancelQuietly(childId: string): void {
    try {
      this.deps.sessions.cancelTurn(childId)
    } catch (error) {
      this.deps.logger?.debug(`cancel found no active child turn: ${errorMessage(error)}`)
    }
  }

  /**
   * R6: the child's final assistant text — the last completed text message
   * of its log; completed without any text yields the fixed placeholder line.
   */
  private async finalText(childId: string): Promise<string> {
    const frames = await this.deps.store.read(childId)
    const drafts = new Map<string, string>()
    let last = ''
    for (const frame of frames) {
      if (frame.type === 'message.delta' && frame.payload.part === 'text') {
        drafts.set(frame.payload.messageId, (drafts.get(frame.payload.messageId) ?? '') + frame.payload.text)
      } else if (frame.type === 'message.completed' && frame.payload.part === 'text') {
        const text = drafts.get(frame.payload.messageId) ?? ''
        drafts.delete(frame.payload.messageId)
        if (text.trim() !== '') last = text
      }
    }
    return last === '' ? SUBAGENT_EMPTY_TEXT : last
  }
}

/** Builds the host runner over one session stack (SPEC.md R14). */
export function createSessionSubagentRunner(deps: SessionSubagentRunnerDeps): SessionSubagentRunner {
  return new SessionSubagentRunner(deps)
}
