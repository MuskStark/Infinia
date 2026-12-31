/// <reference types="node" />

import type { Logger } from '@infinia/v2-protocol'

import { createToolCallRunner } from '../tools/index.js'
import { createReadFileStateMap } from '../tools/internal/read-state.js'
import type { PermissionBrokerService } from '../permission/index.js'
import type { QuestionBrokerService } from '../questions/index.js'
import type { TurnMachine } from '../turn/machine.js'
import type { ToolCallRunner } from '../turn/tool-runner.js'

import { policyBudgetOption } from './context-policy.js'
import { createParallelJudge } from './parallel-judge.js'
import { projectRulePersister, projectRulesReader } from './project-rules.js'
import type { SessionState } from './state.js'
import { effectiveSandbox } from './session-wiring.js'
import type { SessionRuntime, SessionServiceOptions, SessionToolWiring } from './session-wiring.js'

/**
 * The tool-runner assembly of the session orchestrator (S-01 R4c/R7, card
 * R1.6; split out of `session-wiring.ts` by the 500-line rule when card W-A
 * added the specs/session R26 sort key): the runner the machine talks to over
 * the R1.7 `createToolCallRunner` seam. The small effective-field readers and
 * util helpers stay in `session-wiring.ts`; this module re-imports them, and
 * `session-wiring.ts` re-exports the runner seam so every existing import
 * site stays unchanged.
 */

/** Context the runner assembly needs from the live session record. */
export interface RunnerContext {
  sessionId: string
  state: SessionState
  broker: PermissionBrokerService
  questions: QuestionBrokerService
  logger: Logger
  bridge: { signal: AbortSignal | null }
  activeTurnId(): string | null
  /**
   * 〔2026-12-30 补 · 安全审查, specs/permission R26 / specs/turn R42 补〕
   * live read of whether the ACTIVE turn is unattended (started with no user
   * input — the background-task completion wake); false when idle or on a
   * typed user turn, so the tightening never leaks across turns.
   */
  unattendedTurn(): boolean
  /** The session's live effective root (specs/projects R4, card P2). */
  workspaceRoot(): string | null
}

/**
 * The runner the machine talks to (S-01 R4c/R7, R1.7 `createToolCallRunner`).
 * The wrapper bridges the machine's per-turn abort signal onto the session
 * record, so the real adapter's `base()` can abort tools and the broker when
 * the turn is cancelled or hits its wall clock. Precedence: `createRunner`
 * (composition root) > `runner` (fakes) > registry adapter > a runner that
 * fails every call with `TOOL_NOT_FOUND` (no registry wired).
 */
export function createSessionRunner(options: SessionServiceOptions, context: RunnerContext): ToolCallRunner {
  const wiring: SessionToolWiring = {
    sessionId: context.sessionId,
    broker: context.broker,
    questions: context.questions,
    clock: options.clock,
    logger: context.logger,
    sandbox: effectiveSandbox(options, context.state),
    policy: context.state.approvalPolicy ?? 'on-request',
    rules: projectRulesReader(options, context)(),
    mode: context.state.mode ?? 'default',
    ports: options.ports,
    // specs/projects R4 (card P2): the session's own resolved root, not the
    // process-wide binding. Live reads go through `context.workspaceRoot()`.
    workspaceRoot: context.workspaceRoot(),
    registry: options.registry,
    snapshots: options.snapshots,
    artifacts: options.artifacts,
    hooks: options.hooks,
  }
  options.onSessionRuntime?.({
    sessionId: context.sessionId,
    broker: context.broker,
    workspaceRoot: () => context.workspaceRoot(),
    sandbox: () => effectiveSandbox(options, context.state),
    model: () => context.state.model,
    activeTurnId: () => context.activeTurnId(),
    turnSignal: () => context.bridge.signal,
  })
  const inner: ToolCallRunner =
    options.createRunner?.(wiring) ??
    options.runner ??
    (options.registry !== undefined && options.ports !== undefined
      ? registryRunner(options, context)
      : failingRunner)
  return {
    run: (call, runContext) => {
      context.bridge.signal = runContext.signal
      return inner.run(call, runContext)
    },
    // C26: forward the inner runner's R38 judgment (absent → the seam stays
    // optional and the scheduler keeps every call serial).
    ...(inner.judgeParallel === undefined ? {} : { judgeParallel: inner.judgeParallel }),
  }
}

