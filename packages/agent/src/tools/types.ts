import type { ZodType } from 'zod'

import type { ExecPort, FsPort, HttpPort, Logger, SandboxLevel, StorePort } from '@infinia/v2-protocol'

import type { Capability } from '../permission/index.js'
import type { AskQuestionSpec, QuestionAskResult } from '../questions/broker.js'
import type { ReadFileStateMap } from './internal/read-state.js'

/**
 * Tool framework contracts (plan §3.5, spec S-02 §接口, card R1.7). A tool is
 * a static capability declaration plus an `execute` that reaches the world
 * only through the ports handed to it in `ToolContext` — the core performs no
 * I/O of its own.
 */

/** Everything a running tool may touch: ids, cancellation, logging, ports. */
export interface ToolContext {
  /** Owning session id. */
  sessionId: string
  /** Owning turn id. */
  turnId: string
  /** This invocation's tool-call id. */
  callId: string
  /** Bound workspace root (paths are relative to it). */
  workspaceRoot: string
  /** Additional file references the user granted this session (S-02 概念). */
  grantedPaths: readonly string[]
  /** Aborts when the turn is cancelled; tools must honor it (S-02 R11). */
  signal: AbortSignal
  /** Structured logger scoped to this call. */
  log: Logger
  /**
   * I/O ports, already pruned by the composition root to the session's
   * sandbox level (plan §3.5: "工具拿到的 FsPort 已按沙箱级别裁剪").
   */
  ports: { fs: FsPort; exec: ExecPort; http: HttpPort; store: StorePort }
  /**
   * 〔2026-12-29 补 · 安全审查 / specs/workflow R29〕the owning session's
   * effective sandbox level, re-read per call by the session runner (the same
   * level the ports above are pruned at). Sandbox-bound tools — the
   * `workflow` tool — hand it to their `trigger:"tool"` run, so a
   * model-started run is judged and port-pruned at the session's level and
   * never exceeds its authority. Absent (fakes, direct-tool tests) → tools
   * behave as before; the run falls back to `chat.defaultSandbox`
   * (specs/workflow R19).
   */
  sandboxLevel?: SandboxLevel
  /**
   * The session's question broker (builtin.md §ask-user 〔2026-12-03 补〕),
   * bound by the runner to this call's session/turn ids, frame channel and
   * cancellation signal. Absent → interactive questions are unavailable and
   * the ask-user tool reports `QUESTION_UNAVAILABLE`.
   */
  questions?: ToolQuestionBroker
  /**
   * The session runtime's read-file state (builtin.md 〔2026-12-04 补〕,
   * card C9): what the model has read per file, so the stale-edit guard can
   * refuse unread or changed files on edit-file/write-file. The runner wires
   * one map per session; absent (fakes, direct-tool tests) → the guard is
   * off and the tools behave as before C9.
   */
  readState?: ReadFileStateMap
  /**
   * 〔2026-12-13 · S-10 R22〕the sink for the token usage of model requests
   * this call caused that no session log records — a workflow run's engine
   * binds it to the run log (`run.usage` frames, one per request). Session
   * tool contexts leave it absent: their rounds already write `usage.updated`
   * frames, and a run-caused child session records its own spend (the usage
   * fold attributes the child to the run through the host's origin marker).
   * Absent → the tool must not report.
   */
  reportUsage?: ((usage: { inputTokens: number; outputTokens: number; modelId?: string }) => void) | undefined
}

/** The narrow question surface a tool sees: ask and wait for the outcome. */
export interface ToolQuestionBroker {
  ask(spec: AskQuestionSpec): Promise<QuestionAskResult>
}

/**
 * A tool invocation outcome (S-02 §接口). `ok:true` carries the output that
 * reaches both the `tool.call.completed` event and the model's tool_result;
 * `ok:false` carries a structured UPPER_SNAKE error code plus an English
 * developer message (S-02 R13; user-facing wording is frontend i18n).
 *
 * 〔2026-12-10 · specs/tools 输出约定 / S-07 R23〕`meta` is tool-attached
 * metadata copied verbatim onto `tool.call.completed.payload.meta` (dropped
 * entirely when it serializes over 16 KiB); it is never trimmed, never
 * rewritten and never enters the model context. v1's only producer is the MCP
 * projection; absent → everything behaves as before.
 */
