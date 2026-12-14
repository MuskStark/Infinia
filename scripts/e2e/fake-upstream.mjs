// Fake OpenAI-compatible upstream for the R2.14 smoke (`scripts/e2e-v2.mjs`).
// Written from specs/providers/SPEC.md S-06 (wire-format samples E1/E2/E3) —
// not taken from any earlier implementation. Node built-ins only.
//
// Behaviour (per POST /v1/chat/completions, request body inspected):
//   1. The last user text containing `__RATE_LIMIT__` → the FIRST such
//      request answers 429 with `retry-after: 1`; later ones succeed (R6
//      retry observation: the script asserts ≥ 2 requests per marker).
//   2. The last user text containing `__ASK__` (builtin.md §ask-user smoke):
//      round 1 streams one `ask-user` tool call (two choices, single choice),
//      round 2 (the tool result arrived) a plain text completion.
//   3. A request carrying a `role:"tool"` message (S-06 E3: the tool result
//      wire shape) → a plain text completion (round 2).
//   4. Anything else → a text preamble plus one `run-command` tool call
//      streamed as `tool_calls` deltas (round 1, S-06 E2).
//
// Control surface: `GET /__requests` answers `{ total, byMarker }` so the
// script can observe how many requests arrived; `Authorization: Bearer <key>`
// is required with the key given at startup.

import { createServer } from 'node:http'

const RATE_MARKER = '__RATE_LIMIT__'
const ASK_MARKER = '__ASK__'
const TOOL_NAME = 'run-command'
const TOOL_ARGUMENTS = JSON.stringify({
  command: "printf 'infinia e2e smoke file' > e2e-smoke.txt",
})
const ASK_ARGUMENTS = JSON.stringify({
  question: 'Which layout should the report use?',
  choices: [
    { id: 'layout-a', label: 'Layout A' },
    { id: 'layout-b', label: 'Layout B' },
  ],
})
const ROUND1_TEXT = ['Creating', ' the smoke file.']
const ROUND2_TEXT = ['The smoke file is written.', ' Turn complete.']
const ASK_ROUND2_TEXT = ['Using Layout A then.', ' Turn complete.']
const USAGE = { prompt_tokens: 12, completion_tokens: 7 }

/** One SSE `data:` frame followed by the blank line. */
function data(res, payload) {
  res.write(`data: ${JSON.stringify(payload)}\n\n`)
}

function chunk(delta, finishReason) {
  return {
    id: 'chatcmpl-e2e',
    object: 'chat.completion.chunk',
    choices: [{ index: 0, delta, finish_reason: finishReason ?? null }],
  }
}

async function readBody(req) {
  const chunks = []
  for await (const piece of req) chunks.push(piece)
  return JSON.parse(Buffer.concat(chunks).toString('utf8'))
}

function lastUserText(body) {
  for (let i = body.messages.length - 1; i >= 0; i -= 1) {
    const message = body.messages[i]
    if (message.role !== 'user') continue
    if (typeof message.content === 'string') return message.content
    if (Array.isArray(message.content)) {
      return message.content.map((part) => (typeof part === 'string' ? part : (part.text ?? ''))).join('')
    }
  }
  return ''
}

function streamText(res, pieces) {
  data(res, chunk({ role: 'assistant' }))
  for (const piece of pieces) data(res, chunk({ content: piece }))
  data(res, chunk({}, 'stop'))
  data(res, { id: 'chatcmpl-e2e', object: 'chat.completion.chunk', choices: [], usage: USAGE })
  res.write('data: [DONE]\n\n')
  res.end()
}

function streamToolCall(res, name = TOOL_NAME, argumentsText = TOOL_ARGUMENTS) {
  data(res, chunk({ role: 'assistant' }))
  for (const piece of ROUND1_TEXT) data(res, chunk({ content: piece }))
  data(res, chunk({ tool_calls: [{ index: 0, id: 'call_e2e_1', type: 'function', function: { name, arguments: '' } }] }))
  data(res, chunk({ tool_calls: [{ index: 0, function: { arguments: argumentsText.slice(0, 12) } }] }))
  data(res, chunk({ tool_calls: [{ index: 0, function: { arguments: argumentsText.slice(12) } }] }))
  data(res, chunk({}, 'tool_calls'))
  data(res, { id: 'chatcmpl-e2e', object: 'chat.completion.chunk', choices: [], usage: USAGE })
  res.write('data: [DONE]\n\n')
  res.end()
}

/** Starts the fake upstream; resolves `{ server, port, close }`. */
export function startFakeUpstream({ apiKey, host = '127.0.0.1' } = {}) {
  const total = { count: 0 }
  const byMarker = new Map()
  const limited = new Set()

  const server = createServer((req, res) => {
    const authorize = () => req.headers.authorization === `Bearer ${apiKey}`
    if (req.method === 'GET' && req.url === '/__requests') {
      if (!authorize()) {
        res.writeHead(401, { 'content-type': 'application/json' })
        res.end(JSON.stringify({ error: 'unauthorized' }))
        return
      }
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ total: total.count, byMarker: Object.fromEntries(byMarker) }))
      return
    }
    if (req.method !== 'POST' || !(req.url ?? '').endsWith('/chat/completions')) {
      res.writeHead(404, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ error: { message: 'not found' } }))
      return
    }
    if (!authorize()) {
      res.writeHead(401, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ error: { message: 'bad key', code: 'invalid_api_key' } }))
      return
    }

    void readBody(req).then((body) => {
      total.count += 1
      const text = lastUserText(body)
      const hasToolResult = body.messages.some((message) => message.role === 'tool')

      if (text.includes(RATE_MARKER) && !limited.has(text)) {
        const seen = byMarker.get(text) ?? 0
        byMarker.set(text, seen + 1)
        limited.add(text)
        // Rate-limited first attempt (S-06 限流特征): 429 + Retry-After.
        res.writeHead(429, { 'retry-after': '1', 'content-type': 'application/json' })
        res.end(
          JSON.stringify({
            error: {
              message: 'Rate limit reached for e2e smoke',
              type: 'requests',
              code: 'rate_limit_exceeded',
            },
          }),
        )
        return
      }

      res.writeHead(200, {
        'content-type': 'text/event-stream; charset=utf-8',
        'cache-control': 'no-cache',
        connection: 'keep-alive',
      })
      if (text.includes(RATE_MARKER)) {
        const seen = byMarker.get(text) ?? 0
        byMarker.set(text, seen + 1)
        streamText(res, ['Retried successfully after the rate limit.'])
        return
      }
      if (text.includes(ASK_MARKER)) {
        // ask-user smoke (builtin.md §ask-user): round 1 parks on the
        // question, round 2 (tool result) closes the turn with plain text.
        if (hasToolResult) streamText(res, ASK_ROUND2_TEXT)
        else streamToolCall(res, 'ask-user', ASK_ARGUMENTS)
        return
      }
      if (hasToolResult) {
        streamText(res, ROUND2_TEXT)
        return
      }
      streamToolCall(res)
    })
  })

  return new Promise((resolve) => {
    server.listen(0, host, () => {
      resolve({
        server,
        port: /** @type {import('node:net').AddressInfo} */ (server.address()).port,
        close: () => server.close(),
      })
    })
  })
}
