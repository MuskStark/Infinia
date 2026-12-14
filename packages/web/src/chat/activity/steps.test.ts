// The verb table over tool names (§9.4 browser walkthrough fix 5): every
// built-in tool name maps to a sensible row verb instead of falling through
// to the effect heuristic — `ask-user` used to read as 读取 user, `todo`
// fell back to the write verb. Unknown names still fall back to the effect.
// Second walkthrough (§9.4 fix 3): the row target reads well too — ask-user
// never shows the backend's bare `user`, and the built-ins derive a target
// from their input when the event carried none.
import { describe, expect, it } from 'vitest'
import type { Effect } from '@infinia/v2-client'

import { callTarget, verbOf } from './steps.js'
import type { ActivityCall } from './types.js'

function callOf(tool: string, effect: Effect): ActivityCall {
  return {
    step: { callId: 'c_1', tool, effect, target: 'x', status: 'completed' },
  }
}

function callWith(
  tool: string,
  effect: Effect,
  fields: { readonly target?: string; readonly input?: unknown } = {},
): ActivityCall {
  return {
    step: {
      callId: 'c_1',
      tool,
      effect,
      target: fields.target ?? '',
      status: 'completed',
      ...(fields.input !== undefined ? { input: fields.input } : {}),
    },
  }
}

describe('verbOf — built-in tool names', () => {
  it.each([
    ['read-file', 'app.chat.activity.verb.read'],
    ['write-file', 'app.chat.activity.verb.write'],
    ['edit-file', 'app.chat.activity.verb.edit'],
    ['list-dir', 'app.chat.activity.verb.read'],
    ['search', 'app.chat.activity.verb.search'],
    ['run-command', 'app.chat.activity.verb.run'],
    ['todo', 'app.chat.activity.verb.plan'],
    ['fetch', 'app.chat.activity.verb.web'],
    ['search-web', 'app.chat.activity.verb.web'],
    ['ask-user', 'app.chat.activity.verb.askUser'],
  ] as const)('maps %s to its row verb', (tool, verb) => {
    expect(verbOf(callOf(tool, 'read'))).toBe(verb)
  })

  it('maps tool names case-insensitively', () => {
    expect(verbOf(callOf('Ask-User', 'read'))).toBe('app.chat.activity.verb.askUser')
  })

  it('unknown tools still fall back to the effect verb', () => {
    expect(verbOf(callOf('mcp__server__tool', 'network'))).toBe('app.chat.activity.verb.network')
  })
})

describe('callTarget — readable row targets', () => {
  it('ask-user shows the first 30 characters of the question, not the bare user', () => {
    const question = '该用哪种布局继续这份报告，还是先跑完测试再说？'
    const call = callWith('ask-user', 'read', { target: 'user', input: { question } })
    expect(callTarget(call)).toBe(question.slice(0, 30))
    expect(callTarget(call)).not.toBe('user')
  })

  it('ask-user with no readable question shows an empty target', () => {
    expect(callTarget(callWith('ask-user', 'read', { target: 'user' }))).toBe('')
    expect(callTarget(callWith('ask-user', 'read', { target: 'user', input: { choices: [] } }))).toBe('')
  })

  it('ask-user truncates by code points, not utf-16 units', () => {
    const call = callWith('ask-user', 'read', { target: 'user', input: { question: '🚀'.repeat(40) } })
    expect(callTarget(call)).toBe('🚀'.repeat(30))
  })

  it('todo keeps the constant target the event carries', () => {
    expect(callTarget(callWith('todo', 'write', { target: 'todo' }))).toBe('todo')
  })

  it('fetch derives its target from the input url', () => {
    expect(callTarget(callWith('fetch', 'network', { input: { url: 'https://example.com/a' } }))).toBe(
      'https://example.com/a',
    )
  })

  it('search-web derives its target from the input query', () => {
    expect(callTarget(callWith('search-web', 'network', { input: { query: 'tailwind border' } }))).toBe(
      'tailwind border',
    )
  })

  it('list-dir derives its target from the input dir', () => {
    expect(callTarget(callWith('list-dir', 'read', { input: { dir: 'src/chat' } }))).toBe('src/chat')
  })

  it('search derives its target from the input query', () => {
    expect(callTarget(callWith('search', 'read', { input: { query: 'awaiting' } }))).toBe('awaiting')
  })
})
