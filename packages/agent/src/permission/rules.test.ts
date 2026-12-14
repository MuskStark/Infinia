import { describe, expect, it } from 'vitest'

import { FakeFsPort, FakeLogger } from '@infinia/v2-protocol'

import {
  RULES_FILE_PATH,
  RULES_FILE_VERSION,
  allowAlwaysRule,
  appendRule,
  loadRules,
  parseRulesFile,
} from './rules.js'
import type { UserRule } from './rules.js'

const ROOT = '/tmp/ws'

function validFile(rules: UserRule[]): string {
  return JSON.stringify({ version: RULES_FILE_VERSION, rules })
}

describe('parseRulesFile (S-03 R5/R22)', () => {
  it('parses a valid rules file', () => {
    const rules: UserRule[] = [{ tool: 'run-command', match: 'npm test', decision: 'allow' }]
    expect(parseRulesFile(validFile(rules))).toEqual(rules)
  })

  it('corrupt JSON parses as an empty table and logs a warning (R22)', () => {
    const logger = new FakeLogger()
    expect(parseRulesFile('{not json', logger)).toEqual([])
    expect(logger.entries).toHaveLength(1)
    expect(logger.entries[0]?.level).toBe('warn')
  })

  it('schema mismatch parses as an empty table with a warning (R22)', () => {
    const logger = new FakeLogger()
    const text = validFile([
      { tool: 'run-command', decision: 'maybe' } as unknown as UserRule,
    ])
    expect(parseRulesFile(text, logger)).toEqual([])
    expect(logger.entries).toHaveLength(1)
  })

  it('unknown version parses as an empty table with a warning (R22)', () => {
    const logger = new FakeLogger()
    const text = JSON.stringify({ version: 2, rules: [{ tool: 't', decision: 'allow' }] })
    expect(parseRulesFile(text, logger)).toEqual([])
    expect(logger.entries).toHaveLength(1)
  })

  it('an object instead of a file parses as an empty table', () => {
    expect(parseRulesFile('{"version":1,"rules":"nope"}')).toEqual([])
  })
})

describe('loadRules (S-03 R7/R22)', () => {
  it('reads the rules file from <root>/.infinia/permissions.json', async () => {
    const fs = new FakeFsPort()
    const rules: UserRule[] = [{ tool: 'write-file', decision: 'deny' }]
    fs.seedFile(ROOT, RULES_FILE_PATH, validFile(rules))
    await expect(loadRules(fs, ROOT)).resolves.toEqual(rules)
  })

  it('a missing file is an empty table without warning (R22)', async () => {
    const fs = new FakeFsPort()
    const logger = new FakeLogger()
    await expect(loadRules(fs, ROOT, logger)).resolves.toEqual([])
    expect(logger.entries).toHaveLength(0)
  })

  it('a corrupt file is an empty table with a warning (R22)', async () => {
    const fs = new FakeFsPort()
    fs.seedFile(ROOT, RULES_FILE_PATH, 'nope')
    const logger = new FakeLogger()
    await expect(loadRules(fs, ROOT, logger)).resolves.toEqual([])
    expect(logger.entries).toHaveLength(1)
  })

  it('without a bound workspace nothing is read (R7)', async () => {
    const fs = new FakeFsPort()
    fs.seedFile(ROOT, RULES_FILE_PATH, validFile([{ tool: 't', decision: 'deny' }]))
    await expect(loadRules(fs, null)).resolves.toEqual([])
  })
})

describe('allowAlwaysRule (S-03 R12)', () => {
  it('produces the allow-always rule object for the decision key', () => {
    expect(allowAlwaysRule('run-command', 'npm test')).toEqual({
      tool: 'run-command',
      match: 'npm test',
      decision: 'allow',
    })
  })
})

describe('appendRule (S-03 R12/E13)', () => {
  it('appends to the end of an existing rules array (E13)', async () => {
    const fs = new FakeFsPort()
    fs.seedFile(ROOT, RULES_FILE_PATH, validFile([]))
    const updated = await appendRule(fs, ROOT, allowAlwaysRule('run-command', 'npm test'))
    expect(updated).toEqual([{ tool: 'run-command', match: 'npm test', decision: 'allow' }])
    const reread = JSON.parse((await fs.readFile(ROOT, RULES_FILE_PATH)).content) as {
      version: number
      rules: UserRule[]
    }
    expect(reread).toEqual({
      version: 1,
      rules: [{ tool: 'run-command', match: 'npm test', decision: 'allow' }],
    })
  })

  it('creates the file when it does not exist yet', async () => {
    const fs = new FakeFsPort()
    const rule = allowAlwaysRule('write-file', 'src/a.ts')
    await expect(appendRule(fs, ROOT, rule)).resolves.toEqual([rule])
    await expect(loadRules(fs, ROOT)).resolves.toEqual([rule])
  })

  it('preserves earlier rules and their order (R7: array order is priority)', async () => {
    const fs = new FakeFsPort()
    const earlier: UserRule = { tool: 'write-file', decision: 'deny' }
    fs.seedFile(ROOT, RULES_FILE_PATH, validFile([earlier]))
    const added = allowAlwaysRule('run-command', 'npm test')
    await expect(appendRule(fs, ROOT, added)).resolves.toEqual([earlier, added])
  })

  it('rejects when the workspace is not bound (R7: never read or write without a workspace)', async () => {
    const fs = new FakeFsPort()
    await expect(appendRule(fs, null, allowAlwaysRule('run-command', 'npm test'))).rejects.toThrow(
      /workspace/i,
    )
  })
})
