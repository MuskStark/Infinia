import { describe, expect, it } from 'vitest'

import { FakeFsPort, FakeLogger } from '@infinia/v2-protocol'

import { SkillError } from './errors.js'
import { SkillService } from './service.js'
import { SkillTransferService, importSkillFolder } from './transfer.js'

/**
 * Moving skills in and out (specs/skills R14–R17, E14–E16): importing a
 * folder into the user source, discovering other agents' skills, exporting
 * the enabled ones — through the in-memory filesystem port. Every seed names
 * the root the operation reads: the source folder, the data directory, an
 * agent's skills directory, the export target.
 */

const DATA_DIR = '/data'
const HOME = '/home/me'
const CLAUDE = `${HOME}/.claude/skills`
const CODEX = `${HOME}/.codex/skills`
const SKILL = (name: string, description: string): string => `---\nname: ${name}\ndescription: ${description}\n---\n\nDo the thing.\n`

function build(fs: FakeFsPort, builtinRoot: string | null = null): { transfer: SkillTransferService; skills: SkillService } {
  const skills = new SkillService({ fs, logger: new FakeLogger(), dataDir: DATA_DIR, builtinRoot, workspaceRoot: null })
  const transfer = new SkillTransferService({ fs, skills, dataDir: DATA_DIR, homeDir: HOME })
  return { transfer, skills }
}

describe('SkillTransferService.importDirectory (specs/skills R14)', () => {
  it('copies the folder into the user source and the skill registers', async () => {
    const fs = new FakeFsPort()
    // Seeded once for the copy (the folder is its own read root).
    fs.seedFile('/downloads/release-notes', 'SKILL.md', SKILL('Release notes', 'Write release notes'))
    fs.seedFile('/downloads/release-notes', 'templates.md', '# template')
    const { transfer, skills } = build(fs)

    const skill = await transfer.importDirectory('/downloads/release-notes')
    expect(skill).toEqual({
      id: 'release-notes',
      name: 'Release notes',
      description: 'Write release notes',
      enabled: true,
      source: 'user',
      directory: '/data/skills/release-notes',
    })
    // The copy is whole (SKILL.md and its companion file); nothing stays staged.
    expect((await fs.readFile(DATA_DIR, 'skills/release-notes/templates.md')).content).toBe('# template')
    expect(await fs.stat(DATA_DIR, 'skills-staging')).toBeNull()
    expect((await skills.list()).items.map((item) => item.id)).toEqual(['release-notes'])
  })

  it('refuses a folder that is not a skill and writes nothing', async () => {
    const fs = new FakeFsPort()
    fs.seedFile('/downloads/notes', 'readme.md', 'not a skill')
    // The folder name is the id: a name outside the grammar is not a skill.
    fs.seedFile('/downloads/Bad_Name', 'SKILL.md', SKILL('Bad', 'x'))
    const { transfer } = build(fs)

    await expect(transfer.importDirectory('/downloads/notes')).rejects.toMatchObject({ code: 'UNPROCESSABLE_SKILL_INVALID' })
    await expect(transfer.importDirectory('/downloads/Bad_Name')).rejects.toBeInstanceOf(SkillError)
    await expect(transfer.importDirectory('/downloads/missing')).rejects.toMatchObject({ code: 'UNPROCESSABLE_SKILL_INVALID' })
    expect(await fs.stat(DATA_DIR, 'skills')).toBeNull()
  })

  it('an installed user skill of the same id is a conflict; a builtin one is shadowed', async () => {
    const fs = new FakeFsPort()
    fs.seedFile(DATA_DIR, 'skills/release-notes/SKILL.md', SKILL('Old', 'old copy'))
    fs.seedFile('/builtin', 'authoring/SKILL.md', SKILL('Builtin', 'builtin copy'))
    fs.seedFile('/downloads/release-notes', 'SKILL.md', SKILL('New', 'new copy'))
    fs.seedFile('/downloads/authoring', 'SKILL.md', SKILL('Mine', 'my copy'))
    const { transfer } = build(fs, '/builtin')

    await expect(transfer.importDirectory('/downloads/release-notes')).rejects.toMatchObject({ code: 'SKILL_CONFLICT' })
    expect((await fs.readFile(DATA_DIR, 'skills/release-notes/SKILL.md')).content).toContain('old copy')

    // R4: the user copy wins over the builtin of the same id.
    const shadowing = await transfer.importDirectory('/downloads/authoring')
    expect(shadowing.source).toBe('user')
    expect(shadowing.description).toBe('my copy')
  })
})

