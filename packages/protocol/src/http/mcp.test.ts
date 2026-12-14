import { describe, expect, it } from 'vitest'

import {
  AppApprovalResultSchema,
  CallMcpToolBodySchema,
  CreateMcpServerBodySchema,
  McpResourceReadResultSchema,
  McpToolCallPendingSchema,
  McpToolCallResultSchema,
  McpToolSchema,
  McpTransportSchema,
  ReadMcpResourceBodySchema,
  ResolveAppApprovalBodySchema,
} from './index.js'

/**
 * The 2026-12-10 MCP Apps wire additions (specs/mcp R22/R23/R28/R29/R31 and
 * the S-15 route rows): the `builtin` transport enum value, the App binding
 * on projected tools, the session-scoped `tools/call` body (E22), the
 * `resources/read` body and result (E24) and the optional `meta` on the call
 * response (R23).
 */

const E17_TOOL = {
  name: 'analyze',
  description: 'Analyzes a workbook',
  ui: { resourceUri: 'ui://x/wizard' },
}

describe('McpTransportSchema (S-07 R31)', () => {
  it('accepts the new builtin value alongside the three configured transports', () => {
    for (const transport of ['stdio', 'http', 'sse', 'builtin'] as const) {
      expect(McpTransportSchema.safeParse(transport).success).toBe(true)
    }
    expect(McpTransportSchema.safeParse('in-memory').success).toBe(false)
  })
})

describe('McpToolSchema ui binding (S-07 R22/E17)', () => {
  it('accepts a tool with the resourceUri binding and default visibility', () => {
    const parsed = McpToolSchema.parse(E17_TOOL)
    expect(parsed.ui?.resourceUri).toBe('ui://x/wizard')
    expect(parsed.ui?.visibility).toBeUndefined()
  })

  it('accepts an explicit visibility list and a binding-less tool', () => {
    expect(
      McpToolSchema.safeParse({ ...E17_TOOL, ui: { resourceUri: 'ui://x/w', visibility: ['app'] } })
        .success,
    ).toBe(true)
    expect(McpToolSchema.safeParse({ name: 'plain', description: 'no binding' }).success).toBe(true)
  })

  it('rejects an unknown visibility value', () => {
    expect(
      McpToolSchema.safeParse({
        ...E17_TOOL,
        ui: { resourceUri: 'ui://x/w', visibility: ['model', 'popup'] },
      }).success,
    ).toBe(false)
  })
})

describe('CallMcpToolBodySchema (S-07 R28/E22)', () => {
  it('accepts the E22 App-initiated body with sessionId', () => {
    expect(
      CallMcpToolBodySchema.safeParse({
        name: 'split',
        arguments: { plan: { source: 'orders.xlsx' } },
        sessionId: 's_1',
      }).success,
    ).toBe(true)
  })

  it('needs no sessionId or approvalId (model-initiated calls stay valid)', () => {
    expect(CallMcpToolBodySchema.safeParse({ name: 'echo' }).success).toBe(true)
    expect(
      CallMcpToolBodySchema.safeParse({ name: 'echo', arguments: { text: 'hi' } }).success,
    ).toBe(true)
  })

  it('accepts the approvalId retry and rejects empty ids', () => {
    expect(
      CallMcpToolBodySchema.safeParse({ name: 'split', sessionId: 's_1', approvalId: 'a_20' })
        .success,
    ).toBe(true)
    expect(CallMcpToolBodySchema.safeParse({ name: 'split', sessionId: '' }).success).toBe(false)
    expect(CallMcpToolBodySchema.safeParse({ name: 'split', approvalId: '' }).success).toBe(false)
  })

  it('〔2026-12-11 修订 · 卡 R8.5〕parses sessionId: null for the tools-page App', () => {
    const parsed = CallMcpToolBodySchema.parse({ name: 'analyze', sessionId: null })
    expect(parsed.sessionId).toBeNull()
  })

  it('〔2026-12-11 修订 · 卡 R8.5〕an absent key stays absent while "" still fails', () => {
    const parsed = CallMcpToolBodySchema.parse({ name: 'echo' })
    expect('sessionId' in parsed).toBe(false)
    expect(CallMcpToolBodySchema.safeParse({ name: 'echo', sessionId: '' }).success).toBe(false)
  })
})

