import { describe, expect, it } from 'vitest'

import { evaluate, PLAN_MODE_DENIED_MESSAGE } from './service.js'
import type { UserRule } from './rules.js'

/**
 * Plan-mode tightening gate (S-03 R23, E21–E24; design reference ZCode
 * `tool/16-plan-mode.md`「plan 只在原模式之上收紧」): in a plan session every
 * write/execute call is denied before rules, table, policy and hooks — a
 * rule allow, a full-access sandbox or a hook allow cannot loosen it; read
 * and network calls are judged exactly as in default mode; `exit-plan-mode`
 * is the single exempt tool.
 */

const ON_REQUEST = { policy: 'on-request' } as const

describe('plan-mode gate (S-03 R23)', () => {
  it('E21: denies write under the full-access sandbox', () => {
    const verdict = evaluate({
      tool: 'write-file',
      capability: { effect: 'write', scope: 'workspace' },
      key: 'src/a.ts',
      sandbox: 'full-access',
      ...ON_REQUEST,
      rules: [],
      mode: 'plan',
    })
    expect(verdict).toBe('deny')
  })

  it('E21: denies execute under the full-access sandbox too', () => {
    const verdict = evaluate({
      tool: 'run-command',
      capability: { effect: 'execute', scope: 'workspace' },
      key: 'npm test',
      sandbox: 'full-access',
      ...ON_REQUEST,
      rules: [],
      mode: 'plan',
    })
    expect(verdict).toBe('deny')
  })

  it('E22: an allow rule cannot loosen the gate; default mode keeps it', () => {
    const rules: UserRule[] = [{ tool: 'write-file', decision: 'allow' }]
    const input = {
      tool: 'write-file',
      capability: { effect: 'write', scope: 'workspace' },
      key: 'src/a.ts',
      sandbox: 'workspace-write' as const,
      ...ON_REQUEST,
      rules,
    } as const
    expect(evaluate({ ...input, mode: 'plan' })).toBe('deny')
    expect(evaluate({ ...input, mode: 'default' })).toBe('allow')
    expect(evaluate(input)).toBe('allow')
  })

  it('E21: the denial message is the fixed plan-mode text', () => {
    expect(PLAN_MODE_DENIED_MESSAGE).toBe(
      'plan mode: only read-only tools are allowed; present the plan with exit-plan-mode',
    )
  })

  it('E23: read calls behave exactly as in default mode', () => {
    const input = {
      tool: 'read-file',
      capability: { effect: 'read', scope: 'workspace' },
      key: 'src/a.ts',
      sandbox: 'read-only' as const,
      ...ON_REQUEST,
      rules: [],
    } as const
    expect(evaluate({ ...input, mode: 'plan' })).toBe('allow')
    expect(evaluate({ ...input, mode: 'default' })).toBe('allow')
    const outside = evaluate({
      tool: 'read-file',
      capability: { effect: 'read', scope: 'outside' },
      key: '/etc/hosts',
      sandbox: 'read-only',
      ...ON_REQUEST,
      rules: [],
      mode: 'plan',
    })
    expect(outside).toBe('ask')
    const network = evaluate({
      tool: 'fetch',
      capability: { effect: 'network', scope: 'outside' },
      key: 'https://example.com',
      sandbox: 'full-access',
      ...ON_REQUEST,
      rules: [],
      mode: 'plan',
    })
    expect(network).toBe('allow')
  })

  it('E24: exit-plan-mode is exempt and follows the plain table', () => {
    const input = {
      tool: 'exit-plan-mode',
      capability: { effect: 'write', scope: 'outside' },
      key: 'plan mode',
      ...ON_REQUEST,
      rules: [],
      mode: 'plan' as const,
    } as const
    expect(evaluate({ ...input, sandbox: 'workspace-write' })).toBe('ask')
    expect(evaluate({ ...input, sandbox: 'full-access' })).toBe('allow')
    expect(evaluate({ ...input, sandbox: 'read-only' })).toBe('deny')
  })

  it('R23: no mode (and default) behave exactly as before', () => {
    const input = {
      tool: 'write-file',
      capability: { effect: 'write', scope: 'workspace' },
      key: 'src/a.ts',
      sandbox: 'workspace-write' as const,
      ...ON_REQUEST,
      rules: [],
    } as const
    expect(evaluate(input)).toBe('allow')
    expect(evaluate({ ...input, mode: 'default' })).toBe('allow')
    expect(evaluate({ ...input, sandbox: 'read-only' as const })).toBe('deny')
  })
})
