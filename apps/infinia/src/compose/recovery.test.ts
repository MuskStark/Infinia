import { describe, expect, it } from 'vitest'

import { noopLogger, ScriptedChatPort, SkillService, TODO_STORE_KEY_PREFIX, ToolRegistry } from '@infinia/v2-agent'
import type { RecoveryContextState, SessionLogService } from '@infinia/v2-agent'
import { FakeClock, FakeFsPort } from '@infinia/v2-protocol'
import type { JsonValue, SessionEventInput } from '@infinia/v2-protocol'
import { createSqliteStore } from '@infinia/v2-adapters'
import { InMemoryEventBus } from '@infinia/v2-server'

import { createRecoveryContextProvider } from './recovery.js'
import { wireAgentServices } from './services.js'

/**
 * Host wiring of the compaction recovery provider (S-01 R34 / S-05 R21, card
 * test B4): the compose-level provider renders the `<recovery-context>` block
 * from the per-session todo store key (the same key the `todo` tool writes)
 * and the SkillService listing lines that feed the system prompt today.
 */

const DATA_DIR = 'data-dir'
const WORKSPACE_ROOT = 'ws-root'

function skillFile(name: string, description: string): string {
  return ['---', `name: ${name}`, `description: ${description}`, '---', '', `Body of ${name}.`, ''].join('\n')
}

function seededSkills(): SkillService {
  const fs = new FakeFsPort()
  fs.seedFile(WORKSPACE_ROOT, '.infinia/skills/host-recovery-skill/SKILL.md', skillFile('Host recovery skill', 'Shows up in the recovery block listing.'))
  return new SkillService({
    fs,
    logger: noopLogger,
    dataDir: DATA_DIR,
    builtinRoot: null,
    workspaceRoot: WORKSPACE_ROOT,
  })
}

async function providerWithTodo(todo: JsonValue | null): Promise<ReturnType<typeof createRecoveryContextProvider>> {
  const store = createSqliteStore(':memory:')
  const skills = seededSkills()
  if (todo !== null) {
    await store.set(`${TODO_STORE_KEY_PREFIX}s_1`, todo)
  }
  return createRecoveryContextProvider({
    refreshSkills: () => skills.scan(),
    skills,
    store,
  })
}

describe('createRecoveryContextProvider (B4)', () => {
  it('returns a block containing the skills listing and the session todo text', async () => {
    const provider = await providerWithTodo([
      { content: 'fix the leak', status: 'in-progress' },
      { content: 'write the report', status: 'pending' },
    ] satisfies JsonValue[])
    const state: RecoveryContextState = {
      sessionId: 's_1',
      recentFilePaths: ['a.ts', 'b/c.ts'],
      turnCount: 3,
    }
    const block = await provider(state)
    expect(block).toContain('Available skills:')
    expect(block).toContain('- host-recovery-skill: Shows up in the recovery block listing.')
    expect(block).toContain('Todo state:')
    expect(block).toContain('- [in-progress] fix the leak')
    expect(block).toContain('- [pending] write the report')
    expect(block).toContain('Recent files (re-read before editing): a.ts, b/c.ts')
    expect(block?.endsWith('</recovery-context>')).toBe(true)
  })

  it('renders the (none) fallbacks for a session with no todo entry and no file activity', async () => {
    const provider = await providerWithTodo(null)
    const block = await provider({ sessionId: 's_2', recentFilePaths: [], turnCount: 1 })
    expect(block).toContain('Recent files (re-read before editing): (none)')
    expect(block).toContain('Todo state:\n(none)')
    // The skills listing comes from the shared snapshot, so it still lists here.
    expect(block).toContain('- host-recovery-skill: Shows up in the recovery block listing.')
  })

  // C26〔2026-12-04 补〕: the todo tool now stores an `{ items, updatedAt }`
  // envelope (the timestamp feeds the R39 cadence); the provider must keep
  // reading the list out of it, exactly like the pre-C26 bare-array values.
  it('reads the todo list out of the C26 `{ items, updatedAt }` envelope', async () => {
    const todo: JsonValue = {
      items: [
        { content: 'fix the leak', status: 'in-progress' },
        { content: 'write the report', status: 'pending' },
      ],
      updatedAt: '2026-12-02T08:00:00.000Z',
    }
    const provider = await providerWithTodo(todo)
    const block = await provider({ sessionId: 's_1', recentFilePaths: [], turnCount: 1 })
    expect(block).toContain('Todo state:')
    expect(block).toContain('- [in-progress] fix the leak')
    expect(block).toContain('- [pending] write the report')
  })
})

/**
 * The full host wiring chain (S-01 R34, card test B5): the compose-level
 * provider reaches the turn machine through `SessionServiceOptions`
 * `recoveryContext`, so a session that trips the compaction checkpoint sends
 * the host-rendered block inside the summary message of the next request.
 */
