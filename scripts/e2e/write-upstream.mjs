// Write-file flavored fake upstream for the R2.14 smoke (`scripts/e2e-v2.mjs`,
// S-15 R32–R35 leg). Same wire shapes as scripts/e2e/fake-upstream.mjs
// (S-06 E2/E3), but round 1 answers a `write-file` tool call that creates a
// new workspace file, so the snapshot change list, the baseline diff and the
// revert can be exercised. Node built-ins only.

import { createServer } from 'node:http'

const WRITE_PATH = 'e2e-write.txt'
const WRITE_ARGS = JSON.stringify({ path: WRITE_PATH, content: 'alpha\nbeta\ngamma\n' })
const WRITE_USAGE =
  'data: {"id":"chatcmpl-e2e-write","object":"chat.completion.chunk","choices":[],"usage":{"prompt_tokens":12,"completion_tokens":7}}\n\n'

/** Starts the write-file fake upstream (loopback); resolves `{ port, close }`. */
export function startWriteFileUpstream(host = '127.0.0.1') {
  const server = createServer((req, res) => {
    if (req.method !== 'POST' || !(req.url ?? '').endsWith('/chat/completions')) {
      res.writeHead(404, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ error: { message: 'not found' } }))
      return
    }
    void (async () => {
      const chunks = []
      for await (const piece of req) chunks.push(piece)
      const body = JSON.parse(Buffer.concat(chunks).toString('utf8'))
      res.writeHead(200, {
        'content-type': 'text/event-stream; charset=utf-8',
        'cache-control': 'no-cache',
        connection: 'keep-alive',
      })
      const delta = (content, finish) =>
        res.write(
          `data: ${JSON.stringify({ id: 'chatcmpl-e2e-write', object: 'chat.completion.chunk', choices: [{ index: 0, delta: content, finish_reason: finish ?? null }] })}\n\n`,
        )
      if (body.messages.some((message) => message.role === 'tool')) {
        // Round 2 (S-06 E3): the tool result came back — plain completion.
        delta({ role: 'assistant' })
        delta({ content: 'The file is written.' })
        delta({ content: ' Turn complete.' })
        delta({}, 'stop')
      } else {
        // Round 1 (S-06 E2): text preamble plus one write-file tool call,
        // arguments split across two deltas to exercise tool-call assembly.
        delta({ role: 'assistant' })
        delta({ content: 'Writing' })
        delta({ content: ' the file.' })
        delta({ tool_calls: [{ index: 0, id: 'call_e2e_write', type: 'function', function: { name: 'write-file', arguments: '' } }] })
        delta({ tool_calls: [{ index: 0, function: { arguments: WRITE_ARGS.slice(0, 12) } }] })
        delta({ tool_calls: [{ index: 0, function: { arguments: WRITE_ARGS.slice(12) } }] })
        delta({}, 'tool_calls')
      }
      res.write(WRITE_USAGE)
      res.write('data: [DONE]\n\n')
      res.end()
    })()
  })
  return new Promise((resolve) => {
    server.listen(0, host, () => {
      resolve({
        port: /** @type {import('node:net').AddressInfo} */ (server.address()).port,
        close: () => server.close(),
      })
    })
  })
}
