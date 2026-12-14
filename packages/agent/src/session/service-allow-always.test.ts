import { describe, expect, it } from 'vitest'

import { registerSystemTools } from '../tools/system/index.js'
import { snapshotToChatTools, ToolRegistry } from '../tools/index.js'
import type { UserRule } from '../permission/rules.js'
import { waitFor } from '../turn/testing.js'
import type { ScriptedStream } from '../turn/testing.js'
import { createRig, ofType, T0_MS } from './orchestrator-rig.js'

/**
 * S-03 R12: an `allow-always` decision appends a rule to the project table
 * and it takes effect at once — the same key asks no more. The host wires a
 * `projectRules` source; before it existed the session runner dropped the
 * rule object, so "always allow" silently meant "allow once".
 */

const ROOT = '/ws/project-a'

const execScript = (startAt: number): ScriptedStream => ({
  startAt,
  steps: [
    { at: startAt, event: { type: 'tool_call.begin', callId: 'c_1', name: 'run-command' } },
    { at: startAt, event: { type: 'tool_call.delta', callId: 'c_1', argumentsDelta: '{"command":"make build"}' } },
    { at: startAt, event: { type: 'tool_call.end', callId: 'c_1' } },
    { at: startAt, event: { type: 'finish', reason: 'tool_calls' } },
  ],
})

const textScript = (startAt: number): ScriptedStream => ({
  startAt,
  steps: [{ at: startAt, event: { type: 'text.delta', delta: 'done' } }, { at: startAt, event: { type: 'finish', reason: 'stop' } }],
})

/** A table that behaves like the host's: `append` lands in what `read` returns. */
function rulesTable() {
  let rules: readonly UserRule[] = []
  const appended: UserRule[] = []
  return {
    appended,
    source: {
      read: (root: string | null) => (root === ROOT ? rules : []),
      append: async (root: string, rule: UserRule) => {
        if (root !== ROOT) throw new Error('unexpected root')
        appended.push(rule)
        rules = [...rules, rule]
      },
    },
  }
}

async function rigWith(options: { projectRules?: ReturnType<typeof rulesTable>['source'] }) {
  const registry = new ToolRegistry()
  registerSystemTools(registry, { execEnv: { PATH: '/usr/bin:/bin' } })
  const rig = await createRig({
    registry,
    tools: snapshotToChatTools(registry.snapshot()),
    scripts: [execScript(T0_MS + 100), textScript(T0_MS + 200), execScript(T0_MS + 300), textScript(T0_MS + 400)],
    catalog: [{ id: 'test-model', contextWindow: 200000, maxOutput: 4096 }],
    defaultSandbox: () => 'workspace-write',
    workspaceRoot: ROOT,
    ...(options.projectRules === undefined ? {} : { projectRules: options.projectRules }),
  })
  const state = await rig.service.createSession()
  await rig.service.update(state.id, { model: 'test-model' })
  return { rig, sessionId: state.id }
}

async function runOnce(rig: Awaited<ReturnType<typeof rigWith>>['rig'], sessionId: string) {
  const started = await rig.service.startTurn(sessionId, { text: '跑一条命令' })
  const outcome = await started.done
  return outcome.status
}

describe('SessionService allow-always (S-03 R12)', () => {
  it('appends the rule to the project table and the same command no longer asks', async () => {
    const table = rulesTable()
    const { rig, sessionId } = await rigWith({ projectRules: table.source })

    const first = await rig.service.startTurn(sessionId, { text: '跑一条命令' })
    await waitFor(() => ofType(rig.published, 'approval.requested').length === 1)
    expect(ofType(rig.published, 'approval.requested')[0]?.payload.options ?? []).toContain('allow-always')
    expect(rig.service.resolveApproval('a_1', 'allow-always')).toBe(true)
    expect((await first.done).status).toBe('completed')

    await waitFor(() => table.appended.length === 1)
    expect(table.appended).toEqual([{ tool: 'run-command', match: 'make build', decision: 'allow' }])

    // Second turn, same command: allowed by the rule, no approval frame.
    expect(await runOnce(rig, sessionId)).toBe('completed')
    expect(ofType(rig.published, 'approval.requested')).toHaveLength(1)
    expect(rig.exec.calls.map((call) => call.command)).toEqual(['make build', 'make build'])
  })

  it('reads only the session root\'s table', async () => {
    const table = rulesTable()
    const { rig, sessionId } = await rigWith({ projectRules: table.source })
    await table.source.append(ROOT, { tool: 'run-command', match: 'make build', decision: 'allow' })

    expect(await runOnce(rig, sessionId)).toBe('completed')
    expect(ofType(rig.published, 'approval.requested')).toHaveLength(0)
  })
})
