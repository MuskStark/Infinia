import type { ApprovalKind, Event, RunStatus, RunStepStatus, SessionEventInput } from '@infinia/v2-protocol'

import type { WorkflowRunStore } from './run-store.js'

/**
 * Run-log frame plumbing of the workflow engine (S-10 §事件, card R2.8b).
 * Frame shapes are closed by S-10 R14 (`run.updated` / `run.step.updated` /
 * `approval.requested` / `approval.resolved`) plus R22〔2026-12-13 补〕
 * (`run.usage`); the envelope carries `sessionId` = the run id and
 * `turnId` = null. The emitter serializes appends per run so `seq` order
 * matches emission order and hands the `approval.requested` frame to the
 * approval seam callback as it lands.
 */

/** Frame envelope fields shared by every run-log frame. */
export interface FrameBase {
  ts: string
  sessionId: string
  turnId: null
}

export function runUpdatedFrame(
  base: FrameBase,
  runId: string,
  status: RunStatus,
  currentStep?: string,
): SessionEventInput {
  return {
    ...base,
    type: 'run.updated',
    payload: { runId, status, ...(currentStep !== undefined ? { currentStep } : {}) },
  }
}

/** Optional `run.step.updated` payload additions (S-10 R14 output + R24 timestamps). */
export interface StepFrameExtras {
  output?: unknown
  startedAt?: string
  finishedAt?: string
}

/**
 * One step transition. R24〔2026-12-14 补〕: `startedAt` rides the `running`
 * frame, `finishedAt` the `completed`/`failed` frame; `skipped` frames carry
 * neither, so callers only pass what the transition carries.
 */
export function stepUpdatedFrame(
  base: FrameBase,
  runId: string,
  stepId: string,
  status: RunStepStatus,
  extras: StepFrameExtras = {},
): SessionEventInput {
  return {
    ...base,
    type: 'run.step.updated',
    payload: {
      runId,
      stepId,
      status,
      ...(extras.output !== undefined ? { output: extras.output } : {}),
      ...(extras.startedAt !== undefined ? { startedAt: extras.startedAt } : {}),
      ...(extras.finishedAt !== undefined ? { finishedAt: extras.finishedAt } : {}),
    },
  }
}

/**
 * 〔2026-12-13 · S-10 R22〕the `run.usage` frame of one reported model
 * request: the tokens land at the frame `ts` (the request's completion) and
 * carry the billed model when the reporter knows it.
 */
export function runUsageFrame(
  base: FrameBase,
  runId: string,
  usage: { inputTokens: number; outputTokens: number; modelId?: string },
): SessionEventInput {
  return {
    ...base,
    type: 'run.usage',
    payload: {
      runId,
      inputTokens: usage.inputTokens,
      outputTokens: usage.outputTokens,
      ...(usage.modelId !== undefined ? { modelId: usage.modelId } : {}),
    },
  }
}

/**
 * The `approval.requested` payload carries `command` only for execute calls.
 * `options` defaults to the full decision set; callers without a workspace to
 * hold an allow-always rule (or without a rule seam) pass the narrower set
 * (S-03 R14).
 */
export function approvalRequestedFrame(
  base: FrameBase,
  request: {
    approvalId: string
    callId: string
    title: string
    reason: string
    command?: string
    kind?: ApprovalKind
    options?: ('allow-once' | 'allow-always' | 'deny')[]
  },
): SessionEventInput {
  return {
    ...base,
    type: 'approval.requested',
    payload: {
      approvalId: request.approvalId,
      callId: request.callId,
      title: request.title,
      reason: request.reason,
      options: request.options ?? ['allow-once', 'allow-always', 'deny'],
      ...(request.command !== undefined ? { command: request.command } : {}),
      ...(request.kind !== undefined ? { kind: request.kind } : {}),
    },
  }
}

export function approvalResolvedFrame(
  base: FrameBase,
  approvalId: string,
  decision: 'allow-once' | 'allow-always' | 'deny',
  /** `timeout` is the R23 fail-closed self-resolution (S-10 R23〔2026-12-14 补〕). */
  by: 'user' | 'timeout' | 'cancel',
): SessionEventInput {
  return {
    ...base,
    type: 'approval.resolved',
    payload: { approvalId, decision, by },
  }
}

export interface FrameEmitterOptions {
  store: WorkflowRunStore
  onFrame?: ((frame: Event) => void) | undefined
  onApprovalRequired?: ((frame: Event) => void) | undefined
}

export class FrameEmitter {
  private readonly opts: FrameEmitterOptions
  private queue: Promise<void>

  constructor(options: FrameEmitterOptions) {
    this.opts = options
    this.queue = Promise.resolve()
  }

  /** Appends one frame; per-run serialization keeps seq order deterministic. */
  emit(frame: SessionEventInput): Promise<void> {
    const task = this.queue.then(async () => {
      const event = await this.opts.store.appendFrame(frame.sessionId, frame)
      this.opts.onFrame?.(event)
      if (frame.type === 'approval.requested') this.opts.onApprovalRequired?.(event)
    })
    this.queue = task.catch(() => {})
    return task
  }
}
