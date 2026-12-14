import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { ListToolsResultSchema } from '@modelcontextprotocol/sdk/types.js'
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { z } from 'zod'

import { FakeFsPort } from '@infinia/v2-protocol'

import { BUILTIN_SESSION_META_KEY } from '../builtin.js'
import { createNodeFsPort } from '../../fs/fs-port.js'
import {
  APP_MIME,
  APP_VERSION,
  COLUMN_PLAN,
  connectDefinition,
  connectSeeded,
  detailsPathOf,
  DUP_SHEETS,
  entriesOf,
  errorOf,
  FIXTURE_SHEETS,
  recordOf,
  ROOT,
  rootOf,
  textAt,
  UI_HTML,
  workbookBytes,
} from './excel-fixtures.js'
import { EXCEL_RESOURCE_URI, EXCEL_SERVER_ID, createExcelBuiltinDefinition } from './excel-server.js'

/**
 * The built-in `excel` MCP server (specs/excel/SPEC.md 服务器/计划/错误码/App
 * 资源, card R6.3b) driven through the SDK `Client` over in-memory pairs, the
 * pattern card R6.3's hosting tests use. Fixtures live in
 * `excel-fixtures.ts`. Examples: E1, E4, E6, E13's NOT_A_WORKBOOK half, E15
 * and the three wizard calls of E16.
 */

const RAW_TOOLS_RESULT = ListToolsResultSchema.extend({ tools: z.array(z.record(z.string(), z.unknown())) })

async function rawListTools(client: Client): Promise<Record<string, unknown>[]> {
  const result = await client.request({ method: 'tools/list', params: {} }, RAW_TOOLS_RESULT)
  return result.tools
}

