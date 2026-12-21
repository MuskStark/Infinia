
// Context management (S-05, card R1.8).
export * from './context/index.js'

// Permission (S-03, card R1.3).
export * from './permission/index.js'

// Hooks (specs/hooks/SPEC.md, card C16 phase 1): the port type and the pure
// matcher/aggregation logic; the process adapter and the `<dataDir>/hooks.json`
// loader live in the adapters package and the composition root.
export * from './hooks/index.js'

// Tools: registry and runner (S-02, card R1.7). Selective re-export: the root
// names `ToolResult` and `AssembledToolCall` belong to the turn seam (R1.4);
// the tools-internal shapes stay reachable via `@infinia/agent` deep modules
// and are structurally identical where they overlap.
export {
  createToolCallRunner,
  CANCEL_GRACE_MS,
  assembleToolCalls,
  isImageOutput,
  InvalidToolNameError,
  RegistryConflict,
  runToolCall,
  snapshotToChatTools,
  SUMMARY_MAX_LENGTH,
  toToolResultPart,
  TOOL_ERROR_CODES,
  trimPortsFor,
  trimSummary,
  trimToolOutput,
  ToolRegistry,
} from './tools/index.js'
export type {
  AssembledArguments,
  CatalogEntry,
  StreamToolCall,
  Tool,
  ToolCallRequest,
  ToolCallRunnerOptions,
  ToolContext,
  ToolRunBase,
  ToolRunnerDeps,
  ToolRunOutcome,
} from './tools/index.js'

// Session log and state (S-04, card R1.5).
export * from './session/errors.js'
export * from './session/fold.js'
export * from './session/memory-store.js'
export * from './session/service.js'
export * from './session/state.js'

// Session orchestration (S-01/S-04, card R1.6).
export * from './session/approval-router.js'
export * from './session/export.js'
export * from './session/history.js'
export * from './session/orchestration-errors.js'
export * from './session/permission-context.js'
export * from './session/service-orchestrator.js'
export * from './session/session-wiring.js'
export * from './session/session-tasks.js'

// R42 batch answers (S-15 R42, card C25): the session-side card submission.
export * from './session/question-batch.js'

// Workspace domain (S-15 R16–R18, card 核心补全).
export * from './workspace/index.js'

// Project domain (specs/projects, card P1): the R1–R9 service over the
// injected project store, filesystem and session ports.
export * from './project/index.js'

// Upload domain (S-15 R28, card 核心补全).
export * from './uploads/index.js'

// Turn loop (S-01, card R1.4).
export * from './turn/index.js'

// Unified naming across the turn seam (`turn/tool-runner.ts`) and the tool
// domain (`tools/types.ts`): both sides import this one `ToolResult`
// declaration — the root exports it exactly once, from its home module.
export type { ToolResult } from './tools/types.js'

// Built-in tools (S-02, cards R1.9 and R1.10).
export * from './tools/files/index.js'
export * from './tools/system/index.js'
// The computer-use tool (specs/computer/SPEC.md, card C1), same barrel
// pattern as the file/system tools above: the composition root registers it
// where the platform provides the port.
export * from './tools/computer/index.js'

// Background task registry (specs/tools/builtin.md「后台任务生命周期」, card
// C33): contracts + the per-session registry driving the injected ports.
export * from './tasks/index.js'

// Settings and notifications (S-14, card R2.11a).
export * from './settings/index.js'
export * from './notifications/index.js'

// Provider configuration (S-15 提供商 + R11/R23, provider-configuration card).
export * from './providers/index.js'

// Questions (builtin.md §ask-user 〔2026-12-03 补〕): the pending-table broker.
export * from './questions/index.js'

// The ask-user tool, exported straight from its module (tools/index.ts is
// outside this card's scope); the composition root registers it in a later card.
export {
  createAskUserTool,
  AskUserInputSchema,
  resolveAskUserInput,
  ASK_USER_ERROR_CODES,
  ASK_USER_MAX_CHOICES,
  ASK_USER_MAX_CHOICE_CHARS,
  ASK_USER_MAX_QUESTION_CHARS,
} from './tools/ask-user/index.js'
export type { AskUserInput } from './tools/ask-user/index.js'