/** Live-view adapter over the R1.7 pipeline; deps re-read the fold each call. */
function registryRunner(options: SessionServiceOptions, context: RunnerContext): ToolCallRunner {
  const registry = options.registry
  const ports = options.ports
  if (registry === undefined || ports === undefined) return failingRunner
  // One read-state map per session runtime (builtin.md 〔2026-12-04 补〕,
  // card C9): read-file records into it, edit-file/write-file run the
  // stale-edit guard against it. Deliberately in-memory only — a new session
  // runtime (restart, rewind) starts empty, so the model must re-read.
  const readState = createReadFileStateMap(() => options.clock.now())
  // C26 (specs/turn/SPEC.md「R38/R39 生产接线」(a)): the R38 judgment rides the
  // same seam as execution; sandbox/policy/rules re-read per call below, and
  // R26〔2026-12-30 补〕the unattended fact likewise (wake turns judge non-read
  // calls as ask, so their network calls never enter a parallel group).
  const judgeParallel = createParallelJudge({
    registry,
    hooks: options.hooks,
    sandbox: () => effectiveSandbox(options, context.state),
    policy: () => context.state.approvalPolicy ?? 'on-request',
    rules: projectRulesReader(options, context),
    unattended: () => context.unattendedTurn(),
  })
  return {
    run: (call, runContext) => {
      const adapter = createToolCallRunner({
        deps: {
          registry,
          broker: context.broker,
          questions: context.questions,
          clock: options.clock,
          // The log assigns `seq` at append time; the runner's copy is dropped.
          nextSeq: () => 0,
          sandbox: effectiveSandbox(options, context.state),
          policy: context.state.approvalPolicy ?? 'on-request',
          rules: projectRulesReader(options, context)(),
          // S-03 R23: the mode is re-read per call, like sandbox/policy/rules.
          ...(context.state.mode === null ? {} : { mode: context.state.mode }),
          // R26〔2026-12-30 补 · 安全审查〕: unattended (wake) turns tighten
          // non-read allows to ask; re-read per call like the other facts.
          ...(context.unattendedTurn() ? { unattended: true } : {}),
          ports,
          readState,
          ...(options.snapshots === undefined ? {} : { snapshots: options.snapshots }),
          ...(options.artifacts === undefined ? {} : { artifacts: options.artifacts }),
          ...(options.hooks === undefined ? {} : { hooks: options.hooks }),
          // specs/context R25〔2026-12-13 补〕: the policy's tool-output budget,
          // read live per call so a settings change applies to the next tool.
          ...policyBudgetOption(options),
        },
        ...(options.projectRules === undefined ? {} : { persistRule: projectRulePersister(options, context) }),
        base: () => ({
          sessionId: context.sessionId,
          turnId: context.activeTurnId() ?? '',
          // specs/projects R4 (card P2): the session's own root, re-read live
          // so every tool, broker and snapshot read lands in it.
          workspaceRoot: context.workspaceRoot() ?? '',
          grantedPaths: [],
          signal: context.bridge.signal ?? new AbortController().signal,
          log: context.logger,
        }),
      })
      return adapter.run(call, runContext)
    },
    judgeParallel,
  }
}

const failingRunner: ToolCallRunner = {
  run: async () => ({
    result: {
      ok: false,
      error: {
        code: 'TOOL_NOT_FOUND',
        message: 'no tool registry or runner is wired into this session service',
      },
    },
  }),
}

/** The runner-assembly view of a live session runtime (machine included). */
export function runnerContext(runtime: SessionRuntime): RunnerContext {
  return {
    sessionId: runtime.state.id,
    state: runtime.state,
    broker: runtime.broker,
    questions: runtime.questions,
    logger: runtime.logger,
    bridge: runtime.bridge,
    activeTurnId: () => runtime.machine.activeTurnId,
    // R26〔2026-12-30 补 · 安全审查〕: the machine derives the per-turn flag
    // from the turn input's origin (notification = unattended).
    unattendedTurn: () => runtime.machine.activeTurnUnattended,
    workspaceRoot: () => runtime.workspaceRoot,
  }
}
