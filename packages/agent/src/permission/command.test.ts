import { describe, expect, it } from 'vitest'

import { evaluateCommand, isCompositeCommand, splitCommand } from './command.js'
import type { UserRule } from './rules.js'
import type { EvaluateInput } from './service.js'

function commandInput(overrides?: Partial<EvaluateInput>): EvaluateInput {
  return {
    tool: 'run-command',
    capability: { effect: 'execute', scope: 'outside' },
    key: 'npm test',
    sandbox: 'workspace-write',
    policy: 'on-request',
    rules: [],
    ...overrides,
  }
}

describe('composite detection and splitting (S-03 R9/R10)', () => {
  it('detects &&, ; and | as composite separators', () => {
    expect(isCompositeCommand('a && b')).toBe(true)
    expect(isCompositeCommand('a; b')).toBe(true)
    expect(isCompositeCommand('a | b')).toBe(true)
    expect(isCompositeCommand('npm test')).toBe(false)
    expect(isCompositeCommand('npm run build:all')).toBe(false)
  })

  it('splits on all three separators, trims and drops empty segments', () => {
    expect(splitCommand('git status && rm -rf ../outside')).toEqual([
      'git status',
      'rm -rf ../outside',
    ])
    expect(splitCommand('ls -la; rm tmp.txt')).toEqual(['ls -la', 'rm tmp.txt'])
    expect(splitCommand('cat /etc/hosts | sort')).toEqual(['cat /etc/hosts', 'sort'])
    expect(splitCommand('  echo hi  ')).toEqual(['echo hi'])
    expect(splitCommand(' && ; | ')).toEqual([])
  })

  it('keeps subcommand inner whitespace verbatim (R10)', () => {
    expect(splitCommand('echo a   b | wc -c')).toEqual(['echo a   b', 'wc -c'])
  })
})

describe('composite verdicts (S-03 E9/E10/E11/E12)', () => {
  it('keeps the plan gate in front of a whole-string allow rule (R23)', () => {
    const rule: UserRule = { tool: 'run-command', match: 'npm test', decision: 'allow' }
    const input = commandInput({ key: 'npm test', mode: 'plan', rules: [rule] })
    expect(evaluateCommand(input)).toBe('deny')
    expect(evaluateCommand({ ...input, mode: 'default' })).toBe('allow')
  })

  it('E9: && takes the strictest subcommand verdict (ask)', () => {
    const rules: UserRule[] = [{ tool: 'run-command', match: 'git status', decision: 'allow' }]
    const verdict = evaluateCommand(
      commandInput({ key: 'git status && rm -rf ../outside', rules }),
    )
    expect(verdict).toBe('ask')
  })

  it('E10 as literally written: match "rm" is not exact-equal to "rm tmp.txt" under R6, so the outcome follows the table (ask)', () => {
    // Spec tension: E10 expects "deny" via a subcommand rule hit, but R6 mandates
    // exact match equality ("no prefix matching"), and "rm" !== "rm tmp.txt".
    // Implemented per the normative R6; see card report.
    const rules: UserRule[] = [{ tool: 'run-command', match: 'rm', decision: 'deny' }]
    const verdict = evaluateCommand(commandInput({ key: 'ls -la; rm tmp.txt', rules }))
    expect(verdict).toBe('ask')
  })

  it('E10 intent: a subcommand deny makes the whole composite deny (error path)', () => {
    const rules: UserRule[] = [{ tool: 'run-command', match: 'rm tmp.txt', decision: 'deny' }]
    const verdict = evaluateCommand(commandInput({ key: 'ls -la; rm tmp.txt', rules }))
    expect(verdict).toBe('deny')
  })

  it('E11: | with both subcommands ask under read-only => ask', () => {
    const verdict = evaluateCommand(
      commandInput({ key: 'cat /etc/hosts | sort', sandbox: 'read-only' }),
    )
    expect(verdict).toBe('ask')
  })

  it('E12: an exact whole-string rule wins before splitting (allow)', () => {
    const rules: UserRule[] = [
      { tool: 'run-command', match: 'git status && git diff', decision: 'allow' },
    ]
    const verdict = evaluateCommand(commandInput({ key: 'git status && git diff', rules }))
    expect(verdict).toBe('allow')
  })

  it('whole-string rule ask + policy never => deny without splitting', () => {
    const rules: UserRule[] = [{ tool: 'run-command', match: 'a && b', decision: 'ask' }]
    const verdict = evaluateCommand(commandInput({ key: 'a && b', policy: 'never', rules }))
    expect(verdict).toBe('deny')
  })

  it('all subcommands allowed => allow', () => {
    const rules: UserRule[] = [
      { tool: 'run-command', match: 'git status', decision: 'allow' },
      { tool: 'run-command', match: 'git diff', decision: 'allow' },
    ]
    const verdict = evaluateCommand(commandInput({ key: 'git status && git diff', rules }))
    expect(verdict).toBe('allow')
  })

  it('deny subcommand dominates allowed siblings across any separator', () => {
    const rules: UserRule[] = [{ tool: 'run-command', match: 'rm -rf ../outside', decision: 'deny' }]
    expect(
      evaluateCommand(commandInput({ key: 'git status && rm -rf ../outside | sort; echo done', rules })),
    ).toBe('deny')
  })

  it('composite with only empty segments falls back to the whole string as a single command (R9)', () => {
    // "&&&" splits into empty segments; the whole string is judged by the table.
    const verdict = evaluateCommand(commandInput({ key: '&&&' }))
    expect(verdict).toBe('ask')
  })

  it('non-composite command goes straight through rules + table', () => {
    const rules: UserRule[] = [{ tool: 'run-command', match: 'npm test', decision: 'allow' }]
    expect(evaluateCommand(commandInput({ key: 'npm test', rules }))).toBe('allow')
    expect(evaluateCommand(commandInput({ key: 'npm test' }))).toBe('ask')
  })
})
