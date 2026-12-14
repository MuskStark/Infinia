import { describe, expect, it } from 'vitest'

import { FakeFsPort, FakeLogger, type FsPort, type Logger } from '@infinia/v2-protocol'

import { SkillError } from './errors.js'
import { SKILLS_PROMPT_INTRO, SkillService } from './service.js'

/**
 * Skill discovery, enablement, uninstall and progressive disclosure
 * (spec S-08 rules R1–R13, examples E1–E14). All filesystem access goes
 * through one shared `FakeFsPort`, so the scan/state/delete paths run on the
 * same port contract the composition root wires — including the three-source
 * root isolation the fake now guarantees.
 */

const BUILTIN_ROOT = 'builtin-root'
const DATA_DIR = 'data-dir'
const WORKSPACE_ROOT = 'ws-root'

function skillFile(name: string, description: string, body = `Body of ${name}.`): string {
  return ['---', `name: ${name}`, `description: ${description}`, '---', '', body, ''].join('\n')
}

function seedBuiltin(fs: FakeFsPort): void {
  fs.seedFile(
    BUILTIN_ROOT,
    'authoring-mcp-plugins/SKILL.md',
    skillFile('Authoring MCP plugins', 'Wrap an MCP server into a plugin package.'),
  )
  fs.seedFile(
    BUILTIN_ROOT,
    'infinia-features/SKILL.md',
    skillFile('Infinia feature tour', 'Tour of the product capabilities.'),
  )
}

function newService(fs: FsPort, logger: Logger): SkillService {
  return new SkillService({
    fs,
    logger,
    dataDir: DATA_DIR,
    builtinRoot: BUILTIN_ROOT,
    workspaceRoot: WORKSPACE_ROOT,
  })
}

function warningsOf(logger: FakeLogger): FakeLogger['entries'] {
  return logger.entries.filter((entry) => entry.level === 'warn')
}

describe('SkillService discovery (S-08 R1–R4)', () => {
  it('E1: lists builtin, user and project skills in id order with sources', async () => {
    const fs = new FakeFsPort()
    seedBuiltin(fs)
    fs.seedFile(DATA_DIR, 'skills/deploy-notes/SKILL.md', skillFile('Deploy notes', 'Write release notes.'))
    fs.seedFile(WORKSPACE_ROOT, '.infinia/skills/team-style/SKILL.md', skillFile('Team style', 'Follow the team style guide.'))
    const service = newService(fs, new FakeLogger())

    const page = await service.list({ limit: 50 })
    expect(page.nextCursor).toBeNull()
    expect(page.items.map((skill) => [skill.id, skill.source, skill.enabled])).toEqual([
      ['authoring-mcp-plugins', 'builtin', true],
      ['deploy-notes', 'user', true],
      ['infinia-features', 'builtin', true],
      ['team-style', 'project', true],
    ])
    expect(page.items[0]).toMatchObject({
      id: 'authoring-mcp-plugins',
      name: 'Authoring MCP plugins',
      description: 'Wrap an MCP server into a plugin package.',
    })
  })

  it('E2: skips a skill whose manifest lacks description, warns once, keeps the rest', async () => {
    const fs = new FakeFsPort()
    seedBuiltin(fs)
    fs.seedFile(DATA_DIR, 'skills/broken/SKILL.md', '---\nname: Broken\n---\n\nBody.\n')
    const logger = new FakeLogger()
    const service = newService(fs, logger)

    const page = await service.list({ limit: 50 })
    expect(page.items.map((skill) => skill.id)).toEqual(['authoring-mcp-plugins', 'infinia-features'])
    const warnings = warningsOf(logger)
    expect(warnings).toHaveLength(1)
    expect(warnings[0]?.fields['scope']).toBe('skills')
    expect(String(warnings[0]?.fields['path'])).toContain('broken')
  })

  it('E14: ignores an uppercase directory name without a lowercase variant', async () => {
    const fs = new FakeFsPort()
    seedBuiltin(fs)
    fs.seedFile(DATA_DIR, 'skills/DeployNotes/SKILL.md', skillFile('Deploy notes', 'Fine manifest.'))
    const logger = new FakeLogger()
    const service = newService(fs, logger)

    const page = await service.list({ limit: 50 })
    expect(page.items.map((skill) => skill.id)).toEqual(['authoring-mcp-plugins', 'infinia-features'])
    expect(warningsOf(logger)).toHaveLength(1)
  })

  it('E3: shadows a user skill by the project copy in list and tool load', async () => {
    const fs = new FakeFsPort()
    fs.seedFile(DATA_DIR, 'skills/report/SKILL.md', skillFile('Report', 'User copy', 'user body'))
    fs.seedFile(WORKSPACE_ROOT, '.infinia/skills/report/SKILL.md', skillFile('Report', 'Project copy', 'project body'))
    const service = newService(fs, new FakeLogger())

    const page = await service.list({ query: 'report', limit: 50 })
    expect(page.items).toHaveLength(1)
    expect(page.items[0]).toMatchObject({ id: 'report', description: 'Project copy', source: 'project' })
    const loaded = service.loadSkill('report')
    expect(loaded.ok).toBe(true)
    if (!loaded.ok) return
    expect(loaded.skill.content).toBe('\nproject body\n')
  })

  it('E11: a fresh data directory lists exactly the two builtin skills and writes nothing', async () => {
    const fs = new FakeFsPort()
    seedBuiltin(fs)
    const service = newService(fs, new FakeLogger())

    const page = await service.list({ limit: 50 })
    expect(page.items.map((skill) => [skill.id, skill.enabled, skill.source])).toEqual([
      ['authoring-mcp-plugins', true, 'builtin'],
      ['infinia-features', true, 'builtin'],
    ])
    expect(await fs.stat(DATA_DIR, 'skills/state.json')).toBeNull()
  })

  it('treats missing source directories as empty instead of failing the scan', async () => {
    const fs = new FakeFsPort()
    seedBuiltin(fs)
    const service = new SkillService({
      fs,
      logger: new FakeLogger(),
      dataDir: DATA_DIR,
      builtinRoot: BUILTIN_ROOT,
      workspaceRoot: null,
    })
    const page = await service.list({ limit: 50 })
    expect(page.items.map((skill) => skill.id)).toEqual(['authoring-mcp-plugins', 'infinia-features'])
  })
})

