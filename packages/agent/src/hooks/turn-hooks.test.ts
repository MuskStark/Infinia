import { describe, expect, it } from 'vitest'

import { HookDefinitionSchema } from '@infinia/v2-protocol'
import type { ChatMessage, HookDefinition, HookInput, HookRunResult, TurnInput } from '@infinia/v2-protocol'

import { PromptSnapshot } from '../turn/prompt-snapshot.js'
import { createTestMachine } from '../turn/testing.js'
import type { TestRig } from '../turn/testing.js'
import { applyUserPromptSubmitOutcome } from './turn-hooks.js'
import { withSessionStartContext } from './session-start.js'
import type { HooksPort, HooksRuntime } from './port.js'

/**
 * Turn-level hook tests (specs/hooks/SPEC.md 第二阶段 R12–R14, E15–E20, card
 * C28): the UserPromptSubmit gate, the Stop once-per-turn continuation and
 * the SessionStart prompt-context injection. The port is a fake — process
 * spawning is the adapter's business (adapters hooks-port.test.ts).
 */

const CWD = '/tmp/ws'

/** Parses a definition so defaults (timeoutMs/enabled) apply like the loader. */
function def(id: string, event: HookDefinition['event'], matcher?: string): HookDefinition {
  return HookDefinitionSchema.parse({ id, event, command: ['echo', id], ...(matcher !== undefined ? { matcher } : {}) })
}

interface PortRecord {
  ids: string[]
  inputs: HookInput[]
}

/** Scripted fake port: one answer per run call, in order. */
function scriptedPort(answers: Partial<HookRunResult>[], record: PortRecord = { ids: [], inputs: [] }): HooksPort {
  let nth = 0
  return {
    run: async (hookDef, input) => {
      record.ids.push(hookDef.id)
      record.inputs.push(input)
      const answer = answers[Math.min(nth, answers.length - 1)] ?? {}
      nth += 1
      return { hookId: hookDef.id, exitCode: 0, timedOut: false, output: null, stderr: '', ...answer }
    },
  }
}

function runtime(definitions: readonly HookDefinition[], port: HooksPort): HooksRuntime {
  return { definitions, port }
}

const finishScript = { steps: [{ event: { type: 'finish' as const, reason: 'stop' as const } }] }

function firstUserContent(rig: TestRig): string[] {
  const request = rig.chat.requests[0]
  const message = request?.messages[0]
  if (message?.role !== 'user') return []
  return message.content.flatMap((part) => (part.type === 'text' ? [part.text] : []))
}

/** The user-side messages of the LAST model request, as plain text lines. */
function lastRequestUserTexts(rig: TestRig): string[] {
  const request = rig.chat.requests[rig.chat.requests.length - 1]
  return request === undefined
    ? []
    : request.messages.flatMap((message: ChatMessage) =>
        message.role === 'user' ? message.content.flatMap((part) => (part.type === 'text' ? [part.text] : [])) : [],
      )
}

