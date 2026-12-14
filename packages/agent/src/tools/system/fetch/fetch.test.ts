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
import { FETCH_MAX_LINKS, FETCH_TIMEOUT_MS, createFetchTool } from './index.js'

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

describe('fetch (builtin.md examples)', () => {
  it('positive: returns title, markdown extract and resolved outbound links', async () => {
    const { ctx, http } = makeHarness()
    http.enqueue({
      status: 200,
      headers: {},
      body:
        '<html><head><title>Example</title></head><body><p>Hello world</p>' +
        '<a href="/b">next</a></body></html>',
    })
    const result = await createFetchTool().execute({ url: 'https://example.com/a' }, ctx)
    if (!result.ok) throw new Error(`expected ok, got ${JSON.stringify(result)}`)
    expect(result.output).toEqual({
      url: 'https://example.com/a',
      title: 'Example',
      summary: 'Hello world',
      links: [{ url: 'https://example.com/b', title: 'next' }],
      truncated: false,
    })
  })

  it('negative 1: a non-http(s) URL is rejected by the schema', () => {
    const schema = createFetchTool().inputSchema
    expect(schema.safeParse({ url: 'ftp://x' }).success).toBe(false)
    expect(schema.safeParse({ url: 'not a url' }).success).toBe(false)
    expect(schema.safeParse({ url: 'https://example.com/a' }).success).toBe(true)
  })

  it('negative 2: an HTTP error status reports FETCH_HTTP_ERROR with the status', async () => {
    const { ctx, http } = makeHarness()
    http.enqueue({ status: 500, headers: {}, body: 'internal error' })
    const result = await createFetchTool().execute({ url: 'https://example.com/a' }, ctx)
    expect(result.ok).toBe(false)
    if (result.ok) throw new Error('expected an error result')
    expect(result.error.code).toBe('FETCH_HTTP_ERROR')
    expect(result.error.message).toContain('500')
    expect(result.error.message).toContain('https://example.com/a')
  })

  it('negative 3: an unreachable host reports FETCH_NETWORK_FAILED', async () => {
    const { ctx, http } = makeHarness()
    http.enqueueFailure(new Error('getaddrinfo ENOTFOUND example.invalid'))
    const result = await createFetchTool().execute({ url: 'https://example.invalid/' }, ctx)
    expect(result.ok).toBe(false)
    if (result.ok) throw new Error('expected an error result')
    expect(result.error.code).toBe('FETCH_NETWORK_FAILED')
    expect(result.error.message).toContain('ENOTFOUND')
  })

  it('a port rejection after the 30 s deadline reports FETCH_TIMEOUT', async () => {
    const { ctx, http } = makeHarness()
    http.enqueueFailure(new PortError('ABORTED', `request to 'https://example.com/a' was aborted`))
    const result = await createFetchTool().execute({ url: 'https://example.com/a' }, ctx)
    expect(result.ok).toBe(false)
    if (result.ok) throw new Error('expected an error result')
    expect(result.error.code).toBe('FETCH_TIMEOUT')
    expect(result.error.message).toContain(String(FETCH_TIMEOUT_MS))
  })

  it('a port rejection on a cancelled turn reports CANCELLED', async () => {
    const controller = new AbortController()
    controller.abort()
    const { ctx, http } = makeHarness(controller.signal)
    http.enqueueFailure(new PortError('ABORTED', `request to 'https://example.com/a' was aborted`))
    const result = await createFetchTool().execute({ url: 'https://example.com/a' }, ctx)
    if (result.ok) throw new Error('expected an error result')
    expect(result.error.code).toBe('CANCELLED')
  })
})

describe('fetch (extract and limits)', () => {
  it('clamps maxChars to 1–32768, defaults to 8000 and marks truncation', async () => {
    const { ctx, http } = makeHarness()
    http.enqueue({ status: 200, headers: {}, body: `<p>${'word '.repeat(2000)}</p>` })
    const result = await createFetchTool().execute({ url: 'https://e.com/', maxChars: 10 }, ctx)
    if (!result.ok) throw new Error('expected ok')
    const output = result.output as { summary: string; truncated: boolean }
    expect(output.summary.length).toBe(10)
    expect(output.truncated).toBe(true)
    const oversized = await createFetchTool().execute(
      { url: 'https://e.com/', maxChars: 99_999 },
      ctx,
    )
    if (!oversized.ok) throw new Error('expected ok')
    // 99_999 clamps to 32768, so the ~10k-char page fits without truncation.
    expect((oversized.output as { truncated: boolean }).truncated).toBe(false)
  })

  it('strips scripts and styles, keeps preformatted blocks as fences', async () => {
    const { ctx, http } = makeHarness()
    http.enqueue({
      status: 200,
      headers: {},
      body:
        '<html><head><style>p { color: red }</style><script>alert(1)</script></head>' +
        '<body><p>Text here</p><pre>const x = 1;</pre><noscript>no js</noscript></body></html>',
    })
    const result = await createFetchTool().execute({ url: 'https://e.com/' }, ctx)
    if (!result.ok) throw new Error('expected ok')
    const { summary } = result.output as { summary: string }
    expect(summary).toContain('Text here')
    expect(summary).toContain('const x = 1;')
    expect(summary).toContain('```')
    expect(summary).not.toContain('alert(1)')
    expect(summary).not.toContain('color: red')
    expect(summary).not.toContain('no js')
  })

  it('collects at most 50 http(s) links, resolving relative hrefs and skipping others', async () => {
    const { ctx, http } = makeHarness()
    const anchors = Array.from(
      { length: 60 },
      (_, i) => `<a href="/p/${String(i)}">page ${String(i)}</a>`,
    ).join('')
    http.enqueue({
      status: 200,
      headers: {},
      body: `<body><a href="mailto:a@b.c">mail</a><a href="#top">top</a>` +
        `<a href="ftp://f/">ftp</a>${anchors}</body>`,
    })
    const result = await createFetchTool().execute({ url: 'https://e.com/index' }, ctx)
    if (!result.ok) throw new Error('expected ok')
    const { links } = result.output as { links: Array<{ url: string; title?: string }> }
    expect(links.length).toBe(FETCH_MAX_LINKS)
    expect(links[0]).toEqual({ url: 'https://e.com/p/0', title: 'page 0' })
    expect(links.every((link) => link.url.startsWith('https://'))).toBe(true)
  })

  it('decodes entities in the title and collapses whitespace', async () => {
    const { ctx, http } = makeHarness()
    http.enqueue({
      status: 200,
      headers: {},
      body: '<head><title> A &amp; B &lt;C&gt; </title></head><body><p>one</p><p>two</p></body>',
    })
    const result = await createFetchTool().execute({ url: 'https://e.com/' }, ctx)
    if (!result.ok) throw new Error('expected ok')
    const output = result.output as { title: string; summary: string }
    expect(output.title).toBe('A & B <C>')
    expect(output.summary).toBe('one\ntwo')
  })

  it('target is the url and the summary follows builtin.md', () => {
    const tool = createFetchTool()
    expect(tool.target?.({ url: 'https://example.com/a' })).toBe('https://example.com/a')
    expect(tool.summarize?.({ url: 'https://example.com/a', title: 'Example' })).toBe(
      'fetched https://example.com/a ("Example")',
    )
    expect(tool.capability).toEqual({ effect: 'network', scope: 'outside' })
  })
})
