import { describe, expect, it } from 'vitest'

import { FakeExecPort, FakeFsPort, FakeHttpPort, FakeLogger, FakeStorePort } from '@infinia/v2-protocol'
import type { SessionEventInput, StorePort } from '@infinia/v2-protocol'

import type { ToolContext } from '../types.js'
import { createReadSessionTool } from './index.js'

/**
 * read-session tests (card R2.12, specs/tools/builtin.md §read-session
 * 〔2026-12-03 补〕): fold another session's log into event summaries — user
 * inputs, assistant text bodies (never reasoning), tool name+target, turn
 * outcomes — with afterSeq paging, a limit and a truncation marker.
 */

const T0 = '2026-12-03T00:00:00.000Z'

function at(second: number): string {
  return new Date(Date.parse(T0) + second * 1000).toISOString()
}

function makeContext(store: StorePort): ToolContext {
  return {
    sessionId: 's_1',
    turnId: 't_1',
    callId: 'c_1',
    workspaceRoot: '/ws',
    grantedPaths: [],
    signal: new AbortController().signal,
    log: new FakeLogger(),
    ports: { fs: new FakeFsPort(), exec: new FakeExecPort(), http: new FakeHttpPort(), store },
  }
}

/** A busy other-session log: user turn, reasoning (skipped), text, tools, end. */
function seedBusySession(store: FakeStorePort): void {
  const frames: SessionEventInput[] = [
    { ts: at(0), sessionId: 's_other', turnId: null, type: 'session.created', payload: { sessionId: 's_other' } },
    { ts: at(1), sessionId: 's_other', turnId: 't_1', type: 'turn.started', payload: { turnId: 't_1', input: { text: '请修复构建' } } },
    { ts: at(2), sessionId: 's_other', turnId: 't_1', type: 'message.started', payload: { messageId: 'm_r', part: 'reasoning' } },
    { ts: at(3), sessionId: 's_other', turnId: 't_1', type: 'message.delta', payload: { messageId: 'm_r', part: 'reasoning', text: 'secret reasoning...' } },
    { ts: at(4), sessionId: 's_other', turnId: 't_1', type: 'message.completed', payload: { messageId: 'm_r', part: 'reasoning' } },
    { ts: at(5), sessionId: 's_other', turnId: 't_1', type: 'message.started', payload: { messageId: 'm_t', part: 'text' } },
    { ts: at(6), sessionId: 's_other', turnId: 't_1', type: 'message.delta', payload: { messageId: 'm_t', part: 'text', text: '已修复 ' } },
    { ts: at(7), sessionId: 's_other', turnId: 't_1', type: 'message.delta', payload: { messageId: 'm_t', part: 'text', text: '两个错误' } },
    { ts: at(8), sessionId: 's_other', turnId: 't_1', type: 'message.completed', payload: { messageId: 'm_t', part: 'text' } },
    { ts: at(9), sessionId: 's_other', turnId: 't_1', type: 'tool.call.created', payload: { callId: 'c_a', tool: 'run-command', effect: 'execute', target: 'yarn test' } },
    { ts: at(10), sessionId: 's_other', turnId: 't_1', type: 'tool.call.completed', payload: { callId: 'c_a', tool: 'run-command', effect: 'execute', target: 'yarn test', durationMs: 5, summary: 'ran yarn test (exit 0)' } },
    { ts: at(11), sessionId: 's_other', turnId: 't_1', type: 'tool.call.created', payload: { callId: 'c_b', tool: 'write-file', effect: 'write', target: 'a.ts' } },
    { ts: at(12), sessionId: 's_other', turnId: 't_1', type: 'tool.call.failed', payload: { callId: 'c_b', tool: 'write-file', effect: 'write', target: 'a.ts', durationMs: 1, error: { code: 'PATH_OUTSIDE', message: 'escape' } } },
    { ts: at(13), sessionId: 's_other', turnId: 't_1', type: 'turn.completed', payload: { turnId: 't_1', usage: { inputTokens: 1, outputTokens: 2 } } },
  ]
  for (const frame of frames) void store.append('s_other', frame)
}

