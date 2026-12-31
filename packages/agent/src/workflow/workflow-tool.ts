import { JsonValueSchema } from '@infinia/v2-protocol'
import type { Clock, RunStatus } from '@infinia/v2-protocol'
import { z } from 'zod'

import type { Tool, ToolContext, ToolResult } from '../tools/types.js'

import { WorkflowError } from './run-store.js'
import type { WorkflowService } from './runner-service.js'

/**
 * The `workflow` tool (S-10 §`workflow` 工具, card R2.8c): starts a workflow
 * run from a conversation and, when `wait` (default true), synchronously
 * pushes it to a terminal state or an `awaiting-approval` pause. It never
 * nests: graphs naming `tool:"workflow"` fail compilation (`WORKFLOW_TOOL`).
 *
 * Card decisions recorded here (see the card report for the full rationale):
 * - `capability` is `read + workspace` per the card text — the tool itself
 *   only reads workflow definitions and starts runs; every run step is
 *   permission-checked separately under the run's sandbox. (`builtin.md` has
 *   no `workflow` row yet and S-10 §工具 says `execute` — see the report.)
 * - No extra event type announces a run approval to the calling session: the
 *   output carries `pendingApprovalId` and the model relays it; the approval
 *   frames live in the run log (`sessionId` = run id).
 */

/** Default synchronous wait before the tool answers "still running". */
export const WORKFLOW_TOOL_TIMEOUT_MS = 120_000

/** Poll interval of the wait loop; tests shrink it. */
export const WORKFLOW_TOOL_POLL_MS = 25

/**
 * Input: `workflowId` or `workflowName` (exactly one is required), the run
 * input fields, and the wait controls. `timeoutMs` bounds one wait (1 s–10 min).
 */
export const WorkflowToolInputSchema = z
  .strictObject({
    workflowId: z.string().min(1).optional(),
    workflowName: z.string().min(1).optional(),
    input: z.record(z.string(), JsonValueSchema).optional(),
    wait: z.boolean().optional(),
    timeoutMs: z.number().int().positive().max(600_000).optional(),
  })
  .refine((value) => value.workflowId !== undefined || value.workflowName !== undefined, {
    message: 'workflowId or workflowName is required',
  })
export type WorkflowToolInput = z.output<typeof WorkflowToolInputSchema>

/** The success output summary (S-10: runId, status, steps; card additions). */
export interface WorkflowToolOutput {
  runId: string
  status: RunStatus
  /** Terminal completed/failed runs only (floor 0). */
  durationMs?: number
  steps?: Array<{ stepId: string; status: string }>
  error?: { code: string; message: string }
  /** Set while the run is suspended awaiting an approval. */
  pendingApprovalId?: string
  /** Set when the wait hit `timeoutMs` while the run kept going. */
  timedOut?: boolean
}

export interface WorkflowToolDeps {
  workflows: WorkflowService
  clock: Clock
  pollMs?: number
}

const TERMINAL: readonly RunStatus[] = ['completed', 'failed', 'cancelled']

function isTerminal(status: RunStatus): boolean {
  return TERMINAL.includes(status)
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms)
  })
}

/**
 * Builds the tool. Registration order matters at the composition root: the
 * service needs the registry (for step execution), the tool needs the
 * service, so the tool registers after the service construction and resolves
 * everything lazily through the service reference.
 */
export function createWorkflowTool(deps: WorkflowToolDeps): Tool<WorkflowToolInput> {
  const pollMs = deps.pollMs ?? WORKFLOW_TOOL_POLL_MS
  return {
    name: 'workflow',
    description:
      'Start a saved workflow run by id or name, with input fields; by default wait until the run completes, fails or pauses for an approval and return its step summary.',
    inputSchema: WorkflowToolInputSchema,
    capability: { effect: 'read', scope: 'workspace' },
    target: (input) => input.workflowId ?? input.workflowName ?? 'workflow',
    summarize: (output) => {
      const summary = output as Partial<WorkflowToolOutput>
      const total = summary.steps?.length ?? 0
      const completed = summary.steps?.filter((step) => step.status === 'completed').length ?? 0
      return `${summary.status ?? 'unknown'} (${completed}/${total} steps)`
    },
    execute: (input, ctx) => executeWorkflowTool(input, ctx, deps, pollMs),
  }
}

