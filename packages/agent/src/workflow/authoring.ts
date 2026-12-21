import type {
  AssistCanvas,
  AssistApplied,
  AssistEvent,
  AssistRequest,
  ChatEvent,
  ChatMessage,
  ChatRequest,
  Clock,
  JsonValue,
  ToolCatalogEntry,
} from '@infinia/v2-protocol'

import { assembleToolCalls } from '../tools/assemble.js'
import type { StreamToolCall } from '../tools/assemble.js'
import { authoringSystemPrompt } from './authoring-prompt.js'
import type { AssistPromptCatalog } from './authoring-prompt.js'
import {
  ASSIST_EDIT_TOOL,
  ASSIST_INSPECT_TOOL,
  ASSIST_TOOLS,
  editArgumentsError,
  inspectCurrentFlow,
  isEditSummary,
  runEditFlow,
  unknownToolAnswer,
} from './authoring-tools.js'
import type { AssistToolAnswer } from './authoring-tools.js'
import type { ToolSchemaInfo } from './model.js'
import type { WorkflowModelResolution } from './engine-llm.js'

/**
 * The AI 协作搭建 service (specs/workflow R28, 2026-12-21 rewrite; its home
 * is this package). `runWorkflowAssist` runs one copilot turn: system prompt
 * + canvas snapshot + diagnostics + history + the user's message through the
 * SAME `ChatPort` seam the `llm` step uses (card E1's `resolveModel` — no
 * second client). The request's `model` (the builder's model picker,
 * ui-workflow R39) selects the chat; absent falls to the settings default
 * model. Exactly the two tools of `authoring-tools.ts` are offered.
 * The round loop is the agent core's tool-call loop shape: the stream is
 * folded with `assembleToolCalls` (the same folder the session turn machine
 * uses — no hand-parsed tool calls), each call executes as a pure closure
 * over the turn's CURRENT canvas and its answer is backfilled as a
 * `tool_result` until the model answers without tool calls.
 *
 * The canvas is collaborative: every successful `edit_flow` lands on the
 * turn's canvas at once and is streamed to the user immediately as
 * `assist.applied` (summary, changed node ids, receipt counts, the complete
 * graph) — there is no proposal to accept. The tools still never write the
 * workflow: persistence is the user's own save. Text streams as
 * `assist.delta`, each call as `assist.tool`; a model/transport failure emits
 * the coded error event and ends the turn; an aborted signal ends the
 * generator quietly (edits already streamed stay on the canvas as undoable
 * steps). Usage is not recorded: the assist stream is request-scoped, no
 * session or run log carries it.
 */

/** Tool-round budget of one assist turn. */
export const ASSIST_MAX_ROUNDS = 12

/** Deps of the assist service; `resolveModel` is card E1's engine seam. */
export interface WorkflowAssistDeps {
  /** Injected clock (agent-package rule: no time reads outside ports). */
  clock: Clock
  /** The workflow tool-node catalog backing prompt + proposal validation. */
  tools?: readonly ToolCatalogEntry[] | undefined
  /**
   * The chat seam for the turn: the request's `model` (the builder's model
   * picker, ui-workflow R39) selects the chat; `undefined` falls to the
   * settings default model. Absent → every turn fails
   * `UNPROCESSABLE_NO_MODEL`, as the engine does.
   */
  resolveModel?: ((modelId: string | undefined) => Promise<WorkflowModelResolution>) | undefined
}

/** One outcome of an executed assist tool call. */
interface AssistToolOutcome {
  /** The model-facing tool_result text (the JSON answer). */
  text: string
  isError: boolean
  /** One-line note for the panel's activity list. */
  detail: string
  /** Set by a successful `edit_flow`: the edit to stream as `assist.applied`. */
  applied?: AssistApplied
}

/**
 * Runs one assist turn to its `assist.done` (or the error event / an abort).
 * Emits in order: `assist.delta` per text chunk, `assist.tool` per call
 * state change, one `assist.applied` right after each successful
 * `edit_flow` and its `done` row, then `assist.done`.
 */