describe('UserPromptSubmit (R12, E15–E17)', () => {
  it('E15: a replaced text reaches the first request; turn.started keeps the original input', async () => {
    const record: PortRecord = { ids: [], inputs: [] }
    const port = scriptedPort([{ output: { decision: 'allow', updatedInput: { text: '改写后的问题' } } }], record)
    const rig = createTestMachine({ scripts: [finishScript], hooks: runtime([def('h1', 'UserPromptSubmit')], port), workspaceRoot: CWD })
    const outcome = await rig.machine.start({ text: '原始问题' })
    expect(outcome.status).toBe('completed')
    expect(rig.chat.requests).toHaveLength(1)
    expect(firstUserContent(rig)).toEqual(['改写后的问题'])
    expect(rig.frames[0]?.type).toBe('turn.started')
    // R42 补〔2026-12-30 · 安全审查〕: the input normalizes to origin user.
    expect(rig.frames[0]?.payload).toEqual({ turnId: 't_1', input: { text: '原始问题', origin: 'user' } })
    // R12 输入映射: the stdin carries the original input text.
    expect(record.inputs[0]).toEqual({
      event: 'UserPromptSubmit',
      hookId: 'h1',
      sessionId: 's_1',
      turnId: 't_1',
      cwd: CWD,
      toolInput: { text: '原始问题' },
    })
  })

  it('E16: deny fails HOOK_DENIED before any model request and no user message enters the history', async () => {
    let answer: Partial<HookRunResult> = { output: { decision: 'deny', reason: 'off-topic' } }
    const port: HooksPort = {
      run: async (hookDef) => ({ hookId: hookDef.id, exitCode: 0, timedOut: false, output: null, stderr: '', ...answer }),
    }
    const rig = createTestMachine({ scripts: [finishScript], hooks: runtime([def('h1', 'UserPromptSubmit')], port), workspaceRoot: CWD })
    const outcome = await rig.machine.start({ text: '原始问题' })
    expect(outcome.status).toBe('failed')
    expect(outcome.error).toEqual({ code: 'HOOK_DENIED', message: 'off-topic' })
    expect(rig.chat.requests).toHaveLength(0)
    expect(rig.frames.map((frame) => frame.type)).toEqual(['turn.started', 'turn.failed'])
    // The denied text never reaches a later request either (nothing was appended).
    answer = { output: { decision: 'allow' } }
    const second = await rig.machine.start({ text: '第二次提问' })
    expect(second.status).toBe('completed')
    expect(JSON.stringify(rig.chat.requests[rig.chat.requests.length - 1]?.messages)).not.toContain('原始问题')
    expect(firstUserContent(rig)).toEqual(['第二次提问'])
  })

  it('E17: the matcher matches against the input text; a failed hook (fail-closed ask) does not block', async () => {
    const record: PortRecord = { ids: [], inputs: [] }
    const port = scriptedPort([{ output: { decision: 'deny', reason: 'should not run' } }], record)
    const hooks = runtime([def('deploy-only', 'UserPromptSubmit', '^部署')], port)
    const rig = createTestMachine({ scripts: [finishScript], hooks, workspaceRoot: CWD })
    const outcome = await rig.machine.start({ text: '总结文档' })
    expect(outcome.status).toBe('completed')
    expect(record.ids).toEqual([])
    expect(firstUserContent(rig)).toEqual(['总结文档'])
  })

  it('R12: a failed hook contributes ask → the turn proceeds with the original text', async () => {
    const port = scriptedPort([{ exitCode: 1, output: null, stderr: 'boom' }])
    const rig = createTestMachine({ scripts: [finishScript], hooks: runtime([def('h1', 'UserPromptSubmit')], port), workspaceRoot: CWD })
    const outcome = await rig.machine.start({ text: '原始问题' })
    expect(outcome.status).toBe('completed')
    expect(firstUserContent(rig)).toEqual(['原始问题'])
  })

  it('R12: replacement swaps only the first text block; expanded attachment blocks survive', async () => {
    const port = scriptedPort([{ output: { decision: 'allow', updatedInput: { text: '改写后的问题' } } }])
    const loader = {
      loadAttachment: async () => ({ name: 'a.md', mediaType: 'text/markdown', text: '# Spec', data: null, truncated: false, error: null }),
      readMention: async () => ({ path: 'x', text: null, truncated: false, error: null }),
    }
    const rig = createTestMachine({
      scripts: [finishScript],
      hooks: runtime([def('h1', 'UserPromptSubmit')], port),
      workspaceRoot: CWD,
      attachmentLoader: loader,
    })
    const input: TurnInput = { text: '原始问题', attachments: [{ id: 'at_1', name: 'a.md', mediaType: 'text/markdown' }] }
    const outcome = await rig.machine.start(input)
    expect(outcome.status).toBe('completed')
    expect(firstUserContent(rig)).toEqual(['改写后的问题', '[attachment: a.md]\n# Spec'])
  })

  it('R12: an invalid updatedInput.text is ignored and the turn proceeds with the original', async () => {
    const outcome = applyUserPromptSubmitOutcome({ decision: 'allow', updatedInput: { text: 123 } })
    expect(outcome).toEqual({ kind: 'keep' })
    const denyNoReason = applyUserPromptSubmitOutcome({ decision: 'deny' })
    expect(denyNoReason).toEqual({ kind: 'deny', error: { code: 'HOOK_DENIED', message: 'denied by UserPromptSubmit hook' } })
  })

  it('R16: a hook runtime without a UserPromptSubmit match keeps the plain path untouched', async () => {
    const record: PortRecord = { ids: [], inputs: [] }
    const port = scriptedPort([{ output: { decision: 'deny' } }], record)
    // A PreToolUse definition never triggers in a text-only turn (R16).
    const hooks = runtime([def('tool-only', 'PreToolUse')], port)
    const rig = createTestMachine({ scripts: [finishScript], hooks, workspaceRoot: CWD })
    const outcome = await rig.machine.start({ text: '只有文本' })
    expect(outcome.status).toBe('completed')
    expect(record.ids).toEqual([])
    expect(firstUserContent(rig)).toEqual(['只有文本'])
  })
})

