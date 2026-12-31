// Web-search adapter route (specs/settings R34): the agent's search-web tool
// POSTs {query, maxResults}; the route adapts a SearXNG JSON endpoint and
// answers UNPROCESSABLE_SEARCH_UNCONFIGURED while no provider is configured
// (or the composer toggle is off).
import Fastify from 'fastify'
import type { FastifyInstance } from 'fastify'
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { DEFAULT_CONTEXT_SETTINGS, DEFAULT_BUDGET_SETTINGS, DEFAULT_MEMORY_SETTINGS, type SettingsDocument } from '@infinia/v2-protocol'

import { installErrorHandler } from '../errors.js'
import { isPrivateHost, parseAllowPrivateNetwork, registerSearchRoute, SEARCH_MAX_RESULTS, type SearchRouteDeps } from './search.js'

beforeAll(() => {})

let doc: SettingsDocument & Record<string, unknown> // ext.* feature groups ride along (R36/R37)
let fetchCalls: { url: string; init: RequestInit | undefined }[]

function deps(): SearchRouteDeps {
  return {
    get: async () => doc,
    fetchImpl: (async (input, init) => {
      fetchCalls.push({ url: String(input), init })
      return new Response(
        JSON.stringify({
          results: [
            { url: 'https://infinia.example/', title: 'Infinia', content: '本地优先的工作台' },
            { title: 'no url row' },
            { url: 'https://second.example/', title: 'Second', content: 'second snippet' },
          ],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      )
    }) as typeof fetch,
  }
}

async function buildApp(depsOverride?: SearchRouteDeps): Promise<FastifyInstance> {
  const app = Fastify({ logger: false })
  installErrorHandler(app)
  registerSearchRoute(app, depsOverride ?? deps())
  await app.ready()
  return app
}

beforeEach(() => {
  fetchCalls = []
  doc = {
    appearance: { theme: 'light', language: 'zh', fontSize: 14 },
    chat: { defaultModelId: null, defaultSandbox: 'workspace-write' },
    memory: DEFAULT_MEMORY_SETTINGS,
    projects: { lastProjectId: null },
    budget: DEFAULT_BUDGET_SETTINGS,
    context: DEFAULT_CONTEXT_SETTINGS,
    client: {},
    system: { dataDir: '/data', version: '0.0.0-test' },
  }
})

afterEach(() => {})

describe('POST /api/v1/tools/search', () => {
  it('adapts a configured SearXNG endpoint into the tool result shape', async () => {
    doc = { ...doc, client: { webSearch: { baseUrl: 'http://searx.lan:8080/', enabled: true } } }
    const app = await buildApp()
    const response = await app.inject({ method: 'POST', url: '/api/v1/tools/search', payload: { query: 'infinia agpl' } })
    expect(response.statusCode).toBe(200)
    expect(response.json()).toEqual({
      query: 'infinia agpl',
      results: [
        { url: 'https://infinia.example/', title: 'Infinia', snippet: '本地优先的工作台' },
        { url: 'https://second.example/', title: 'Second', snippet: 'second snippet' },
      ],
      truncated: false,
    })
    expect(fetchCalls).toHaveLength(1)
    expect(fetchCalls[0]!.url).toBe('http://searx.lan:8080/search?q=infinia%20agpl&format=json')
  })

  it('answers UNPROCESSABLE_SEARCH_UNCONFIGURED when unset or toggled off', async () => {
    const app = await buildApp()
    const unset = await app.inject({ method: 'POST', url: '/api/v1/tools/search', payload: { query: 'x' } })
    expect(unset.statusCode).toBe(422)
    expect(unset.json().error.code).toBe('UNPROCESSABLE_SEARCH_UNCONFIGURED')

    doc = { ...doc, client: { webSearch: { baseUrl: 'http://searx.lan:8080', enabled: false } } }
    const off = await app.inject({ method: 'POST', url: '/api/v1/tools/search', payload: { query: 'x' } })
    expect(off.statusCode).toBe(422)
    expect(off.json().error.code).toBe('UNPROCESSABLE_SEARCH_UNCONFIGURED')
  })

  it('validates the body and maps provider failures to UPSTREAM_SEARCH_FAILED', async () => {
    const app = await buildApp()
    const empty = await app.inject({ method: 'POST', url: '/api/v1/tools/search', payload: { query: '  ' } })
    expect(empty.statusCode).toBe(400)
    expect(empty.json().error.code).toBe('INVALID_BODY')

    doc = { ...doc, client: { webSearch: { baseUrl: 'http://searx.lan:8080', enabled: true } } }
    const failing: SearchRouteDeps = {
      get: deps().get,
      fetchImpl: (async () => new Response('nope', { status: 503 })) as typeof fetch,
    }
    const down = await buildApp(failing)
    const response = await down.inject({ method: 'POST', url: '/api/v1/tools/search', payload: { query: 'x' } })
    expect(response.statusCode).toBe(502)
    expect(response.json().error.code).toBe('UPSTREAM_SEARCH_FAILED')

    const unparseable: SearchRouteDeps = {
      get: deps().get,
      fetchImpl: (async () => new Response('{"nope":true}', { status: 200 })) as typeof fetch,
    }
    const bad = await buildApp(unparseable)
    const badResponse = await bad.inject({ method: 'POST', url: '/api/v1/tools/search', payload: { query: 'x' } })
    expect(badResponse.statusCode).toBe(502)
    expect(badResponse.json().error.code).toBe('UPSTREAM_SEARCH_FAILED')
  })

  it('clamps maxResults to the tool contract and defaults to 10', async () => {
    doc = { ...doc, client: { webSearch: { baseUrl: 'http://searx.lan:8080', enabled: true } } }
    const many = Array.from({ length: 30 }, (_, i) => ({ url: `https://r/${String(i)}`, title: `r${String(i)}` }))
    const over: SearchRouteDeps = {
      get: deps().get,
      fetchImpl: (async () => new Response(JSON.stringify({ results: many }), { status: 200 })) as typeof fetch,
    }
    const app = Fastify()
    registerSearchRoute(app, over)
    await app.ready()
    const response = await app.inject({
      method: 'POST',
      url: '/api/v1/tools/search',
      payload: { query: 'x', maxResults: 99 },
    })
    expect(response.json().results).toHaveLength(SEARCH_MAX_RESULTS)
  })

  it('never follows provider redirects: manual redirect, 3xx answers UPSTREAM_SEARCH_FAILED', async () => {
    doc.client = { webSearch: { baseUrl: 'https://searx.example.org', enabled: true } }
    const redirecting: SearchRouteDeps = {
      get: deps().get,
      fetchImpl: (async (input, init) => {
        fetchCalls.push({ url: String(input), init })
        return new Response('', { status: 302, headers: { location: 'http://127.0.0.1:8080/search?q=x&format=json' } })
      }) as typeof fetch,
    }
    const app = await buildApp(redirecting)
    const response = await app.inject({ method: 'POST', url: '/api/v1/tools/search', payload: { query: 'x' } })
    expect(response.statusCode).toBe(502)
    expect(response.json().error.code).toBe('UPSTREAM_SEARCH_FAILED')
    // The redirect was never followed: one call, manual mode, into the LAN or not.
    expect(fetchCalls).toHaveLength(1)
    expect(fetchCalls[0]?.init?.redirect).toBe('manual')
    expect(fetchCalls[0]?.url).not.toContain('127.0.0.1')
  })

  it('answers UPSTREAM_SEARCH_FAILED for every 3xx status', async () => {
    doc.client = { webSearch: { baseUrl: 'https://searx.example.org', enabled: true } }
    for (const status of [301, 302, 307, 308]) {
      const redirecting: SearchRouteDeps = {
        get: deps().get,
        fetchImpl: (async () => new Response('', { status, headers: { location: 'http://10.0.0.2/search' } })) as typeof fetch,
      }
      const app = await buildApp(redirecting)
      const response = await app.inject({ method: 'POST', url: '/api/v1/tools/search', payload: { query: 'x' } })
      expect(response.statusCode, String(status)).toBe(502)
      expect(response.json().error.code, String(status)).toBe('UPSTREAM_SEARCH_FAILED')
    }
  })
})

// specs/settings R37 (card 灰色设置〔2026-12-13 补〕): the local-network
// switch — `ext.desktop.allowPrivateNetwork:false` refuses loopback/LAN
// provider URLs; the switch reads live off the document.
describe('the local-network switch (specs/settings R37)', () => {
  it('isPrivateHost flags loopback, LAN ranges and home pseudo-TLDs', () => {
    for (const host of ['localhost', 'searx.lan', 'searx.local', 'searx', '127.0.0.1', '10.0.0.2', '172.16.9.9', '192.168.1.1', '169.254.0.3', '::1']) {
      expect(isPrivateHost(host)).toBe(true)
    }
    for (const host of ['searx.example.org', 'search.company.io', '11.0.0.1', '172.32.0.1']) {
      expect(isPrivateHost(host)).toBe(false)
    }
  })

  // 〔2026-12-29 补 · 安全审查〕(specs/http tools/search row): the table
  // covers every non-public range — the same table the agent egress guard
  // enforces (specs/store S-12 R2).
  it('flags the ranges the first table missed: CGNAT, benchmarking, IETF, multicast, reserved, 0/8', () => {
    for (const host of [
      '0.1.2.3', // "this network" 0/8
      '100.64.0.1', // CGNAT / shared address space 100.64/10
      '100.127.255.254',
      '198.18.0.5', // benchmarking 198.18/15
      '198.19.255.5',
      '192.0.0.9', // IETF protocol assignments 192.0.0/24
      '192.0.0.255',
      '224.0.0.1', // multicast 224/4
      '239.255.255.250',
      '240.0.0.1', // reserved 240/4
      '255.255.255.254',
    ]) {
      expect(isPrivateHost(host), host).toBe(true)
    }
    // The range boundaries stay public on the outside.
    for (const host of ['100.63.255.255', '100.128.0.0', '198.17.255.255', '198.20.0.1', '192.0.1.1', '223.255.255.254']) {
      expect(isPrivateHost(host), host).toBe(false)
    }
  })

  it('flags the non-public IPv6 space, judging embedded IPv4 by its inner address', () => {
    for (const host of [
      '::', // unspecified
      '[::]',
      'fe80::1', // link-local
      '[fe80::]',
      'fc00::abcd', // unique local
      'fd12:3456:789a::1',
      'fec0::5', // deprecated site-local
      '[::1]',
      '::ffff:127.0.0.1', // IPv4-mapped, inner loopback
      '[::ffff:10.0.0.7]',
      '64:ff9b::7f00:0001', // NAT64 wrapping 127.0.0.1
    ]) {
      expect(isPrivateHost(host), host).toBe(true)
    }
    for (const host of ['2606:4700::1111', '[::ffff:1.2.3.4]', '64:ff9b::102:304']) {
      // NAT64 wrapping the public 1.2.3.4 stays reachable (S-12 R2).
      expect(isPrivateHost(host), host).toBe(false)
    }
  })

  it('fails closed on a malformed IPv4 lookalike', () => {
    expect(isPrivateHost('999.1.1.1')).toBe(true)
    expect(isPrivateHost('1.2.3.4.5')).toBe(false) // not an IP literal at all — a plain hostname
  })

  it('parseAllowPrivateNetwork reads the ext.desktop group; absence = allowed', () => {
    expect(parseAllowPrivateNetwork(doc)).toBe(true)
    doc['ext.desktop'] = { allowPrivateNetwork: false }
    expect(parseAllowPrivateNetwork(doc)).toBe(false)
    doc['ext.desktop'] = {}
    expect(parseAllowPrivateNetwork(doc)).toBe(true)
  })

  it('a private provider URL answers UNPROCESSABLE_SEARCH_UNCONFIGURED while the switch is off', async () => {
    doc.client = { webSearch: { baseUrl: 'http://searx.lan:8080', enabled: true } }
    doc['ext.desktop'] = { allowPrivateNetwork: false }
    const app = await buildApp()
    const response = await app.inject({ method: 'POST', url: '/api/v1/tools/search', payload: { query: 'x' } })
    expect(response.statusCode).toBe(422)
    expect(response.json().error.code).toBe('UNPROCESSABLE_SEARCH_UNCONFIGURED')
    expect(fetchCalls).toHaveLength(0)
  })

  it('the same URL passes once the switch is on, and public URLs are unaffected', async () => {
    doc.client = { webSearch: { baseUrl: 'http://searx.lan:8080', enabled: true } }
    doc['ext.desktop'] = { allowPrivateNetwork: true }
    const app = await buildApp()
    const ok = await app.inject({ method: 'POST', url: '/api/v1/tools/search', payload: { query: 'x' } })
    expect(ok.statusCode).toBe(200)
    expect(fetchCalls).toHaveLength(1)
    doc.client = { webSearch: { baseUrl: 'https://searx.example.org', enabled: true } }
    doc['ext.desktop'] = { allowPrivateNetwork: false }
    const publicApp = await buildApp()
    const publicOk = await publicApp.inject({ method: 'POST', url: '/api/v1/tools/search', payload: { query: 'x' } })
    expect(publicOk.statusCode).toBe(200)
  })
})