describe('excel built-in server (card R6.3b)', () => {
  it('exposes the four tools with App bindings, annotations and English descriptions', async () => {
    const { client, definition } = await connectSeeded()
    expect(definition.id).toBe(EXCEL_SERVER_ID)
    expect(definition.id).toBe('excel')
    expect(definition.name).toBe('Excel Splitter')
    const tools = await rawListTools(client)
    expect(tools.map((tool) => tool['name'])).toEqual(['analyze', 'estimate', 'split', 'browse'])
    const byName = new Map(tools.map((tool) => [String(tool['name']), tool as Record<string, unknown>]))
    const analyze = byName.get('analyze') ?? {}
    const estimate = byName.get('estimate') ?? {}
    const split = byName.get('split') ?? {}
    const browse = byName.get('browse') ?? {}
    expect(analyze['annotations']).toEqual({ readOnlyHint: true })
    expect(estimate['annotations']).toEqual({ readOnlyHint: true })
    expect(split['annotations']).toEqual({ destructiveHint: true, timeoutHint: 300000 })
    expect(browse['annotations']).toEqual({ readOnlyHint: true })
    for (const tool of [analyze, estimate, split, browse]) {
      const meta = (tool['_meta'] ?? {}) as Record<string, unknown>
      expect(meta['ui/resourceUri']).toBe(EXCEL_RESOURCE_URI)
      const description = tool['description']
      expect(typeof description).toBe('string')
      expect(String(description).length).toBeGreaterThan(0)
    }
    for (const tool of [analyze, estimate, split]) {
      const meta = (tool['_meta'] ?? {}) as Record<string, unknown>
      expect(meta['ui']).toEqual({ resourceUri: EXCEL_RESOURCE_URI })
    }
    // `browse` is app-only (E15); the other three keep the default visibility.
    const browseMeta = (browse['_meta'] ?? {}) as Record<string, unknown>
    expect(browseMeta['ui']).toEqual({ resourceUri: EXCEL_RESOURCE_URI, visibility: ['app'] })
    await client.close()
  })

  it('serves the wizard HTML as the single App resource (App 资源)', async () => {
    const { client } = await connectSeeded()
    const listed = await client.listResources()
    expect(listed.resources).toEqual([{ uri: EXCEL_RESOURCE_URI, name: 'Excel Splitter', mimeType: APP_MIME }])
    const read = await client.readResource({ uri: EXCEL_RESOURCE_URI })
    const content = recordOf(read.contents[0])
    expect(content['mimeType']).toBe(APP_MIME)
    expect(content['text']).toBe(UI_HTML)
    // R26: no `_meta` — the resource declares no csp and no permissions.
    expect(content['_meta']).toBeUndefined()
    await expect(client.readResource({ uri: 'ui://other/panel' })).rejects.toMatchObject({ code: -32002 })
    await expect(client.readResource({ uri: 'https://elsewhere/x' })).rejects.toMatchObject({ code: -32002 })
    await client.close()
  })

  it('answers E1-shaped analyze results with an English summary', async () => {
    const { client } = await connectSeeded()
    const result = await client.callTool({ name: 'analyze', arguments: { path: 'orders.xlsx' } })
    expect(result.isError).toBeUndefined()
    expect(result.content).toHaveLength(2)
    expect(textAt(result, 0)).toBe('Workbook orders.xlsx has 2 sheets: Items, Notes')
    expect(textAt(result, 1)).toBe(JSON.stringify(result.structuredContent))
    // Exact match proves only `name`/`columns` fields (no extra engine fields).
    expect(result.structuredContent).toEqual({
      source: 'orders.xlsx',
      sheets: [
        { name: 'Items', columns: [{ index: 0, header: 'Region' }, { index: 1, header: 'Amount' }] },
        { name: 'Notes', columns: [{ index: 0, header: 'hello' }] },
      ],
    })
    await client.close()
  })

  it('answers NOT_A_WORKBOOK as an isError result for junk files (E13)', async () => {
    const { client } = await connectSeeded()
    const result = await client.callTool({ name: 'analyze', arguments: { path: 'junk.xlsx' } })
    expect(result.isError).toBe(true)
    expect(result.content).toHaveLength(1)
    expect(textAt(result, 0)).toMatch(/^NOT_A_WORKBOOK:/)
    expect(errorOf(result).code).toBe('NOT_A_WORKBOOK')
    await client.close()
  })

  it('answers a port error with its code exactly once (E19)', async () => {
    // The node port throws errors whose message already starts with its code.
    const base = mkdtempSync(join(tmpdir(), 'infinia-excel-error-'))
    try {
      const definition = createExcelBuiltinDefinition({
        fs: createNodeFsPort(),
        resolveWorkspaceRoot: async () => base,
        uiHtml: UI_HTML,
        appVersion: APP_VERSION,
      })
      const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair()
      await definition.attach(serverTransport)
      const client = new Client({ name: 'excel-error-test', version: APP_VERSION })
      await client.connect(clientTransport)

      const outside = await client.callTool({ name: 'analyze', arguments: { path: '../outside/book.xlsx' } })
      expect(outside.isError).toBe(true)
      expect(outside.content).toHaveLength(1)
      const error = errorOf(outside)
      expect(error.code).toBe('PATH_OUTSIDE_ROOT')
      expect(error.message).not.toMatch(/^PATH_OUTSIDE_ROOT:/)
      expect(textAt(outside, 0)).toBe(`PATH_OUTSIDE_ROOT: ${error.message}`)
      await client.close()
    } finally {
      rmSync(base, { recursive: true, force: true })
    }
  })

  it('answers the column-matching codes of E4', async () => {
    const { client, fs } = await connectSeeded()
    await fs.writeBytes(ROOT, 'dup.xlsx', workbookBytes(DUP_SHEETS))
    const call = (column: string | number) =>
      client.callTool({
        name: 'estimate',
        arguments: { plan: { source: 'dup.xlsx', by: { mode: 'column', sheet: 'People', column } } },
      })
    expect(errorOf(await call('Name')).code).toBe('AMBIGUOUS_COLUMN')
    expect(errorOf(await call(7)).code).toBe('UNKNOWN_COLUMN')
    expect(errorOf(await call('Nope')).code).toBe('UNKNOWN_COLUMN')
    await client.close()
  })

  it('previews a column split with estimate and writes nothing (E10)', async () => {
    const { client, fs } = await connectSeeded()
    const result = await client.callTool({ name: 'estimate', arguments: { plan: COLUMN_PLAN } })
    expect(result.isError).toBeUndefined()
    expect(textAt(result, 0)).toBe('The split would write 3 files to split/orders/')
    expect(textAt(result, 1)).toBe(JSON.stringify(result.structuredContent))
    expect(result.structuredContent).toEqual({
      fileCount: 3,
      files: [
        { name: 'orders_East.xlsx', sheetCount: 1, rows: 1 },
        { name: 'orders_North.xlsx', sheetCount: 1, rows: 1 },
        { name: 'orders_West.xlsx', sheetCount: 1, rows: 1 },
      ],
      truncated: false,
    })
    const top = await fs.listDir(ROOT, '.')
    expect(top.map((entry) => entry.name).sort()).toEqual(['junk.xlsx', 'orders.xlsx'])
    await client.close()
  })

  it('splits by column, writes the three files and answers the summary (E3/E16)', async () => {
    const { client, fs } = await connectSeeded()
    const result = await client.callTool({ name: 'split', arguments: { plan: COLUMN_PLAN } })
    expect(result.isError).toBeUndefined()
    expect(textAt(result, 0)).toBe('Wrote 3 files to split/orders')
    expect(textAt(result, 1)).toBe(JSON.stringify(result.structuredContent))
    expect(result.structuredContent).toEqual({
      outputDir: 'split/orders',
      fileCount: 3,
      files: ['orders_East.xlsx', 'orders_North.xlsx', 'orders_West.xlsx'],
    })
    const written = await fs.listDir(ROOT, 'split/orders')
    expect(written.map((entry) => entry.name)).toEqual(['orders_East.xlsx', 'orders_North.xlsx', 'orders_West.xlsx'])
    await client.close()
  })

  it('answers the spec codes for E6-shaped invalid rules', async () => {
    const { client } = await connectSeeded()
    const call = (rules: unknown) =>
      client.callTool({
        name: 'split',
        arguments: { plan: { source: 'orders.xlsx', by: { mode: 'rules', rules } } },
      })
    expect(errorOf(await call([])).code).toBe('INVALID_PLAN')
    expect(errorOf(await call([{ sheet: 'Items', copyAll: true }])).code).toBe('NO_SPLIT_RULES')
    expect(
      errorOf(await call([{ sheet: 'Items', column: 'Region' }, { sheet: 'Items', column: 'Region' }])).code,
    ).toBe('DUPLICATE_RULE')
    const mixed = await call([{ sheet: 'Items', copyAll: true, column: 'Region' }])
    expect(errorOf(mixed).code).toBe('INVALID_PLAN')
    expect(detailsPathOf(mixed)).toBe('by.rules.0.column')
    await client.close()
  })

  it('accepts a whole rule through estimate and split (E20, card R8.1)', async () => {
    const { client, fs } = await connectSeeded()
    const plan = { source: 'orders.xlsx', by: { mode: 'rules', rules: [{ sheet: 'Items', whole: true }] } }
    const estimate = await client.callTool({ name: 'estimate', arguments: { plan } })
    expect(estimate.isError).toBeUndefined()
    expect(estimate.structuredContent).toEqual({
      fileCount: 1,
      files: [{ name: 'Items.xlsx', sheetCount: 1, rows: 3 }],
      truncated: false,
    })
    const split = await client.callTool({ name: 'split', arguments: { plan } })
    expect(split.isError).toBeUndefined()
    expect(split.structuredContent).toEqual({
      outputDir: 'split/orders',
      fileCount: 1,
      files: ['Items.xlsx'],
    })
    const written = await fs.listDir(ROOT, 'split/orders')
    expect(written.map((entry) => entry.name)).toEqual(['Items.xlsx'])
    await client.close()
  })

  it('answers INVALID_PLAN with details.path for non-object arguments', async () => {
    const { client } = await connectSeeded()
    const wrongEnvelope = await client.callTool({ name: 'estimate', arguments: { source: 5 } })
    expect(wrongEnvelope.isError).toBe(true)
    expect(errorOf(wrongEnvelope).code).toBe('INVALID_PLAN')
    expect(detailsPathOf(wrongEnvelope)).toBe('plan')
    const planNotObject = await client.callTool({ name: 'split', arguments: { plan: 5 } })
    expect(planNotObject.isError).toBe(true)
    expect(errorOf(planNotObject).code).toBe('INVALID_PLAN')
    expect(detailsPathOf(planNotObject)).toBe('plan')
    await client.close()
  })

  it('lists only .xlsx workbooks and child directories for the wizard (E15)', async () => {
    const fs = new FakeFsPort()
    fs.seedFile(ROOT, 'a.xlsx', 'workbook bytes')
    fs.seedFile(ROOT, 'notes/t.xlsx', 'workbook bytes')
    fs.seedFile(ROOT, 'notes/readme.md', 'not a workbook')
    fs.seedFile(ROOT, '.hidden/x.xlsx', 'hidden')
    fs.seedFile(ROOT, 'node_modules/y/x.xlsx', 'dependency')
    const { client } = await connectDefinition(fs, rootOf(ROOT))
    const workbooks = await client.callTool({ name: 'browse', arguments: {} })
    expect(workbooks.isError).toBeUndefined()
    expect(textAt(workbooks, 0)).toBe('Found 2 workbooks under .')
    expect(entriesOf(workbooks).map((entry) => entry['path'])).toEqual(['a.xlsx', 'notes/t.xlsx'])
    const directories = await client.callTool({ name: 'browse', arguments: { kind: 'directory' } })
    expect(textAt(directories, 0)).toBe('Found 1 directories under .')
    expect(directories.structuredContent).toEqual({ entries: [{ path: 'notes', kind: 'directory' }] })
    await client.close()
  })

  it('answers WORKSPACE_UNAVAILABLE when the resolver finds no workspace (R32a)', async () => {
    const { client } = await connectSeeded(async () => '')
    const result = await client.callTool({ name: 'analyze', arguments: { path: 'orders.xlsx' } })
    expect(result.isError).toBe(true)
    expect(textAt(result, 0)).toBe('WORKSPACE_UNAVAILABLE: the session has no workspace to split in')
    expect(errorOf(result).code).toBe('WORKSPACE_UNAVAILABLE')
    await client.close()
  })

  it('resolves the workspace root per call session (R32a/E31)', async () => {
    const base = mkdtempSync(join(tmpdir(), 'infinia-excel-roots-'))
    try {
      const dirA = join(base, 'project-a')
      const dirB = join(base, 'project-b')
      mkdirSync(dirA, { recursive: true })
      mkdirSync(dirB, { recursive: true })
      writeFileSync(join(dirA, 'a.xlsx'), workbookBytes(FIXTURE_SHEETS))
      writeFileSync(join(dirB, 'b.xlsx'), workbookBytes(FIXTURE_SHEETS))
      const definition = createExcelBuiltinDefinition({
        fs: createNodeFsPort(),
        resolveWorkspaceRoot: async (sessionId) => {
          if (sessionId === 's_a') return dirA
          if (sessionId === 's_b') return dirB
          return ''
        },
        uiHtml: UI_HTML,
        appVersion: APP_VERSION,
      })
      const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair()
      await definition.attach(serverTransport)
      const client = new Client({ name: 'excel-roots-test', version: APP_VERSION })
      await client.connect(clientTransport)

      // Session A reads its own project's workbook; B's directory is untouched.
      const analyzed = await client.callTool({
        name: 'analyze',
        arguments: { path: 'a.xlsx' },
        _meta: { [BUILTIN_SESSION_META_KEY]: 's_a' },
      })
      expect(analyzed.isError).toBeUndefined()
      expect(textAt(analyzed, 0)).toBe('Workbook a.xlsx has 2 sheets: Items, Notes')
      expect(existsSync(join(dirB, 'a.xlsx'))).toBe(false)

      // Session B has no a.xlsx in its own root → the engine's NOT_FOUND.
      const missing = await client.callTool({
        name: 'analyze',
        arguments: { path: 'a.xlsx' },
        _meta: { [BUILTIN_SESSION_META_KEY]: 's_b' },
      })
      expect(missing.isError).toBe(true)
      expect(errorOf(missing).code).toBe('NOT_FOUND')

      // No session meta → the resolver sees `null` → WORKSPACE_UNAVAILABLE.
      const sessionless = await client.callTool({ name: 'analyze', arguments: { path: 'a.xlsx' } })
      expect(sessionless.isError).toBe(true)
      expect(errorOf(sessionless).code).toBe('WORKSPACE_UNAVAILABLE')

      // A non-string session value counts as "no session" too.
      const nonString = await client.callTool({
        name: 'analyze',
        arguments: { path: 'a.xlsx' },
        _meta: { [BUILTIN_SESSION_META_KEY]: 42 },
      })
      expect(nonString.isError).toBe(true)
      expect(errorOf(nonString).code).toBe('WORKSPACE_UNAVAILABLE')

      await client.close()
    } finally {
      rmSync(base, { recursive: true, force: true })
    }
  })

  it('serves two independent instances through two attaches', async () => {
    const fs = new FakeFsPort()
    await fs.writeBytes(ROOT, 'orders.xlsx', workbookBytes(FIXTURE_SHEETS))
    const definition = createExcelBuiltinDefinition({ fs, resolveWorkspaceRoot: rootOf(ROOT), uiHtml: UI_HTML, appVersion: APP_VERSION })
    const firstPair = InMemoryTransport.createLinkedPair()
    const secondPair = InMemoryTransport.createLinkedPair()
    await definition.attach(firstPair[1])
    await definition.attach(secondPair[1])
    const one = new Client({ name: 'excel-test-one', version: APP_VERSION })
    const two = new Client({ name: 'excel-test-two', version: APP_VERSION })
    await one.connect(firstPair[0])
    await two.connect(secondPair[0])
    const summary = 'Workbook orders.xlsx has 2 sheets: Items, Notes'
    expect(textAt(await one.callTool({ name: 'analyze', arguments: { path: 'orders.xlsx' } }), 0)).toBe(summary)
    expect(textAt(await two.callTool({ name: 'analyze', arguments: { path: 'orders.xlsx' } }), 0)).toBe(summary)
    await one.callTool({
      name: 'split',
      arguments: { plan: { source: 'orders.xlsx', by: { mode: 'sheet', sheets: ['Items'] } } },
    })
    const browsed = await two.callTool({ name: 'browse', arguments: {} })
    expect(errorOf(browsed).code).toBe('')
    expect(entriesOf(browsed).map((entry) => entry['path'])).toContain('split/orders/Items.xlsx')
    await one.close()
    await two.close()
  })
})
