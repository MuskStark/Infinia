/**
 * Absolute paths in the built-in `excel` server (specs/excel R1 / R3 修订 and
 * examples E30 / E31 / E34, card R9.9), driven through the SDK `Client` over
 * the REAL Node port and real temporary directories: a path may address the
 * computer instead of the workspace, and the answer spells it back the way
 * the caller did.
 */

import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import type { FsPort } from '@infinia/v2-protocol'

import { createNodeFsPort } from '../../fs/fs-port.js'
import type { BuiltinServerDefinition } from '../types.js'
import { APP_VERSION, FIXTURE_SHEETS, recordOf, rootOf, textAt, UI_HTML, workbookBytes } from './excel-fixtures.js'
import { EXCEL_SERVER_ID, createExcelBuiltinDefinition } from './excel-server.js'

const OLD_RESULT = 'old split result'

/** A Node port whose write of one path fails (E34's injected failure). */
function failingOn(fs: FsPort, name: string): FsPort {
  return {
    ...fs,
    writeBytes: async (root, path, bytes) => {
      if (path.endsWith(name)) throw Object.assign(new Error(`disk full while writing ${path}`), { code: 'IO' })
      return fs.writeBytes(root, path, bytes)
    },
  }
}

let base = ''
let books = ''
let project = ''
let out = ''

async function connect(fs: FsPort, resolveWorkspaceRoot: (sessionId: string | null) => Promise<string>): Promise<Client> {
  const definition: BuiltinServerDefinition = createExcelBuiltinDefinition({
    fs,
    resolveWorkspaceRoot,
    uiHtml: UI_HTML,
    appVersion: APP_VERSION,
  })
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair()
  await definition.attach(serverTransport)
  const client = new Client({ name: 'excel-absolute-test', version: APP_VERSION })
  await client.connect(clientTransport)
  return client
}

const errorText = (result: unknown): string => textAt(result, 0)

beforeEach(() => {
  base = mkdtempSync(join(tmpdir(), 'infinia-excel-abs-'))
  books = join(base, 'books')
  project = join(base, 'project')
  out = join(base, 'out')
  for (const dir of [books, project, out]) mkdirSync(dir)
  writeFileSync(join(books, 'orders.xlsx'), workbookBytes(FIXTURE_SHEETS))
  writeFileSync(join(project, 'orders.xlsx'), workbookBytes(FIXTURE_SHEETS))
})

afterEach(() => {
  rmSync(base, { recursive: true, force: true })
})

