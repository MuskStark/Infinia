import { describe, expect, it } from 'vitest'

import { McpReadResourceResultSchema, McpToolResultSchema } from './mcp.js'

/**
 * The 2026-12-10 MCP Apps additions to the port shapes (specs/mcp R23/R29):
 * the `tools/call` success branch carries the upstream `_meta` verbatim as
 * `meta` (absent when the server sent none), and the new `resources/read`
 * result union models the `{ok:true, uri, mimeType, text, meta}` /
 * `{ok:false, error}` outcomes of `McpPort.readResource`.
 */

const E18_META = { ui: { resourceUri: 'ui://x/wizard' } }

describe('McpToolResultSchema meta (S-07 R23)', () => {
  it('accepts a success result carrying the answer _meta verbatim (E18)', () => {
    const parsed = McpToolResultSchema.parse({ ok: true, output: { sheets: [] }, meta: E18_META })
    expect(parsed).toEqual({ ok: true, output: { sheets: [] }, meta: E18_META })
  })

  it('still accepts a success result without meta (absent-able)', () => {
    expect(McpToolResultSchema.safeParse({ ok: true, output: 'plain' }).success).toBe(true)
  })

  it('rejects a meta that is not a JSON-object record', () => {
    expect(McpToolResultSchema.safeParse({ ok: true, output: 'x', meta: 'nope' }).success).toBe(
      false,
    )
    expect(McpToolResultSchema.safeParse({ ok: true, output: 'x', meta: [1] }).success).toBe(false)
  })
})

describe('McpReadResourceResultSchema (S-07 R29)', () => {
  it('accepts the E24 success shape with the content meta', () => {
    const parsed = McpReadResourceResultSchema.parse({
      ok: true,
      uri: 'ui://x/wizard',
      mimeType: 'text/html;profile=mcp-app',
      text: '<html><body>wizard</body></html>',
      meta: {},
    })
    expect(parsed.ok).toBe(true)
    if (parsed.ok) expect(parsed.meta).toEqual({})
  })

  it('accepts the error shapes', () => {
    expect(
      McpReadResourceResultSchema.safeParse({
        ok: false,
        error: { code: 'RESOURCE_NOT_FOUND', message: 'unknown URI' },
      }).success,
    ).toBe(true)
    expect(
      McpReadResourceResultSchema.safeParse({
        ok: false,
        error: { code: 'UPSTREAM_TIMEOUT', message: 'resources/read timed out' },
      }).success,
    ).toBe(true)
  })

  it('requires meta on success and rejects unknown fields (strict objects)', () => {
    expect(
      McpReadResourceResultSchema.safeParse({
        ok: true,
        uri: 'ui://x/wizard',
        mimeType: 'text/html',
        text: '<p></p>',
      }).success,
    ).toBe(false)
    expect(
      McpReadResourceResultSchema.safeParse({
        ok: true,
        uri: 'ui://x/wizard',
        mimeType: 'text/html',
        text: '<p></p>',
        meta: {},
        extra: 1,
      }).success,
    ).toBe(false)
  })
})
