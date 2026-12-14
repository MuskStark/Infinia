import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterAll, describe, expect, it } from 'vitest'

import { compose } from './compose.js'

/**
 * Skills wiring (宿主接线卡 item 1/2, specs/skills/SPEC.md): the composed app
 * must serve GET/PATCH /api/v1/skills over the wired `SkillService`, carry
 * the two builtin skills with the build (materialized under the data
 * directory), persist the enablement flag into `state.json` (S-08 R5/R12)
 * and keep the S-08 R10 verbatim ids/descriptions.
 */

const root = mkdtempSync(join(tmpdir(), 'infinia-skills-'))
const workspace = join(root, 'workspace')
mkdirSync(workspace, { recursive: true })

afterAll(() => {
  rmSync(root, { recursive: true, force: true })
})

function composeFresh() {
  return compose({
    env: { INFINIA_TOKEN: 't0k3n' },
    dataDir: join(root, `data-${Math.random().toString(36).slice(2, 8)}`),
    workspace,
  })
}

function auth(composed: { token: string }): Record<string, string> {
  return { authorization: `Bearer ${composed.token}` }
}

/** The S-08 R10 builtin rows plus the S-26 computer-use guide, verbatim. */
const BUILTIN_IDS = ['authoring-mcp-plugins', 'computer-use', 'infinia-features'] as const
const BUILTIN_DESCRIPTIONS: Record<string, string> = {
  'authoring-mcp-plugins':
    'Step-by-step guide to wrapping an MCP server into an Infinia plugin (.ipk) using the infinia CLI.',
  'computer-use':
    "How to read and operate other apps' windows with the computer tool — observe by accessibility tree first, act by element id, verify with a screenshot.",
  'infinia-features':
    'Tour of Infinia capabilities: sessions, workspace, permissions, workflows, MCP servers, skills, and memory.',
}

describe('compose — skills wiring (S-08)', () => {
  it('lists exactly the builtin skills with verbatim ids and descriptions (R10/E11)', async () => {
    const composed = composeFresh()
    try {
      const res = await composed.app.inject({ method: 'GET', url: '/api/v1/skills', headers: auth(composed) })
      expect(res.statusCode).toBe(200)
      const items = res.json().items as Array<{ id: string; source: string; enabled: boolean; description: string }>
      expect(items.map((item) => item.id)).toEqual([...BUILTIN_IDS])
      for (const item of items) {
        expect(item.source).toBe('builtin')
        expect(item.enabled).toBe(true)
        expect(item.description).toBe(BUILTIN_DESCRIPTIONS[item.id])
      }
    } finally {
      composed.close()
    }
  })

  it('carries the builtin skill files with the build into the data directory', () => {
    const composed = composeFresh()
    try {
      for (const id of BUILTIN_IDS) {
        const path = join(composed.dataDir, 'skills-builtin', id, 'SKILL.md')
        expect(existsSync(path)).toBe(true)
        const markdown = readFileSync(path, 'utf8')
        expect(markdown).toContain(`description: ${BUILTIN_DESCRIPTIONS[id]}`)
      }
    } finally {
      composed.close()
    }
  })

  it('PATCH disable persists the flag and the list no longer reports it enabled (R5/R12/E5)', async () => {
    const composed = composeFresh()
    try {
      const patched = await composed.app.inject({
        method: 'PATCH',
        url: '/api/v1/skills/infinia-features',
        headers: auth(composed),
        payload: { enabled: false },
      })
      expect(patched.statusCode).toBe(200)
      expect(patched.json().enabled).toBe(false)

      const list = await composed.app.inject({ method: 'GET', url: '/api/v1/skills', headers: auth(composed) })
      const items = list.json().items as Array<{ id: string; enabled: boolean }>
      expect(items.find((item) => item.id === 'infinia-features')?.enabled).toBe(false)
      expect(items.find((item) => item.id === 'authoring-mcp-plugins')?.enabled).toBe(true)

      const state = JSON.parse(readFileSync(join(composed.dataDir, 'skills', 'state.json'), 'utf8')) as {
        skills: Record<string, boolean>
      }
      expect(state.skills['infinia-features']).toBe(false)
    } finally {
      composed.close()
    }
  })

  it('rejects an unknown skill id with 404 SKILL_NOT_FOUND', async () => {
    const composed = composeFresh()
    try {
      const res = await composed.app.inject({
        method: 'PATCH',
        url: '/api/v1/skills/nope',
        headers: auth(composed),
        payload: { enabled: false },
      })
      expect(res.statusCode).toBe(404)
      expect(res.json().error.code).toBe('SKILL_NOT_FOUND')
    } finally {
      composed.close()
    }
  })
})
