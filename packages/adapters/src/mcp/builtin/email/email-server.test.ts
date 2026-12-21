import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { ListResourcesResultSchema, ListToolsResultSchema } from '@modelcontextprotocol/sdk/types.js'
import { describe, expect, it } from 'vitest'
import { z } from 'zod'

import { FakeClock, FakeLogger, FakeStorePort, PortError } from '@infinia/v2-protocol'
import type { FsPort, MailPort, SecretPort } from '@infinia/v2-protocol'

import { BUILTIN_SESSION_META_KEY } from '../../builtin.js'
import { EmailError } from './email-errors.js'
import { createEmailBuiltinDefinition, type EmailBuiltinOptions } from './email-server.js'
import { EMAIL_APP_MIME, EMAIL_RESOURCE_URI, uiMeta, type EmailToolDefinition, type EmailToolModule } from './email-tools.js'

/**
 * The built-in `email` server shell (S-07 R31, specs/mail 接口) driven through
 * the SDK `Client` over an in-memory pair, the excel hosting tests' pattern:
 * with two fake modules it lists every module's tools with their App
 * bindings, dispatches calls into the owning module with the built context,
 * answers a domain error, a port error and an unknown tool, and serves the
 * App resource. The domain cards' real modules plug into exactly this shell.
 */

const APP_VERSION = '0.0.0-test'
const UI_HTML = '<!doctype html><html><body>email center</body></html>'

const RAW_TOOLS_RESULT = ListToolsResultSchema.extend({ tools: z.array(z.record(z.string(), z.unknown())) })

async function rawListTools(client: Client): Promise<Record<string, unknown>[]> {
  const result = await client.request({ method: 'tools/list', params: {} }, RAW_TOOLS_RESULT)
  return result.tools
}

function toolDefinition(name: string, appOnly = false): EmailToolDefinition {
  return {
    name,
    description: `the ${name} tool`,
    annotations: appOnly ? {} : { readOnlyHint: true },
    inputSchema: { type: 'object', additionalProperties: false, properties: {} },
    arguments: z.strictObject({ note: z.string().optional() }),
    meta: uiMeta(appOnly ? ['app'] : undefined),
  }
}

interface FakeModuleDeps {
  fail?: 'domain' | 'port' | 'crash'
  inspect?: (args: { sessionId: string | null; ctxPortNames: string[]; signal: AbortSignal }) => void
}

function fakeModule(prefix: string, tools: string[], deps: FakeModuleDeps = {}): EmailToolModule {
  return {
    tools: tools.map((name) => toolDefinition(name, name === `${prefix}_app_only`)),
    async handle(name, args, ctx, sessionId, signal) {
      if (deps.fail === 'domain') throw new EmailError('ACCOUNT_NOT_FOUND', `no account named ${String(args['note'] ?? '')}`)
      if (deps.fail === 'port') throw new PortError('NOT_FOUND', 'missing.txt does not exist')
      if (deps.fail === 'crash') throw new Error('unexpected boom')
      deps.inspect?.({ sessionId, ctxPortNames: [ctx.store.constructor.name, ctx.mail.constructor.name], signal })
      return { tool: name, note: args['note'] ?? '' }
    },
  }
}

function options(modules: EmailToolModule[]): EmailBuiltinOptions {
  const mail = {} as MailPort
  const secrets = {} as SecretPort
  const fs = {} as FsPort
  return {
    modules,
    mail,
    secrets,
    fs,
    store: new FakeStorePort(),
    clock: new FakeClock(),
    logger: new FakeLogger(),
    resolveWorkspaceRoot: async () => '/workspace',
    uiHtml: UI_HTML,
    appVersion: APP_VERSION,
  }
}

async function connect(
  modules: EmailToolModule[],
): Promise<{ client: Client; options: EmailBuiltinOptions }> {
  const built = options(modules)
  const definition = createEmailBuiltinDefinition(built)
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair()
  await definition.attach(serverTransport)
  const client = new Client({ name: 'email-server-test', version: APP_VERSION })
  await client.connect(clientTransport)
  return { client, options: built }
}

function textAt(result: Record<string, unknown>, index: number): string {
  const content = result['content']
  if (!Array.isArray(content)) return ''
  const block = content[index]
  return typeof block === 'object' && block !== null ? String((block as Record<string, unknown>)['text'] ?? '') : ''
}

function callVia(client: Client): (name: string, args?: Record<string, unknown>) => Promise<Record<string, unknown>> {
  return async (name, args = {}) => {
    const result = await client.callTool({ name, arguments: args })
    return result as unknown as Record<string, unknown>
  }
}

