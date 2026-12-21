import { JsonValueSchema } from '@infinia/v2-protocol'
import type { ChatMessage, ChatPort, ChatRequest, Clock, ClockTimer, JsonValue, SessionEventInput } from '@infinia/v2-protocol'

import { isPlainObject } from './model.js'
import type { CompiledStep } from './model.js'
import { runUsageFrame } from './engine-frames.js'
import type { FrameBase } from './engine-frames.js'
import { templateContextOf } from './engine-execution.js'
import type { Execution } from './engine-execution.js'
import { renderTemplate } from './template.js'

/**
 * The `llm` step body (S-10 R26〔2026-12-15 补〕, split out of `engine.ts`
 * for the 500-line gate). Renders `prompt`/`system` against the run context,
 * resolves the model through the engine's `resolveModel` dep (the same
 * `ChatPort` seam chat streams through — no second client) and collects the
 * answer text. Usage lands as `run.usage` frames exactly as
 * `ToolContext.reportUsage` records a tool's model spend (S-10 R22), one per
 * `usage` stream event, before the step completes. With a `responseSchema`
 * the answer's `data` is the fence-stripped JSON answer validated against
 * the schema's `required`/`type` keys; a parse/validation failure fails the
 * step `LLM_OUTPUT_INVALID` and applies `onFailure`. Abort, the `timeoutMs`
 * budget and the failure strategies behave exactly as for tool steps; there
 * is no approval pause (an `llm` step has no side effect beyond the call).
 */

/** What an `llm` step needs resolved before it can call the model (R26). */
export interface WorkflowModelResolution {
  chat: ChatPort
  /** The billed model id; rides the step's `run.usage` frames (S-10 R22). */
  modelId: string
  providerId: string
}

/**
 * Engine dep behind `resolveModel` (R26): returns the default-model chat —
 * the composition root binds it to `ProviderService.resolveChat(null)`, the
 * settings `chat.defaultModelId` leg of the R11 chain chat itself uses.
 */
export type ResolveModel = () => Promise<WorkflowModelResolution>

/** What the runner needs from the engine to record a step outcome. */
export interface LlmStepHooks {
  base: (exec: Execution) => FrameBase
  emit: (exec: Execution, frame: SessionEventInput) => Promise<void>
  complete: (exec: Execution, step: CompiledStep, output: JsonValue) => Promise<void>
  fail: (exec: Execution, step: CompiledStep, error: { code: string; message: string }) => void
}

export interface LlmStepRunnerOptions {
  clock: Clock
  /** Absent → every `llm` step fails `UNPROCESSABLE_NO_MODEL`. */
  resolveModel?: ResolveModel | undefined
  hooks: LlmStepHooks
}

/** One vendor-reported usage event worth of the step's model spend. */
interface ReportedUsage {
  inputTokens: number
  outputTokens: number
}

/** The collected model answer: full text plus any usage events seen. */
interface LlmAnswer {
  text: string
  usages: ReportedUsage[]
}

export class LlmStepRunner {
  private readonly clock: Clock
  private readonly resolveModel: ResolveModel | undefined
  private readonly hooks: LlmStepHooks

  constructor(options: LlmStepRunnerOptions) {
    this.clock = options.clock
    this.resolveModel = options.resolveModel
    this.hooks = options.hooks
  }

  /** Runs one `llm` step to completion or failure (R26). */
  async run(exec: Execution, step: CompiledStep): Promise<void> {
    const prompt = textOf(exec, step, step.prompt ?? '', this.hooks)
    if (prompt === null) return
    let system: string | undefined
    if (step.system !== undefined) {
      const renderedSystem = textOf(exec, step, step.system, this.hooks)
      if (renderedSystem === null) return
      system = renderedSystem
    }
    const resolved = await this.resolve(exec, step)
    if (resolved === null) return

    const controller = new AbortController()
    const onRunAbort = (): void => {
      controller.abort()
    }
    if (exec.controller.signal.aborted) controller.abort()
    else exec.controller.signal.addEventListener('abort', onRunAbort, { once: true })
    let timedOut = false
    const timer: ClockTimer = this.clock.setTimeout(() => {
      timedOut = true
      controller.abort()
      this.hooks.fail(exec, step, {
        code: 'STEP_TIMEOUT',
        message: `step "${step.stepId}" timed out after ${step.timeoutMs}ms`,
      })
    }, step.timeoutMs)
    try {
      const answer = await collectAnswer(resolved.chat, requestOf(step, prompt, system), controller.signal)
      if (this.gone(exec, step) || timedOut) return
      // R22/R26: the run records the model it used — one frame per reported
      // request, each before the step's completed frame.
      for (const usage of answer.usages) {
        await this.hooks.emit(
          exec,
          runUsageFrame(this.hooks.base(exec), exec.record.id, {
            inputTokens: usage.inputTokens,
            outputTokens: usage.outputTokens,
            modelId: resolved.modelId,
          }),
        )
      }
      const output = llmOutput(step, answer.text)
      if (!output.ok) {
        this.hooks.fail(exec, step, {
          code: 'LLM_OUTPUT_INVALID',
          message: `step "${step.stepId}": LLM_OUTPUT_INVALID: ${output.message}`,
        })
        return
      }
      await this.hooks.complete(exec, step, output.value)
    } catch (error) {
      if (this.gone(exec, step) || timedOut) return
      const message = error instanceof Error ? error.message : String(error)
      const code =
        typeof (error as { code?: unknown }).code === 'string'
          ? (error as { code: string }).code
          : 'LLM_REQUEST_FAILED'
      this.hooks.fail(exec, step, { code, message: `step "${step.stepId}": ${code}: ${message}` })
    } finally {
      timer.cancel()
      exec.controller.signal.removeEventListener('abort', onRunAbort)
    }
  }

