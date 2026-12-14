import { asNumber, asRecord, asString } from './json.js'

/**
 * Anthropic-compatible stream compatibility at the fetch boundary (S-06 R23,
 * 2026-12-04 补). Several Anthropic-compatible gateways (GLM / DeepSeek over the
 * Anthropic protocol, proxies) emit slightly non-conforming SSE that the strict
 * `@ai-sdk/anthropic` chunk schema rejects or silently drops. This module
 * rewrites individual SSE frames before the body reaches the SDK — chunk by
 * chunk, never buffering the whole stream — and passes everything it cannot
 * attribute through byte-identically.
 *
 * Upstream notice (recorded in third_party/port-manifest.json, upstream
 * "zcode", Apache-2.0, commit a4b4445141eb7d3b3e99eada9292775383bfc44e): the
 * SSE frame plumbing and the signature-synthesis state machine are adapted from
 * `apps/zcode-cli/packages/adapters/src/model/anthropic-stream-compat.ts` (the
 * frame-separator pattern, the partial-frame buffer + flush handling, the
 * multi-line `data:` reader, and the pending-signature / suppressed-index
 * decide-frame shape); the server-tool rewrite rules (known-names list, mcp
 * block shapes, default server_name, unpaired-result drop by index) are adapted
 * from `.../model/provider-builtin-tool-compat/compat.ts`. Not taken from
 * upstream: the markdown rendered-copy removal, the non-streaming JSON rewrite
 * path, the request-body rewrites and the memory-selector helpers (out of C32
 * scope); the Infinia `json.ts` narrowing helpers replace the upstream
 * safeRecord/safeParseRecord pair, and the default server_name value is this
 * project's own.
 */

/** The server_name stamped onto rewritten provider-executed server tools. */
export const PROVIDER_SERVER_TOOL_SERVER_NAME = 'infinia-provider-builtin'

/**
 * `server_tool_use` names the installed `@ai-sdk/anthropic` 3.0.81 parses
 * natively (measured in its doStream chunk handler, 2026-12-04); anything else
 * is silently dropped by the SDK, so the compat layer rewrites it into the
 * natively supported provider-executed `mcp_tool_use` block.
 */
const SDK_KNOWN_SERVER_TOOL_NAMES: ReadonlySet<string> = new Set([
  'web_fetch',
  'web_search',
  'code_execution',
  'text_editor_code_execution',
  'bash_code_execution',
  'tool_search_tool_regex',
  'tool_search_tool_bm25',
  'advisor',
])

/** Blank-line frame separators; \r\n\r\n must win over \n\n. */
const SSE_FRAME_SEPARATOR = /\r\n\r\n|\n\n|\r\r/

/**
 * Per-message rewrite state; cleared on every `message_start` so nothing leaks
 * across messages (S-06 R23).
 */
interface CompatState {
  /** thinking block index → signature seen in `content_block_start` only. */
  readonly pendingSignatures: Map<number, string>
  /** Server tool call ids seen this message that still await their result. */
  readonly pendingResultIds: Set<string>
  /** Block indexes dropped wholesale (unpaired result blocks). */
  readonly suppressedIndexes: Set<number>
}

function createState(): CompatState {
  return {
    pendingSignatures: new Map(),
    pendingResultIds: new Set(),
    suppressedIndexes: new Set(),
  }
}

/**
 * Wrap a response so event-stream bodies flow through the compat rewrite; any
 * other response (JSON error bodies, business bodies, other content types) is
 * returned untouched. The stale `content-length`/`content-encoding` headers no
 * longer match the rewritten body and are removed. HTTP errors and in-stream
 * error frames are never swallowed (S-06 R23: only content blocks of
 * established event-stream responses are rewritten).
 */
export function rewriteAnthropicEventStreamResponse(response: Response): Response {
  if (response.headers.get('content-type')?.toLowerCase().includes('event-stream') !== true) {
    return response
  }
  const body = response.body
  if (body === null) return response
  const headers = new Headers(response.headers)
  headers.delete('content-length')
  headers.delete('content-encoding')
  return new Response(body.pipeThrough(createAnthropicStreamCompatTransform()), {
    headers,
    status: response.status,
    statusText: response.statusText,
  })
}

