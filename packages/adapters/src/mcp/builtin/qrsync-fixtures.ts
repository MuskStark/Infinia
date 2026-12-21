/**
 * Test-only fixtures for the built-in `qrsync` server tests: the connection
 * helper over in-memory transport pairs with the protocol fakes (FakeFsPort,
 * FakeStorePort, FakeClock) and typed accessors for the SDK's union result
 * shapes, mirroring `excel-fixtures.ts`. Never imported by the server or the
 * package index.
 */

import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { z } from 'zod'

import { FakeClock, FakeFsPort, FakeStorePort } from '@infinia/v2-protocol'

import { createQrsyncBuiltinDefinition } from './qrsync-server.js'

export const ROOT = 'test-workspace'
export const UI_HTML = '<!doctype html><html><body>qrsync app</body></html>'
export const APP_VERSION = '0.0.0-test'
export const APP_MIME = 'text/html;profile=mcp-app'
export const QRSYNC_URI = 'ui://qrsync/app'
const TTL_MS = 30 * 60 * 1000

export interface QrsyncHarness {
  client: Client
  fs: FakeFsPort
  store: FakeStorePort
  clock: FakeClock
  close(): Promise<void>
}

/** A connected harness with a deterministic history id counter. */
export async function connectHarness(
  resolveWorkspaceRoot: (sessionId: string | null) => Promise<string> = () => Promise.resolve(ROOT),
): Promise<QrsyncHarness> {
  const fs = new FakeFsPort()
  const store = new FakeStorePort()
  const clock = new FakeClock(1_700_000_000_000)
  let historyCounter = 0
  const definition = createQrsyncBuiltinDefinition({
    fs,
    store,
    clock,
    resolveWorkspaceRoot,
    uiHtml: UI_HTML,
    appVersion: APP_VERSION,
    newHistoryId: () => `h${String((historyCounter += 1)).padStart(12, '0')}`,
  })
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair()
  await definition.attach(serverTransport)
  const client = new Client({ name: 'qrsync-server-test', version: APP_VERSION })
  await client.connect(clientTransport)
  return {
    client,
    fs,
    store,
    clock,
    close: async () => {
      await client.close()
    },
  }
}

export const TTL_ADVANCE = TTL_MS + 1000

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

/** The structured payload of a successful call. */
export function payloadOf(result: unknown): Record<string, unknown> {
  return recordOf(result)['structuredContent'] as Record<string, unknown>
}

const RAW_TOOLS_RESULT = z.object({ tools: z.array(z.record(z.string(), z.unknown())) })

/** tools/list narrowed so `_meta` survives the SDK schema. */
export async function rawListTools(client: Client): Promise<Record<string, unknown>[]> {
  const result = await client.request({ method: 'tools/list', params: {} }, RAW_TOOLS_RESULT)
  return result.tools
}