// The apply-patch and read-session tools (S-02 batch three, card R2.12 part
// one), exported straight from their modules (tools/index.ts is outside this
// card's scope); the composition root registers them in a later card.
export {
  APPLY_PATCH_ERROR_CODES,
  PATCH_BEGIN_MARKER,
  PATCH_END_MARKER,
  applyPatchHunks,
  applyPatchInputSchema,
  createApplyPatchTool,
  parsePatch,
  PatchError,
} from './tools/patch/index.js'
export type {
  ApplyPatchInput,
  PatchErrorCode,
  PatchFileOp,
  PatchHunk,
  ParsedPatch,
} from './tools/patch/index.js'
export {
  READ_SESSION_DEFAULT_LIMIT,
  READ_SESSION_ERROR_CODES,
  READ_SESSION_MAX_ENTRIES,
  READ_SESSION_MAX_TEXT_CHARS,
  createReadSessionTool,
  readSessionInputSchema,
  summarizeSessionFrames,
} from './tools/read-session/index.js'
export type {
  ReadSessionInput,
  ReadSessionOutput,
  ReadSessionToolDeps,
  SessionEntry,
} from './tools/read-session/index.js'

// The `task` tool and its runner port (specs/subagents/SPEC.md, card C15):
// exported straight from the subagent module (tools/index.ts is outside this
// card's scope); the composition root builds the host runner over the
// SessionService and registers the tool once the session stack exists.
export {
  SUBAGENT_ERROR_CODES,
  SUBAGENT_FORBIDDEN_TOOLS,
  SUBAGENT_RESULT_TEXT_LIMIT,
  SUBAGENT_TITLE_MAX_CHARS,
  SUBAGENT_TITLE_PREFIX,
  SUBAGENT_EMPTY_TEXT,
  createSubagentTool,
  subagentDefaultToolNames,
  subagentDefaultTitle,
  subagentSessionTitle,
  subagentToolViolations,
  taskInputSchema,
} from './tools/subagent/index.js'
export type {
  SubagentRunInput,
  SubagentRunResult,
  SubagentRunner,
  SubagentToolInfo,
  TaskInput,
} from './tools/subagent/index.js'

// Plan-mode provider tools (specs/tools/builtin.md 〔2026-12-04 补〕):
// exported straight from their module (tools/index.ts is outside this card's
// scope); the composition root registers them once the session stack exists.
export {
  PLAN_MODE_ERROR_CODES,
  PLAN_MODE_PROMPT_LINE,
  createEnterPlanModeTool,
  createExitPlanModeTool,
  enterPlanModeInputSchema,
  exitPlanModeInputSchema,
  withPlanModePromptLine,
} from './tools/plan-mode/index.js'
export type {
  EnterPlanModeInput,
  ExitPlanModeInput,
  SessionModePort,
  SessionModePortSource,
} from './tools/plan-mode/index.js'

// Memory domain (S-09, card R2.7): entry service, `memory` tool, injection.
export * from './memory/index.js'

// Skills (S-08, card R2.6): discovery, enablement, uninstall, progressive
// disclosure and the `skill` tool. The composition root registers the tool
// and passes `skillsPromptSection()` into prompt assembly.
export * from './skills/index.js'

// MCP client domain (S-07, card R2.4): tool projection and the server
// directory service over the injected McpRuntimePort.
export * from './mcp/index.js'
// Excel split engine (specs/excel/SPEC.md, cards R6.2a/R6.2b): pure,
// bytes only through FsPort; hosted by the adapters layer as a built-in server.
export * from './excel/index.js'

// Mail domain engine (specs/mail, S-28): the pure Email Center rules — the
// archive file-name/search engine today; hosted by the adapters layer as the
// built-in email server's tools. Same barrel pattern as the excel engine.
export * from './mail/index.js'

