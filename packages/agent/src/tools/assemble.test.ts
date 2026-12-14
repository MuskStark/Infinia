import { describe, expect, it } from 'vitest'

import type { ChatEvent } from '@infinia/v2-protocol'

import { assembleToolCalls } from './assemble.js'


describe('assembleToolCalls', () => {
  it('joins tool_call.begin/delta/end into complete arguments (acceptance: incremental assembly)', () => {
    const events: ChatEvent[] = [
      { type: 'tool_call.begin', callId: 'c1', name: 'read-file' },
      { type: 'tool_call.delta', callId: 'c1', argumentsDelta: '{"path":' },
      { type: 'tool_call.delta', callId: 'c1', argumentsDelta: '"src/a.ts"}' },
      { type: 'tool_call.end', callId: 'c1' },
    ]
    const calls = assembleToolCalls(events)
    expect(calls).toHaveLength(1)
    const call = calls[0]
    expect(call?.callId).toBe('c1')
    expect(call?.name).toBe('read-file')
    expect(call?.argumentsText).toBe('{"path":"src/a.ts"}')
    expect(call?.parse).toEqual({ ok: true, input: { path: 'src/a.ts' } })
  })

  it('keeps interleaved calls separate and preserves first-appearance order', () => {
    const events: ChatEvent[] = [
      { type: 'tool_call.begin', callId: 'c1', name: 'read-file' },
      { type: 'tool_call.begin', callId: 'c2', name: 'run-command' },
      { type: 'tool_call.delta', callId: 'c2', argumentsDelta: '{"command":"ls"}' },
      { type: 'tool_call.delta', callId: 'c1', argumentsDelta: '{"path":"a"}' },
      { type: 'tool_call.end', callId: 'c2' },
      { type: 'tool_call.end', callId: 'c1' },
    ]
    const calls = assembleToolCalls(events)
    expect(calls.map((call) => call.callId)).toEqual(['c1', 'c2'])
    expect(calls[0]?.parse).toEqual({ ok: true, input: { path: 'a' } })
    expect(calls[1]?.parse).toEqual({ ok: true, input: { command: 'ls' } })
  })

  it('marks unparsable arguments as a parse failure with the raw text kept', () => {
    const events: ChatEvent[] = [
      { type: 'tool_call.begin', callId: 'c1', name: 'read-file' },
      { type: 'tool_call.delta', callId: 'c1', argumentsDelta: '{"path": 42' },
      { type: 'tool_call.end', callId: 'c1' },
    ]
    const call = assembleToolCalls(events)[0]
    expect(call?.argumentsText).toBe('{"path": 42')
    expect(call?.parse.ok).toBe(false)
  })

  it('marks arguments that are not a JSON object as a parse failure', () => {
    const events: ChatEvent[] = [
      { type: 'tool_call.begin', callId: 'c1', name: 'read-file' },
      { type: 'tool_call.delta', callId: 'c1', argumentsDelta: '[1,2]' },
      { type: 'tool_call.end', callId: 'c1' },
    ]
    const call = assembleToolCalls(events)[0]
    expect(call?.parse.ok).toBe(false)
  })

  it('marks a call whose stream ended before tool_call.end as a parse failure', () => {
    const events: ChatEvent[] = [
      { type: 'tool_call.begin', callId: 'c1', name: 'read-file' },
      { type: 'tool_call.delta', callId: 'c1', argumentsDelta: '{"path":"a"}' },
    ]
    const call = assembleToolCalls(events)[0]
    expect(call?.parse.ok).toBe(false)
  })

  it('ignores non-tool events and deltas for unknown call ids', () => {
    const events: ChatEvent[] = [
      { type: 'text.delta', delta: 'hello' },
      { type: 'tool_call.delta', callId: 'ghost', argumentsDelta: '{"x":1}' },
      { type: 'tool_call.begin', callId: 'c1', name: 'read-file' },
      { type: 'tool_call.delta', callId: 'c1', argumentsDelta: '{}' },
      { type: 'tool_call.end', callId: 'c1' },
      { type: 'finish', reason: 'tool_calls' },
    ]
    const calls = assembleToolCalls(events)
    expect(calls).toHaveLength(1)
    expect(calls[0]?.parse).toEqual({ ok: true, input: {} })
  })
})
