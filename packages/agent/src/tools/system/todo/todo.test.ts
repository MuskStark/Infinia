import { describe, expect, it } from 'vitest'

import { FakeClock, FakeExecPort, FakeFsPort, FakeHttpPort, FakeLogger, FakeStorePort } from '@infinia/v2-protocol'

import type { ToolContext } from '../../types.js'
import { TODO_STORE_KEY_PREFIX, createTodoTool, todoUpdatedAtOf } from './index.js'

/** Spec-epoch fake clock so the stored `updatedAt` is deterministic. */
const clock = new FakeClock(Date.parse('2026-12-04T08:00:00.000Z'))

/** Harness: a tool wired to one shared in-memory store plus inert sibling ports. */
function makeHarness(sessionId = 's_test'): {
  ctx: ToolContext
  store: FakeStorePort
  withSession(sessionId: string): ToolContext
} {
  const store = new FakeStorePort()
  const base: Omit<ToolContext, 'sessionId'> = {
    turnId: 't_test',
    callId: 'c_test',
    workspaceRoot: '/workspace',
    grantedPaths: [],
    signal: new AbortController().signal,
    log: new FakeLogger(),
    ports: {
      fs: new FakeFsPort(),
      exec: new FakeExecPort(),
      http: new FakeHttpPort(),
      store,
    },
  }
  return {
    ctx: { ...base, sessionId },
    store,
    withSession: (id: string) => ({ ...base, sessionId: id }),
  }
}

describe('todo (builtin.md examples)', () => {
  it('positive: write replaces the list and reports one-based positions', async () => {
    const { ctx } = makeHarness()
    const result = await createTodoTool().execute(
      {
        operation: 'write',
        items: [
          { content: '写规格', status: 'completed' },
          { content: '跑门禁', status: 'pending' },
        ],
      },
      ctx,
    )
    if (!result.ok) throw new Error(`expected ok, got ${JSON.stringify(result)}`)
    expect(result.output).toEqual({
      items: [
        { position: 1, content: '写规格', status: 'completed' },
        { position: 2, content: '跑门禁', status: 'pending' },
      ],
    })
  })

  it('negative 1: write without items is invalid', () => {
    expect(createTodoTool().inputSchema.safeParse({ operation: 'write' }).success).toBe(false)
  })

  it('negative 2: clear carrying an items array is invalid', () => {
    expect(createTodoTool().inputSchema.safeParse({ operation: 'clear', items: [] }).success).toBe(
      false,
    )
  })
})

