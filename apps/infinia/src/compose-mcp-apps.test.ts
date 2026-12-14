import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { strToU8, zipSync } from 'fflate'

import { afterAll, describe, expect, it } from 'vitest'

import { McpServiceError, ToolRegistry } from '@infinia/v2-agent'
import type { SessionService } from '@infinia/v2-agent'
import { FakeLogger, FakeStorePort } from '@infinia/v2-protocol'
import { InMemoryEventBus } from '@infinia/v2-server'

import { compose } from './compose.js'
import { wireMcp } from './compose/mcp.js'
import type { McpWiring } from './compose/mcp.js'
import { createSystemClock } from './ports/clock.js'

/**
 * The built-in `excel` MCP server wired through the REAL composition function
 * (S-07 R31/R32, cards R6.3b/R6.4/R6.5): the projection, the directory
 * record, the wizard resource and the tool calls all run against a real
 * workspace through the host's `FsPort`, and the R28 session forwarding
 * judges with a REAL `SessionService` (created through `compose()` exactly
 * like the other composition tests do). The fixture `.xlsx` is built inline
 * with `fflate`; the wizard HTML is a fixture string passed through the
 * wiring input (the default reads the built `packages/excel-app` bundle).
 */

const root = mkdtempSync(join(tmpdir(), 'infinia-mcp-apps-'))
const UI_FIXTURE = '<!doctype html><html><body>excel wizard fixture</body></html>'

afterAll(() => {
  rmSync(root, { recursive: true, force: true })
})

const XML_DECL = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
const MAIN_NS = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main'
const REL_NS = 'http://schemas.openxmlformats.org/package/2006/relationships'
const OD_REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'

type FixtureCell = string | number

function rowXml(number: number, cells: FixtureCell[]): string {
  const inner = cells
    .map((cell, index) => {
      const ref = `${String.fromCharCode(65 + index)}${number}`
      if (typeof cell === 'number') return `<c r="${ref}"><v>${cell}</v></c>`
      return `<c r="${ref}" t="inlineStr"><is><t xml:space="preserve">${cell}</t></is></c>`
    })
    .join('')
  return `<row r="${number}">${inner}</row>`
}

/** A minimal engine-readable `.xlsx` package: one `Items` sheet, inline strings. */
function workbookBytes(): Uint8Array {
  const rows = [
    ['Region', 'Amount'],
    ['East', 1],
    ['West', 2],
  ]
    .map((cells, index) => rowXml(index + 1, cells))
    .join('')
  return zipSync({
    'xl/worksheets/sheet1.xml': strToU8(
      `${XML_DECL}<worksheet xmlns="${MAIN_NS}"><sheetData>${rows}</sheetData></worksheet>`,
    ),
    'xl/workbook.xml': strToU8(
      `${XML_DECL}<workbook xmlns="${MAIN_NS}" xmlns:r="${OD_REL}"><sheets><sheet name="Items" sheetId="1" r:id="rId1"/></sheets></workbook>`,
    ),
    'xl/_rels/workbook.xml.rels': strToU8(
      `${XML_DECL}<Relationships xmlns="${REL_NS}"><Relationship Id="rId1" Type="${OD_REL}/worksheet" Target="worksheets/sheet1.xml"/></Relationships>`,
    ),
  })
}