export type ToolResult =
  | { ok: true; output: unknown; meta?: Readonly<Record<string, unknown>> }
  | { ok: false; error: { code: string; message: string } }

/**
 * One model-callable capability unit (S-02 §接口). `target` and `summarize`
 * feed the `tool.call.*` event frames: builtin.md maps them per tool, and the
 * runner falls back to the tool name (R9) when a tool declares neither.
 * `targets` feeds the workspace snapshot hook (S-15 R32): every write-effect
 * tool declares the workspace-relative paths it will create or overwrite, so
 * the runner can save pre-execution baselines before calling `execute`.
 */
export interface Tool<I = unknown> {
  /** Registry key; grammar per S-02 R1 (`^[a-z][a-z0-9-]{0,63}$` for built-ins). */
  name: string
  /** English model-facing description (S-02 R1 area; written fresh, not copied). */
  description: string
  /** Schema the runner validates the model's arguments against (R4). */
  inputSchema: ZodType<I>
  /**
   * Alternative spellings of top-level input fields (SPEC.md R19): before the
   * strict parse the runner renames an unknown key equal (case-insensitively)
   * to an alias to its target field, dropping it when the target is already
   * present. Targets must be real field names; alias keys never replace them.
   */
  aliases?: Readonly<Record<string, string>>
  /** Static capability declaration — the permission decision's input (§3.4). */
  capability: Capability
  /**
   * Concurrency declaration (specs/turn/SPEC.md R38〔2026-12-04 补〕): per
   * input, whether this call may run concurrently with the other calls of one
   * model step. Constant-safe tools return `true` (read-file, list-dir,
   * search, fetch); input-dependent tools decide per call (todo: only its
   * read operation). Method declaration like `capabilityOf` so `Tool<I>`
   * keeps erasing to `Tool<unknown>`. The turn loop never reads this directly
   * — the runner seam's optional `judgeParallel` (S-01 R38) combines it with
   * the judged capability and the sandbox/policy verdict, both runner-side
   * facts. Absent → never parallel.
   */
  concurrentSafe?(input: I): boolean
  /**
   * Model-facing inline budget of a successful output in UTF-8 bytes
   * (SPEC.md R22〔2026-12-04 补〕). When the text the model would see exceeds
   * it and an artifact port is wired, the full text is persisted and the
   * model gets the `<persisted-output>` placeholder instead; otherwise the
   * S-05 trim applies. Absent → 32_768 (the trim threshold itself).
   */
  resultBudgetBytes?: number
  /**
   * Per-call timeout in milliseconds (SPEC.md R23〔2026-12-04 补〕): the
   * runner aborts this call's signal after that many ms and closes the call
   * with `TOOL_TIMEOUT`. Absent → the runner arms no timeout of its own
   * (the turn signal and the tool's internal timeouts stay in charge).
   */
  timeoutMs?: number
  /**
   * Dynamic capability (SPEC.md R21): computes this call's capability from
   * the validated input; the runner uses it for the permission decision and
   * every `effect` field of the `tool.call.*` frames. The static `capability`
   * stays the fallback (validation failures have no input to compute from),
   * the catalog value and the R14 gate's declaration.
   */
  capabilityOf?(input: I): Capability
  /**
   * S-03 R8/R9〔2026-12-13 补 · 代码审查〕: `'command'` declares that the
   * decision key is a shell command string — a composite command (`&&`, `;`,
   * `|`) with no whole-string rule is then judged per subcommand, strictest
   * verdict winning. Absent → the key is judged whole (paths, ids, targets).
   */
  decisionKey?: 'command'
  /** Runs the tool; must honor `ctx.signal` and only touch `ctx.ports`. */
  execute(input: I, ctx: ToolContext): Promise<ToolResult>
  /**
   * One-line English description of this call for the approval card (S-26
   * R4); absent → the runner uses the target. It only changes the text shown
   * on the approval card and the `approval.requested` event — never the
   * decision key.
   */
  approvalLine?(input: I): string
  /** One-line target string for `tool.call.*` payloads (builtin.md mapping). */
  target?(input: I): string
  /**
   * Workspace-relative paths this call will create or overwrite (S-15 R32).
   * Write-effect tools declare it; the runner snapshots each before execute.
   */
  targets?(input: I): string[]
  /** One-line English summary for `tool.call.completed` (capped at 120 by the runner, R9). */
  summarize?(output: unknown): string
}
