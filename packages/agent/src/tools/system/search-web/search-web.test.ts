import { describe, expect, it } from 'vitest'

import {
  FakeExecPort,
  FakeFsPort,
  FakeHttpPort,
  FakeLogger,
  FakeStorePort,
  PortError,
} from '@infinia/v2-protocol'

import type { ToolContext } from '../../types.js'
import { SEARCH_TIMEOUT_MS, createSearchWebTool } from './index.js'

const ENDPOINT = 'https://search.internal/v1/search'

/** Harness: a tool wired to a recording http fake plus inert sibling ports. */
function makeHarness(signal?: AbortSignal): { ctx: ToolContext; http: FakeHttpPort } {
  const http = new FakeHttpPort()
  const ctx: ToolContext = {
    sessionId: 's_test',
    turnId: 't_test',
    callId: 'c_test',
    workspaceRoot: '/workspace',
    grantedPaths: [],
    signal: signal ?? new AbortController().signal,
    log: new FakeLogger(),
    ports: {
      fs: new FakeFsPort(),
      exec: new FakeExecPort(),
      http,
      store: new FakeStorePort(),
    },
  }
  return { ctx, http }
}

describe('search-web (builtin.md examples)', () => {
  it('positive: posts the query to the endpoint and returns titled results', async () => {
    const { ctx, http } = makeHarness()
    const tool = createSearchWebTool({ search: { endpoint: ENDPOINT } })
    http.enqueue({
      status: 200,
      headers: {},
      body: JSON.stringify({
        results: [
          { url: 'https://infinia.dev/', title: 'Infinia', snippet: 'a local-first workbench' },
          { url: 'https://example.org/agpl', title: 'AGPL-3.0', snippet: 'license text' },
          { url: 'https://example.net/third', title: 'Third', snippet: 'third hit' },
        ],
      }),
    })
    const result = await tool.execute({ query: 'infinia agpl' }, ctx)
    if (!result.ok) throw new Error(`expected ok, got ${JSON.stringify(result)}`)
    expect(result.output).toEqual({
      query: 'infinia agpl',
      results: [
        { url: 'https://infinia.dev/', title: 'Infinia', snippet: 'a local-first workbench' },
        { url: 'https://example.org/agpl', title: 'AGPL-3.0', snippet: 'license text' },
        { url: 'https://example.net/third', title: 'Third', snippet: 'third hit' },
      ],
      truncated: false,
    })
    const call = http.calls[0]
    if (call === undefined) throw new Error('expected one recorded http call')
    expect(call.url).toBe(ENDPOINT)
    expect(call.init?.method).toBe('POST')
    expect(JSON.parse(call.init?.body ?? 'null') as unknown).toEqual({
      query: 'infinia agpl',
      maxResults: 10,
    })
    expect(call.init?.headers?.['content-type']).toBe('application/json')
  })

  it('negative 1: without a configured endpoint reports UNPROCESSABLE_SEARCH_UNCONFIGURED', async () => {
    const { ctx } = makeHarness()
    const result = await createSearchWebTool().execute({ query: 'infinia agpl' }, ctx)
    expect(result.ok).toBe(false)
    if (result.ok) throw new Error('expected an error result')
    expect(result.error.code).toBe('UNPROCESSABLE_SEARCH_UNCONFIGURED')
    expect(result.error.message).toContain('search endpoint')
  })

  it('negative 2: an empty query is rejected by the schema', () => {
    const schema = createSearchWebTool({ search: { endpoint: ENDPOINT } }).inputSchema
    expect(schema.safeParse({ query: '' }).success).toBe(false)
  })
})

