import {
  createNodeExecPort,
  createNodeFsPort,
  createNodeHttpPort,
  WORKFLOW_TEMPLATE_CATALOG,
} from '@infinia/v2-adapters'
import {
  WorkflowService,
  createBudgetCheck,
  createWorkflowTool,
  loadRules,
  runWorkflowAssist,
  validateWorkflow,
  workflowToolCatalog,
} from '@infinia/v2-agent'
import type { ProviderService, ToolRegistry, UserRule, WorkflowDiagnostic, WorkflowModelResolution } from '@infinia/v2-agent'
import type { ChatPort, Clock, Event, Logger, RunTrigger, SandboxLevel, StorePort, WorkflowValidation } from '@infinia/v2-protocol'
import type { InMemoryEventBus, RouteDeps, ToolCatalogRouteDeps } from '@infinia/v2-server'
import type { ResolveModel } from '@infinia/v2-agent'
import type { WorkflowBudgetSources } from './workflow-budget.js'
import { NoModelConfiguredError } from './chat.js'

/**
 * Workflow host wiring (card R2.8c): the WorkflowService over the shared
 * store/registry, the `workflow` tool registered into the same registry the
 * sessions use, the shipped templates, and the route deps the server's
 * workflow routes consume. Run frames are appended to the run log (by the
 * engine) and published on the bus here — `sessionId` is the run id, so the
 * SSE channel carries them at `GET /api/v1/events?sessionId=<runId>` and the
 * run log replays behind `Last-Event-ID`.
 */

/** The server layer's workflow facet (routes/workflows.ts; `edge` is a string there). */
type WorkflowRouteDeps = NonNullable<RouteDeps['workflows']>
/** The AI 搭建 stream seam (routes/workflow-assist.ts, card E5a). */
type WorkflowAssistRouteDeps = NonNullable<RouteDeps['workflowAssist']>

/** The production step-concurrency cap of one run (S-10 R31〔2026-12-29 补 · 安全审查〕). */
const WORKFLOW_STEP_CONCURRENCY = 4
/** The production live-run cap across the engine (S-10 R31〔2026-12-29 补 · 安全审查〕). */
const WORKFLOW_MAX_LIVE_RUNS = 16

/** The server layer's diagnostic entry: identical except `edge` is a string. */
interface RouteDiagnostic {
  code: string
  node?: string
  edge?: string
  tool?: string
  param?: string
  message?: string
}

export interface WorkflowWiring {
  store: StorePort
  clock: Clock
  /** The shared tool registry (the workflow tool registers into it). */
  registry: ToolRegistry
  /** Bound workspace root, or null when unbound (runs then lack a rules file). */
  workspaceRoot: string | null
  logger: Logger
  /** Live fan-out for run frames (the engine appends to the run log itself). */
  bus: InMemoryEventBus
  /** Sync settings holder of `chat.defaultSandbox` (S-10 R19). */
  defaultSandboxRef: { current: SandboxLevel | null }
  /**
   * Schedule-card seam (S-11 无人值守的通知): every run frame of the families
   * the unattended monitor watches (`approval.*`, `run.updated`) is forwarded
   * together with the run's trigger; schedule-triggered approvals and failures
   * become notifications there. Absent frames never reach it.
   */
  onRunFrame?: (frame: Event, trigger: RunTrigger) => void
  /** Budget policy and window usage (specs/workflow R20); absent = never exhausted. */
  budget?: WorkflowBudgetSources
  /**
   * R26: default-model resolution for `llm` steps and the assist turn's
   * picker (R28) — see `createDefaultModelResolver`.
   */
  resolveModel?: ResolveModel
}

export interface WiredWorkflows {
  service: WorkflowService
  routeDeps: WorkflowRouteDeps
  /**
   * The tool catalog route source (specs/http 工具〔2026-12-15 补 · 卡 W6〕):
   * GET /api/v1/tools/catalog over the shared registry — exactly the tools a
   * workflow `tool` node may call.
   */
  toolCatalogRouteDeps: ToolCatalogRouteDeps
  /**
   * The AI 搭建 stream (ui-workflow R30〔2026-12-15 补 · 卡 E5a〕):
   * POST /api/v1/workflows/assist — the authoring service over card E1's
   * default-model seam and the same registry catalog the compiler checks.
   */
  assistRouteDeps: WorkflowAssistRouteDeps
  /** Boot recovery: interrupted runs become failed/INTERRUPTED (E17). */
  recover: () => Promise<string[]>
  /** The live project rules table the engine consults (allow-always target). */
  projectRules: UserRule[]
  /**
   * R20 宿主接线〔2026-12-13 补〕: the budget check both the run gate and —
   * through compose.ts's holder — the session message entries consult. One
   * instance so the message entries and the runs share the same policy read
   * and the same usage source.
   */
  budgetCheck: () => Promise<boolean>
}