async function executeWorkflowTool(
  input: WorkflowToolInput,
  ctx: ToolContext,
  deps: WorkflowToolDeps,
  pollMs: number,
): Promise<ToolResult> {
  let runId: string
  try {
    const workflowId = await resolveWorkflowId(deps.workflows, input)
    const run = await deps.workflows.startRunForTrigger({
      workflowId,
      ...(input.input !== undefined ? { input: input.input } : {}),
      trigger: 'tool',
      // specs/workflow R29〔2026-12-29 补 · 安全审查〕: the run never exceeds
      // the calling session — its steps are judged and port-pruned at the
      // session's level. Without a context level (direct-tool tests) the
      // service's `chat.defaultSandbox` fallback stands (R19); other triggers
      // keep that fallback chain untouched.
      ...(ctx.sandboxLevel !== undefined ? { sandbox: ctx.sandboxLevel } : {}),
    })
    runId = run.id
  } catch (error) {
    return { ok: false, error: startFailure(error) }
  }

  if (input.wait === false) {
    const run = await safeRun(deps.workflows, runId)
    return { ok: true, output: { runId, status: run?.status ?? 'running' } satisfies WorkflowToolOutput }
  }

  const timeoutMs = input.timeoutMs ?? WORKFLOW_TOOL_TIMEOUT_MS
  const deadline = deps.clock.now() + timeoutMs
  for (;;) {
    // Cancellation wins over every state read (S-10: a cancelled calling turn
    // cancels its run, even one paused awaiting approval).
    if (ctx.signal.aborted) {
      await cancelQuietly(deps.workflows, runId)
      return {
        ok: false,
        error: { code: 'CANCELLED', message: 'the calling turn was cancelled; the run was cancelled with it' },
      }
    }
    const run = await safeRun(deps.workflows, runId)
    if (run === undefined) {
      return { ok: false, error: { code: 'RUN_NOT_FOUND', message: `run "${runId}" vanished during the wait` } }
    }
    if (run.status === 'awaiting-approval') {
      const pending = deps.workflows.pendingApprovalsOfRun(runId)
      return {
        ok: true,
        output: {
          runId,
          status: run.status,
          steps: run.steps.map(({ stepId, status }) => ({ stepId, status })),
          ...(pending[0] !== undefined ? { pendingApprovalId: pending[0].approvalId } : {}),
        } satisfies WorkflowToolOutput,
      }
    }
    if (isTerminal(run.status)) return { ok: true, output: terminalOutput(run) }
    if (deps.clock.now() >= deadline) {
      return {
        ok: true,
        output: {
          runId,
          status: run.status,
          steps: run.steps.map(({ stepId, status }) => ({ stepId, status })),
          timedOut: true,
        } satisfies WorkflowToolOutput,
      }
    }
    await sleep(pollMs)
  }
}

function terminalOutput(run: Awaited<ReturnType<WorkflowService['getRun']>>): WorkflowToolOutput {
  const durationMs =
    run.finishedAt !== undefined && run.startedAt !== ''
      ? Math.max(0, Date.parse(run.finishedAt) - Date.parse(run.startedAt))
      : undefined
  return {
    runId: run.id,
    status: run.status,
    steps: run.steps.map(({ stepId, status }) => ({ stepId, status })),
    ...(Number.isFinite(durationMs) && durationMs !== undefined ? { durationMs } : {}),
    ...(run.error !== undefined ? { error: { code: run.error.code, message: run.error.message } } : {}),
  }
}

/** Resolves `workflowName` through the paginated workflow list (id wins). */
async function resolveWorkflowId(service: WorkflowService, input: WorkflowToolInput): Promise<string> {
  if (input.workflowId !== undefined) return input.workflowId
  const name = input.workflowName ?? ''
  let cursor: string | undefined
  for (;;) {
    const page = await service.listWorkflows({ limit: 200, ...(cursor === undefined ? {} : { cursor }) })
    const hit = page.items.find((workflow) => workflow.name === name)
    if (hit !== undefined) return hit.id
    cursor = page.nextCursor ?? undefined
    if (cursor === undefined) break
  }
  throw new WorkflowError('WORKFLOW_NOT_FOUND', `no workflow named "${name}" is recorded`)
}

/** `getRun` that reads RUN_NOT_FOUND as absent (the wait loop handles it). */
async function safeRun(service: WorkflowService, runId: string) {
  try {
    return await service.getRun(runId)
  } catch (error) {
    if (error instanceof WorkflowError && error.code === 'RUN_NOT_FOUND') return undefined
    throw error
  }
}

async function cancelQuietly(service: WorkflowService, runId: string): Promise<void> {
  try {
    await service.cancelRun(runId)
  } catch {
    // Already finished (or gone) — the terminal state stands.
  }
}

/** Maps a start failure onto the tool's structured error codes (E18). */
function startFailure(error: unknown): { code: string; message: string } {
  if (error instanceof WorkflowError) {
    if (error.code === 'UNPROCESSABLE_WORKFLOW_INVALID') {
      const inputError = error.diagnostics?.some(
        (diagnostic) => diagnostic.code === 'INPUT_REQUIRED' || diagnostic.code === 'INPUT_TYPE',
      )
      if (inputError) {
        return { code: 'VALIDATION', message: error.message }
      }
    }
    return { code: error.code, message: error.message }
  }
  return {
    code: 'WORKFLOW_START_FAILED',
    message: error instanceof Error ? error.message : String(error),
  }
}