describe('SkillTransferService.discoverExternal (specs/skills R15)', () => {
  it("lists the other agents' skills that are not installed, each once", async () => {
    const fs = new FakeFsPort()
    fs.seedFile(DATA_DIR, 'skills/installed-here/SKILL.md', SKILL('Here', 'installed'))
    fs.seedDir(CLAUDE, 'code-review')
    fs.seedFile(`${CLAUDE}/code-review`, 'SKILL.md', SKILL('Code review', 'from Claude Code'))
    fs.seedDir(CLAUDE, 'installed-here')
    fs.seedFile(`${CLAUDE}/installed-here`, 'SKILL.md', SKILL('Dup', 'already installed'))
    fs.seedDir(CODEX, 'code-review')
    fs.seedFile(`${CODEX}/code-review`, 'SKILL.md', SKILL('Code review', 'also in Codex'))
    fs.seedDir(CLAUDE, 'not-a-skill')
    fs.seedFile(`${CLAUDE}/not-a-skill`, 'readme.md', 'not a skill')
    const { transfer } = build(fs)

    expect(await transfer.discoverExternal()).toEqual([
      { id: 'code-review', name: 'Code review', description: 'from Claude Code', directory: `${CLAUDE}/code-review`, agent: 'Claude Code' },
    ])
  })

  it('answers nothing without a home directory or with no other agents installed', async () => {
    const fs = new FakeFsPort()
    const skills = new SkillService({ fs, logger: new FakeLogger(), dataDir: DATA_DIR, builtinRoot: null, workspaceRoot: null })
    expect(await new SkillTransferService({ fs, skills, dataDir: DATA_DIR, homeDir: null }).discoverExternal()).toEqual([])
    expect(await build(fs).transfer.discoverExternal()).toEqual([])
  })
})

describe('SkillTransferService.exportEnabled (specs/skills R16)', () => {
  it('copies each enabled skill into the target and replaces an older copy', async () => {
    const fs = new FakeFsPort()
    // Seeded twice on purpose: the scan reads the data directory as its root,
    // the export copy reads each skill folder as its own root.
    fs.seedFile(DATA_DIR, 'skills/alpha/SKILL.md', SKILL('Alpha', 'on'))
    fs.seedFile(DATA_DIR, 'skills/alpha/reference.md', 'ref v2')
    fs.seedFile(DATA_DIR, 'skills/beta/SKILL.md', SKILL('Beta', 'off'))
    fs.seedFile('/data/skills/alpha', 'SKILL.md', SKILL('Alpha', 'on'))
    fs.seedFile('/data/skills/alpha', 'reference.md', 'ref v2')
    fs.seedFile('/data/skills/beta', 'SKILL.md', SKILL('Beta', 'off'))
    fs.seedFile('/builtin', 'gamma/SKILL.md', SKILL('Gamma', 'builtin, on'))
    fs.seedFile('/builtin/gamma', 'SKILL.md', SKILL('Gamma', 'builtin, on'))
    fs.seedFile('/agents', 'alpha/reference.md', 'ref v1')
    fs.seedFile('/agents', 'alpha/stale.md', 'gone after the export')
    const { transfer, skills } = build(fs, '/builtin')
    await skills.setEnabled('beta', false)

    expect(await transfer.exportEnabled('/agents')).toEqual(['alpha', 'gamma'])
    expect((await fs.readFile('/agents', 'alpha/SKILL.md')).content).toContain('Alpha')
    expect((await fs.readFile('/agents', 'alpha/reference.md')).content).toBe('ref v2')
    expect((await fs.readFile('/agents', 'gamma/SKILL.md')).content).toContain('Gamma')
    // A replaced folder is replaced wholesale; the disabled skill and the
    // staging leftovers stay out.
    expect(await fs.stat('/agents', 'alpha/stale.md')).toBeNull()
    expect(await fs.stat('/agents', 'beta')).toBeNull()
    expect((await fs.listDir('/agents', '.')).map((entry) => entry.name).sort()).toEqual(['alpha', 'gamma'])
  })
})

describe('importSkillFolder directly (specs/skills R14)', () => {
  it('reports the installed folder', async () => {
    const fs = new FakeFsPort()
    fs.seedFile('/src/standalone', 'SKILL.md', SKILL('Standalone', 'desc'))
    expect(await importSkillFolder(fs, DATA_DIR, '/src/standalone')).toEqual({
      id: 'standalone',
      name: 'Standalone',
      description: 'desc',
      directory: '/data/skills/standalone',
    })
  })
})
