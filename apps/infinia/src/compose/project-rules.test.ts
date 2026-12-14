import { describe, expect, it } from 'vitest'

import { appendRule, RULES_FILE_PATH } from '@infinia/v2-agent'
import { FakeFsPort } from '@infinia/v2-protocol'

import { createProjectRules } from './project-rules.js'

/**
 * The host's project rules table (S-03 R7/R12): one table per root, loaded
 * from `<root>/.infinia/permissions.json`, written by the user's own
 * `allow-always` decisions.
 */

const ROOT = '/ws/project-a'
const RULE = { tool: 'run-command', match: 'make build', decision: 'allow' } as const

const flush = () => new Promise<void>((resolve) => setTimeout(resolve, 0))

describe('createProjectRules', () => {
  it('an unseen root reads empty until its table has loaded', async () => {
    const rules = createProjectRules({ fs: new FakeFsPort() })
    expect(rules.read(ROOT)).toEqual([])
    await flush()
    expect(rules.read(ROOT)).toEqual([])
    expect(rules.read(null)).toEqual([])
  })

  it('reads the rules a previous run wrote to the file', async () => {
    const fs = new FakeFsPort()
    await appendRule(fs, ROOT, RULE)
    const rules = createProjectRules({ fs })
    await rules.reload(ROOT)
    expect(rules.read(ROOT)).toEqual([RULE])
  })

  it('append lands in the file and in the very next read', async () => {
    const fs = new FakeFsPort()
    const rules = createProjectRules({ fs })
    await rules.append(ROOT, RULE)
    await rules.append(ROOT, { tool: 'read-file', match: 'secrets.json', decision: 'deny' })

    expect(rules.read(ROOT)).toEqual([RULE, { tool: 'read-file', match: 'secrets.json', decision: 'deny' }])
    const file = await fs.readFile(ROOT, RULES_FILE_PATH)
    expect(JSON.parse(file.content)).toEqual({
      version: 1,
      rules: [RULE, { tool: 'read-file', match: 'secrets.json', decision: 'deny' }],
    })
    // The staging file of the atomic write does not linger.
    expect(await fs.stat(ROOT, `${RULES_FILE_PATH}.tmp`)).toBeNull()
  })

  it('reload picks up a file edited outside the app', async () => {
    const fs = new FakeFsPort()
    const rules = createProjectRules({ fs })
    await rules.append(ROOT, RULE)
    await fs.writeFile(ROOT, RULES_FILE_PATH, JSON.stringify({ version: 1, rules: [] }))
    expect(rules.read(ROOT)).toEqual([RULE])
    await rules.reload(ROOT)
    expect(rules.read(ROOT)).toEqual([])
  })

  it('a broken file reads as an empty table (R22), and so does a deleted one', async () => {
    const fs = new FakeFsPort()
    const rules = createProjectRules({ fs })
    await rules.append(ROOT, RULE)
    expect(rules.read(ROOT)).toEqual([RULE])

    // A table nobody can parse allows nothing (S-03 R22).
    await fs.writeFile(ROOT, RULES_FILE_PATH, '{ not json')
    await rules.reload(ROOT)
    expect(rules.read(ROOT)).toEqual([])

    await rules.append(ROOT, RULE)
    await fs.remove(ROOT, RULES_FILE_PATH)
    await rules.reload(ROOT)
    expect(rules.read(ROOT)).toEqual([])
  })
})
