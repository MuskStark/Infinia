import { describe, expect, it } from 'vitest'

import { ToolCatalogEntrySchema, ToolCatalogSchema } from './index.js'

// specs/http 路由表「工具」〔2026-12-15 补 · 卡 W6〕: GET /api/v1/tools/catalog
// — the ui-workflow R18 tool dropdown source.

const ENTRY = {
  name: 'read-file',
  description: 'Read a text file from the workspace.',
  inputSchema: {
    type: 'object',
    properties: { path: { type: 'string' } },
    required: ['path'],
    additionalProperties: false,
  },
} as const

describe('ToolCatalogEntrySchema (specs/http 工具 · 2026-12-15 补)', () => {
  it('accepts an entry whose inputSchema is a JSON-schema object', () => {
    expect(ToolCatalogEntrySchema.safeParse(ENTRY).success).toBe(true)
  })

  it('accepts any JSON value as inputSchema (the object filter is the server side)', () => {
    expect(ToolCatalogEntrySchema.safeParse({ ...ENTRY, inputSchema: { type: 'string' } }).success).toBe(true)
    expect(ToolCatalogEntrySchema.safeParse({ ...ENTRY, inputSchema: 'text' }).success).toBe(true)
    expect(ToolCatalogEntrySchema.safeParse({ ...ENTRY, inputSchema: 3 }).success).toBe(true)
    expect(ToolCatalogEntrySchema.safeParse({ ...ENTRY, inputSchema: null }).success).toBe(true)
    expect(ToolCatalogEntrySchema.safeParse({ ...ENTRY, inputSchema: undefined }).success).toBe(false)
  })

  it('rejects missing fields and unknown keys', () => {
    const { description: _description, ...withoutDescription } = ENTRY
    expect(ToolCatalogEntrySchema.safeParse(withoutDescription).success).toBe(false)
    const { inputSchema: _inputSchema, ...withoutSchema } = ENTRY
    expect(ToolCatalogEntrySchema.safeParse(withoutSchema).success).toBe(false)
    expect(ToolCatalogEntrySchema.safeParse({ ...ENTRY, extra: true }).success).toBe(false)
  })
})

describe('ToolCatalogSchema', () => {
  it('wraps the entries in the list envelope', () => {
    expect(ToolCatalogSchema.safeParse({ items: [ENTRY], nextCursor: null }).success).toBe(true)
    expect(ToolCatalogSchema.safeParse({ items: [], nextCursor: null }).success).toBe(true)
    expect(ToolCatalogSchema.safeParse({ items: [ENTRY] }).success).toBe(false)
    expect(ToolCatalogSchema.safeParse({ items: [{ ...ENTRY, name: 1 }], nextCursor: null }).success).toBe(false)
  })
})
