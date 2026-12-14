import { mkdtemp, readdir, readFile, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

import { parseSkillManifest, SkillService } from '@infinia/v2-agent'
import { FakeLogger } from '@infinia/v2-protocol'

import { createNodeFsPort } from '../fs/index.js'
import { builtinSkillsRoot } from './root.js'

/**
 * The shipped builtin skills (spec S-08 内置技能 table + R10, plus the S-26
 * computer-use guide): exactly three
 * directories, ids and frontmatter verbatim from the spec table, both bodies
 * written to the spec's per-skill requirements — the plugin-authoring one as a
 * six-section outline with the three TODO(S-21) markers, the feature tour as
 * full prose with the eight required sections capped at 150 words each. The
 * cold-start example (E11) runs the real discovery over the real directory
 * with the node filesystem port.
 */

const AUTHORING_DESCRIPTION =
  'Step-by-step guide to wrapping an MCP server into an Infinia plugin (.ipk) using the infinia CLI.'
const TOUR_DESCRIPTION =
  'Tour of Infinia capabilities: sessions, workspace, permissions, workflows, MCP servers, skills, and memory.'
const COMPUTER_DESCRIPTION =
  "How to read and operate other apps' windows with the computer tool — observe by accessibility tree first, act by element id, verify with a screenshot."

function readSkill(id: string): Promise<string> {
  return readFile(join(builtinSkillsRoot(), id, 'SKILL.md'), 'utf8')
}

function bodySections(body: string): string[] {
  return body
    .split(/^## /m)
    .slice(1)
    .map((section) => section.trim())
}

describe('builtin skills (S-08 R10)', () => {
  it('ships exactly the three spec ids as directories with a SKILL.md each', async () => {
    const entries = await readdir(builtinSkillsRoot(), { withFileTypes: true })
    const directories = entries.filter((entry) => entry.isDirectory()).map((entry) => entry.name)
    expect(directories.sort()).toEqual(['authoring-mcp-plugins', 'computer-use', 'infinia-features'])
  })

  it('all manifests parse with the spec-verbatim names and descriptions', async () => {
    const authoring = parseSkillManifest(await readSkill('authoring-mcp-plugins'))
    expect(authoring.ok).toBe(true)
    if (authoring.ok) {
      expect(authoring.manifest.name).toBe('Authoring MCP plugins')
      expect(authoring.manifest.description).toBe(AUTHORING_DESCRIPTION)
    }
    const tour = parseSkillManifest(await readSkill('infinia-features'))
    expect(tour.ok).toBe(true)
    if (tour.ok) {
      expect(tour.manifest.name).toBe('Infinia feature tour')
      expect(tour.manifest.description).toBe(TOUR_DESCRIPTION)
    }
  })

  it('computer-use: the S-26 guide carries the loop, the action choices and the safety rules', async () => {
    const parsed = parseSkillManifest(await readSkill('computer-use'))
    expect(parsed.ok).toBe(true)
    if (!parsed.ok) return
    expect(parsed.manifest.name).toBe('Computer use')
    expect(parsed.manifest.description).toBe(COMPUTER_DESCRIPTION)
    expect(parsed.manifest.body).toContain('## Loop')
    expect(parsed.manifest.body).toContain('## Choosing an action')
    expect(parsed.manifest.body).toContain('COMPUTER_PERMISSION_REQUIRED')
    expect(parsed.manifest.body).toContain('do not switch to global input')
  })

  it('authoring-mcp-plugins: pending note on top, six-section outline, three TODO(S-21) markers in 4–6', async () => {
    const parsed = parseSkillManifest(await readSkill('authoring-mcp-plugins'))
    expect(parsed.ok).toBe(true)
    if (!parsed.ok) return
    expect(parsed.manifest.body.trimStart().startsWith('> Pending note:')).toBe(true)
    const sections = bodySections(parsed.manifest.body)
    expect(sections).toHaveLength(6)
    const headings = ['1.', '2.', '3.', '4.', '5.', '6.']
    sections.forEach((section, index) => {
      expect(section.startsWith(headings[index] ?? '')).toBe(true)
    })
    const withTodo = sections.filter((section) => section.includes('TODO(S-21)'))
    expect(withTodo).toHaveLength(3)
    expect(sections[3]).toContain('specs/cli/SPEC.md')
    expect(sections[4]).toContain('specs/cli/SPEC.md')
    expect(sections[5]).toContain('specs/cli/SPEC.md')
  })

  it('infinia-features: full prose, the eight spec sections, none over 150 words', async () => {
    const parsed = parseSkillManifest(await readSkill('infinia-features'))
    expect(parsed.ok).toBe(true)
    if (!parsed.ok) return
    const sections = bodySections(parsed.manifest.body)
    expect(sections).toHaveLength(8)
    const expectedTopics = [
      'Sessions and turns',
      'Workspace',
      'Permissions: sandbox, policy, capability',
      'Workflows and runs',
      'MCP servers',
      'Skills',
      'Memory',
      'Scheduled tasks',
    ]
    sections.forEach((section, index) => {
      expect(section.startsWith(expectedTopics[index] ?? '')).toBe(true)
      const words = section.split(/\s+/).filter((word) => word !== '')
      expect(words.length).toBeLessThanOrEqual(150)
    })
    // Full prose, not an outline: no TODO markers and no pending placeholders.
    expect(parsed.manifest.body).not.toContain('TODO')
  })

  it('E11 cold start: a fresh data directory lists exactly the three builtin skills enabled', async () => {
    const dataDir = await mkdtemp(join(tmpdir(), 'infinia-skills-'))
    try {
      const service = new SkillService({
        fs: createNodeFsPort(),
        logger: new FakeLogger(),
        dataDir,
        builtinRoot: builtinSkillsRoot(),
        workspaceRoot: null,
      })
      const page = await service.list({ limit: 50 })
      expect(page.items.map((skill) => [skill.id, skill.enabled, skill.source])).toEqual([
        ['authoring-mcp-plugins', true, 'builtin'],
        ['computer-use', true, 'builtin'],
        ['infinia-features', true, 'builtin'],
      ])
      expect(page.items[0]?.description).toBe(AUTHORING_DESCRIPTION)
      expect(page.items[2]?.description).toBe(TOUR_DESCRIPTION)
      expect(service.skillsPromptLines()).toEqual([
        `- authoring-mcp-plugins: ${AUTHORING_DESCRIPTION}`,
        `- computer-use: ${COMPUTER_DESCRIPTION}`,
        `- infinia-features: ${TOUR_DESCRIPTION}`,
      ])
      // E11: with no write operation performed, the state file does not exist.
      expect(await stat(join(dataDir, 'skills', 'state.json')).then(
        () => true,
        () => false,
      )).toBe(false)
    } finally {
      await rm(dataDir, { recursive: true, force: true })
    }
  })
})