describe('SkillService enablement (S-08 R5/R12, E5)', () => {
  it('PATCH-like disable persists state.json, hides the prompt line and blocks the tool', async () => {
    const fs = new FakeFsPort()
    seedBuiltin(fs)
    fs.seedFile(DATA_DIR, 'skills/deploy-notes/SKILL.md', skillFile('Deploy notes', 'Write release notes.'))
    const service = newService(fs, new FakeLogger())

    const updated = await service.setEnabled('deploy-notes', false)
    expect(updated).toMatchObject({ id: 'deploy-notes', enabled: false, source: 'user' })

    const raw = await fs.readFile(DATA_DIR, 'skills/state.json')
    expect(JSON.parse(raw.content)).toEqual({ version: 1, skills: { 'deploy-notes': false } })

    expect(service.skillsPromptLines()).toEqual([
      '- authoring-mcp-plugins: Wrap an MCP server into a plugin package.',
      '- infinia-features: Tour of the product capabilities.',
    ])
    expect(service.skillsPromptSection()).toBe(
      [
        '## Skills',
        '',
        `The following skills are available. Before following a skill's guidance, call the \`skill\` tool with its id to load the full instructions.`,
        '',
        '- authoring-mcp-plugins: Wrap an MCP server into a plugin package.',
        '- infinia-features: Tour of the product capabilities.',
      ].join('\n'),
    )
    expect(service.loadSkill('deploy-notes')).toMatchObject({ ok: false, code: 'SKILL_DISABLED' })

    const page = await service.list({ limit: 50 })
    expect(page.items.find((skill) => skill.id === 'deploy-notes')?.enabled).toBe(false)
  })

  it('re-enabling restores the prompt line and the tool', async () => {
    const fs = new FakeFsPort()
    seedBuiltin(fs)
    fs.seedFile(DATA_DIR, 'skills/deploy-notes/SKILL.md', skillFile('Deploy notes', 'Write release notes.'))
    const service = newService(fs, new FakeLogger())
    await service.setEnabled('deploy-notes', false)
    const restored = await service.setEnabled('deploy-notes', true)

    expect(restored.enabled).toBe(true)
    expect(service.skillsPromptLines()).toEqual([
      '- authoring-mcp-plugins: Wrap an MCP server into a plugin package.',
      '- deploy-notes: Write release notes.',
      '- infinia-features: Tour of the product capabilities.',
    ])
    expect(service.loadSkill('deploy-notes').ok).toBe(true)
  })

  it('a corrupt state file behaves as an empty table with a warn (R5)', async () => {
    const fs = new FakeFsPort()
    seedBuiltin(fs)
    fs.seedFile(DATA_DIR, 'skills/state.json', '{not json')
    const logger = new FakeLogger()
    const service = newService(fs, logger)

    const page = await service.list({ limit: 50 })
    expect(page.items.every((skill) => skill.enabled)).toBe(true)
    expect(warningsOf(logger)).toHaveLength(1)
  })

  it('unknown id on setEnabled → SKILL_NOT_FOUND', async () => {
    const fs = new FakeFsPort()
    seedBuiltin(fs)
    const service = newService(fs, new FakeLogger())
    await expect(service.setEnabled('nope', false)).rejects.toMatchObject({ code: 'SKILL_NOT_FOUND' })
  })
})