/** A chunk-by-chunk SSE rewriter; partial frames stay buffered between chunks. */
export function createAnthropicStreamCompatTransform(): TransformStream<Uint8Array, Uint8Array> {
  const decoder = new TextDecoder()
  const encoder = new TextEncoder()
  const state = createState()
  let pending = ''
  const emit = (frames: readonly string[], controller: TransformStreamDefaultController<Uint8Array>): void => {
    for (const frame of frames) controller.enqueue(encoder.encode(frame))
  }
  const drain = (input: string, controller: TransformStreamDefaultController<Uint8Array>): string => {
    let rest = input
    for (;;) {
      const match = SSE_FRAME_SEPARATOR.exec(rest)
      if (match === null) return rest
      const separator = match[0] ?? ''
      const frame = rest.slice(0, match.index)
      rest = rest.slice(match.index + separator.length)
      emit(rewriteFrame(frame, separator, state), controller)
    }
  }
  return new TransformStream<Uint8Array, Uint8Array>({
    transform(chunk, controller) {
      pending += decoder.decode(chunk, { stream: true })
      pending = drain(pending, controller)
    },
    flush(controller) {
      pending += decoder.decode()
      pending = drain(pending, controller)
      // A trailing frame without its blank line still goes through the rewrite;
      // a synthetic frame inserted before it carries its own separator.
      if (pending.length > 0) emit(rewriteFrame(pending, '', state), controller)
    },
  })
}

/**
 * Rewrite one complete SSE frame (without its separator). Returns 0..2 output
 * frames, each including the original separator: none for a dropped frame, two
 * when a synthetic `signature_delta` precedes a `content_block_stop`.
 */
function rewriteFrame(frame: string, separator: string, state: CompatState): string[] {
  const data = readSseData(frame)
  if (data === undefined) return [frame + separator]
  let parsed: unknown
  try {
    parsed = JSON.parse(data)
  } catch {
    return [frame + separator] // non-JSON frame ([DONE], keepalive garbage): byte-identical
  }
  const record = asRecord(parsed)
  if (record === null) return [frame + separator]

  const type = asString(record['type'])
  if (type === 'message_start') {
    // State belongs to one assistant message only (S-06 R23).
    state.pendingSignatures.clear()
    state.pendingResultIds.clear()
    state.suppressedIndexes.clear()
    return [frame + separator]
  }

  const index = asNumber(record['index'])
  if (index === null) return [frame + separator]

  // A suppressed block (unpaired result) drops its start, deltas and stop.
  if (state.suppressedIndexes.has(index)) {
    if (type === 'content_block_stop') state.suppressedIndexes.delete(index)
    return []
  }

  if (type === 'content_block_start') {
    const block = asRecord(record['content_block'])
    if (block !== null) {
      const rewritten = decideBlockStart(block, index, frame, separator, state)
      if (rewritten !== undefined) return rewritten
    }
  }

  if (
    type === 'content_block_delta' &&
    asString(asRecord(record['delta'])?.['type']) === 'signature_delta'
  ) {
    // A native signature arrived: drop the pending one, never synthesise twice.
    state.pendingSignatures.delete(index)
  }

  if (type === 'content_block_stop') {
    const signature = state.pendingSignatures.get(index)
    state.pendingSignatures.delete(index)
    if (signature !== undefined) {
      // The SDK only reads thinking signatures from `signature_delta` deltas
      // (measured 2026-12-04); a signature carried in content_block_start is
      // stripped by its schema, so project it as the standard delta before the
      // stop frame. Order of start → thinking deltas → synthetic → stop is kept.
      return [signatureDeltaFrame(index, signature, separator), frame + separator]
    }
  }

  return [frame + separator]
}