describe('Stop (R13, E18–E19)', () => {
  it('E18: the first deny continues the turn once with the system-reminder user message', async () => {
    const record: PortRecord = { ids: [], inputs: [] }
    const port = scriptedPort(
      [
        { output: { decision: 'deny', reason: '还差一步' } },
        { output: { decision: 'allow' } },
      ],
      record,
    )
    const rig = createTestMachine({
      scripts: [finishScript, finishScript],
      hooks: runtime([def('h1', 'Stop')], port),
      workspaceRoot: CWD,
    })
    const outcome = await rig.machine.start({ text: '做一件事' })
    expect(outcome.status).toBe('completed')
    expect(rig.chat.requests).toHaveLength(2)
    const reminders = lastRequestUserTexts(rig).filter((text) => text.startsWith('<system-reminder>'))
    expect(reminders).toEqual(['<system-reminder>The Stop hook asked to continue: 还差一步</system-reminder>'])
    expect(rig.frames.filter((frame) => frame.type === 'turn.completed')).toHaveLength(1)
    expect(rig.frames.some((frame) => frame.type === 'turn.failed')).toBe(false)
    // Stop stdin carries the base fields only.
    expect(record.inputs[0]).toEqual({ event: 'Stop', hookId: 'h1', sessionId: 's_1', turnId: 't_1', cwd: CWD })
  })

  it('E19: a second deny completes the turn (at most one continuation per turn)', async () => {
    const port = scriptedPort([{ output: { decision: 'deny', reason: '继续' } }])
    const rig = createTestMachine({
      scripts: [finishScript, finishScript],
      hooks: runtime([def('h1', 'Stop')], port),
      workspaceRoot: CWD,
    })
    const outcome = await rig.machine.start({ text: '做一件事' })
    expect(outcome.status).toBe('completed')
    expect(rig.chat.requests).toHaveLength(2)
    expect(rig.frames.filter((frame) => frame.type === 'turn.completed')).toHaveLength(1)
  })

  it('R13: allow, a failed hook (ask), and a reasonless deny all complete without a continuation', async () => {
    for (const answer of [
      { output: { decision: 'allow' as const } },
      { exitCode: 1, output: null, stderr: 'boom' },
      { output: { decision: 'deny' as const } },
    ]) {
      const port = scriptedPort([answer])
      const rig = createTestMachine({ scripts: [finishScript], hooks: runtime([def('h1', 'Stop')], port), workspaceRoot: CWD })
      const outcome = await rig.machine.start({ text: '做一件事' })
      expect(outcome.status).toBe('completed')
      expect(rig.chat.requests).toHaveLength(1)
    }
  })

  it('R16: no matching Stop definition → completion without running the port; a failed turn runs no Stop hook', async () => {
    const record: PortRecord = { ids: [], inputs: [] }
    const port = scriptedPort([{ output: { decision: 'deny', reason: 'never' } }], record)
    // A PreToolUse definition matches neither the prompt gate nor the Stop gate here.
    const hooks = runtime([def('tool-only', 'PreToolUse')], port)
    const rig = createTestMachine({ scripts: [finishScript], hooks, workspaceRoot: CWD })
    const outcome = await rig.machine.start({ text: '做一件事' })
    expect(outcome.status).toBe('completed')
    expect(rig.chat.requests).toHaveLength(1)
    expect(record.ids).toEqual([])

    const failing = createTestMachine({
      scripts: [{ steps: [{ throws: 'provider down', errorCode: 'UPSTREAM_ERROR' }] }],
      hooks,
      workspaceRoot: CWD,
    })
    const failed = await failing.machine.start({ text: '做一件事' })
    expect(failed.status).toBe('failed')
    expect(record.ids).toEqual([])
  })
})