  /** Model resolution (R26): a failed/absent resolver fails the step. */
  private async resolve(exec: Execution, step: CompiledStep): Promise<WorkflowModelResolution | null> {
    if (this.resolveModel === undefined) {
      this.hooks.fail(exec, step, {
        code: 'UNPROCESSABLE_NO_MODEL',
        message: `step "${step.stepId}": UNPROCESSABLE_NO_MODEL: no model resolver is wired for llm steps`,
      })
      return null
    }
    try {
      return await this.resolveModel()
    } catch (error) {
      if (this.gone(exec, step)) return null
      const message = error instanceof Error ? error.message : String(error)
      const code =
        typeof (error as { code?: unknown }).code === 'string'
          ? (error as { code: string }).code
          : 'UNPROCESSABLE_NO_MODEL'
      this.hooks.fail(exec, step, { code, message: `step "${step.stepId}": ${code}: ${message}` })
      return null
    }
  }

  /** True once the step can no longer record an outcome (cancelled/settled). */
  private gone(exec: Execution, step: CompiledStep): boolean {
    return exec.cancelled || exec.states.get(step.stepId) !== 'running'
  }
}

/**
 * Renders one prompt template to text (R26). A whole-string reference keeps
 * its JSON type, so a non-string render is textified the way the template
 * engine stringifies embedded segments (numbers/booleans via String(),
 * objects/arrays via JSON.stringify); null is a resolution failure.
 */
function textOf(exec: Execution, step: CompiledStep, source: string, hooks: LlmStepHooks): string | null {
  const rendered = renderTemplate(source, templateContextOf(exec))
  if (!rendered.ok) {
    hooks.fail(exec, step, { code: rendered.code, message: `step "${step.stepId}": ${rendered.message}` })
    return null
  }
  return asText(rendered.value)
}

function asText(value: JsonValue): string {
  if (typeof value === 'string') return value
  if (typeof value === 'number' || typeof value === 'boolean') return String(value)
  if (value === null) return ''
  return JSON.stringify(value)
}

/** The chat request of one step: system then user text, optional temperature. */
function requestOf(step: CompiledStep, prompt: string, system: string | undefined): ChatRequest {
  const messages: ChatMessage[] = []
  if (system !== undefined) messages.push({ role: 'system', content: [{ type: 'text', text: system }] })
  messages.push({ role: 'user', content: [{ type: 'text', text: prompt }] })
  return { messages, ...(step.temperature !== undefined ? { temperature: step.temperature } : {}) }
}

/** Consumes one stream to its finish, accumulating text and usage events. */
async function collectAnswer(chat: ChatPort, request: ChatRequest, signal: AbortSignal): Promise<LlmAnswer> {
  let text = ''
  const usages: ReportedUsage[] = []
  for await (const event of chat.stream(request, signal)) {
    if (event.type === 'text.delta') text += event.delta
    else if (event.type === 'usage') {
      usages.push({ inputTokens: event.usage.inputTokens, outputTokens: event.usage.outputTokens })
    }
  }
  return { text, usages }
}

/** Parses the answer when a responseSchema is present, else passes text through. */
function llmOutput(step: CompiledStep, text: string): { ok: true; value: JsonValue } | { ok: false; message: string } {
  if (step.responseSchema === undefined) return { ok: true, value: { text } }
  const parsed = parseJsonAnswer(text)
  if (parsed === null) return { ok: false, message: 'the model answer is not valid JSON' }
  const violation = schemaViolation(step.responseSchema, parsed)
  if (violation !== null) return { ok: false, message: violation }
  return { ok: true, value: { text, data: parsed } }
}

/** Strips one optional ``` fence (language tag allowed) and parses the JSON. */
function parseJsonAnswer(text: string): JsonValue | null {
  const trimmed = text.trim()
  const match = /^```[A-Za-z0-9_-]*\s*\n([\s\S]*?)\n?\s*```$/.exec(trimmed)
  const body = match === null ? trimmed : (match[1] ?? trimmed)
  try {
    const parsed = JsonValueSchema.safeParse(JSON.parse(body))
    return parsed.success ? parsed.data : null
  } catch {
    return null
  }
}

/** The R26 validation: the parsed answer must be an object satisfying the schema's `required`/`type` keys. */
function schemaViolation(schema: JsonValue, data: JsonValue): string | null {
  if (!isPlainObject(schema)) return 'the responseSchema is not an object schema'
  if (!isPlainObject(data)) return 'the parsed answer is not a JSON object'
  const properties = isPlainObject(schema.properties) ? schema.properties : {}
  const required = Array.isArray(schema.required) ? schema.required : []
  for (const entry of required) {
    if (typeof entry !== 'string') continue
    if (!(entry in data)) return `the answer is missing required key "${entry}"`
  }
  for (const key of Object.keys(data)) {
    const declaration = properties[key]
    if (!isPlainObject(declaration) || typeof declaration.type !== 'string') continue
    if (!jsonMatchesType(data[key] as JsonValue, declaration.type)) {
      return `answer key "${key}" does not match the declared type "${declaration.type}"`
    }
  }
  return null
}

function jsonMatchesType(value: JsonValue, type: string): boolean {
  switch (type) {
    case 'string':
      return typeof value === 'string'
    case 'number':
      return typeof value === 'number' && Number.isFinite(value)
    case 'integer':
      return typeof value === 'number' && Number.isInteger(value)
    case 'boolean':
      return typeof value === 'boolean'
    case 'object':
      return isPlainObject(value)
    case 'array':
      return Array.isArray(value)
    case 'null':
      return value === null
    default:
      return true
  }
}
