// Minimal MCP server fixture for the R2.4 adapter tests (S-07 E1/E3/E4/E6):
// stdio transport, three tools (`echo`, `lookup` with readOnlyHint, `slow`)
// plus a `crash` tool that kills the process, and a `--wrong-version` flag
// that rewrites the initialize result to simulate a version-negotiation
// failure. Server side is the official SDK only.
//
// Usage: node echo-server.mjs [--wrong-version]
import { Server } from '@modelcontextprotocol/sdk/server/index.js'
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
} from '@modelcontextprotocol/sdk/types.js'

const WRONG_VERSION = process.argv.includes('--wrong-version')
const PROTOCOL_VERSION = '2025-06-18'

const tools = [
  {
    name: 'echo',
    description: 'Echoes the input text back',
    inputSchema: {
      type: 'object',
      properties: { text: { type: 'string', description: 'Text to echo' } },
      required: ['text'],
    },
  },
  {
    name: 'lookup',
    description: 'Read-only lookup (readOnlyHint)',
    inputSchema: { type: 'object', properties: {} },
    annotations: { readOnlyHint: true },
  },
  {
    name: 'slow',
    description: 'Sleeps for the given milliseconds before answering',
    inputSchema: {
      type: 'object',
      properties: { ms: { type: 'number', description: 'Sleep duration' } },
      required: ['ms'],
    },
  },
  {
    name: 'crash',
    description: 'Exits the process immediately',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'isError',
    description: 'Answers with an isError tool result',
    inputSchema: { type: 'object', properties: {} },
  },
]

const server = new Server(
  { name: 'echo-fixture', version: '1.0.0' },
  { capabilities: { tools: { listChanged: false } } },
)

server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools }))

server.setRequestHandler(CallToolRequestSchema, async (request) => {
  const name = request.params.name
  const args = request.params.arguments ?? {}
  if (name === 'crash') process.exit(101)
  if (name === 'slow') {
    const ms = typeof args.ms === 'number' ? args.ms : 1000
    await new Promise((resolve) => setTimeout(resolve, ms))
    return { content: [{ type: 'text', text: `slept ${ms}ms` }] }
  }
  if (name === 'lookup') {
    return { content: [{ type: 'text', text: 'looked up' }] }
  }
  if (name === 'isError') {
    return { content: [{ type: 'text', text: 'tool-level failure' }], isError: true }
  }
  const text = typeof args.text === 'string' ? args.text : ''
  return { content: [{ type: 'text', text }] }
})

// Rewrite the initialize result when asked to, so the client's version
// negotiation fails (S-07 E16: lastError must carry both versions).
function rewriteInitialize(message) {
  if (
    !WRONG_VERSION ||
    message === null ||
    typeof message !== 'object' ||
    !('result' in message) ||
    message.result === null ||
    typeof message.result !== 'object' ||
    !('protocolVersion' in message.result)
  ) {
    return message
  }
  return {
    ...message,
    result: { ...message.result, protocolVersion: '2024-11-05' },
  }
}

const transport = new StdioServerTransport()
const rawSend = transport.send.bind(transport)
transport.send = (message, options) => rawSend(rewriteInitialize(message), options)

process.on('exit', () => {
  process.stderr.write(`echo-fixture exiting (wanted=${PROTOCOL_VERSION})\n`)
})

await server.connect(transport)
