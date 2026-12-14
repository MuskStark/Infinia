/**
 * Test-only fixtures for the built-in `excel` server tests (card R6.3b):
 * minimal `fflate`-built `.xlsx` packages on the shared `FakeFsPort`, the
 * connection helpers over in-memory pairs, and typed accessors for the SDK's
 * union result shapes. Never imported by `excel-server.ts` / the package
 * index; mirrors the engine's own `packages/agent/src/excel/testing/`
 * fixture precedent.
 */

import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { strToU8, zipSync } from 'fflate'

import { FakeFsPort } from '@infinia/v2-protocol'

import type { BuiltinServerDefinition } from '../types.js'
import { createExcelBuiltinDefinition } from './excel-server.js'

export const ROOT = 'test-workspace'
export const UI_HTML = '<!doctype html><html><body>excel wizard</body></html>'
export const APP_VERSION = '0.0.0-test'
export const APP_MIME = 'text/html;profile=mcp-app'
export const COLUMN_PLAN = {
  source: 'orders.xlsx',
  by: { mode: 'column', sheet: 'Items', column: 'Region' },
} as const

const XML_DECL = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
const MAIN_NS = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main'
const REL_NS = 'http://schemas.openxmlformats.org/package/2006/relationships'
const OD_REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
const CELL_LETTERS = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H']

type FixtureCell = string | number

function escapeXml(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
}

function cellXml(ref: string, cell: FixtureCell): string {
  if (typeof cell === 'number') return `<c r="${ref}"><v>${cell}</v></c>`
  return `<c r="${ref}" t="inlineStr"><is><t xml:space="preserve">${escapeXml(cell)}</t></is></c>`
}

function rowXml(number: number, cells: FixtureCell[]): string {
  const inner = cells.map((cell, index) => cellXml(`${CELL_LETTERS[index] ?? ''}${number}`, cell)).join('')
  return `<row r="${number}">${inner}</row>`
}

/** A minimal engine-readable `.xlsx` package: inline-string and number cells. */
export function workbookBytes(sheets: { name: string; rows: FixtureCell[][] }[]): Uint8Array {
  const parts: Record<string, Uint8Array> = {}
  sheets.forEach((sheet, index) => {
    const rows = sheet.rows.map((cells, row) => rowXml(row + 1, cells)).join('')
    parts[`xl/worksheets/sheet${index + 1}.xml`] = strToU8(
      `${XML_DECL}<worksheet xmlns="${MAIN_NS}"><sheetData>${rows}</sheetData></worksheet>`,
    )
  })
  const sheetTags = sheets
    .map((sheet, index) => `<sheet name="${escapeXml(sheet.name)}" sheetId="${index + 1}" r:id="rId${index + 1}"/>`)
    .join('')
  parts['xl/workbook.xml'] = strToU8(
    `${XML_DECL}<workbook xmlns="${MAIN_NS}" xmlns:r="${OD_REL}"><sheets>${sheetTags}</sheets></workbook>`,
  )
  const sheetRels = sheets
    .map((_, index) => `<Relationship Id="rId${index + 1}" Type="${OD_REL}/worksheet" Target="worksheets/sheet${index + 1}.xml"/>`)
    .join('')
  parts['xl/_rels/workbook.xml.rels'] = strToU8(
    `${XML_DECL}<Relationships xmlns="${REL_NS}">${sheetRels}</Relationships>`,
  )
  return zipSync(parts)
}

export const FIXTURE_SHEETS = [
  { name: 'Items', rows: [['Region', 'Amount'], ['East', 1], ['West', 2], ['North', 3]] },
  { name: 'Notes', rows: [['hello'], ['world']] },
]
export const DUP_SHEETS = [{ name: 'People', rows: [['Name', 'Name'], ['ada', 'grace']] }]

/**
 * R32a fixture resolver: every session (and a sessionless call) reads the
 * given fixture root.
 */
export function rootOf(root: string): (sessionId: string | null) => Promise<string> {
  return () => Promise.resolve(root)
}

export async function connectDefinition(
  fs: FakeFsPort,
  resolveWorkspaceRoot: (sessionId: string | null) => Promise<string>,
): Promise<{ client: Client; definition: BuiltinServerDefinition }> {
  const definition = createExcelBuiltinDefinition({ fs, resolveWorkspaceRoot, uiHtml: UI_HTML, appVersion: APP_VERSION })
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair()
  await definition.attach(serverTransport)
  const client = new Client({ name: 'excel-server-test', version: APP_VERSION })
  await client.connect(clientTransport)
  return { client, definition }
}

/** Fake workspace with the standard workbook plus a junk `.xlsx`. */
export async function connectSeeded(
  resolveWorkspaceRoot: (sessionId: string | null) => Promise<string> = rootOf(ROOT),
): Promise<{
  client: Client
  fs: FakeFsPort
  definition: BuiltinServerDefinition
}> {
  const fs = new FakeFsPort()
  await fs.writeBytes(ROOT, 'orders.xlsx', workbookBytes(FIXTURE_SHEETS))
  await fs.writeBytes(ROOT, 'junk.xlsx', strToU8('this is not a zip archive'))
  const { client, definition } = await connectDefinition(fs, resolveWorkspaceRoot)
  return { client, fs, definition }
}

export function recordOf(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {}
}

/** The `index`-th text block of a tool result (SDK result unions, untyped). */
export function textAt(result: unknown, index: number): string {
  const content = recordOf(result)['content']
  if (!Array.isArray(content)) return ''
  const text = recordOf(content[index])['text']
  return typeof text === 'string' ? text : ''
}

export function errorOf(result: unknown): { code: string; message: string; details: Record<string, unknown> } {
  const error = recordOf(recordOf(recordOf(result)['structuredContent'])['error'])
  return {
    code: typeof error['code'] === 'string' ? error['code'] : '',
    message: typeof error['message'] === 'string' ? error['message'] : '',
    details: recordOf(error['details']),
  }
}

export function detailsPathOf(result: unknown): string {
  const path = errorOf(result).details['path']
  return typeof path === 'string' ? path : ''
}

export function entriesOf(result: unknown): Record<string, unknown>[] {
  const entries = recordOf(recordOf(result)['structuredContent'])['entries']
  return Array.isArray(entries) ? entries.map(recordOf) : []
}