describe('SkillService uninstall (S-08 R9, E9/E10/E13)', () => {
  it('E10: removes a user skill directory and its state entry', async () => {
    const fs = new FakeFsPort()
    seedBuiltin(fs)
    fs.seedFile(DATA_DIR, 'skills/deploy-notes/SKILL.md', skillFile('Deploy notes', 'Write release notes.'))
    const service = newService(fs, new FakeLogger())
    await service.setEnabled('deploy-notes', true)

    await service.uninstall('deploy-notes')

    expect(await fs.stat(DATA_DIR, 'skills/deploy-notes')).toBeNull()
    const raw = await fs.readFile(DATA_DIR, 'skills/state.json')
    expect((JSON.parse(raw.content) as { skills: Record<string, boolean> }).skills).not.toHaveProperty('deploy-notes')
    const page = await service.list({ limit: 50 })
    expect(page.items.map((skill) => skill.id)).toEqual(['authoring-mcp-plugins', 'infinia-features'])
  })

  it('uninstalling a never-touched skill leaves state.json uncreated', async () => {
    const fs = new FakeFsPort()
    seedBuiltin(fs)
    fs.seedFile(DATA_DIR, 'skills/deploy-notes/SKILL.md', skillFile('Deploy notes', 'Write release notes.'))
    const service = newService(fs, new FakeLogger())

    await service.uninstall('deploy-notes')
    expect(await fs.stat(DATA_DIR, 'skills/state.json')).toBeNull()
  })

  it('E9: a builtin id is refused with SKILL_BUILTIN_CONFLICT and nothing is deleted', async () => {
    const fs = new FakeFsPort()
    seedBuiltin(fs)
    const service = newService(fs, new FakeLogger())

    await expect(service.uninstall('infinia-features')).rejects.toMatchObject({ code: 'SKILL_BUILTIN_CONFLICT' })
    const page = await service.list({ limit: 50 })
    expect(page.items.map((skill) => skill.id)).toContain('infinia-features')
  })

  it('E13: removes a project skill directory inside the workspace', async () => {
    const fs = new FakeFsPort()
    seedBuiltin(fs)
    fs.seedFile(WORKSPACE_ROOT, '.infinia/skills/team-style/SKILL.md', skillFile('Team style', 'Team conventions.'))
    const service = newService(fs, new FakeLogger())

    await service.uninstall('team-style')
    expect(await fs.stat(WORKSPACE_ROOT, '.infinia/skills/team-style')).toBeNull()
    const page = await service.list({ limit: 50 })
    expect(page.items.map((skill) => skill.id)).not.toContain('team-style')
  })

  it('unknown (or corrupt-rejected) id → SKILL_NOT_FOUND', async () => {
    const fs = new FakeFsPort()
    seedBuiltin(fs)
    fs.seedFile(DATA_DIR, 'skills/broken/SKILL.md', '---\nname: Broken\n---\n\nBody.\n')
    const service = newService(fs, new FakeLogger())

    await expect(service.uninstall('nope')).rejects.toMatchObject({ code: 'SKILL_NOT_FOUND' })
    await expect(service.uninstall('broken')).rejects.toMatchObject({ code: 'SKILL_NOT_FOUND' })
  })
})

