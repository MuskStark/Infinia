import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterAll, describe, expect, it } from 'vitest'

import { compose } from './compose.js'

/**
 * The composed `email` builtin (specs/mail 接口, S-07 R31, 卡 邮件后端基础):
 * the real composition declares the server, connects it, and serves the
 * Email Center App resource. The domain cards' modules list their tools; the
 * archive card's E20 projection is pinned here at composition level: the
 * model sees `imap_folders` / `archive_start` / `archive_query` /
 * `archive_detail`, while `archive_status` / `archive_cancel` carry
 * `visibility: ['app']`.
 */

const root = mkdtempSync(join(tmpdir(), 'infinia-compose-email-'))

afterAll(() => {
  rmSync(root, { recursive: true, force: true })
})

/** Polls until `check` holds or the deadline passes (connect + projection). */
async function waitFor(check: () => boolean | Promise<boolean>, label: string, timeoutMs = 10_000): Promise<void> {
  const deadline = Date.now() + timeoutMs
  for (;;) {
    if (await check()) return
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${label}`)
    await new Promise((resolve) => setTimeout(resolve, 50))
  }
}

describe('composed email builtin (specs/mail S-28)', () => {
  it('declares the email builtin connected and serves its App resource', async () => {
    const composed = compose({ dataDir: join(root, 'data'), env: { INFINIA_TOKEN: 't' } })
    try {
      await composed.mcp.restore() // the boot chain's `mcpRestore` step
      await waitFor(async () => {
        const listed = (await composed.mcp.list()).items.find((server) => server.id === 'email')
        return listed?.status === 'connected'
      }, 'the email builtin connection')
      const email = (await composed.mcp.list()).items.find((server) => server.id === 'email')
      expect(email).toMatchObject({ id: 'email', transport: 'builtin', status: 'connected' })

      // The App resource round-trips (placeholder HTML when the mail bundle
      // is not built — either way it is the served `ui://email/app`).
      const resource = await composed.mcp.readResource('email', 'ui://email/app')
      expect(resource.mimeType).toBe('text/html;profile=mcp-app')
      expect(resource.text).toContain('<')
      expect(resource.meta).toEqual({})

      // The domain cards' modules are wired; the archive card's tools are
      // listed and its app-only pair carries the `['app']` visibility (E20).
      const tools = await composed.mcp.tools('email')
      const names = tools.items.map((tool) => tool.name)
      for (const name of ['imap_folders', 'archive_start', 'archive_query', 'archive_detail']) {
        expect(names).toContain(name)
      }
      const uiOf = (name: string): Record<string, unknown> | undefined =>
        tools.items.find((tool) => tool.name === name)?.ui as Record<string, unknown> | undefined
      for (const name of ['archive_status', 'archive_cancel']) {
        expect(uiOf(name)).toMatchObject({ visibility: ['app'] })
      }
    } finally {
      composed.close()
    }
  }, 30_000)
})
