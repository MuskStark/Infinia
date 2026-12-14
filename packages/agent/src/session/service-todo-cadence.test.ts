import { describe, expect, it } from 'vitest'

import { FakeClock, FakeExecPort, FakeFsPort, FakeHttpPort, FakeLogger } from '@infinia/v2-protocol'
import type { ChatEvent, Clock, StorePort } from '@infinia/v2-protocol'

import { createTodoTool, TODO_STORE_KEY_PREFIX } from '../tools/system/index.js'
import { TODO_STALE_REMINDER } from '../turn/todo-cadence.js'
import { ScriptedChatPort, TURN_TEST_EPOCH } from '../turn/testing.js'
import type { ScriptedStream } from '../turn/testing.js'
import { ToolRegistry } from '../tools/registry.js'
import type { ToolContext } from '../tools/types.js'
import { MemoryLineStore } from './memory-store.js'
import { SessionLogService } from './service.js'
import { SessionService } from './service-orchestrator.js'

/**
 * C26 integration (specs/turn/SPEC.md「R38/R39 生产接线」(b)): the session
 * orchestrator must wire the machine's `todoLastChangedAt` option to a
 * resolver over the SHARED store (`todo:<sessionId>`), and the real `todo`
 * tool must stamp `updatedAt` into the stored value, so the R39 cadence runs
 * in production through the real pipeline. Without the wiring the machine has
 * no dep and the reminder never fires.
 */

const T0 = TURN_TEST_EPOCH
const REMINDER_MARKER = 'Todo list is stale'

/** One round asking for the todo tool; the round completes at T0 + i*100. */
function todoScript(callId: string, startAt: number, argumentsText: string): ScriptedStream {
  const steps: ChatEvent[] = [
    { type: 'tool_call.begin', callId, name: 'todo' },
    { type: 'tool_call.delta', callId, argumentsDelta: argumentsText },
    { type: 'tool_call.end', callId },
    { type: 'finish', reason: 'tool_calls' },
  ]
  return { startAt, steps: steps.map((event) => ({ at: startAt, event })) }
}

function finalScript(startAt: number): ScriptedStream {
  return { startAt, steps: [{ at: startAt, event: { type: 'finish', reason: 'stop' } }] }
}

const READ_ARGS = '{"operation":"read"}'
const WRITE_ARGS = '{"operation":"write","items":[{"content":"新的计划","status":"pending"}]}'

async function createWiredService(): Promise<{
  service: SessionService
  chat: ScriptedChatPort
  store: StorePort
  clock: Clock
  sessionId: string
}> {
  const clock = new FakeClock(T0)
  // One store for everything (log + todo KV), exactly like production.
  const store = new MemoryLineStore()
  const logs = new SessionLogService({ store, clock })
  const chat = new ScriptedChatPort(clock)
  const registry = new ToolRegistry()
  registry.register(createTodoTool(clock))
  const service = new SessionService({
    logs,
    store,
    chat,
    clock,
    publish: () => {},
    registry,
    ports: {
      fs: new FakeFsPort(),
      exec: new FakeExecPort(),
      http: new FakeHttpPort(),
      store,
    },
  })
  const state = await service.createSession()
  await service.update(state.id, { model: 'test-model', sandbox: 'workspace-write' })
  return { service, chat, store, clock, sessionId: state.id }
}

/** Seeds the session's todo list through the REAL tool (writes `updatedAt`). */
async function seedTodo(store: StorePort, sessionId: string, clock: Clock): Promise<void> {
  const ctx: ToolContext = {
    sessionId,
    turnId: '',
    callId: 'seed',
    workspaceRoot: '',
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
  const result = await createTodoTool(clock).execute(
    { operation: 'write', items: [{ content: '计划', status: 'pending' }] },
    ctx,
  )
  if (!result.ok) throw new Error(`seed write failed: ${JSON.stringify(result)}`)
}

/** CallIds of the tool results whose text carries the stale-todo reminder. */
function reminderCallIds(chat: ScriptedChatPort): string[] {
  const found = new Set<string>()
  for (const request of chat.requests) {
    for (const message of request.messages) {
      if (message.role !== 'tool') continue
      for (const part of message.content) {
        if (part.type !== 'tool_result') continue
        const text = part.content.map((piece) => (piece.type === 'text' ? piece.text : '')).join('\n')
        if (text.includes(REMINDER_MARKER)) found.add(part.callId)
      }
    }
  }
  return [...found]
}

describe('production todo cadence through the session service (C26, R39 接线)', () => {
  it('a todo list untouched across ten steps reminds exactly once (round 11)', async () => {
    const { service, chat, store, clock, sessionId } = await createWiredService()
    await seedTodo(store, sessionId, clock)

    for (let index = 1; index <= 12; index += 1) {
      chat.enqueue(todoScript(`c_${String(index)}`, T0 + index * 100, READ_ARGS))
    }
    chat.enqueue(finalScript(T0 + 1300))
    const outcome = await service.startTurn(sessionId, { text: '长任务' }).then((started) => started.done)
    expect(outcome.status).toBe('completed')

    // Fired once, on round 11's result (ten completed steps after the write).
    expect(reminderCallIds(chat)).toEqual(['c_11'])
    // The reminder really is the R39 text, riding the tool result only.
    expect(JSON.stringify(chat.requests)).toContain(TODO_STALE_REMINDER)
  })

  it('a todo update resets the cadence: the reminder waits ten NEW steps (round 17)', async () => {
    const { service, chat, store, clock, sessionId } = await createWiredService()
    await seedTodo(store, sessionId, clock)

    // Rounds 1..5 read; round 6 UPDATES the list (write at T0+600); rounds
    // 7..18 read. Only steps 7+ count after the update → the reminder fires
    // at round 17 (ten post-update steps), six rounds later than the stale
    // pre-update timestamp would give (round 11).
    for (let index = 1; index <= 5; index += 1) {
      chat.enqueue(todoScript(`c_${String(index)}`, T0 + index * 100, READ_ARGS))
    }
    chat.enqueue(todoScript('c_6', T0 + 600, WRITE_ARGS))
    for (let index = 7; index <= 18; index += 1) {
      chat.enqueue(todoScript(`c_${String(index)}`, T0 + index * 100, READ_ARGS))
    }
    chat.enqueue(finalScript(T0 + 1900))
    const outcome = await service.startTurn(sessionId, { text: '更新后重新计数' }).then((started) => started.done)
    expect(outcome.status).toBe('completed')

    // Exactly one reminder, ten post-update steps after the round-6 write.
    expect(reminderCallIds(chat)).toEqual(['c_17'])
    // The write landed the envelope (items + timestamp) in the shared store.
    const stored = await store.get(`${TODO_STORE_KEY_PREFIX}${sessionId}`)
    expect(stored).not.toBeNull()
  })
})
