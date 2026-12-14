import { describe, expect, it } from 'vitest'

import { commandEffect } from './command-policy.js'

/**
 * builtin.md 判定表 条件只读〔2026-12-13 补 · 代码审查〕: a readonly verdict
 * runs without approval in every sandbox, so a word that can be told to
 * execute a program must not be readonly when it carries that option.
 */
describe('conditional readonly words that can execute a program', () => {
  it('rg --pre and --hostname-bin run a command: write (approval), never read', () => {
    for (const command of [
      'rg --pre ./x.sh pattern',
      'rg --pre=./x.sh pattern',
      'rg pattern --pre ./x.sh',
      'rg --hostname-bin=./x.sh pattern',
      'rg pattern --hostname-bin ./x.sh',
      'ls && rg --pre ./x.sh pattern',
    ]) {
      expect(commandEffect(command).effect, command).toBe('execute')
    }
  })

  it('plain rg stays read', () => {
    for (const command of ['rg pattern', 'rg -n --no-heading pattern src', 'rg -i "a b" f']) {
      expect(commandEffect(command).effect, command).toBe('read')
    }
  })

  it('awk -f / --file read their program from a file: write (the system( scan cannot see it)', () => {
    for (const command of ['awk -f prog.awk f', 'awk --file prog.awk f', 'awk --file=prog.awk f', 'awk -nf prog.awk f', 'awk -fprog.awk f']) {
      expect(commandEffect(command).effect, command).toBe('execute')
    }
    expect(commandEffect("awk '{print $1}' f").effect).toBe('read')
  })
})
