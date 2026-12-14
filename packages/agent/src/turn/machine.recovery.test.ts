import { describe, expect, it } from 'vitest'

import type { ChatMessage } from '@infinia/v2-protocol'

import { SUMMARY_PREFIX } from '../context/index.js'
import { buildRecoveryContextBlock } from '../context/recovery.js'
import type { RecoveryContextState } from '../context/recovery.js'
import { createTestMachine } from './testing.js'
import type { ScriptedStream } from './testing.js'
import { TURN_TEST_EPOCH } from './testing.js'

/**
 * The compaction recovery-context callback (S-01 R34, S-05 R21/R22, E37 /
 * card tests B1–B3): before each successful compaction the machine consults
 * the optional `recoveryContext` dep with the derived recent file targets and
 * the runtime turn count; the returned block rides the summary message. A
 * throwing provider degrades to no block (warn), and without the dep the
 * summary message is byte-identical to the pre-card behaviour.
 */

const T0 = TURN_TEST_EPOCH

const SUMMARY = [
  '## Goal',
  '- g',
  '## Decisions',
  '- d',
  '## Facts',
  '- f',
  '## Open items',
  '- o',
].join('\n')

function summaryScript(): ScriptedStream {
  return {
    steps: [
      { event: { type: 'text.delta', delta: SUMMARY } },
      { event: { type: 'finish', reason: 'stop' } },
    ],
  }
}

function plainScript(startAt: number): ScriptedStream {
  return { startAt, steps: [{ at: startAt, event: { type: 'finish', reason: 'stop' } }] }
}

function assistantToolCall(callId: string, name: string, path: string): ChatMessage {
  return { role: 'assistant', content: [{ type: 'tool_call', callId, name, arguments: { path } }] }
}

function toolResult(callId: string, name: string): ChatMessage {
  return {
    role: 'tool',
    content: [{ type: 'tool_result', callId, content: [{ type: 'text', text: `ok:${name}` }], isError: false }],
  }
}

/**
 * E37 fixture: the two file-tool pairs sit in the folded region, the six
 * 40-CJK text messages push the estimate over the threshold (budget 500,
 * threshold 400) with 8 foldable of 12.
 */
function seededHistoryWithFileActivity(): ChatMessage[] {
  return [
    assistantToolCall('c_1', 'read-file', 'src/a.ts'),
    toolResult('c_1', 'read-file'),
    assistantToolCall('c_2', 'edit-file', 'src/b.ts'),
    toolResult('c_2', 'edit-file'),
    ...Array.from({ length: 6 }, (_, index): ChatMessage => ({
      role: 'assistant',
      content: [{ type: 'text', text: `历史消息${String(index)}${'汉'.repeat(40)}` }],
    })),
  ]
}

/** Host-shaped provider: renders the real block from the derived state. */
function blockProvider(seen: RecoveryContextState[]): (state: RecoveryContextState) => Promise<string | null> {
  return async (state) => {
    seen.push(state)
    return buildRecoveryContextBlock({
      recentFilePaths: state.recentFilePaths,
      todoText: '- [in-progress] ship the fix',
      skillsListing: '- commit-helper: writes commits',
    })
  }
}

const RECOVERY_BLOCK = [
  '<recovery-context>',
  'Recent files (re-read before editing): src/a.ts, src/b.ts',
  'Todo state:',
  '- [in-progress] ship the fix',
  'Available skills:',
  '- commit-helper: writes commits',
  '</recovery-context>',
].join('\n')

function firstMessageTextOf(requestMessages: readonly ChatMessage[] | undefined): string {
  const part = requestMessages?.[0]?.content[0]
  if (part === undefined || part.type !== 'text') throw new Error('expected a leading text part')
  return part.text
}