export async function* runWorkflowAssist(
  request: AssistRequest,
  deps: WorkflowAssistDeps,
  signal: AbortSignal,
): AsyncGenerator<AssistEvent> {
  if (deps.resolveModel === undefined) {
    yield errorEvent('UNPROCESSABLE_NO_MODEL', 'no model resolver is wired for workflow assist')
    return
  }
  let resolved
  try {
    resolved = await deps.resolveModel(request.model)
  } catch (error) {
    if (signal.aborted) return
    yield errorEvent(errorCodeOf(error, 'UNPROCESSABLE_NO_MODEL'), errorMessageOf(error))
    return
  }
  // `deps.clock` is part of the agent-package dep shape (no time reads
  // outside ports); today's stream events carry no timestamps, so it stays
  // injected-but-unread rather than accruing a second time source.

  const catalog = deps.tools ?? []
  let canvas: AssistCanvas = request.canvas
  const conversation = openingMessages(request, catalog)
  for (let round = 0; round < ASSIST_MAX_ROUNDS; round += 1) {
    const chatRequest: ChatRequest = { messages: conversation, tools: [...ASSIST_TOOLS] }
    const collected: ChatEvent[] = []
    try {
      for await (const event of resolved.chat.stream(chatRequest, signal)) {
        collected.push(event)
        if (event.type === 'text.delta') yield { type: 'assist.delta', text: event.delta }
      }
    } catch (error) {
      if (signal.aborted) return
      yield errorEvent(errorCodeOf(error, 'LLM_REQUEST_FAILED'), errorMessageOf(error))
      return
    }
    if (signal.aborted) return
    const calls = assembleToolCalls(collected)
    if (calls.length === 0) break
    conversation.push(assistantRoundOf(collected, calls))
    for (const call of calls) {
      yield { type: 'assist.tool', id: call.callId, name: call.name, state: 'calling' }
      const outcome = executeAssistTool(call, canvas, catalog)
      yield {
        type: 'assist.tool',
        id: call.callId,
        name: call.name,
        state: outcome.isError ? 'failed' : 'done',
        detail: outcome.detail,
      }
      conversation.push({
        role: 'tool',
        content: [
          {
            type: 'tool_result',
            callId: call.callId,
            content: [{ type: 'text', text: outcome.text }],
            isError: outcome.isError,
          },
        ],
      })
      if (outcome.applied !== undefined) {
        // The edit lands on the turn's canvas: later calls (and a later
        // `inspect_current_flow`) see it, and the user sees it now.
        canvas = { ...canvas, graph: outcome.applied.graph }
        yield { type: 'assist.applied', ...outcome.applied }
      }
    }
  }
  yield { type: 'assist.done' }
}

/** System prompt + canvas + diagnostics, the history, then the message. */
function openingMessages(request: AssistRequest, catalog: AssistPromptCatalog): ChatMessage[] {
  const system =
    `${authoringSystemPrompt(catalog)}\n\n## Current canvas\n` +
    `${JSON.stringify(canvasSnapshot(request.canvas))}\n\n## Client diagnostics\n` +
    (request.diagnostics === undefined || request.diagnostics.length === 0 ? '(none reported)' : request.diagnostics.map((line) => `- ${line}`).join('\n'))
  const messages: ChatMessage[] = [{ role: 'system', content: [{ type: 'text', text: system }] }]
  for (const turn of request.history) {
    messages.push(
      turn.role === 'user'
        ? { role: 'user', content: [{ type: 'text', text: turn.content }] }
        : { role: 'assistant', content: [{ type: 'text', text: turn.content }] },
    )
  }
  messages.push({ role: 'user', content: [{ type: 'text', text: request.message }] })
  return messages
}

function canvasSnapshot(canvas: AssistCanvas): Record<string, JsonValue> {
  const snapshot: Record<string, JsonValue> = {
    name: canvas.name,
    graph: canvas.graph as JsonValue,
    ...(canvas.selection === undefined ? {} : { selection: canvas.selection }),
  }
  if (canvas.description !== undefined) snapshot['description'] = canvas.description
  return snapshot
}