/**
 * The boundary mapping the card calls out: the compiler's `WorkflowDiagnostic
 * .edge` is the edge's array index (a number), the server's shape renders a
 * string. Mapping happens here — neither side changes its internal shape.
 */
function toRouteDiagnostics(errors: readonly WorkflowDiagnostic[]): RouteDiagnostic[] {
  return errors.map((error) => ({
    code: error.code,
    ...(error.node !== undefined ? { node: error.node } : {}),
    ...(error.edge !== undefined ? { edge: String(error.edge) } : {}),
    ...(error.tool !== undefined ? { tool: error.tool } : {}),
    ...(error.param !== undefined ? { param: error.param } : {}),
    message: error.message,
  }))
}

/** Rewraps a service compile result with route-shaped diagnostics. */
function compileResult<T>(
  result: { ok: true; resource: T } | { ok: false; errors: WorkflowDiagnostic[] },
): { ok: true; resource: T } | { ok: false; errors: RouteDiagnostic[] } {
  return result.ok ? result : { ok: false, errors: toRouteDiagnostics(result.errors) }
}

/**
 * R26〔2026-12-15 补〕: the model resolver over the same `ProviderService`
 * chat uses, shared by the workflow engine's `llm` steps and the workflow
 * assist turn. With a model id (the copilot's picker, specs/workflow R28)
 * resolution enters at that model; without one at the settings default (R26)
 * — the `chat.defaultModelId` leg of the R11 chain, `resolveChat(null)` —
 * and an unresolvable model raises the §3.2 code `UNPROCESSABLE_NO_MODEL`,
 * which the engine surfaces as the step's failure. The returned port stamps
 * the resolved model's compat/effort defaults the same way the per-session
 * forwarding port does (S-06 R22).
 */
export function createDefaultModelResolver(providers: ProviderService): (modelId?: string) => Promise<WorkflowModelResolution> {
  return async (modelId?: string) => {
    const resolved = await providers.resolveChat(modelId ?? null)
    if ('error' in resolved) throw new NoModelConfiguredError(resolved.message)
    const { port, modelId: resolvedModelId, providerId, compat, reasoningEffort } = resolved
    const chat: ChatPort = {
      async *stream(request, signal) {
        const withDefaults = {
          ...request,
          ...(request.compat === undefined && compat.length > 0 ? { compat } : {}),
          ...(request.reasoning === undefined && reasoningEffort !== undefined
            ? { reasoning: { effort: reasoningEffort } }
            : {}),
        }
        for await (const event of port.stream(withDefaults, signal)) yield event
      },
    }
    return { chat, modelId: resolvedModelId, providerId }
  }
}