describe('ReadMcpResourceBodySchema (S-07 R29/E24)', () => {
  it('accepts a ui:// URI', () => {
    expect(ReadMcpResourceBodySchema.safeParse({ uri: 'ui://x/wizard' }).success).toBe(true)
  })

  it('rejects a non-ui scheme and an over-long URI', () => {
    expect(ReadMcpResourceBodySchema.safeParse({ uri: 'file:///etc/passwd' }).success).toBe(false)
    expect(ReadMcpResourceBodySchema.safeParse({ uri: `ui://x/${'a'.repeat(600)}` }).success).toBe(
      false,
    )
    expect(ReadMcpResourceBodySchema.safeParse({}).success).toBe(false)
  })
})

describe('McpResourceReadResultSchema (S-07 R29/E24)', () => {
  it('round-trips the E24 success shape', () => {
    const body = {
      uri: 'ui://x/wizard',
      mimeType: 'text/html;profile=mcp-app',
      text: '<html><body>wizard</body></html>',
      meta: {},
    }
    expect(McpResourceReadResultSchema.parse(body)).toEqual(body)
  })
})

describe('McpToolCallResultSchema meta (S-07 R23)', () => {
  it('accepts the optional meta and keeps the bare shape valid', () => {
    expect(
      McpToolCallResultSchema.safeParse({
        content: [{ type: 'text', text: 'done' }],
        isError: false,
        meta: { ui: { resourceUri: 'ui://x/wizard' } },
      }).success,
    ).toBe(true)
    expect(
      McpToolCallResultSchema.safeParse({ content: [], isError: false }).success,
    ).toBe(true)
  })
})

describe('McpToolCallPendingSchema (S-07 R28/E22)', () => {
  it('round-trips the E22 ask shape', () => {
    const pending = { approvalId: 'app_1', options: ['allow-once', 'deny'] }
    expect(McpToolCallPendingSchema.parse(pending)).toEqual(pending)
  })

  it('keeps options a loose string array and still requires the approvalId', () => {
    // The card schema leaves `options` open (string[]); the R28 values are a
    // route/service convention, not a schema constraint.
    expect(
      McpToolCallPendingSchema.safeParse({ approvalId: 'app_1', options: ['always'] }).success,
    ).toBe(true)
    expect(McpToolCallPendingSchema.safeParse({ options: ['allow-once', 'deny'] }).success).toBe(
      false,
    )
    expect(
      McpToolCallPendingSchema.safeParse({ approvalId: 'app_1', options: 'allow-once' }).success,
    ).toBe(false)
  })
})

describe('ResolveAppApprovalBodySchema / AppApprovalResultSchema (S-07 R28/E22)', () => {
  it('parses the decision body and rejects other decisions', () => {
    expect(ResolveAppApprovalBodySchema.safeParse({ decision: 'allow-once' }).success).toBe(true)
    expect(ResolveAppApprovalBodySchema.safeParse({ decision: 'deny' }).success).toBe(true)
    expect(ResolveAppApprovalBodySchema.safeParse({ decision: 'allow-always' }).success).toBe(false)
    expect(ResolveAppApprovalBodySchema.safeParse({}).success).toBe(false)
  })

  it('round-trips the answer resource and rejects extra fields', () => {
    const answer = { approvalId: 'app_1', decision: 'deny' as const }
    expect(AppApprovalResultSchema.parse(answer)).toEqual(answer)
    expect(
      AppApprovalResultSchema.safeParse({ ...answer, extra: true }).success,
    ).toBe(false)
  })
})

describe('CreateMcpServerBodySchema stays config-shaped (S-07 R31 note)', () => {
  it('still parses builtin-shaped bodies at the schema level (route rejects, R31)', () => {
    // The schema carries the transport enum; rejecting `transport:"builtin"`
    // on POST is route semantics (R31), checked by the server card.
    expect(CreateMcpServerBodySchema.safeParse({ name: 'b', transport: 'builtin' }).success).toBe(
      true,
    )
  })
})
