import { describe, expect, it } from 'vitest'

import { FakeFsPort, FakeLogger } from '@infinia/v2-protocol'

import { SkillService } from './service.js'

/**
 * Development plugin skill roots (card R4.1, spec specs/cli/SPEC.md R10
 * 2026-12-03 note): the registry scans each registered plugin directory's
 * `skills/` subdirectory, shadowing the builtin source but still losing to
 * user/project copies. Skills discovered there are labeled `builtin` (the
 * protocol enum has no `dev` value), so an uninstall attempt is refused
 * instead of silently corrupting the plugin directory.
 */

const DATA_DIR = 'data-dir'
const PLUGIN_ROOT = 'plugin-root'

function skillFile(name: string, description: string): string {
  return ['---', `name: ${name}`, `description: ${description}`, '---', '', `Body of ${name}.`, ''].join('\n')
}

describe('SkillService dev skill roots (R4.1)', () => {
  it('scans a registered plugin directory as a source after the builtin one', async () => {
    const fs = new FakeFsPort()
    fs.seedFile(PLUGIN_ROOT, 'skills/echo/SKILL.md', skillFile('Echo skill', 'Echoes things for tests.'))
    const service = new SkillService({ fs, logger: new FakeLogger(), dataDir: DATA_DIR })
    expect((await service.list({})).items).toEqual([])

    service.setDevSkillRoots([PLUGIN_ROOT])
    const page = await service.list({})
    expect(page.items.map((item) => [item.id, item.source])).toEqual([['echo', 'builtin']])
  })

  it('accepts the roots through the constructor option as well', async () => {
    const fs = new FakeFsPort()
    fs.seedFile(PLUGIN_ROOT, 'skills/prompt-help/SKILL.md', skillFile('Prompt help', 'Writing better prompts.'))
    const service = new SkillService({ fs, logger: new FakeLogger(), dataDir: DATA_DIR, devSkillRoots: [PLUGIN_ROOT] })
    expect((await service.list({})).items.map((item) => item.id)).toEqual(['prompt-help'])
  })

  it('a user copy still shadows a dev copy (scan order)', async () => {
    const fs = new FakeFsPort()
    fs.seedFile(PLUGIN_ROOT, 'skills/echo/SKILL.md', skillFile('Echo dev', 'From the plugin.'))
    fs.seedFile(DATA_DIR, 'skills/echo/SKILL.md', skillFile('Echo user', 'From the data directory.'))
    const service = new SkillService({ fs, logger: new FakeLogger(), dataDir: DATA_DIR })
    service.setDevSkillRoots([PLUGIN_ROOT])
    const page = await service.list({})
    expect(page.items.map((item) => [item.id, item.name, item.source])).toEqual([['echo', 'Echo user', 'user']])
  })

  it('an emptying of the roots drops dev skills on the next scan', async () => {
    const fs = new FakeFsPort()
    fs.seedFile(PLUGIN_ROOT, 'skills/echo/SKILL.md', skillFile('Echo skill', 'Echoes things for tests.'))
    const service = new SkillService({ fs, logger: new FakeLogger(), dataDir: DATA_DIR })
    service.setDevSkillRoots([PLUGIN_ROOT])
    expect((await service.list({})).items).toHaveLength(1)
    service.setDevSkillRoots([])
    expect((await service.list({})).items).toEqual([])
  })

  it('a broken SKILL.md in a dev root is skipped with one warn, like every source', async () => {
    const logger = new FakeLogger()
    const fs = new FakeFsPort()
    fs.seedFile(PLUGIN_ROOT, 'skills/broken/SKILL.md', 'no frontmatter at all')
    const service = new SkillService({ fs, logger, dataDir: DATA_DIR })
    service.setDevSkillRoots([PLUGIN_ROOT])
    expect((await service.list({})).items).toEqual([])
    expect(logger.entries.filter((entry) => entry.level === 'warn')).toHaveLength(1)
  })
})