describe('compaction recovery context (S-01 R34 / S-05 R21, E37)', () => {
  it('B1/E37: the summary message ends with the recovery block listing the touched files', async () => {
    const seen: RecoveryContextState[] = []
    const rig = createTestMachine({
      recoveryContext: blockProvider(seen),
      scripts: [summaryScript(), plainScript(T0 + 100)],
      resolveModel: () => ({ modelId: 'm1', contextWindow: 1000, maxOutput: 500 }),
      initialHistory: seededHistoryWithFileActivity(),
    })
    const outcome = await rig.machine.start({ text: '检查压缩' })
    expect(outcome.status).toBe('completed')
    expect(rig.frames.filter((frame) => frame.type === 'context.compacted')).toHaveLength(1)
    expect(firstMessageTextOf(rig.chat.requests[1]?.messages)).toBe(
      `${SUMMARY_PREFIX}\n\n${SUMMARY}\n\n${RECOVERY_BLOCK}`,
    )
    // The state handed to the provider: derived paths and the runtime turn count.
    expect(seen).toHaveLength(1)
    expect(seen[0]?.recentFilePaths).toEqual(['src/a.ts', 'src/b.ts'])
    expect(seen[0]?.turnCount).toBe(1)
    expect(seen[0]?.sessionId).toBe('s_1')
  })

  it('B3/E37: without the dep the summary message is byte-identical to today', async () => {
    const rig = createTestMachine({
      scripts: [summaryScript(), plainScript(T0 + 100)],
      resolveModel: () => ({ modelId: 'm1', contextWindow: 1000, maxOutput: 500 }),
      initialHistory: seededHistoryWithFileActivity(),
    })
    const outcome = await rig.machine.start({ text: '检查压缩' })
    expect(outcome.status).toBe('completed')
    expect(rig.frames.filter((frame) => frame.type === 'context.compacted')).toHaveLength(1)
    expect(firstMessageTextOf(rig.chat.requests[1]?.messages)).toBe(`${SUMMARY_PREFIX}\n\n${SUMMARY}`)
  })

  it('B2/E18: no file activity renders the (none) line in the block', async () => {
    const seen: RecoveryContextState[] = []
    const rig = createTestMachine({
      recoveryContext: async (state) => {
        seen.push(state)
        return buildRecoveryContextBlock({ recentFilePaths: state.recentFilePaths, todoText: '', skillsListing: '' })
      },
      scripts: [summaryScript(), plainScript(T0 + 100)],
      resolveModel: () => ({ modelId: 'm1', contextWindow: 1000, maxOutput: 500 }),
      initialHistory: seededHistoryWithFileActivity().slice(4),
    })
    const outcome = await rig.machine.start({ text: '检查压缩' })
    expect(outcome.status).toBe('completed')
    expect(seen[0]?.recentFilePaths).toEqual([])
    expect(firstMessageTextOf(rig.chat.requests[1]?.messages)).toContain(
      'Recent files (re-read before editing): (none)',
    )
  })

  it('a throwing provider degrades to no block and the compaction still succeeds', async () => {
    const rig = createTestMachine({
      recoveryContext: async () => {
        throw new Error('todo store exploded')
      },
      scripts: [summaryScript(), plainScript(T0 + 100)],
      resolveModel: () => ({ modelId: 'm1', contextWindow: 1000, maxOutput: 500 }),
      initialHistory: seededHistoryWithFileActivity(),
    })
    const outcome = await rig.machine.start({ text: '检查压缩' })
    expect(outcome.status).toBe('completed')
    expect(rig.frames.filter((frame) => frame.type === 'context.compacted')).toHaveLength(1)
    expect(firstMessageTextOf(rig.chat.requests[1]?.messages)).toBe(`${SUMMARY_PREFIX}\n\n${SUMMARY}`)
  })

  it('a provider returning null injects nothing', async () => {
    const rig = createTestMachine({
      recoveryContext: async () => null,
      scripts: [summaryScript(), plainScript(T0 + 100)],
      resolveModel: () => ({ modelId: 'm1', contextWindow: 1000, maxOutput: 500 }),
      initialHistory: seededHistoryWithFileActivity(),
    })
    const outcome = await rig.machine.start({ text: '检查压缩' })
    expect(outcome.status).toBe('completed')
    expect(firstMessageTextOf(rig.chat.requests[1]?.messages)).toBe(`${SUMMARY_PREFIX}\n\n${SUMMARY}`)
  })
})