describe('todo (write / read / clear)', () => {
  it('read returns the previously written list', async () => {
    const { ctx } = makeHarness()
    const tool = createTodoTool()
    await tool.execute(
      { operation: 'write', items: [{ content: 'a', status: 'in-progress' }] },
      ctx,
    )
    const read = await tool.execute({ operation: 'read' }, ctx)
    if (!read.ok) throw new Error('expected ok')
    expect(read.output).toEqual({
      items: [{ position: 1, content: 'a', status: 'in-progress' }],
    })
  })

  it('clear empties the list and the next read stays empty', async () => {
    const { ctx } = makeHarness()
    const tool = createTodoTool()
    await tool.execute(
      {
        operation: 'write',
        items: [
          { content: 'a', status: 'pending' },
          { content: 'b', status: 'completed' },
        ],
      },
      ctx,
    )
    const cleared = await tool.execute({ operation: 'clear' }, ctx)
    if (!cleared.ok) throw new Error('expected ok')
    expect(cleared.output).toEqual({ items: [] })
    const reread = await tool.execute({ operation: 'read' }, ctx)
    if (!reread.ok) throw new Error('expected ok')
    expect(reread.output).toEqual({ items: [] })
  })

  it('state is stored under a per-session key', async () => {
    const harness = makeHarness('s_one')
    const tool = createTodoTool()
    await tool.execute(
      { operation: 'write', items: [{ content: 'only mine', status: 'pending' }] },
      harness.ctx,
    )
    await harness.store.get(`${TODO_STORE_KEY_PREFIX}s_one`)
      .then((value) => expect(value).not.toBeNull())
    const other = await tool.execute({ operation: 'read' }, harness.withSession('s_two'))
    if (!other.ok) throw new Error('expected ok')
    expect(other.output).toEqual({ items: [] })
  })

  it('reading before any write yields an empty list', async () => {
    const { ctx } = makeHarness()
    const result = await createTodoTool().execute({ operation: 'read' }, ctx)
    if (!result.ok) throw new Error('expected ok')
    expect(result.output).toEqual({ items: [] })
  })

  it('keeps the list bounds at 1–50 items and content at 1–500 chars', () => {
    const schema = createTodoTool().inputSchema
    expect(schema.safeParse({ operation: 'write', items: [] }).success).toBe(false)
    expect(
      schema.safeParse({
        operation: 'write',
        items: Array.from({ length: 51 }, (_, i) => ({ content: `t${String(i)}`, status: 'pending' })),
      }).success,
    ).toBe(false)
    expect(schema.safeParse({ operation: 'write', items: [{ content: '', status: 'pending' }] }).success).toBe(false)
    expect(schema.safeParse({ operation: 'write', items: [{ content: 'x'.repeat(501), status: 'pending' }] }).success).toBe(false)
    expect(schema.safeParse({ operation: 'write', items: [{ content: 'x', status: 'done' }] }).success).toBe(false)
  })

  it('target is the fixed "todo" and the summary counts done items', async () => {
    const { ctx } = makeHarness()
    const tool = createTodoTool()
    expect(tool.target?.({ operation: 'read' })).toBe('todo')
    const result = await tool.execute(
      {
        operation: 'write',
        items: [
          { content: 'a', status: 'completed' },
          { content: 'b', status: 'pending' },
        ],
      },
      ctx,
    )
    if (!result.ok) throw new Error('expected ok')
    expect(tool.summarize?.(result.output)).toBe('todo: 2 items (1 done)')
    expect(tool.capability).toEqual({ effect: 'write', scope: 'workspace' })
  })

  // C26〔2026-12-04 补〕: the write path stores an `{ items, updatedAt }`
  // envelope — the timestamp the session wiring's `todoLastChangedAt`
  // resolver reads (R39 生产接线 (b)).
  it('write stores the items envelope with the clock-stamped updatedAt', async () => {
    const { ctx, store } = makeHarness()
    const tool = createTodoTool(clock)
    await tool.execute({ operation: 'write', items: [{ content: 'a', status: 'pending' }] }, ctx)
    const stored = await store.get(`${TODO_STORE_KEY_PREFIX}s_test`)
    expect(stored).toEqual({
      items: [{ content: 'a', status: 'pending' }],
      updatedAt: '2026-12-04T08:00:00.000Z',
    })
    // The read path unwraps the envelope back to plain items.
    const read = await tool.execute({ operation: 'read' }, ctx)
    if (!read.ok) throw new Error('expected ok')
    expect(read.output).toEqual({ items: [{ position: 1, content: 'a', status: 'pending' }] })
  })

  it('todoUpdatedAtOf reads the write timestamp; legacy and corrupt values fall back', () => {
    // Never written / cleared → null (the reminder never fires).
    expect(todoUpdatedAtOf(null)).toBeNull()
    // Legacy bare-array value (pre-C26) → epoch 0 (every step counts).
    expect(todoUpdatedAtOf([{ content: 'a', status: 'pending' }])).toBe(0)
    // Envelope with a usable timestamp → its epoch ms.
    expect(todoUpdatedAtOf({ items: [], updatedAt: '2026-12-04T08:00:00.000Z' })).toBe(
      Date.parse('2026-12-04T08:00:00.000Z'),
    )
    expect(todoUpdatedAtOf({ items: [], updatedAt: 1733308800000 })).toBe(1733308800000)
    // Envelope with a missing or unparseable timestamp → epoch 0.
    expect(todoUpdatedAtOf({ items: [] })).toBe(0)
    expect(todoUpdatedAtOf({ items: [], updatedAt: 'not-a-date' })).toBe(0)
  })
})
