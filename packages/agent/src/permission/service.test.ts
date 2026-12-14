import { describe, expect, it } from 'vitest'

import type { UserRule } from './rules.js'
import { evaluate } from './service.js'
import type { ApprovalPolicy, Capability, Sandbox, Verdict } from './service.js'

/** One row of the spec S-03 R3 decision table (7 rows x 3 sandboxes = 21 cells). */
interface TableRow {
  effect: Capability['effect']
  scope: Capability['scope']
  verdicts: Record<Sandbox, Verdict>
}

const TABLE_ROWS: TableRow[] = [
  {
    effect: 'read',
    scope: 'workspace',
    verdicts: { 'read-only': 'allow', 'workspace-write': 'allow', 'full-access': 'allow' },
  },
  {
    effect: 'read',
    scope: 'outside',
    verdicts: { 'read-only': 'ask', 'workspace-write': 'ask', 'full-access': 'allow' },
  },
  {
    effect: 'write',
    scope: 'workspace',
    verdicts: { 'read-only': 'deny', 'workspace-write': 'allow', 'full-access': 'allow' },
  },
  {
    effect: 'write',
    scope: 'outside',
    verdicts: { 'read-only': 'deny', 'workspace-write': 'ask', 'full-access': 'allow' },
  },
  {
    effect: 'execute',
    scope: 'workspace',
    verdicts: { 'read-only': 'ask', 'workspace-write': 'ask', 'full-access': 'allow' },
  },
  {
    effect: 'execute',
    scope: 'outside',
    verdicts: { 'read-only': 'ask', 'workspace-write': 'ask', 'full-access': 'ask' },
  },
  // network ignores scope (R3 last row, R4); one row covers all three scopes.
  {
    effect: 'network',
    scope: 'workspace',
    verdicts: { 'read-only': 'ask', 'workspace-write': 'ask', 'full-access': 'allow' },
  },
]

const SANDBOXES: Sandbox[] = ['read-only', 'workspace-write', 'full-access']

function input(overrides?: Partial<Parameters<typeof evaluate>[0]>): Parameters<typeof evaluate>[0] {
  return {
    tool: 'read-file',
    capability: { effect: 'read', scope: 'workspace' },
    key: 'src/index.ts',
    sandbox: 'read-only',
    policy: 'on-request',
    rules: [],
    ...overrides,
  }
}

describe('permission decision table (S-03 R3, 21 cells)', () => {
  for (const row of TABLE_ROWS) {
    for (const sandbox of SANDBOXES) {
      it(`${row.effect}/${row.scope} @ ${sandbox} => ${row.verdicts[sandbox]}`, () => {
        const verdict = evaluate(
          input({
            tool: `${row.effect}-tool`,
            capability: { effect: row.effect, scope: row.scope },
            sandbox,
          }),
        )
        expect(verdict).toBe(row.verdicts[sandbox])
      })
    }
  }
})

describe('scope system maps to outside (S-03 R4, E20)', () => {
  it('read/system @ workspace-write => ask (same as read/outside)', () => {
    expect(
      evaluate(input({ capability: { effect: 'read', scope: 'system' }, sandbox: 'workspace-write' })),
    ).toBe('ask')
  })

  it('read/system @ full-access => allow (E20)', () => {
    expect(
      evaluate(input({ capability: { effect: 'read', scope: 'system' }, sandbox: 'full-access' })),
    ).toBe('allow')
  })

  it('write/system @ read-only => deny (same as write/outside)', () => {
    expect(
      evaluate(input({ capability: { effect: 'write', scope: 'system' }, sandbox: 'read-only' })),
    ).toBe('deny')
  })

  it('execute/system @ full-access => ask (same as execute/outside)', () => {
    expect(
      evaluate(input({ capability: { effect: 'execute', scope: 'system' }, sandbox: 'full-access' })),
    ).toBe('ask')
  })
})