describe('recovery context session wiring (B5)', () => {
  it('after a compaction the request contains the host-rendered <recovery-context> block', async () => {
    const store = createSqliteStore(':memory:')
    const skills = seededSkills()
    await skills.scan()
    const chat = new ScriptedChatPort(new FakeClock(TURN_BASE_MS), [summaryScript(), finalScript()])
    const bus = new InMemoryEventBus()
    const published: string[] = []
    bus.subscribe((event) => {
      published.push(event.type)
    })
    const wired = wireAgentServices({
      store,
      chat,
      bus,
      workspaceRoot: null,
      execEnv: {},
      skills,
      // An empty private registry keeps the estimate message-driven (the
      // wiring adds only the late `task` projection).
      registry: new ToolRegistry(),
      recoveryContext: createRecoveryContextProvider({ refreshSkills: () => skills.scan(), skills, store }),
    })
    await seedOversizedHistory(wired.logs, 's_1')
    await wired.sessions.attach('s_1')
    // An id outside the bundled catalog → §3.8 defaults 32768/4096, so the
    // seeded history crosses the 0.8 compaction threshold at turn start.
    await wired.sessions.update('s_1', { model: 'unknown-model' })

    const started = await wired.sessions.startTurn('s_1', { text: '继续任务' })
    const outcome = await started.done
    expect(outcome.status).toBe('completed')
    expect(published).toContain('context.compacted')

    // Request 0 is the summary request (single user message); request 1 is
    // the post-compaction model request whose first message carries the block.
    expect(chat.requests).toHaveLength(2)
    expect(chat.requests[0]?.messages).toHaveLength(1)
    const summaryText = firstTextOf(chat.requests[1]?.messages)
    expect(summaryText.startsWith('Session summary of earlier context:')).toBe(true)
    expect(summaryText).toContain('<recovery-context>')
    expect(summaryText).toContain('- host-recovery-skill: Shows up in the recovery block listing.')
    expect(summaryText).toContain('Todo state:\n(none)')
    // The retained newest messages follow the summary message.
    expect(summaryText.endsWith('</recovery-context>')).toBe(true)
  })
})

const TURN_BASE_MS = Date.parse('2026-12-02T08:00:00.000Z')

const SUMMARY = ['## Goal', '- g', '## Decisions', '- d', '## Facts', '- f', '## Open items', '- o'].join('\n')

/** First content part text of a request's messages (typed narrow helper). */
function firstTextOf(messages: readonly { content: readonly { type: string; text?: string }[] }[] | undefined): string {
  const part = messages?.[0]?.content[0]
  if (part === undefined || part.type !== 'text' || typeof part.text !== 'string') {
    throw new Error('expected a leading text part')
  }
  return part.text
}

/** The compaction summary request script, then the plain final round. */
function summaryScript() {
  return {
    steps: [
      { event: { type: 'text.delta', delta: SUMMARY } },
      { event: { type: 'finish', reason: 'stop' } },
    ] as const,
  }
}

function finalScript() {
  return { steps: [{ event: { type: 'finish', reason: 'stop' } }] as const }
}

/**
 * Six completed turns whose assistant replies (2000 CJK code points ≈ 4000
 * tokens each) push the estimate over the 0.8 threshold of the §3.8 default
 * budget (28672 → threshold 22938), while the four retained newest messages
 * stay far below it after compaction.
 */
async function seedOversizedHistory(logs: SessionLogService, sessionId: string): Promise<void> {
  const iso = (ms: number): string => new Date(TURN_BASE_MS + ms).toISOString()
  await logs.append(sessionId, { ts: iso(0), sessionId, turnId: null, type: 'session.created', payload: { sessionId } })
  for (let index = 1; index <= 6; index += 1) {
    const turnId = `t_${index}`
    const messageId = `m_${index}`
    const started: SessionEventInput = {
      ts: iso(index * 10),
      sessionId,
      turnId,
      type: 'turn.started',
      payload: { turnId, input: { text: `问题${index}` } },
    }
    const partStart: SessionEventInput = {
      ts: iso(index * 10 + 1),
      sessionId,
      turnId,
      type: 'message.started',
      payload: { messageId, part: 'text' },
    }
    const delta: SessionEventInput = {
      ts: iso(index * 10 + 2),
      sessionId,
      turnId,
      type: 'message.delta',
      payload: { messageId, part: 'text', text: '汉'.repeat(2000) },
    }
    const partEnd: SessionEventInput = {
      ts: iso(index * 10 + 3),
      sessionId,
      turnId,
      type: 'message.completed',
      payload: { messageId, part: 'text', durationMs: 5 },
    }
    const completed: SessionEventInput = {
      ts: iso(index * 10 + 4),
      sessionId,
      turnId,
      type: 'turn.completed',
      payload: { turnId, usage: { inputTokens: 4000, outputTokens: 10 }, durationMs: 10 },
    }
    for (const frame of [started, partStart, delta, partEnd, completed]) {
      await logs.append(sessionId, frame)
    }
  }
}