/** Polls until `check` holds or the deadline passes (connect + projection). */
async function waitFor(check: () => boolean | Promise<boolean>, label: string, timeoutMs = 10_000): Promise<void> {
  const deadline = Date.now() + timeoutMs
  for (;;) {
    if (await check()) return
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${label}`)
    await new Promise((resolve) => setTimeout(resolve, 50))
  }
}

/** The real `wireMcp` over a real registry and a real session service. */
function wireMcpAgainst(
  sessions: SessionService,
  resolveWorkspaceRoot: (sessionId: string | null) => Promise<string>,
  uiHtml?: string,
): McpWiring & { registry: ToolRegistry } {
  const registry = new ToolRegistry()
  const wiring = wireMcp({
    store: new FakeStorePort(),
    clock: createSystemClock(),
    registry,
    version: '0.0.0-test',
    logger: new FakeLogger(),
    resolveChat: async () => ({ error: 'UNPROCESSABLE_NO_MODEL', message: 'no model' }),
    bus: new InMemoryEventBus(),
    publishFrame: async () => {},
    resolveWorkspaceRoot,
    sessionPermission: (sessionId) => sessions.sessionPermission(sessionId),
    ...(uiHtml === undefined ? {} : { uiHtml }),
  })
  return { ...wiring, registry }
}

/** Narrows the legacy call shape (no `sessionId` → never a pending ask). */
function resultOf(
  outcome: { result: { isError: boolean; content: unknown[] } } | { pending: unknown },
): { isError: boolean; content: unknown[] } {
  if (!('result' in outcome)) throw new Error('unexpected pending ask without a sessionId')
  return outcome.result
}

/** First text block of a route call result (E31 summaries/errors). */
function firstTextOf(
  outcome: { result: { content: unknown[]; isError: boolean } } | { pending: unknown },
): string {
  const first = resultOf(outcome).content[0]
  if (typeof first === 'object' && first !== null && !Array.isArray(first)) {
    const text = (first as Record<string, unknown>)['text']
    if (typeof text === 'string') return text
  }
  return ''
}

describe('composed excel builtin (S-07 R31/R32, card R6.5)', () => {
  it('projects, lists, serves the wizard and runs the tools end to end', async () => {
    const base = join(root, `run-${Math.random().toString(36).slice(2, 8)}`)
    const workspace = join(base, 'ws')
    mkdirSync(workspace, { recursive: true })
    writeFileSync(join(workspace, 'orders.xlsx'), workbookBytes())
    // The real session service comes from the real composition root (as the
    // other composition tests do); it stays workspace-less so it declares no
    // builtin of its own.
    const composed = compose({ dataDir: join(base, 'data'), env: { INFINIA_TOKEN: 't' } })
    const { registry, mcp } = wireMcpAgainst(composed.sessions, async () => workspace, UI_FIXTURE)
    try {
      await mcp.restore() // the boot chain's `mcpRestore` step
      await waitFor(() => registry.get('mcp__excel__analyze') !== undefined, 'the excel projection')

      // E25 route half: the builtin rides the directory list, always connected.
      const excel = (await mcp.list()).items.find((server) => server.id === 'excel')
      expect(excel).toMatchObject({ id: 'excel', transport: 'builtin', status: 'connected' })

      // R11 修订 + R22: the builtin tools project with workspace scope (R32
      // confines their paths); the app-only `browse` stays out of the
      // model-facing registry.
      const capabilities = new Map(registry.snapshot().map((entry) => [entry.name, entry.capability]))
      expect(capabilities.get('mcp__excel__analyze')).toEqual({ effect: 'read', scope: 'workspace' })
      expect(capabilities.get('mcp__excel__estimate')).toEqual({ effect: 'read', scope: 'workspace' })
      expect(capabilities.get('mcp__excel__split')).toEqual({ effect: 'execute', scope: 'workspace' })
      expect(capabilities.has('mcp__excel__browse')).toBe(false)

      // The tools route lists the original names, every one App-bound.
      const tools = await mcp.tools('excel')
      expect(tools.items.map((tool) => tool.name).sort()).toEqual([
        'analyze',
        'browse',
        'estimate',
        'split',
      ])
      for (const tool of tools.items) {
        expect(tool.ui?.resourceUri).toBe('ui://excel/splitter')
      }

      // R29/E24 route half: the wizard resource is the injected HTML verbatim.
      const resource = await mcp.readResource('excel', 'ui://excel/splitter')
      expect(resource.mimeType).toBe('text/html;profile=mcp-app')
      expect(resource.text).toBe(UI_FIXTURE)
      expect(resource.meta).toEqual({})

      // R32: the read-only tool runs against the real workspace files.
      const analyzed = resultOf(await mcp.callTool('excel', 'analyze', { path: 'orders.xlsx' }))
      expect(analyzed.isError).toBe(false)

      // R28: a plan-mode session denies the write-effect tool outright while
      // the read-only tool still runs under the same session identity.
      const session = await composed.sessions.createSession()
      await composed.sessions.update(session.id, { mode: 'plan' })
      await expect(
        mcp.callTool(
          'excel',
          'split',
          { plan: { source: 'orders.xlsx', by: { mode: 'sheet' } } },
          { sessionId: session.id },
        ),
      ).rejects.toMatchObject({ code: 'PERMISSION_DENIED' })
      const readUnderPlan = resultOf(
        await mcp.callTool(
          'excel',
          'analyze',
          { path: 'orders.xlsx' },
          { sessionId: session.id },
        ),
      )
      expect(readUnderPlan.isError).toBe(false)
    } finally {
      composed.close()
    }
  }, 30_000)

  it('answers a denied split with McpServiceError PERMISSION_DENIED (R28)', async () => {
    const base = join(root, `deny-${Math.random().toString(36).slice(2, 8)}`)
    const workspace = join(base, 'ws')
    mkdirSync(workspace, { recursive: true })
    writeFileSync(join(workspace, 'orders.xlsx'), workbookBytes())
    const composed = compose({ dataDir: join(base, 'data'), env: { INFINIA_TOKEN: 't' } })
    const { mcp } = wireMcpAgainst(composed.sessions, async () => workspace, UI_FIXTURE)
    try {
      await mcp.restore()
      const session = await composed.sessions.createSession()
      await composed.sessions.update(session.id, { mode: 'plan' })
      const error = await mcp
        .callTool(
          'excel',
          'split',
          { plan: { source: 'orders.xlsx', by: { mode: 'sheet' } } },
          { sessionId: session.id },
        )
        .catch((caught: unknown) => caught)
      expect(error).toBeInstanceOf(McpServiceError)
      expect((error as McpServiceError).code).toBe('PERMISSION_DENIED')
    } finally {
      composed.close()
    }
  }, 30_000)

  it('resolves each call workspace per session with no host binding (R32a/E31)', async () => {
    const base = join(root, `e31-${Math.random().toString(36).slice(2, 8)}`)
    const dirA = join(base, 'project-a')
    const dirB = join(base, 'project-b')
    mkdirSync(dirA, { recursive: true })
    mkdirSync(dirB, { recursive: true })
    writeFileSync(join(dirA, 'a.xlsx'), workbookBytes())
    // NO workspace option: the desktop shell's launch shape. The builtin is
    // still declared, and each call resolves its session's project directory
    // (specs/projects R4) — never a process-wide binding.
    const composed = compose({ dataDir: join(base, 'data'), env: { INFINIA_TOKEN: 't' } })
    try {
      await composed.mcp.restore() // the boot chain's `mcpRestore` step
      await waitFor(async () => {
        const listed = (await composed.mcp.list()).items.find((server) => server.id === 'excel')
        return listed?.status === 'connected'
      }, 'the excel builtin connection')
      const excel = (await composed.mcp.list()).items.find((server) => server.id === 'excel')
      expect(excel).toMatchObject({ id: 'excel', transport: 'builtin', status: 'connected' })

      // One session per project: the session's workspace is its project's
      // directory (specs/projects R4).
      const projectA = await composed.projects.create({ directory: dirA })
      const projectB = await composed.projects.create({ directory: dirB })
      const sessionA = await composed.sessions.createSession(projectA.id)
      const sessionB = await composed.sessions.createSession(projectB.id)

      // A's session reads A/a.xlsx; B's directory stays untouched. (The route
      // narrows the content to the structured output's text block.)
      const analyzed = await composed.mcp.callTool(
        'excel',
        'analyze',
        { path: 'a.xlsx' },
        { sessionId: sessionA.id },
      )
      expect(resultOf(analyzed).isError).toBe(false)
      expect(firstTextOf(analyzed)).toContain('"source":"a.xlsx"')
      expect(firstTextOf(analyzed)).toContain('"name":"Items"')
      expect(existsSync(join(dirB, 'a.xlsx'))).toBe(false)

      // B's session has no a.xlsx in its own root → the engine's NOT_FOUND.
      const missing = await composed.mcp.callTool(
        'excel',
        'analyze',
        { path: 'a.xlsx' },
        { sessionId: sessionB.id },
      )
      expect(resultOf(missing).isError).toBe(true)
      expect(firstTextOf(missing)).toMatch(/^NOT_FOUND:/)

      // No session and no host binding → the WORKSPACE_UNAVAILABLE tool error.
      const sessionless = await composed.mcp.callTool('excel', 'analyze', { path: 'a.xlsx' })
      expect(resultOf(sessionless).isError).toBe(true)
      expect(firstTextOf(sessionless)).toMatch(/^WORKSPACE_UNAVAILABLE:/)

      // Default wizard resolution smoke check (kept from R31): the default
      // uiHtml path reads the built `packages/excel-app` bundle (or serves the
      // placeholder when it was not built); either way it is HTML.
      const resource = await composed.mcp.readResource('excel', 'ui://excel/splitter')
      expect(resource.mimeType).toBe('text/html;profile=mcp-app')
      expect(resource.text).toContain('<')
    } finally {
      composed.close()
    }
  }, 30_000)

  it('runs the tools-page App on the default project with the default facts (R28/R32a 〔2026-12-11 修订〕 · E31/E32, 卡 R8.5)', async () => {
    const base = join(root, `e32-${Math.random().toString(36).slice(2, 8)}`)
    const dirA = join(base, 'project-a')
    const dirB = join(base, 'project-b')
    mkdirSync(dirA, { recursive: true })
    mkdirSync(dirB, { recursive: true })
    // Only B holds a.xlsx, so a successful read names B's directory.
    writeFileSync(join(dirB, 'a.xlsx'), workbookBytes())
    // NO workspace option: the desktop shell's launch shape — no host binding.
    const composed = compose({ dataDir: join(base, 'data'), env: { INFINIA_TOKEN: 't' } })
    try {
      await composed.mcp.restore() // the boot chain's `mcpRestore` step
      await waitFor(async () => {
        const listed = (await composed.mcp.list()).items.find((server) => server.id === 'excel')
        return listed?.status === 'connected'
      }, 'the excel builtin connection')
      await composed.projects.create({ directory: dirA })
      const projectB = await composed.projects.create({ directory: dirB })

      // E31 first half: with no `lastProjectId` pointer and no host binding
      // both the legacy session-less call and the tools-page App read
      // WORKSPACE_UNAVAILABLE.
      const before = await composed.mcp.callTool('excel', 'analyze', { path: 'a.xlsx' })
      expect(resultOf(before).isError).toBe(true)
      expect(firstTextOf(before)).toMatch(/^WORKSPACE_UNAVAILABLE:/)
      const nullBefore = await composed.mcp.callTool(
        'excel',
        'analyze',
        { path: 'a.xlsx' },
        { sessionId: null },
      )
      expect(resultOf(nullBefore).isError).toBe(true)
      expect(firstTextOf(nullBefore)).toMatch(/^WORKSPACE_UNAVAILABLE:/)

      // E31 second half: pointing R9 at B makes the session-less call read
      // B/a.xlsx.
      await composed.projects.setLastProjectId(projectB.id)
      const pointed = await composed.mcp.callTool('excel', 'analyze', { path: 'a.xlsx' })
      expect(resultOf(pointed).isError).toBe(false)
      expect(firstTextOf(pointed)).toContain('"source":"a.xlsx"')

      // E32: the tools-page App (`sessionId: null`) reads the default
      // project's directory too.
      const analyzed = await composed.mcp.callTool(
        'excel',
        'analyze',
        { path: 'a.xlsx' },
        { sessionId: null },
      )
      expect(resultOf(analyzed).isError).toBe(false)
      expect(firstTextOf(analyzed)).toContain('"source":"a.xlsx"')

      // … and its write-effect split asks on the default facts — nothing is
      // written before the answer.
      const ask = await composed.mcp.callTool(
        'excel',
        'split',
        { plan: { source: 'a.xlsx', by: { mode: 'sheet' } } },
        { sessionId: null },
      )
      if (!('pending' in ask)) throw new Error('expected the split to register a pending ask')
      expect(ask.pending).toEqual({ approvalId: 'app_1', options: ['allow-once', 'deny'] })
      expect(existsSync(join(dirB, 'split', 'a', 'Items.xlsx'))).toBe(false)

      await composed.mcp.resolveAppApproval(ask.pending.approvalId, 'allow-once')
      const done = await composed.mcp.callTool(
        'excel',
        'split',
        { plan: { source: 'a.xlsx', by: { mode: 'sheet' } } },
        { sessionId: null, approvalId: ask.pending.approvalId },
      )
      expect(resultOf(done).isError).toBe(false)
      // The file lands under the default project's directory and nowhere else.
      expect(existsSync(join(dirB, 'split', 'a', 'Items.xlsx'))).toBe(true)
      expect(existsSync(join(dirA, 'split'))).toBe(false)
    } finally {
      composed.close()
    }
  }, 30_000)

  it('reads and splits a workbook outside every project, into a directory of its own (R11 / R28 修订 · S-23 E29 / E30 / E34, 卡 R9.9)', async () => {
    const base = join(root, `r99-${Math.random().toString(36).slice(2, 8)}`)
    const project = join(base, 'project')
    const elsewhere = join(base, 'elsewhere')
    const target = join(base, '输出到别处')
    for (const dir of [project, elsewhere]) mkdirSync(dir, { recursive: true })
    const outside = join(elsewhere, 'orders.xlsx')
    writeFileSync(outside, workbookBytes())
    const composed = compose({ dataDir: join(base, 'data'), env: { INFINIA_TOKEN: 't' } })
    try {
      await composed.mcp.restore() // the boot chain's `mcpRestore` step
      await waitFor(async () => {
        const listed = (await composed.mcp.list()).items.find((server) => server.id === 'excel')
        return listed?.status === 'connected'
      }, 'the excel builtin connection')
      await composed.projects.create({ directory: project })

      // No project holds the workbook and the path is absolute: the tools-page
      // App's read is `read/outside` on the default facts, so it asks first.
      const read = await composed.mcp.callTool('excel', 'analyze', { path: outside }, { sessionId: null })
      if (!('pending' in read)) throw new Error('expected the outside read to register a pending ask')
      await composed.mcp.resolveAppApproval(read.pending.approvalId, 'allow-once')
      const analyzed = await composed.mcp.callTool(
        'excel',
        'analyze',
        { path: outside },
        { sessionId: null, approvalId: read.pending.approvalId },
      )
      expect(resultOf(analyzed).isError).toBe(false)
      // The route answer carries the tool's structured content as JSON text.
      expect(firstTextOf(analyzed)).toContain(`"source":"${outside}"`)

      // The split into another absolute directory asks too; nothing is written
      // before the answer, and then the file lands exactly there.
      const splitArgs = { plan: { source: outside, by: { mode: 'sheet' } }, outputDir: target }
      const ask = await composed.mcp.callTool('excel', 'split', splitArgs, { sessionId: null })
      if (!('pending' in ask)) throw new Error('expected the outside split to register a pending ask')
      expect(existsSync(join(target, 'Items.xlsx'))).toBe(false)
      await composed.mcp.resolveAppApproval(ask.pending.approvalId, 'allow-once')
      const done = await composed.mcp.callTool('excel', 'split', splitArgs, {
        sessionId: null,
        approvalId: ask.pending.approvalId,
      })
      expect(resultOf(done).isError).toBe(false)
      expect(existsSync(join(target, 'Items.xlsx'))).toBe(true)
      expect(existsSync(join(project, 'split'))).toBe(false)
      expect(existsSync(join(elsewhere, 'split'))).toBe(false)
      // The answer spells the directory back the way it was named.
      expect(JSON.parse(firstTextOf(done))).toEqual({ outputDir: target, fileCount: 1, files: ['Items.xlsx'] })
    } finally {
      composed.close()
    }
  }, 30_000)
})
