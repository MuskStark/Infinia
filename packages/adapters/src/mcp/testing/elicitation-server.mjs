// Minimal MCP server fixture for the sampling/elicitation wiring tests (S-07
// R13–R16, card MCP 收尾), modeled on `echo-server.mjs`: stdio transport, a
// `whoami` tool answering plain text, an `ask` tool that sends
// `elicitation/create` mid-call and answers with the client's verbatim
// result, and a `sample` tool that sends `sampling/createMessage` mid-call.
// Server side is the official SDK only; written from the 2025-06-18 spec
// pages, not from any older product code.
//
// Usage: node elicitation-server.mjs
import { Server } from '@modelcontextprotocol/sdk/server/index.js'
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import {
  CallToolRequestSchema,
  CreateMessageResultSchema,
  ElicitResultSchema,
  ListToolsRequestSchema,
} from '@modelcontextprotocol/sdk/types.js'

const tools = [
  {
    name: 'whoami',
    description: 'Answers with a fixed text',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'ask',
    description: 'Asks the user a small form (elicitation/create) mid-call',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'sample',
    description: 'Borrows the model (sampling/createMessage) mid-call',
    inputSchema: { type: 'object', properties: {} },
  },
]

const server = new Server(
  { name: 'elicitation-fixture', version: '1.0.0' },
  { capabilities: { tools: { listChanged: false }, elicitation: {}, sampling: {} } },
)

server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools }))

server.setRequestHandler(CallToolRequestSchema, async (request) => {
  const name = request.params.name
  if (name === 'ask') {
    const result = await server.request(
      {
        method: 'elicitation/create',
        params: {
          message: 'GitHub username?',
          requestedSchema: {
            type: 'object',
            properties: {
              name: { type: 'string', minLength: 1 },
              age: { type: 'number', minimum: 18 },
            },
            required: ['name'],
          },
        },
      },
      ElicitResultSchema,
    )
    return { content: [{ type: 'text', text: `elicitation:${JSON.stringify(result)}` }] }
  }
  if (name === 'sample') {
    const result = await server.request(
      {
        method: 'sampling/createMessage',
        params: {
          messages: [{ role: 'user', content: { type: 'text', text: '总结' } }],
          maxTokens: 50,
        },
      },
      CreateMessageResultSchema,
    )
    return { content: [{ type: 'text', text: `sampling:${JSON.stringify(result)}` }] }
  }
  return { content: [{ type: 'text', text: 'elicitation-fixture' }] }
})

const transport = new StdioServerTransport()
await server.connect(transport)