// Learning domain engine (specs/happylearning S-29, R1–R16): the read-only
// Learning Progress rules — config validation, PASSKEY normalization, request
// building, response parsing and error classification. Pure core; the fetch
// adapter and the built-in MCP server arrive in their own cards. Same barrel
// pattern as the excel and mail engines.
export * from './learning/index.js'

// Workflow graph domain (S-10, card R2.8a): diagnostics, the template
// engine, graph validation, the step-plan compiler and the import/export
// document parser. The execution engine, approval pause and the `workflow`
// tool arrive in the next two cards.
export { WORKFLOW_DIAGNOSTIC_CODES, workflowDiagnostic } from './workflow/diagnostics.js'
export type {
  DiagnosticFields,
  WorkflowDiagnostic,
  WorkflowDiagnosticCode,
  WorkflowValidationResult,
} from './workflow/diagnostics.js'
export { parseWorkflowDocument, readRawGraph, isPlainObject, validateRunInput, DEFAULT_STEP_TIMEOUT_MS } from './workflow/model.js'
export type {
  CompiledPlan,
  CompiledStep,
  CompileResult,
  ConditionPlanExpr,
  GotoEdge,
  KnownNode,
  PlanEdge,
  PlanOnFailure,
  PlanPort,
  RawEdgeEntry,
  RawGraph,
  RawNodeEntry,
  TemplateCollectResult,
  TemplateContext,
  TemplateParseResult,
  TemplateRef,
  TemplateRenderResult,
  TemplateSegment,
  ToolSchemaInfo,
  ValidEdge,
  WorkflowDocumentEnvelope,
  WorkflowDocumentParseResult,
} from './workflow/model.js'
export { collectRefs, parseTemplateString, renderTemplate, wholeStringRef } from './workflow/template.js'
export { validateWorkflow } from './workflow/validate.js'
export type { GraphAnalysis } from './workflow/validate.js'
export { compileWorkflow } from './workflow/compile.js'

// S-10 R20〔2026-12-13 补 · 代码审查〕: the run budget judgement — the pure
// half of the workflow `checkBudget` seam (the composition root supplies the
// policy reader and the usage source).
export {
  assessBudget,
  createBudgetCheck,
  DEFAULT_BUDGET_POLICY,
  DEFAULT_BUDGET_WINDOW_MS,
  sumUsageWindow,
} from './workflow/budget.js'
export type { BudgetCheckDeps, BudgetDecision, BudgetLimit, BudgetPolicy, BudgetUsageEvent, BudgetWindowUsage } from './workflow/budget.js'
// R20 宿主接线: the message entries' gate seam and its coded refusal.
export type { BudgetGate } from './session/budget-gate.js'
export { BudgetExhaustedError, assertBudgetOpen } from './session/budget-gate.js'