/** `content_block_start` rewrites; `undefined` = pass the frame through. */
function decideBlockStart(
  block: Record<string, unknown>,
  index: number,
  frame: string,
  separator: string,
  state: CompatState,
): string[] | undefined {
  const blockType = asString(block['type'])
  if (blockType === 'thinking') {
    const signature = asString(block['signature'])
    if (signature !== null && signature.length > 0) state.pendingSignatures.set(index, signature)
    return undefined
  }
  if (blockType === 'server_tool_use') {
    const id = asString(block['id'])
    const name = asString(block['name'])
    // Known names parse natively (guarded passthrough); unknown names are
    // silently dropped by the SDK, so rewrite into the native mcp shape.
    if (id !== null && name !== null && !SDK_KNOWN_SERVER_TOOL_NAMES.has(name)) {
      state.pendingResultIds.add(id)
      return [rewrittenFrame(frame, separator, index, mcpToolUseBlock(block))]
    }
    return undefined
  }
  if (blockType === 'mcp_tool_use') {
    const id = asString(block['id'])
    if (id !== null) {
      state.pendingResultIds.add(id)
      // The SDK schema requires server_name; gateways have been observed to
      // omit it (stream fails with a TypeValidationError).
      if (asString(block['server_name']) === null) {
        return [
          rewrittenFrame(frame, separator, index, {
            ...block,
            server_name: PROVIDER_SERVER_TOOL_SERVER_NAME,
          }),
        ]
      }
    }
    return undefined
  }
  if (blockType === 'mcp_tool_result') {
    const toolUseId = asString(block['tool_use_id'])
    if (toolUseId === null || !state.pendingResultIds.has(toolUseId)) {
      // The SDK dereferences the call record by id and throws a TypeError on an
      // unpaired mcp_tool_result, killing the whole stream: drop the block.
      state.suppressedIndexes.add(index)
      return []
    }
    state.pendingResultIds.delete(toolUseId)
    return undefined
  }
  if (blockType === 'tool_result') {
    const toolUseId = asString(block['tool_use_id'])
    if (toolUseId !== null && state.pendingResultIds.delete(toolUseId)) {
      // A bare tool_result paired with a (rewritten or native) server call is
      // that call's result; the SDK rejects the bare shape outright.
      return [rewrittenFrame(frame, separator, index, mcpToolResultBlock(block))]
    }
    state.suppressedIndexes.add(index)
    return []
  }
  return undefined
}

/**
 * Re-serialize a `content_block_start` frame with a rewritten `content_block`,
 * keeping the frame's own line endings and separator.
 */
function rewrittenFrame(
  frame: string,
  separator: string,
  index: number,
  block: Record<string, unknown>,
): string {
  const lineEnding = frame.includes('\r\n') ? '\r\n' : frame.includes('\r') ? '\r' : '\n'
  const data = JSON.stringify({ type: 'content_block_start', index, content_block: block })
  return `event: content_block_start${lineEnding}data: ${data}${separator}`
}

/** Shape accepted by the SDK's `mcp_tool_use` schema (input/server_name filled). */
function mcpToolUseBlock(block: Record<string, unknown>): Record<string, unknown> {
  return {
    type: 'mcp_tool_use',
    id: block['id'],
    name: block['name'],
    input: block['input'] ?? {},
    server_name: asString(block['server_name']) ?? PROVIDER_SERVER_TOOL_SERVER_NAME,
  }
}

/** Shape accepted by the SDK's `mcp_tool_result` schema (text-block content). */
function mcpToolResultBlock(block: Record<string, unknown>): Record<string, unknown> {
  return {
    type: 'mcp_tool_result',
    tool_use_id: block['tool_use_id'],
    is_error: block['is_error'] === true,
    content: mcpResultContent(block['content']),
  }
}

function mcpResultContent(content: unknown): Array<{ type: 'text'; text: string }> {
  if (typeof content === 'string') return [{ type: 'text', text: content }]
  if (Array.isArray(content)) {
    return content.map((item) => {
      const record = asRecord(item)
      if (record !== null && record['type'] === 'text' && typeof record['text'] === 'string') {
        return { type: 'text', text: record['text'] }
      }
      return { type: 'text', text: typeof item === 'string' ? item : JSON.stringify(item) }
    })
  }
  return [{ type: 'text', text: content === undefined || content === null ? '' : JSON.stringify(content) }]
}

/** The synthetic `signature_delta` frame; keeps the stream's own line endings. */
function signatureDeltaFrame(index: number, signature: string, separator: string): string {
  // A trailing frame has no separator of its own; the synthetic frame then
  // carries the default `\n\n` so the original frame stays last and unpadded.
  const frameSeparator = separator === '' ? '\n\n' : separator
  const lineEnding = frameSeparator === '\r\n\r\n' ? '\r\n' : frameSeparator === '\r\r' ? '\r' : '\n'
  const data = JSON.stringify({
    type: 'content_block_delta',
    index,
    delta: { type: 'signature_delta', signature },
  })
  return `event: content_block_delta${lineEnding}data: ${data}${frameSeparator}`
}

/** Join a frame's `data:` lines (SSE multi-line data) into one payload. */
function readSseData(frame: string): string | undefined {
  const dataLines: string[] = []
  for (const rawLine of frame.split(/\r\n|\n|\r/)) {
    if (!rawLine.startsWith('data:')) continue
    let value = rawLine.slice('data:'.length)
    if (value.startsWith(' ')) value = value.slice(1)
    dataLines.push(value)
  }
  return dataLines.length === 0 ? undefined : dataLines.join('\n')
}