describe('read-session (builtin.md §read-session 〔2026-12-03 补〕)', () => {
  it('folds user, assistant (text only), tool and turn entries in seq order', async () => {
    const store = new FakeStorePort()
    seedBusySession(store)
    const tool = createReadSessionTool({ store })

    const result = await tool.execute(tool.inputSchema.parse({ sessionId: 's_other' }), makeContext(store))

    expect(result.ok).toBe(true)
    const output = (result as { ok: true; output: Record<string, unknown> }).output
    expect(output.truncated).toBe(false)
    expect(output.lastSeq).toBe(14)
    expect(output.entries).toEqual([
      { seq: 2, kind: 'user', text: '请修复构建', ts: at(1) },
      { seq: 6, kind: 'assistant', text: '已修复 两个错误', ts: at(5) },
      { seq: 10, kind: 'tool', text: 'run-command yarn test', ts: at(9) },
      { seq: 12, kind: 'tool', text: 'write-file a.ts (failed)', ts: at(11) },
      { seq: 14, kind: 'turn', text: 'turn completed', ts: at(13) },
    ])
    expect(JSON.stringify(output.entries)).not.toContain('secret reasoning')
    expect(tool.target?.({ sessionId: 's_other', afterSeq: 0, limit: 50 })).toBe('s_other')
    expect(tool.summarize?.(output)).toBe('read session s_other (5 entries)')
  })

  it('keeps the first limit entries and flags truncated with the paging cursor', async () => {
    const store = new FakeStorePort()
    seedBusySession(store)
    const tool = createReadSessionTool({ store })

    const result = await tool.execute(
      tool.inputSchema.parse({ sessionId: 's_other', limit: 2 }),
      makeContext(store),
    )

    const output = (result as { ok: true; output: Record<string, unknown> }).output
    expect(output.truncated).toBe(true)
    expect(output.lastSeq).toBe(6)
    expect(output.entries).toEqual([
      { seq: 2, kind: 'user', text: '请修复构建', ts: at(1) },
      { seq: 6, kind: 'assistant', text: '已修复 两个错误', ts: at(5) },
    ])
  })

  it('continues after afterSeq', async () => {
    const store = new FakeStorePort()
    seedBusySession(store)
    const tool = createReadSessionTool({ store })

    const result = await tool.execute(
      tool.inputSchema.parse({ sessionId: 's_other', afterSeq: 9 }),
      makeContext(store),
    )

    const output = (result as { ok: true; output: Record<string, unknown> }).output
    expect(output.truncated).toBe(false)
    expect(output.lastSeq).toBe(14)
    expect(output.entries).toEqual([
      { seq: 10, kind: 'tool', text: 'run-command yarn test', ts: at(9) },
      { seq: 12, kind: 'tool', text: 'write-file a.ts (failed)', ts: at(11) },
      { seq: 14, kind: 'turn', text: 'turn completed', ts: at(13) },
    ])
  })

  it('returns no entries with lastSeq at the cursor when afterSeq ends the log', async () => {
    const store = new FakeStorePort()
    seedBusySession(store)
    const tool = createReadSessionTool({ store })

    const result = await tool.execute(
      tool.inputSchema.parse({ sessionId: 's_other', afterSeq: 14 }),
      makeContext(store),
    )

    const output = (result as { ok: true; output: Record<string, unknown> }).output
    expect(output.entries).toEqual([])
    expect(output.truncated).toBe(false)
    expect(output.lastSeq).toBe(14)
  })

  // builtin.md 错例: unknown session → SESSION_NOT_FOUND.
  it('reports SESSION_NOT_FOUND for a session the store does not have', async () => {
    const store = new FakeStorePort()
    seedBusySession(store)
    const tool = createReadSessionTool({ store })

    const result = await tool.execute(
      tool.inputSchema.parse({ sessionId: 's_missing' }),
      makeContext(store),
    )

    expect(result).toEqual({
      ok: false,
      error: { code: 'SESSION_NOT_FOUND', message: expect.stringContaining('s_missing') },
    })
  })

  it('reports SESSION_NOT_FOUND for a log that only got truncated away', async () => {
    const store = new FakeStorePort()
    await store.append('s_gone', { ts: at(0), sessionId: 's_gone', turnId: null, type: 'session.created', payload: { sessionId: 's_gone' } })
    await store.truncate('s_gone', 0)
    const tool = createReadSessionTool({ store })

    const result = await tool.execute(
      tool.inputSchema.parse({ sessionId: 's_gone' }),
      makeContext(store),
    )
    expect(result).toEqual({ ok: false, error: { code: 'SESSION_NOT_FOUND', message: expect.any(String) } })
  })

  // builtin.md 字段表: out-of-range limit/afterSeq take the boundary values.
  it('clamps limit and afterSeq to their bounds', async () => {
    const store = new FakeStorePort()
    seedBusySession(store)
    const tool = createReadSessionTool({ store })

    const zeroLimit = await tool.execute(
      tool.inputSchema.parse({ sessionId: 's_other', limit: 0, afterSeq: -5 }),
      makeContext(store),
    )
    const output = (zeroLimit as { ok: true; output: Record<string, unknown> }).output
    expect(output.entries).toEqual([{ seq: 2, kind: 'user', text: '请修复构建', ts: at(1) }])
    expect(output.truncated).toBe(true)

    const bigLimit = await tool.execute(
      tool.inputSchema.parse({ sessionId: 's_other', limit: 5000 }),
      makeContext(store),
    )
    expect((bigLimit as { ok: true; output: Record<string, unknown> }).output.truncated).toBe(false)
  })

  it('caps entry text at 2000 characters with an ellipsis', async () => {
    const store = new FakeStorePort()
    const long = 'x'.repeat(2500)
    await store.append('s_long', { ts: at(0), sessionId: 's_long', turnId: null, type: 'session.created', payload: { sessionId: 's_long' } })
    await store.append('s_long', { ts: at(1), sessionId: 's_long', turnId: 't_1', type: 'turn.started', payload: { turnId: 't_1', input: { text: long } } })
    const tool = createReadSessionTool({ store })

    const result = await tool.execute(
      tool.inputSchema.parse({ sessionId: 's_long' }),
      makeContext(store),
    )

    const entries = (result as { ok: true; output: { entries: { text: string }[] } }).output.entries
    expect(entries[0]?.text).toBe(`${'x'.repeat(2000)}…`)
  })

  it('summarizes turn failures with their error code', async () => {
    const store = new FakeStorePort()
    await store.append('s_fail', { ts: at(0), sessionId: 's_fail', turnId: null, type: 'session.created', payload: { sessionId: 's_fail' } })
    await store.append('s_fail', { ts: at(1), sessionId: 's_fail', turnId: 't_1', type: 'turn.started', payload: { turnId: 't_1' } })
    await store.append('s_fail', { ts: at(2), sessionId: 's_fail', turnId: 't_1', type: 'turn.failed', payload: { turnId: 't_1', error: { code: 'PROVIDER_TIMEOUT', message: 'upstream' } } })
    const tool = createReadSessionTool({ store })

    const result = await tool.execute(
      tool.inputSchema.parse({ sessionId: 's_fail' }),
      makeContext(store),
    )

    const entries = (result as { ok: true; output: { entries: { kind: string; text: string }[] } }).output.entries
    expect(entries.some((entry) => entry.text === 'turn failed (PROVIDER_TIMEOUT)')).toBe(true)
  })
})