describe('search-web (limits and failures)', () => {
  it('enforces the query length (1–400) and the maxResults range (1–20)', () => {
    const schema = createSearchWebTool().inputSchema
    expect(schema.safeParse({ query: 'x'.repeat(401) }).success).toBe(false)
    expect(schema.safeParse({ query: 'ok', maxResults: 0 }).success).toBe(false)
    expect(schema.safeParse({ query: 'ok', maxResults: 21 }).success).toBe(false)
    expect(schema.safeParse({ query: 'ok', maxResults: 20 }).success).toBe(true)
  })

  it('a non-2xx endpoint response reports SEARCH_FAILED with the status', async () => {
    const { ctx, http } = makeHarness()
    const tool = createSearchWebTool({ search: { endpoint: ENDPOINT } })
    http.enqueue({ status: 502, headers: {}, body: '' })
    const result = await tool.execute({ query: 'x' }, ctx)
    if (result.ok) throw new Error('expected an error result')
    expect(result.error.code).toBe('SEARCH_FAILED')
    expect(result.error.message).toContain('502')
  })

  it('an unparseable endpoint body reports SEARCH_FAILED', async () => {
    const { ctx, http } = makeHarness()
    const tool = createSearchWebTool({ search: { endpoint: ENDPOINT } })
    http.enqueue({ status: 200, headers: {}, body: 'not json' })
    http.enqueue({ status: 200, headers: {}, body: '{"unexpected":true}' })
    const bad = await tool.execute({ query: 'x' }, ctx)
    if (bad.ok) throw new Error('expected an error result')
    expect(bad.error.code).toBe('SEARCH_FAILED')
    const empty = await tool.execute({ query: 'x' }, ctx)
    if (empty.ok) throw new Error('expected an error result')
    expect(empty.error.code).toBe('SEARCH_FAILED')
  })

  it('a port rejection after the 30 s deadline reports SEARCH_TIMEOUT', async () => {
    const { ctx, http } = makeHarness()
    const tool = createSearchWebTool({ search: { endpoint: ENDPOINT } })
    http.enqueueFailure(new PortError('ABORTED', `request to '${ENDPOINT}' was aborted`))
    const result = await tool.execute({ query: 'x' }, ctx)
    if (result.ok) throw new Error('expected an error result')
    expect(result.error.code).toBe('SEARCH_TIMEOUT')
    expect(result.error.message).toContain(String(SEARCH_TIMEOUT_MS))
  })

  it('a port rejection on a cancelled turn reports CANCELLED', async () => {
    const controller = new AbortController()
    controller.abort()
    const { ctx, http } = makeHarness(controller.signal)
    const tool = createSearchWebTool({ search: { endpoint: ENDPOINT } })
    http.enqueueFailure(new PortError('ABORTED', `request to '${ENDPOINT}' was aborted`))
    const result = await tool.execute({ query: 'x' }, ctx)
    if (result.ok) throw new Error('expected an error result')
    expect(result.error.code).toBe('CANCELLED')
  })

  it('a network-level failure to reach the endpoint reports SEARCH_FAILED', async () => {
    const { ctx, http } = makeHarness()
    const tool = createSearchWebTool({ search: { endpoint: ENDPOINT } })
    http.enqueueFailure(new Error('getaddrinfo ENOTFOUND search.internal'))
    const result = await tool.execute({ query: 'x' }, ctx)
    if (result.ok) throw new Error('expected an error result')
    expect(result.error.code).toBe('SEARCH_FAILED')
  })

  it('slices to maxResults and marks truncation when the endpoint returns more', async () => {
    const { ctx, http } = makeHarness()
    const tool = createSearchWebTool({ search: { endpoint: ENDPOINT } })
    const results = Array.from({ length: 4 }, (_, i) => ({ url: `https://e/${String(i)}` }))
    http.enqueue({ status: 200, headers: {}, body: JSON.stringify({ results }) })
    const result = await tool.execute({ query: 'x', maxResults: 2 }, ctx)
    if (!result.ok) throw new Error('expected ok')
    const output = result.output as { results: unknown[]; truncated: boolean }
    expect(output.results.length).toBe(2)
    expect(output.truncated).toBe(true)
  })

  it('drops malformed entries (no url) and keeps optional fields', async () => {
    const { ctx, http } = makeHarness()
    const tool = createSearchWebTool({ search: { endpoint: ENDPOINT } })
    http.enqueue({
      status: 200,
      headers: {},
      body: JSON.stringify({
        results: [{ title: 'no url' }, { url: 'https://ok/', snippet: 'snip' }, 42],
      }),
    })
    const result = await tool.execute({ query: 'x' }, ctx)
    if (!result.ok) throw new Error('expected ok')
    expect(result.output).toEqual({
      query: 'x',
      results: [{ url: 'https://ok/', snippet: 'snip' }],
      truncated: false,
    })
  })

  it('target is the query and the summary follows builtin.md', () => {
    const tool = createSearchWebTool({ search: { endpoint: ENDPOINT } })
    expect(tool.target?.({ query: 'infinia agpl' })).toBe('infinia agpl')
    expect(tool.summarize?.({ query: 'infinia agpl', results: [1, 2, 3] })).toBe(
      'searched web "infinia agpl" (3 results)',
    )
    expect(tool.capability).toEqual({ effect: 'network', scope: 'outside' })
  })
})