export function wireWorkflows(wiring: WorkflowWiring): WiredWorkflows {
  const fs = createNodeFsPort()
  const ports = { fs, exec: createNodeExecPort(), http: createNodeHttpPort(), store: wiring.store }
  // The project rules table (plan §3.4 R12): loaded from
  // `<workspace>/.infinia/permissions.json` at boot and kept live — an
  // allow-always run decision appends to this same array (after persisting
  // it with `appendRule`), so the engine's next decision sees the rule.
  const projectRules: UserRule[] = []
  if (wiring.workspaceRoot !== null) {
    void loadRules(fs, wiring.workspaceRoot, wiring.logger)
      .then((loaded) => {
        projectRules.push(...loaded)
      })
      .catch(() => undefined)
  }
  // R20 budget gate: the `budget` settings limits over a rolling window of
  // the usage fold's per-request events, read on every check. Built once so
  // the message entries (compose.ts holder) consult the very same check.
  const budgetCheck =
    wiring.budget === undefined
      ? async () => true
      : createBudgetCheck({
          policy: wiring.budget.policy,
          windowUsage: wiring.budget.windowUsage,
          now: () => wiring.clock.now(),
        })
  const service = new WorkflowService({
    store: wiring.store,
    clock: wiring.clock,
    registry: wiring.registry,
    ports,
    workspaceRoot: wiring.workspaceRoot ?? '',
    logger: wiring.logger,
    rules: () => projectRules,
    defaultSandbox: () => wiring.defaultSandboxRef.current,
    templates: WORKFLOW_TEMPLATE_CATALOG,
    // S-10 R31〔2026-12-29 补 · 安全审查〕: the non-optional production
    // resource bounds — 4 parallel steps per run and at most 16 live runs
    // (executing or suspended) across the engine; a start past the live cap
    // answers 429 `BUDGET_EXHAUSTED`.
    concurrency: WORKFLOW_STEP_CONCURRENCY,
    maxLiveRuns: WORKFLOW_MAX_LIVE_RUNS,
    // R20 run gate (E19): the same check the message entries consult.
    checkBudget: budgetCheck,
    // R26: the `llm` step model resolver (default-model chat, R11 leg 2).
    ...(wiring.resolveModel !== undefined ? { resolveModel: wiring.resolveModel } : {}),
    onFrame: (runId, frame) => {
      wiring.bus.publish(frame)
      const forward = wiring.onRunFrame
      if (forward === undefined) return
      if (frame.type !== 'run.updated' && !frame.type.startsWith('approval.')) return
      // The trigger rides the persisted run record; frames only arrive after
      // the record exists, so an unknown id is a race — drop the frame.
      void service
        .getRun(runId)
        .then((run) => forward(frame, run.trigger ?? 'manual'))
        .catch(() => undefined)
    },
  })
  wiring.registry.register(createWorkflowTool({ workflows: service, clock: wiring.clock }))

  const routeDeps: WorkflowRouteDeps = {
    listWorkflows: (query) => service.listWorkflows(query),
    createWorkflow: async (body) => compileResult(await service.createWorkflow(body)),
    getWorkflow: (workflowId) => service.getWorkflow(workflowId),
    updateWorkflow: async (workflowId, body) => compileResult(await service.updateWorkflow(workflowId, body)),
    deleteWorkflow: (workflowId) => service.deleteWorkflow(workflowId),
    listWorkflowTemplates: (query) => service.listWorkflowTemplates(query),
    importWorkflow: async (body) => compileResult(await service.importWorkflow(body)),
    // POST /workflows/validate (ui-workflow R19, card W2): the save-path
    // validation over the same registry catalog the compiler sees, answered
    // as data — the agent's pure `validateWorkflow` is exactly the diagnostics
    // list `WorkflowService.compileErrors` (the PUT path) produces.
    validateWorkflow: async (graph): Promise<WorkflowValidation> => {
      const catalog = wiring.registry
        .snapshot()
        .map((entry) => ({ name: entry.name, parameters: entry.parameters }))
      const { errors } = validateWorkflow(graph, catalog)
      return {
        valid: errors.length === 0,
        errors: errors.map((error) => ({
          code: error.code,
          message: error.message,
          ...(error.node !== undefined ? { nodeId: error.node } : {}),
        })),
      }
    },
    startRun: async (workflowId, body) => compileResult(await service.startRun(workflowId, body)),
    listRuns: (workflowId, query) => service.listRuns(workflowId, query),
    getRun: (runId) => service.getRun(runId),
    cancelRun: (runId) => service.cancelRun(runId),
    resumeRun: (runId, body) => service.resumeRun(runId, body),
  }
  return {
    service,
    routeDeps,
    // Card W6: the catalog reads the registry live, so the answer reflects the
    // current built-ins and MCP projections on every request.
    toolCatalogRouteDeps: { catalog: () => workflowToolCatalog(wiring.registry) },
    // The AI co-author (ui-workflow R30〔2026-12-21 重写〕): the assist stream
    // reads the registry catalog live on every turn, so the prompt and the
    // edit validation always see the current tools; `resolveModel` is the
    // default-model seam — the request's `model` (the picker, R28) enters
    // there, absent falls to the settings default; a wiring without one
    // answers UNPROCESSABLE_NO_MODEL on every turn, as the `llm` steps do.
    assistRouteDeps: {
      assist: (request, signal) =>
        runWorkflowAssist(
          request,
          {
            clock: wiring.clock,
            tools: workflowToolCatalog(wiring.registry),
            ...(wiring.resolveModel === undefined ? {} : { resolveModel: wiring.resolveModel }),
          },
          signal,
        ),
    },
    recover: () => service.recover(),
    projectRules,
    budgetCheck,
  }
}
