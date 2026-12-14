import type { LanguageModelV3GenerateResult, LanguageModelV3StreamPart } from '@ai-sdk/provider'
import { type LanguageModelMiddleware } from 'ai'

/**
 * Text-form tool-call middleware (S-06 R3.1, 2026-12-03 改). Some endpoints
 * (observed on DeepSeek) answer a native `tools` request by writing the tool
 * call as TEXT MARKUP inside `content` instead of `tool_calls` deltas, so the
 * markup would be shown to the user as the answer and no tool would run. This
 * middleware re-extracts such calls at the provider-stream boundary and is
 * applied to every model regardless of vendor (detection is content-driven).
 *
 * Supported forms:
 *  - DSML (as captured in `fixtures/deepseek-dsml-calls.txt`):
 *    `<｜｜DSML｜｜ calls>…<｜｜DSML｜｜ invoke name="T">…<｜｜DSML｜｜ parameter
 *    name="P" string="true|false">V</…parameter>…</…invoke>…</…calls>`, with
 *    U+FF5C full-width bars. The `tool_calls` spelling, a missing space and the
 *    single-bar form `<｜DSML｜calls>` are accepted too.
 *  - JSON: `<tool-call>` / `<tool_call>` (optional `name="T"` attribute) whose
 *    body is `{"name":…,"arguments":{…}}`, or the arguments object itself when
 *    the attribute is present. Several sibling blocks are allowed.
 *
 * Conversion contract: a parsed block is swallowed (no text emitted) and
 * emitted as `tool-input-start/delta/end` + `tool-call` stream parts; the
 * `finish` reason `stop` is rewritten to `tool-calls`. Ordinary text around
 * the markup stays as text; an unparsable closed block, an unclosed block or a
 * buffer over the 64 KB cap is released unchanged as text — model output is
 * never dropped.
 *
 * Modified from the design of Cherry Studio's
 * `src/main/ai/runtime/aiSdk/params/features/deepseekDsmlParserPlugin.ts`
 * (AGPL-3.0, CherryHQ/cherry-studio tag v2.2.6); recorded in
 * `third_party/port-manifest.json`. Written against the Infinia `ChatPort`
 * contract: both text forms, our own parser, and release-as-text failure paths.
 */

/** One parsed text-form tool call: JSON arguments as an object. */
interface ParsedTextToolCall {
  readonly toolName: string
  readonly args: Record<string, unknown>
}

/** Capture state while a block's body is being buffered. */
interface BlockState {
  readonly opener: string
  readonly kind: 'dsml' | 'json'
  /** Form B only: the tag's `name="…"` attribute, '' when absent. */
  readonly nameAttribute: string
}

/** Where a complete opener starts/ends inside a pending buffer. */
interface OpenerHit {
  readonly index: number
  readonly end: number
  readonly opener: string
  readonly kind: 'dsml' | 'json'
  readonly nameAttribute: string
}

const SWALLOW_BUFFER_LIMIT = 64 * 1024

/** Full-width bar (U+FF5C); the double-bar captured form and the single-bar variant. */
const BARS = '[｜]{1,2}'

/** Form A. Whitespace before the tag word is optional; `calls` and `tool_calls`
 * are both accepted (ours differs from the upstream reference, which only
 * matched `tool_calls` without a space). */
const DSML_OPENER = new RegExp(`<${BARS}DSML${BARS} ?(?:tool_)?calls>`)
const DSML_CLOSER = new RegExp(`</${BARS}DSML${BARS} ?(?:tool_)?calls>`)
const DSML_INVOKE = new RegExp(
  `<${BARS}DSML${BARS} ?invoke +name="([^"]+)">([\\s\\S]*?)</${BARS}DSML${BARS} ?invoke>`,
  'g',
)
const DSML_PARAMETER = new RegExp(
  `<${BARS}DSML${BARS} ?parameter +name="([^"]+)"(?: +string="(true|false)")?>([\\s\\S]*?)</${BARS}DSML${BARS} ?parameter>`,
  'g',
)

/** Form B: `<tool-call>` / `<tool_call>`, optional name attribute. */
const JSON_OPENER = /<tool[_-]call(?: +name="([^"]*)")?>/
const JSON_CLOSER = /<\/tool[_-]call>/

/** The literal opener strings a still-incomplete suffix may grow into. */
const OPENERS: readonly string[] = (() => {
  const out: string[] = ['<tool-call>', '<tool_call>']
  for (const bars of ['｜｜', '｜']) {
    for (const space of [' ', '']) {
      for (const name of ['calls', 'tool_calls']) {
        out.push(`<${bars}DSML${bars}${space}${name}>`)
      }
    }
  }
  return out
})()

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** Parse one DSML `calls` block body into tool calls (order preserved). */
function parseDsmlBlock(body: string): ParsedTextToolCall[] {
  const calls: ParsedTextToolCall[] = []
  DSML_INVOKE.lastIndex = 0
  let invoke: RegExpExecArray | null
  while ((invoke = DSML_INVOKE.exec(body)) !== null) {
    const args: Record<string, unknown> = {}
    const inner = invoke[2] ?? ''
    DSML_PARAMETER.lastIndex = 0
    let parameter: RegExpExecArray | null
    while ((parameter = DSML_PARAMETER.exec(inner)) !== null) {
      const name = parameter[1] ?? ''
      // Absent `string` attribute behaves like the upstream reference: string.
      const isString = parameter[2] !== 'false'
      const raw = parameter[3] ?? ''
      if (isString) {
        args[name] = raw
      } else {
        try {
          args[name] = JSON.parse(raw) as unknown
        } catch {
          args[name] = raw
        }
      }
    }
    calls.push({ toolName: invoke[1] ?? '', args })
  }
  return calls
}