describe('SkillService progressive disclosure (S-08 R6, E12)', () => {
  it('the prompt block carries only id and description lines, sorted by id', async () => {
    const fs = new FakeFsPort()
    seedBuiltin(fs)
    const service = newService(fs, new FakeLogger())
    await service.scan()

    expect(service.skillsPromptLines()).toEqual([
      '- authoring-mcp-plugins: Wrap an MCP server into a plugin package.',
      '- infinia-features: Tour of the product capabilities.',
    ])
    expect(service.skillsPromptSection()).toBe(
      [
        '## Skills',
        '',
        `The following skills are available. Before following a skill's guidance, call the \`skill\` tool with its id to load the full instructions.`,
        '',
        '- authoring-mcp-plugins: Wrap an MCP server into a plugin package.',
        '- infinia-features: Tour of the product capabilities.',
      ].join('\n'),
    )
    expect(SKILLS_PROMPT_INTRO).toContain('skill')
  })

  it('the section carries no body text, display name or source marker', async () => {
    const fs = new FakeFsPort()
    seedBuiltin(fs)
    const service = newService(fs, new FakeLogger())
    await service.scan()
    const section = service.skillsPromptSection() ?? ''
    expect(section).not.toContain('Body of')
    expect(section).not.toContain('Authoring MCP plugins')
    expect(section).not.toContain('builtin')
  })

  it('with no enabled skill the whole block is omitted', async () => {
    const fs = new FakeFsPort()
    fs.seedFile(BUILTIN_ROOT, 'only/SKILL.md', skillFile('Only', 'One skill.'))
    const service = newService(fs, new FakeLogger())
    await service.setEnabled('only', false)
    expect(service.skillsPromptLines()).toEqual([])
    expect(service.skillsPromptSection()).toBeNull()
  })
})

describe('SkillService list query and pagination (S-15 R5/R11)', () => {
  async function seeded(): Promise<SkillService> {
    const fs = new FakeFsPort()
    for (const id of ['alpha', 'beta', 'gamma']) {
      fs.seedFile(DATA_DIR, `skills/${id}/SKILL.md`, skillFile(`${id} name`, `The ${id} description.`))
    }
    return newService(fs, new FakeLogger())
  }

  it('query filters id, name and description case-insensitively', async () => {
    const service = await seeded()
    expect((await service.list({ query: 'ALPHA', limit: 50 })).items.map((s) => s.id)).toEqual(['alpha'])
    expect((await service.list({ query: 'gamma desc', limit: 50 })).items.map((s) => s.id)).toEqual(['gamma'])
    expect((await service.list({ query: 'name', limit: 50 })).items).toHaveLength(3)
    expect((await service.list({ query: 'zzz', limit: 50 })).items).toHaveLength(0)
  })

  it('cursor pagination walks the sorted list and ends with nextCursor null', async () => {
    const service = await seeded()
    const first = await service.list({ limit: 2 })
    expect(first.items.map((s) => s.id)).toEqual(['alpha', 'beta'])
    expect(first.nextCursor).toBe('beta')
    const second = await service.list({ limit: 2, cursor: first.nextCursor ?? undefined })
    expect(second.items.map((s) => s.id)).toEqual(['gamma'])
    expect(second.nextCursor).toBeNull()
  })

  it('limit clamps into 1–200 (S-15 R5)', async () => {
    const service = await seeded()
    expect((await service.list({ limit: 0 })).items).toHaveLength(1)
    expect((await service.list({ limit: 999 })).items).toHaveLength(3)
  })
})

describe('SkillService skill loading (S-08 R7, E6/E8)', () => {
  it('returns the full record for an enabled skill', async () => {
    const fs = new FakeFsPort()
    seedBuiltin(fs)
    fs.seedFile(DATA_DIR, 'skills/deploy-notes/SKILL.md', skillFile('Deploy notes', 'Write release notes.', 'Longer body'))
    const service = newService(fs, new FakeLogger())
    await service.scan()

    expect(service.loadSkill('deploy-notes')).toEqual({
      ok: true,
      skill: {
        id: 'deploy-notes',
        name: 'Deploy notes',
        description: 'Write release notes.',
        content: '\nLonger body\n',
      },
    })
  })

  it('E8: an unknown id yields SKILL_NOT_FOUND', async () => {
    const fs = new FakeFsPort()
    seedBuiltin(fs)
    const service = newService(fs, new FakeLogger())
    expect(service.loadSkill('nope')).toMatchObject({ ok: false, code: 'SKILL_NOT_FOUND' })
  })
})