/** The assistant message of a tool round: its text (if any) + the calls. */
function assistantRoundOf(collected: readonly ChatEvent[], calls: readonly StreamToolCall[]): ChatMessage {
  const content: Extract<ChatMessage, { role: 'assistant' }>['content'] = []
  const text = collected
    .map((event) => (event.type === 'text.delta' ? event.delta : ''))
    .join('')
  if (text !== '') content.push({ type: 'text', text })
  for (const call of calls) {
    content.push({
      type: 'tool_call',
      callId: call.callId,
      name: call.name,
      arguments: call.parse.ok && isRecord(call.parse.input) ? (call.parse.input as Record<string, JsonValue>) : {},
    })
  }
  return { role: 'assistant', content }
}

/** Dispatches one assembled call to its pure implementation. */
function executeAssistTool(
  call: StreamToolCall,
  canvas: AssistCanvas,
  catalog: readonly ToolCatalogEntry[],
): AssistToolOutcome {
  // The catalog entry's schema is the same JSON value the compiler's
  // `ToolSchemaInfo.parameters` narrows (entries always carry object schemas,
  // W6's catalog gate); the cast only recovers that from the wire union.
  const tools: readonly ToolSchemaInfo[] = catalog.map((entry) => ({
    name: entry.name,
    parameters: entry.inputSchema as Record<string, JsonValue>,
  }))
  if (!call.parse.ok) {
    return answerOutcome({ ok: false, errors: [{ code: 'BAD_EDIT', message: `tool arguments are not valid JSON: ${call.parse.reason}` }] })
  }
  const input: unknown = call.parse.input
  if (call.name === ASSIST_INSPECT_TOOL.name) {
    return {
      text: JSON.stringify(inspectCurrentFlow(canvasSnapshot(canvas) as JsonValue)),
      isError: false,
      detail: 'canvas returned',
    }
  }
  if (call.name === ASSIST_EDIT_TOOL.name) {
    const outcome = runEdit(input, canvas, tools)
    return answerOutcome(outcome.answer, outcome.applied)
  }
  return answerOutcome(unknownToolAnswer(call.name))
}

/** `edit_flow`: the argument shape first, then the atomic apply over the current canvas. */
function runEdit(
  input: unknown,
  canvas: AssistCanvas,
  tools: readonly ToolSchemaInfo[],
): { answer: AssistToolAnswer; applied?: AssistApplied } {
  if (!isRecord(input)) {
    return { answer: editArgumentsError('tool arguments must be a JSON object with `summary` and `ops`') }
  }
  if (!isEditSummary(input['summary'])) {
    return { answer: editArgumentsError('summary must be a non-empty string of at most 500 characters') }
  }
  const result = runEditFlow(input['ops'], canvas.graph, tools)
  if (!result.ok) return { answer: result }
  return {
    answer: { ok: true },
    applied: {
      summary: input['summary'],
      changedNodeIds: result.changedNodeIds,
      receipt: result.receipt,
      graph: result.graph,
    },
  }
}

function answerOutcome(answer: AssistToolAnswer, applied?: AssistApplied): AssistToolOutcome {
  if (answer.ok) {
    return {
      text: JSON.stringify(answer),
      isError: false,
      detail: applied === undefined ? 'ok' : applied.summary.slice(0, 200),
      ...(applied === undefined ? {} : { applied }),
    }
  }
  const first = answer.errors[0]
  const detail = first === undefined ? 'failed' : `${first.code}: ${first.message}`.slice(0, 200)
  return { text: JSON.stringify(answer), isError: true, detail }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** The coded failure event: the existing `{code,message}` error shape. */
function errorEvent(code: string, message: string): AssistEvent {
  return { type: 'error', error: { code, message } }
}

function errorCodeOf(error: unknown, fallback: string): string {
  return typeof (error as { code?: unknown }).code === 'string' ? (error as { code: string }).code : fallback
}

function errorMessageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}