/** Parse one JSON-form block body; `nameAttribute` is the tag's `name="…"`. */
function parseJsonBlock(body: string, nameAttribute: string): ParsedTextToolCall | null {
  let parsed: unknown
  try {
    parsed = JSON.parse(body) as unknown
  } catch {
    return null
  }
  if (!isRecord(parsed)) return null
  if (nameAttribute !== '') return { toolName: nameAttribute, args: parsed }
  const name = parsed['name']
  if (typeof name !== 'string' || name === '') return null
  const args = parsed['arguments']
  if (!isRecord(args)) return null
  return { toolName: name, args }
}

/**
 * Earliest position whose suffix could still grow into an opener, or -1. Held
 * back across chunk boundaries so an opening tag split mid-tag is detected.
 */
function partialOpenerStart(text: string): number {
  let earliest = -1
  for (const opener of OPENERS) {
    const max = Math.min(text.length, opener.length - 1)
    for (let length = max; length > 0; length -= 1) {
      if (opener.startsWith(text.slice(text.length - length))) {
        const start = text.length - length
        if (earliest === -1 || start < earliest) earliest = start
        break
      }
    }
  }
  // Form B with a name attribute: `<tool-call … name="` still unclosed.
  const attribute = /(?:^|[\s\S]*?<tool[_-]call)(?: +name="[^"]*)?$/.exec(text)
  if (attribute !== null) {
    const start = text.length - attribute[0].length
    if (earliest === -1 || start < earliest) earliest = start
  }
  return earliest
}

function findOpener(text: string): OpenerHit | null {
  const dsml = DSML_OPENER.exec(text)
  const json = JSON_OPENER.exec(text)
  const dsmlIndex = dsml?.index ?? Number.POSITIVE_INFINITY
  const jsonIndex = json?.index ?? Number.POSITIVE_INFINITY
  if (dsml !== null && dsmlIndex <= jsonIndex) {
    return { index: dsml.index, end: dsml.index + dsml[0].length, opener: dsml[0], kind: 'dsml', nameAttribute: '' }
  }
  if (json !== null) {
    return {
      index: json.index,
      end: json.index + json[0].length,
      opener: json[0],
      kind: 'json',
      nameAttribute: json[1] ?? '',
    }
  }
  return null
}

/** Parse a completed block body; [] when nothing usable parsed out of it. */
function parseBlock(state: BlockState, body: string): ParsedTextToolCall[] {
  if (state.kind === 'json') {
    const call = parseJsonBlock(body, state.nameAttribute)
    return call === null ? [] : [call]
  }
  return parseDsmlBlock(body)
}

