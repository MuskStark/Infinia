import { describe, expect, it } from 'vitest'

import { evaluate, evaluateCommand } from './index.js'
import type { UserRule } from './rules.js'

/**
 * R26 无人值守收紧 (specs/permission/SPEC.md E27–E29, 2026-12-30 安全审查补;
 * specs/turn R42 补): a turn started with no user input (the background-task
 * completion wake, `TurnInput.origin:"notification"`) judges every non-read
 * effect as `ask` even where the sandbox table or a user rule would allow —
 * `deny` stays deny, `read` keeps the table value, policy `never` maps the
 * raised ask to deny. Absent `unattended` behaves field-for-field as before.
 */

const WRITE_WORKSPACE = { tool: 'write-file', capability: { effect: 'write', scope: 'workspace' } } as const
const READ_WORKSPACE = { tool: 'read-file', capability: { effect: 'read', scope: 'workspace' } } as const
const EXECUTE_WORKSPACE = { tool: 'run-command', capability: { effect: 'execute', scope: 'workspace' } } as const
const NETWORK = { tool: 'web-search', capability: { effect: 'network', scope: 'workspace' } } as const

describe('unattended tightening (R26/E27)', () => {
  it('E27: write/workspace allow under workspace-write raises to ask', () => {
    expect(
      evaluate({ ...WRITE_WORKSPACE, key: 'src/a.ts', sandbox: 'workspace-write', policy: 'on-request', rules: [], unattended: true }),
    ).toBe('ask')
  })

  it('E27 control: the same call without unattended stays allow', () => {
    expect(
      evaluate({ ...WRITE_WORKSPACE, key: 'src/a.ts', sandbox: 'workspace-write', policy: 'on-request', rules: [] }),
    ).toBe('allow')
  })

  it('E27: full-access allow raises too (tightening, never loosening)', () => {
    expect(
      evaluate({ ...WRITE_WORKSPACE, key: 'src/a.ts', sandbox: 'full-access', policy: 'on-request', rules: [], unattended: true }),
    ).toBe('ask')
    expect(
      evaluate({ ...EXECUTE_WORKSPACE, key: 'npm test', sandbox: 'full-access', policy: 'on-request', rules: [], unattended: true }),
    ).toBe('ask')
  })

  it('E27: an existing table ask stays ask, a deny stays deny', () => {
    expect(
      evaluate({ ...EXECUTE_WORKSPACE, key: 'npm test', sandbox: 'workspace-write', policy: 'on-request', rules: [], unattended: true }),
    ).toBe('ask')
    expect(
      evaluate({ ...WRITE_WORKSPACE, key: 'src/a.ts', sandbox: 'read-only', policy: 'on-request', rules: [], unattended: true }),
    ).toBe('deny')
  })

  it('E28: read keeps the session decision (allow stays allow)', () => {
    expect(
      evaluate({ ...READ_WORKSPACE, key: 'src/index.ts', sandbox: 'workspace-write', policy: 'on-request', rules: [], unattended: true }),
    ).toBe('allow')
    // read/outside keeps its ask (the gate does not participate for read).
    expect(
      evaluate({
        tool: 'read-file',
        capability: { effect: 'read', scope: 'outside' },
        key: '/etc/hosts',
        sandbox: 'read-only',
        policy: 'on-request',
        rules: [],
        unattended: true,
      }),
    ).toBe('ask')
  })

  it('R26: network is a non-read effect and raises under full-access', () => {
    expect(
      evaluate({ ...NETWORK, key: 'q', sandbox: 'full-access', policy: 'on-request', rules: [], unattended: true }),
    ).toBe('ask')
  })

  it('E29: a user-rule allow tightens too; policy never maps the raised ask to deny', () => {
    const rules: UserRule[] = [{ tool: 'run-command', match: 'npm test', decision: 'allow' }]
    expect(
      evaluate({ ...EXECUTE_WORKSPACE, key: 'npm test', sandbox: 'workspace-write', policy: 'on-request', rules, unattended: true }),
    ).toBe('ask')
    expect(
      evaluate({ ...EXECUTE_WORKSPACE, key: 'npm test', sandbox: 'workspace-write', policy: 'never', rules, unattended: true }),
    ).toBe('deny')
  })

  it('E29 control: without unattended the same rule allow passes under never (unchanged)', () => {
    const rules: UserRule[] = [{ tool: 'run-command', match: 'npm test', decision: 'allow' }]
    expect(
      evaluate({ ...EXECUTE_WORKSPACE, key: 'npm test', sandbox: 'workspace-write', policy: 'never', rules }),
    ).toBe('allow')
  })

  it('a user-rule deny still wins over the tightening', () => {
    const rules: UserRule[] = [{ tool: 'write-file', decision: 'deny' }]
    expect(
      evaluate({ ...WRITE_WORKSPACE, key: 'src/a.ts', sandbox: 'workspace-write', policy: 'on-request', rules, unattended: true }),
    ).toBe('deny')
  })

  it('evaluateCommand: the whole-string rule allow tightens as well (R9 first step)', () => {
    const rules: UserRule[] = [{ tool: 'run-command', match: 'git status && git diff', decision: 'allow' }]
    expect(
      evaluateCommand({
        ...EXECUTE_WORKSPACE,
        key: 'git status && git diff',
        sandbox: 'workspace-write',
        policy: 'on-request',
        rules,
        unattended: true,
      }),
    ).toBe('ask')
    // Control: same shape without unattended → allow (E12 unchanged).
    expect(
      evaluateCommand({
        ...EXECUTE_WORKSPACE,
        key: 'git status && git diff',
        sandbox: 'workspace-write',
        policy: 'on-request',
        rules,
      }),
    ).toBe('allow')
  })

  it('evaluateCommand: per-subcommand allows tighten through the strictest verdict', () => {
    const rules: UserRule[] = [
      { tool: 'run-command', match: 'npm test', decision: 'allow' },
      { tool: 'run-command', match: 'make build', decision: 'allow' },
    ]
    expect(
      evaluateCommand({
        ...EXECUTE_WORKSPACE,
        key: 'npm test && make build',
        sandbox: 'workspace-write',
        policy: 'never',
        rules,
        unattended: true,
      }),
    ).toBe('deny')
    expect(
      evaluateCommand({
        ...EXECUTE_WORKSPACE,
        key: 'npm test && make build',
        sandbox: 'workspace-write',
        policy: 'on-request',
        rules,
        unattended: true,
      }),
    ).toBe('ask')
  })
})