describe('user rule overrides (S-03 R1/R5/R6)', () => {
  it('E7: rule allow overrides table ask', () => {
    const rules: UserRule[] = [{ tool: 'run-command', match: 'npm test', decision: 'allow' }]
    const verdict = evaluate(
      input({
        tool: 'run-command',
        capability: { effect: 'execute', scope: 'workspace' },
        key: 'npm test',
        sandbox: 'workspace-write',
        rules,
      }),
    )
    expect(verdict).toBe('allow')
  })

  it('E8: rule deny without match overrides table allow', () => {
    const rules: UserRule[] = [{ tool: 'write-file', decision: 'deny' }]
    const verdict = evaluate(
      input({
        tool: 'write-file',
        capability: { effect: 'write', scope: 'workspace' },
        key: 'src/a.ts',
        sandbox: 'workspace-write',
        rules,
      }),
    )
    expect(verdict).toBe('deny')
  })

  it('rule ask overrides table allow', () => {
    const rules: UserRule[] = [{ tool: 'read-file', match: 'src/index.ts', decision: 'ask' }]
    expect(evaluate(input({ rules }))).toBe('ask')
  })

  it('rule match is trim-exact: near-miss does not hit (R6)', () => {
    const rules: UserRule[] = [{ tool: 'run-command', match: 'npm test', decision: 'allow' }]
    const verdict = evaluate(
      input({
        tool: 'run-command',
        capability: { effect: 'execute', scope: 'workspace' },
        key: 'npm test --watch',
        sandbox: 'workspace-write',
        rules,
      }),
    )
    expect(verdict).toBe('ask')
  })

  it('rule match trims both sides before comparing (R6)', () => {
    const rules: UserRule[] = [{ tool: 'run-command', match: '  npm test  ', decision: 'allow' }]
    const verdict = evaluate(
      input({
        tool: 'run-command',
        capability: { effect: 'execute', scope: 'workspace' },
        key: ' npm test ',
        sandbox: 'workspace-write',
        rules,
      }),
    )
    expect(verdict).toBe('allow')
  })

  it('first matching rule wins (R1 ordered list)', () => {
    const rules: UserRule[] = [
      { tool: 'write-file', decision: 'deny' },
      { tool: 'write-file', decision: 'allow' },
    ]
    const verdict = evaluate(
      input({
        tool: 'write-file',
        capability: { effect: 'write', scope: 'workspace' },
        key: 'src/a.ts',
        sandbox: 'workspace-write',
        rules,
      }),
    )
    expect(verdict).toBe('deny')
  })

  it('rules of other tools do not match (R6 tool exact equality)', () => {
    const rules: UserRule[] = [{ tool: 'other-tool', decision: 'allow' }]
    expect(
      evaluate(input({ rules, capability: { effect: 'read', scope: 'outside' } })),
    ).toBe('ask')
  })
})

describe('approval policy (S-03 R11, E14)', () => {
  it('E14: policy never turns table ask into deny', () => {
    const verdict = evaluate(
      input({
        tool: 'run-command',
        capability: { effect: 'execute', scope: 'workspace' },
        sandbox: 'workspace-write',
        policy: 'never',
      }),
    )
    expect(verdict).toBe('deny')
  })

  it('policy never turns rule ask into deny (R11: asks from rules too)', () => {
    const rules: UserRule[] = [{ tool: 'read-file', decision: 'ask' }]
    expect(evaluate(input({ rules, policy: 'never' }))).toBe('deny')
  })

  it('policy never leaves table allow untouched', () => {
    expect(evaluate(input({ policy: 'never' }))).toBe('allow')
  })

  it('policy never leaves table deny untouched', () => {
    const verdict = evaluate(
      input({
        capability: { effect: 'write', scope: 'workspace' },
        policy: 'never',
      }),
    )
    expect(verdict).toBe('deny')
  })

  it('policy on-request keeps ask as ask', () => {
    const verdict = evaluate(
      input({
        tool: 'run-command',
        capability: { effect: 'execute', scope: 'workspace' },
        sandbox: 'workspace-write',
        policy: 'on-request',
      }),
    )
    expect(verdict).toBe('ask')
  })
})

describe('E1/E2/E3/E4/E5/E6 spot examples', () => {
  it('E1: read/workspace @ read-only => allow', () => {
    expect(evaluate(input())).toBe('allow')
  })

  it('E2: read/outside @ read-only => ask', () => {
    expect(evaluate(input({ key: '/etc/hosts', capability: { effect: 'read', scope: 'outside' } }))).toBe(
      'ask',
    )
  })

  it('E3: write/workspace @ read-only => deny (error path, no approval)', () => {
    expect(
      evaluate(input({ tool: 'write-file', capability: { effect: 'write', scope: 'workspace' }, key: 'src/a.ts' })),
    ).toBe('deny')
  })

  it('E4: write/outside @ workspace-write => ask', () => {
    expect(
      evaluate(input({ capability: { effect: 'write', scope: 'outside' }, sandbox: 'workspace-write' })),
    ).toBe('ask')
  })

  it('E5: execute/workspace @ full-access => allow', () => {
    expect(
      evaluate(input({ capability: { effect: 'execute', scope: 'workspace' }, sandbox: 'full-access' })),
    ).toBe('allow')
  })

  it('E6: network @ read-only => ask', () => {
    expect(
      evaluate(input({ capability: { effect: 'network', scope: 'workspace' } })),
    ).toBe('ask')
  })
})

describe('verdict type sanity', () => {
  it('returns only the three documented verdicts', () => {
    const verdicts: Verdict[] = ['allow', 'ask', 'deny']
    expect(verdicts).toContain(evaluate(input()))
  })
})