describe('absolute paths in the built-in excel server (card R9.9)', () => {
  it('E31: reads a workbook outside the workspace and spells the path back as the caller did', async () => {
    const client = await connect(createNodeFsPort(), rootOf(project))
    const path = join(books, 'orders.xlsx')
    const analyzed = await client.callTool({ name: 'analyze', arguments: { path } })
    expect(analyzed.isError).toBeUndefined()
    expect(textAt(analyzed, 0)).toBe(`Workbook ${path} has 2 sheets: Items, Notes`)
    expect(recordOf(analyzed.structuredContent)['source']).toBe(path)
    // A relative path still reads the project, and is still spelled relatively.
    const relative = await client.callTool({ name: 'analyze', arguments: { path: 'orders.xlsx' } })
    expect(textAt(relative, 0)).toBe('Workbook orders.xlsx has 2 sheets: Items, Notes')
    await client.close()
  })

  it('E31: without a workspace an absolute path works; a relative path and browse do not', async () => {
    const client = await connect(createNodeFsPort(), async () => '')
    const analyzed = await client.callTool({ name: 'analyze', arguments: { path: join(books, 'orders.xlsx') } })
    expect(analyzed.isError).toBeUndefined()
    const relative = await client.callTool({ name: 'analyze', arguments: { path: 'orders.xlsx' } })
    expect(errorText(relative)).toBe('WORKSPACE_UNAVAILABLE: the session has no workspace to split in')
    const browsed = await client.callTool({ name: 'browse', arguments: {} })
    expect(errorText(browsed)).toBe('WORKSPACE_UNAVAILABLE: the session has no workspace to split in')
    await client.close()
  })

  it('E31: the error codes keep their meaning for both spellings', async () => {
    const client = await connect(createNodeFsPort(), rootOf(project))
    const escaping = await client.callTool({ name: 'analyze', arguments: { path: '../outside/book.xlsx' } })
    expect(errorText(escaping)).toMatch(/^PATH_OUTSIDE_ROOT: (?!PATH_OUTSIDE_ROOT)/)
    const text = await client.callTool({ name: 'analyze', arguments: { path: join(base, 'notes.txt') } })
    expect(errorText(text)).toMatch(/^UNSUPPORTED_FILE: only \.xlsx workbooks are supported: .*notes\.txt$/)
    // A drive-letter path on a POSIX machine: its root does not exist here.
    const drive = await client.callTool({ name: 'analyze', arguments: { path: 'C:\\data\\book.xlsx' } })
    expect(errorText(drive)).toMatch(/^NOT_FOUND: /)
    // `browse` only reads the workspace: `/data` is a project-relative path to it.
    const browsed = await client.callTool({ name: 'browse', arguments: { path: '/data' } })
    expect(errorText(browsed)).toMatch(/^PATH_OUTSIDE_ROOT: /)
    // A missing absolute workbook is named with its full path.
    const missing = await client.callTool({ name: 'analyze', arguments: { path: join(base, 'missing.xlsx') } })
    expect(errorText(missing)).toBe(`NOT_FOUND: workbook not found: ${join(base, 'missing.xlsx')}`)
    await client.close()
  })

  it('E31: an absolute source with a relative outputDir writes into the workspace', async () => {
    const client = await connect(createNodeFsPort(), rootOf(project))
    const result = await client.callTool({
      name: 'split',
      arguments: { plan: { source: join(books, 'orders.xlsx'), by: { mode: 'sheet' } }, outputDir: 'out/' },
    })
    expect(result.isError).toBeUndefined()
    expect(textAt(result, 0)).toBe(`Wrote 2 files to out`)
    expect(result.structuredContent).toEqual({ outputDir: 'out', fileCount: 2, files: ['Items.xlsx', 'Notes.xlsx'] })
    expect(existsSync(join(project, 'out', 'Items.xlsx'))).toBe(true)
    expect(existsSync(join(project, 'out', 'Notes.xlsx'))).toBe(true)
    expect(existsSync(join(books, 'split'))).toBe(false)
    await client.close()
  })

  it('E31: a relative source with an absolute outputDir writes there and answers the absolute path', async () => {
    const client = await connect(createNodeFsPort(), rootOf(project))
    const target = join(out, '出结果')
    const result = await client.callTool({
      name: 'split',
      arguments: { plan: { source: 'orders.xlsx', by: { mode: 'sheet' } }, outputDir: `${target}/` },
    })
    expect(result.isError).toBeUndefined()
    expect(result.structuredContent).toEqual({ outputDir: target, fileCount: 2, files: ['Items.xlsx', 'Notes.xlsx'] })
    expect(textAt(result, 0)).toBe(`Wrote 2 files to ${target}`)
    expect(existsSync(join(target, 'Items.xlsx'))).toBe(true)
    expect(existsSync(join(project, 'split'))).toBe(false)
    await client.close()
  })

  it('E30/E31: an absolute source splits beside itself by default; estimate names that directory and creates nothing', async () => {
    const client = await connect(createNodeFsPort(), rootOf(project))
    const plan = { source: join(books, 'orders.xlsx'), by: { mode: 'sheet' } }
    const beside = join(books, 'split', 'orders')
    const estimate = await client.callTool({ name: 'estimate', arguments: { plan } })
    expect(textAt(estimate, 0)).toBe(`The split would write 2 files to ${beside}/`)
    expect(existsSync(join(books, 'split'))).toBe(false)
    const result = await client.callTool({ name: 'split', arguments: { plan } })
    expect(result.structuredContent).toMatchObject({ outputDir: beside, fileCount: 2 })
    expect(existsSync(join(beside, 'Items.xlsx'))).toBe(true)
    expect(existsSync(join(project, 'split'))).toBe(false)
    await client.close()
  })

  it('E34: a failed split into another directory restores what it had replaced', async () => {
    writeFileSync(join(out, 'Items.xlsx'), OLD_RESULT)
    const client = await connect(failingOn(createNodeFsPort(), 'Notes.xlsx'), rootOf(project))
    const result = await client.callTool({
      name: 'split',
      arguments: { plan: { source: join(books, 'orders.xlsx'), by: { mode: 'sheet' } }, outputDir: out },
    })
    expect(result.isError).toBe(true)
    expect(errorText(result)).toMatch(/^SPLIT_FAILED: writing the output files failed: disk full while writing /)
    expect(readFileSync(join(out, 'Items.xlsx'), 'utf8')).toBe(OLD_RESULT)
    expect(existsSync(join(out, 'Notes.xlsx'))).toBe(false)
    await client.close()
  })

  it('the filesystem root is not an output directory', async () => {
    const client = await connect(createNodeFsPort(), rootOf(project))
    const result = await client.callTool({
      name: 'split',
      arguments: { plan: { source: 'orders.xlsx', by: { mode: 'sheet' } }, outputDir: '/' },
    })
    expect(result.isError).toBe(true)
    expect(recordOf(result.structuredContent)).toMatchObject({ error: { code: 'INVALID_PLAN', details: { path: 'outputDir' } } })
    await client.close()
  })

  it('declares both path spellings in its instructions and tool descriptions', async () => {
    const client = await connect(createNodeFsPort(), rootOf(project))
    const instructions = client.getInstructions() ?? ''
    expect(instructions).toContain('absolute')
    const tools = await client.listTools()
    for (const name of ['analyze', 'estimate', 'split']) {
      const tool = tools.tools.find((candidate) => candidate.name === name)
      expect(tool?.description).toContain('absolute')
    }
    // `browse` stays workspace-relative: its path parameter says so.
    const browse = tools.tools.find((candidate) => candidate.name === 'browse')
    const browsePath = recordOf(recordOf(recordOf(browse?.inputSchema)['properties'])['path'])
    expect(String(browsePath['description'])).toContain('Workspace-relative directory')
    await client.close()
  })
})

describe('the excel builtin definition id (unchanged by card R9.9)', () => {
  it('is still `excel`', () => {
    expect(EXCEL_SERVER_ID).toBe('excel')
  })
})