// Workflow execution (S-10, card R2.8b): the condition truth table, the run
// record store (frames, fold, restart recovery), the execution engine with
// the approval-pause seam, and the WorkflowService behind the server's
// WorkflowRoutesDeps / ScheduleRoutesDeps signatures.
export { evaluateCondition } from './workflow/expr.js'
export type { ResolvedCondition } from './workflow/expr.js'
export { foldRunLog, isTerminalRunStatus, runResource, WorkflowError, WorkflowRunStore } from './workflow/run-store.js'
export type {
  RunFold,
  RunStepFold,
  WorkflowErrorCode,
  WorkflowRunRecord,
  WorkflowRunStoreOptions,
} from './workflow/run-store.js'
export { WorkflowEngine } from './workflow/engine.js'
export type { WorkflowEngineDeps } from './workflow/engine.js'
// R26〔2026-12-15 补〕: the `llm` step body and the model-resolution seam the
// composition root binds to the default-model chat (R11 leg 2).
export { LlmStepRunner } from './workflow/engine-llm.js'
export type {
  LlmStepHooks,
  LlmStepRunnerOptions,
  ResolveModel,
  WorkflowModelResolution,
} from './workflow/engine-llm.js'
export { WorkflowService, WORKFLOWS_ITEM_PREFIX } from './workflow/runner-service.js'
export type { WorkflowCompileResult, WorkflowListQuery, WorkflowServiceDeps } from './workflow/runner-service.js'
export { WORKFLOW_TEMPLATES } from './workflow/engine-templates.js'
// The workflow tool-node catalog (ui-workflow R18 工具, card W6): the route
// source behind GET /api/v1/tools/catalog.
export { workflowToolCatalog } from './workflow/tool-catalog.js'
// AI 搭建 (ui-workflow R30〔2026-12-15 补 · 卡 E5a〕): the authoring service
// behind POST /api/v1/workflows/assist over card E1's model seam.
export { runWorkflowAssist, ASSIST_MAX_ROUNDS } from './workflow/authoring.js'
export type { WorkflowAssistDeps } from './workflow/authoring.js'

// The `workflow` tool and the approval-discovery view (S-10 §工具, card
// R2.8c). The composition root registers the tool after the WorkflowService
// construction (service needs the registry, the tool needs the service).
export {
  createWorkflowTool,
  WORKFLOW_TOOL_TIMEOUT_MS,
  WORKFLOW_TOOL_POLL_MS,
  WorkflowToolInputSchema,
} from './workflow/workflow-tool.js'
export type { WorkflowToolDeps, WorkflowToolInput, WorkflowToolOutput } from './workflow/workflow-tool.js'
export type { PendingRunApproval } from './workflow/engine-execution.js'

// Unattended runs and schedules (S-11, card R2.9): the five trigger rules
// (validation + derived nextFireAt), the ScheduleService behind the server's
// ScheduleRoutesDeps, the delivery-audit ledger, the 15 s tick loop and the
// unattended notification producer. The composition root wires
// `schedules.onRunEvent(frame, trigger)` from the workflow engine's frame
// callbacks; see runs/index.ts.
export * from './runs/index.js'

// Logs (S-14 R21–R26, card R2.11b): the LogService behind GET /logs over the
// injected `LogSource` port — the core never reads the file; the adapters
// provide the JSONL implementation (and the dual-write Logger).
export * from './logs/index.js'

// Data domain (specs/settings R41, 数据设置接线卡): local backup/restore,
// app-data export/import, cache/reset maintenance, WebDAV/坚果云 sync targets
// and the retention enforcement — all over injected ports, no I/O here.
export * from './data/index.js'

// Updates (S-14 R27–R31, card R2.11b): the delegate UpdateService over the
// injected `UpdateBridge` (the desktop shell arrives with S-20; a scripted
// bridge ships for tests).
export * from './updates/index.js'

// Usage (S-15「系统」GET /api/v1/usage,〔2026-12-03 补〕): the per-day /
// per-model token aggregation folded from the session logs over the injected
// `StorePort`, with its incremental cache under one store key.
export * from './translate/index.js'
export * from './usage/index.js'

// Input suggestion (specs/http R47, specs/web R161, card W-A): the one-shot
// prediction service behind POST /sessions/:id/suggest over the injected
// ChatPort — no I/O of its own.
export * from './suggest/index.js'

// Account (specs/account S-24, card R10.4): the local state machine and its
// PKCE/loopback helpers — pure core, all I/O through injected ports.
export * from './account/index.js'

// Plugin packages (S-13, cards R10.1/R10.2): the pure `.ipk` inspection over
// the injected SHA-256 port and the atomic installer over the injected
// Fs/Store/MCP ports, with the install ledger.
export * from './packages/index.js'

// Store (S-12, cards R10.5/R10.6): the signed-catalog fetch/verify pipeline
// over the guarded HTTP port, the config source, and the two-step install
// flow — pure core over injected ports.
export * from './store/index.js'