describe('the built-in email server shell (S-07 R31)', () => {
  it('lists every module tool with App bindings and marks the app-only ones', async () => {
    const { client } = await connect([
      fakeModule('accounts', ['account_list', 'account_save', 'accounts_app_only']),
      fakeModule('archive', ['archive_query']),
    ])
    const tools = await rawListTools(client)
    expect(tools.map((tool) => tool['name'])).toEqual([
      'account_list',
      'account_save',
      'accounts_app_only',
      'archive_query',
    ])
    const byName = new Map(tools.map((tool) => [String(tool['name']), tool]))
    const listed = byName.get('account_list') ?? {}
    expect(listed['annotations']).toEqual({ readOnlyHint: true })
    expect(listed['_meta']).toEqual({ ui: { resourceUri: EMAIL_RESOURCE_URI }, 'ui/resourceUri': EMAIL_RESOURCE_URI })
    const appOnly = byName.get('accounts_app_only') ?? {}
    expect(appOnly['_meta']).toEqual({
      ui: { resourceUri: EMAIL_RESOURCE_URI, visibility: ['app'] },
      'ui/resourceUri': EMAIL_RESOURCE_URI,
    })
    await client.close()
  })

  it('dispatches a call into the owning module with the built context and session', async () => {
    const seen: Array<{ sessionId: string | null; ctxPortNames: string[]; signal: AbortSignal }> = []
    const { client } = await connect([
      fakeModule('accounts', ['account_list'], {
        inspect: (captured) => seen.push(captured),
      }),
    ])
    const call = callVia(client)
    const result = await call('account_list', { note: 'hello' })
    expect(result['isError']).toBeUndefined()
    expect(textAt(result, 0)).toBe(JSON.stringify({ tool: 'account_list', note: 'hello' }))
    expect(seen).toHaveLength(1)
    expect(seen[0]?.sessionId).toBeNull() // a plain client call carries no session meta
    expect(seen[0]?.ctxPortNames[0]).toBe('MailStore')
    expect(seen[0]?.signal).toBeInstanceOf(AbortSignal)
    await client.close()
  })

  it('rides the builtin session meta to the handler', async () => {
    const seen: Array<{ sessionId: string | null; ctxPortNames: string[]; signal: AbortSignal }> = []
    const { client } = await connect([
      fakeModule('accounts', ['account_list'], { inspect: (captured) => seen.push(captured) }),
    ])
    // The session rides `_meta` under the builtin connection's extension key,
    // exactly like the excel hosting tests assert.
    const result = await client.callTool({
      name: 'account_list',
      arguments: {},
      _meta: { [BUILTIN_SESSION_META_KEY]: 'session-7' },
    })
    expect((result as Record<string, unknown>)['isError']).toBeUndefined()
    expect(seen[0]?.sessionId).toBe('session-7')
    await client.close()
  })

  it('answers a domain error with the spec error shape', async () => {
    const { client } = await connect([fakeModule('accounts', ['account_list'], { fail: 'domain' })])
    const result = await callVia(client)('account_list')
    expect(result['isError']).toBe(true)
    expect(textAt(result, 0)).toBe('ACCOUNT_NOT_FOUND: no account named ')
    expect(result['structuredContent']).toEqual({
      error: { code: 'ACCOUNT_NOT_FOUND', message: 'no account named ' },
    })
    await client.close()
  })

  it('maps a port error onto the email codes', async () => {
    const { client } = await connect([fakeModule('accounts', ['account_list'], { fail: 'port' })])
    const result = await callVia(client)('account_list')
    expect(textAt(result, 0)).toBe('FILE_NOT_FOUND: NOT_FOUND: missing.txt does not exist')
    expect(result['structuredContent']).toEqual({
      error: { code: 'FILE_NOT_FOUND', message: 'NOT_FOUND: missing.txt does not exist' },
    })
    await client.close()
  })

  it('answers an unexpected throw with INTERNAL_ERROR', async () => {
    const { client } = await connect([fakeModule('accounts', ['account_list'], { fail: 'crash' })])
    const result = await callVia(client)('account_list')
    expect(textAt(result, 0)).toBe('INTERNAL_ERROR: unexpected boom')
    await client.close()
  })

  it('rejects an unknown tool as an InvalidParams protocol error', async () => {
    const { client } = await connect([fakeModule('accounts', ['account_list'])])
    await expect(client.callTool({ name: 'no_such_tool', arguments: {} })).rejects.toMatchObject({
      code: -32602,
    })
    await client.close()
  })

  it('lists and serves only the App resource', async () => {
    const { client } = await connect([fakeModule('accounts', [])])
    const resources = await client.request({ method: 'resources/list', params: {} }, ListResourcesResultSchema)
    expect(resources.resources).toEqual([
      { uri: EMAIL_RESOURCE_URI, name: 'Email Center', mimeType: EMAIL_APP_MIME },
    ])
    const read = await client.readResource({ uri: EMAIL_RESOURCE_URI })
    expect(read.contents[0]).toMatchObject({ uri: EMAIL_RESOURCE_URI, mimeType: EMAIL_APP_MIME, text: UI_HTML })
    await expect(client.readResource({ uri: 'ui://other/app' })).rejects.toMatchObject({ code: -32002 })
    await client.close()
  })

  it('serves an empty module list: no tools, resource only', async () => {
    const { client } = await connect([])
    expect(await rawListTools(client)).toEqual([])
    const read = await client.readResource({ uri: EMAIL_RESOURCE_URI })
    expect(read.contents[0]).toMatchObject({ text: UI_HTML })
    await client.close()
  })
})