describe('SessionStart (R14, E20)', () => {
  it('E20: context lands on the first render, survives snapshot reuse and invalidation, and the hook runs once', async () => {
    const record: PortRecord = { ids: [], inputs: [] }
    const port = scriptedPort([{ output: { decision: 'allow', updatedInput: { context: '项目约定：使用 pnpm' } } }], record)
    const hooks = runtime([def('h1', 'SessionStart')], port)
    const provider = withSessionStartContext(hooks, { sessionId: 's_1', cwd: CWD, turnCount: () => 3, log: undefined }, () => '基础提示')
    const snapshot = new PromptSnapshot(provider)
    expect(await snapshot.resolve('model-a')).toBe('基础提示\n\n项目约定：使用 pnpm')
    expect(await snapshot.resolve('model-a')).toBe('基础提示\n\n项目约定：使用 pnpm')
    snapshot.invalidate()
    expect(await snapshot.resolve('model-a')).toBe('基础提示\n\n项目约定：使用 pnpm')
    expect(record.ids).toEqual(['h1'])
    expect(record.inputs[0]).toEqual({
      event: 'SessionStart',
      hookId: 'h1',
      sessionId: 's_1',
      turnId: '',
      cwd: CWD,
      toolInput: { turnCount: 3 },
    })
  })

  it('R14: deny and failure are record-only (render unchanged); an invalid context is ignored', async () => {
    for (const answer of [
      { output: { decision: 'deny' as const, reason: 'nope' } },
      { exitCode: 1, output: null, stderr: 'boom' },
      { output: { decision: 'allow' as const, updatedInput: { context: 123 } } },
    ]) {
      const port = scriptedPort([answer])
      const hooks = runtime([def('h1', 'SessionStart')], port)
      const provider = withSessionStartContext(hooks, { sessionId: 's_1', cwd: CWD, turnCount: () => 0, log: undefined }, () => '基础提示')
      expect(await new PromptSnapshot(provider).resolve('model-a')).toBe('基础提示')
    }
  })

  it('R14/R16: no SessionStart definitions → the inner provider passes through untouched', async () => {
    const record: PortRecord = { ids: [], inputs: [] }
    const port = scriptedPort([{ output: { decision: 'allow', updatedInput: { context: 'x' } } }], record)
    const hooks = runtime([def('stop-only', 'Stop')], port)
    const provider = withSessionStartContext(hooks, { sessionId: 's_1', cwd: CWD, turnCount: () => 0, log: undefined }, () => '基础提示')
    expect(await new PromptSnapshot(provider).resolve('model-a')).toBe('基础提示')
    expect(record.ids).toEqual([])
  })
})