export function createTextToolCallsMiddleware(): LanguageModelMiddleware {
  let callSeq = 0
  const nextCallId = (): string => `text-tool-${(callSeq += 1)}`

  return {
    specificationVersion: 'v3',

    wrapStream: async ({ doStream }) => {
      const { stream, ...rest } = await doStream()

      let pending = ''
      let block: BlockState | null = null
      let blockBody = ''
      let activeTextId: string | null = null
      let extractedToolCalls = false

      const emitText = (
        controller: TransformStreamDefaultController<LanguageModelV3StreamPart>,
        textId: string,
        delta: string,
      ): void => {
        if (delta !== '') controller.enqueue({ type: 'text-delta', id: textId, delta })
      }

      const emitCalls = (
        controller: TransformStreamDefaultController<LanguageModelV3StreamPart>,
        calls: readonly ParsedTextToolCall[],
      ): void => {
        for (const call of calls) {
          const id = nextCallId()
          const inputJson = JSON.stringify(call.args)
          controller.enqueue({ type: 'tool-input-start', id, toolName: call.toolName })
          controller.enqueue({ type: 'tool-input-delta', id, delta: inputJson })
          controller.enqueue({ type: 'tool-input-end', id })
          controller.enqueue({ type: 'tool-call', toolCallId: id, toolName: call.toolName, input: inputJson })
        }
        extractedToolCalls = true
      }

      /** Handle a closed block: parse it, or release the markup as text. */
      const handleClosedBlock = (
        controller: TransformStreamDefaultController<LanguageModelV3StreamPart>,
        state: BlockState,
        body: string,
        closer: string,
      ): void => {
        const calls = parseBlock(state, body)
        if (calls.length === 0) emitText(controller, activeTextId ?? 'text-tool-calls', state.opener + body + closer)
        else emitCalls(controller, calls)
      }

      /** Release any buffered markup/text at end-of-stream (never drop it). */
      const flushBuffers = (controller: TransformStreamDefaultController<LanguageModelV3StreamPart>): void => {
        const textId = activeTextId ?? 'text-tool-calls'
        if (block !== null) {
          emitText(controller, textId, block.opener + blockBody)
          block = null
          blockBody = ''
        }
        if (pending !== '') {
          emitText(controller, textId, pending)
          pending = ''
        }
      }

      const drainPending = (
        controller: TransformStreamDefaultController<LanguageModelV3StreamPart>,
        textId: string,
      ): void => {
        for (;;) {
          if (block !== null) {
            const closer = (block.kind === 'dsml' ? DSML_CLOSER : JSON_CLOSER).exec(blockBody)
            if (closer !== null) {
              const body = blockBody.slice(0, closer.index)
              const remainder = blockBody.slice(closer.index + closer[0].length)
              handleClosedBlock(controller, block, body, closer[0])
              block = null
              blockBody = ''
              pending = remainder
              continue
            }
            if (blockBody.length > SWALLOW_BUFFER_LIMIT) {
              // Never drop model output: release what was buffered so far.
              emitText(controller, textId, block.opener + blockBody)
              block = null
              blockBody = ''
            }
            return
          }
          const hit = findOpener(pending)
          if (hit !== null) {
            emitText(controller, textId, pending.slice(0, hit.index))
            // The remainder of the buffer is the body this block starts with.
            block = { opener: hit.opener, kind: hit.kind, nameAttribute: hit.nameAttribute }
            blockBody = pending.slice(hit.end)
            pending = ''
            continue
          }
          const hold = partialOpenerStart(pending)
          if (hold >= 0) {
            emitText(controller, textId, pending.slice(0, hold))
            pending = pending.slice(hold)
          } else {
            emitText(controller, textId, pending)
            pending = ''
          }
          return
        }
      }

      return {
        stream: stream.pipeThrough(
          new TransformStream<LanguageModelV3StreamPart, LanguageModelV3StreamPart>({
            transform(chunk, controller) {
              if (chunk.type === 'text-start') {
                activeTextId = chunk.id
                controller.enqueue(chunk)
                return
              }
              if (chunk.type === 'text-end') {
                // An unclosed block or held-back prefix is released as text.
                flushBuffers(controller)
                controller.enqueue(chunk)
                return
              }
              if (chunk.type === 'finish') {
                controller.enqueue(
                  extractedToolCalls && chunk.finishReason.unified === 'stop'
                    ? { ...chunk, finishReason: { ...chunk.finishReason, unified: 'tool-calls' } }
                    : chunk,
                )
                return
              }
              if (chunk.type !== 'text-delta') {
                controller.enqueue(chunk)
                return
              }
              if (activeTextId === null) activeTextId = chunk.id
              if (block !== null) blockBody += chunk.delta
              else pending += chunk.delta
              drainPending(controller, chunk.id)
            },
            flush(controller) {
              flushBuffers(controller)
            },
          }),
        ),
        ...rest,
      }
    },

    wrapGenerate: async ({ doGenerate }) => {
      const result = await doGenerate()
      let sawToolCall = false
      const content: LanguageModelV3GenerateResult['content'] = []
      for (const part of result.content) {
        if (part.type !== 'text') {
          content.push(part)
          continue
        }
        const pieces: LanguageModelV3GenerateResult['content'] = []
        let plain = ''
        let cursor = 0
        let foundBlock = false
        while (cursor < part.text.length) {
          const opener = findOpener(part.text.slice(cursor))
          if (opener === null) {
            plain += part.text.slice(cursor)
            break
          }
          plain += part.text.slice(cursor, cursor + opener.index)
          const afterOpener = cursor + opener.end
          const rest = part.text.slice(afterOpener)
          const closer = (opener.kind === 'dsml' ? DSML_CLOSER : JSON_CLOSER).exec(rest)
          if (closer === null) {
            plain += opener.opener
            cursor = afterOpener
            continue
          }
          const body = rest.slice(0, closer.index)
          cursor = afterOpener + closer.index + closer[0].length
          const state: BlockState = { opener: opener.opener, kind: opener.kind, nameAttribute: opener.nameAttribute }
          const calls = parseBlock(state, body)
          if (calls.length === 0) {
            plain += opener.opener + body + closer[0]
            continue
          }
          if (plain !== '') {
            pieces.push({ type: 'text', text: plain })
            plain = ''
          }
          for (const call of calls) {
            pieces.push({
              type: 'tool-call',
              toolCallId: nextCallId(),
              toolName: call.toolName,
              input: JSON.stringify(call.args),
            })
          }
          foundBlock = true
        }
        if (!foundBlock) {
          // Untouched passthrough keeps the original part identity.
          content.push(part)
          continue
        }
        if (plain !== '') pieces.push({ type: 'text', text: plain })
        content.push(...pieces)
        sawToolCall = true
      }
      if (!sawToolCall) return result
      return {
        ...result,
        content,
        finishReason:
          result.finishReason.unified === 'stop'
            ? { ...result.finishReason, unified: 'tool-calls' }
            : result.finishReason,
      }
    },
  }
}
