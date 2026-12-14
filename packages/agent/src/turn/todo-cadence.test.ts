import { describe, expect, it } from 'vitest'

import type { ChatEvent } from '@infinia/v2-protocol'

import { createTestMachine, TURN_TEST_EPOCH } from './testing.js'
import type { ScriptedStream } from './testing.js'

/**
 * R39 (ZCode `loop/meta-user-context.md` "Todo reminder cadence"): once ten
 * model steps have completed after the todo list's last write, the NEXT tool
 * result carries a model-visible `<system-reminder>` (once per turn at most);
 * a todo written after step k only counts steps k+1 onwards, so the reminder
 * does not fire. The cadence rides the optional `todoLastChangedAt` dep.
 */

const T0 = TURN_TEST_EPOCH

const REMINDER =
  '<system-reminder>Todo list is stale (10 steps since last update). Update it with the todo tool if the plan changed.</system-reminder>'

/** One round asking for the `read` tool; the round's completion lands at T0 + i*100. */
function callScript(callId: string, startAt: number): ScriptedStream {
  const steps: ChatEvent[] = [
    { type: 'tool_call.begin', callId, name: 'read' },
    { type: 'tool_call.delta', callId, argumentsDelta: '{"path":"a.ts"}' },
    { type: 'tool_call.end', callId },
    { type: 'finish', reason: 'tool_calls' },
  ]
  return { startAt, steps: steps.map((event) => ({ at: startAt, event })) }
}

function finalScript(startAt: number): ScriptedStream {
  return { startAt, steps: [{ at: startAt, event: { type: 'finish', reason: 'stop' } }] }
}

/** Twelve tool rounds + one final text round; round i completes at T0+i*100. */
function twelveToolRounds(): ScriptedStream[] {
  const scripts: ScriptedStream[] = []
  for (let index = 1; index <= 12; index += 1) {
    scripts.push(callScript(`c_${String(index)}`, T0 + index * 100))
  }
  scripts.push(finalScript(T0 + 1300))
  return scripts
}

describe('stale-todo reminder cadence (S-01 R39)', () => {
  it('E52: fires once on the next tool result after ten completed steps', async () => {
    const rig = createTestMachine({ scripts: twelveToolRounds(), todoLastChangedAt: async () => 0 })
    const outcome = await rig.machine.start({ text: '长任务' })
    expect(outcome.status).toBe('completed')

    // The final request carries all twelve results; only round 11's result
    // (built right after the 10th completed step) holds the reminder.
    const request = rig.chat.requests[12]
    expect(request).toBeDefined()
    const toolMessages = request?.messages.filter((message) => message.role === 'tool') ?? []
    expect(toolMessages).toHaveLength(12)
    for (let index = 0; index < 12; index += 1) {
      const content = JSON.stringify(toolMessages[index]?.content)
      if (index === 10) expect(content).toContain(REMINDER)
      else expect(content).not.toContain('Todo list is stale')
    }
    // Exactly one tool RESULT (one callId) ever carries it — the turn's
    // once-per-turn latch; later requests replay that same history message.
    const carryingCallIds = new Set(
      rig.chat.requests.flatMap((request) =>
        request.messages.flatMap((message) =>
          message.role === 'tool'
            ? message.content
                .filter((part) => part.type === 'tool_result' && JSON.stringify(part).includes(REMINDER))
                .map((part) => part.callId)
            : [],
        ),
      ),
    )
    expect([...carryingCallIds]).toEqual(['c_11'])
    expect(JSON.stringify(rig.frames)).not.toContain('system-reminder')
  })

  it('E53: a todo written at step 8 leaves only 2 stale steps at the checkpoint — no reminder', async () => {
    // Round 8 completes at T0+800; a write at that moment only counts rounds
    // 9+ — far below the 10-step threshold by the final round.
    const rig = createTestMachine({ scripts: twelveToolRounds(), todoLastChangedAt: async () => T0 + 800 })
    const outcome = await rig.machine.start({ text: '长任务' })
    expect(outcome.status).toBe('completed')
    expect(JSON.stringify(rig.chat.requests)).not.toContain('Todo list is stale')
  })

  it('E53b: without the dep nothing is ever injected', async () => {
    const rig = createTestMachine({ scripts: twelveToolRounds() })
    const outcome = await rig.machine.start({ text: '长任务' })
    expect(outcome.status).toBe('completed')
    expect(JSON.stringify(rig.chat.requests)).not.toContain('Todo list is stale')
  })
})
