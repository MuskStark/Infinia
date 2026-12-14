import { describe, expect, it } from 'vitest'

import { FakeClock, FakeExecPort, FakeFsPort, FakeHttpPort, FakeLogger, FakePermissionBroker, FakeStorePort } from '@infinia/v2-protocol'
import type { ComputerEffect } from '@infinia/v2-protocol'

import { PermissionBrokerService } from '../../permission/index.js'
import type { UserRule } from '../../permission/index.js'
import { toToolResultPart } from '../result.js'
import { ToolRegistry } from '../registry.js'
import { runToolCall } from '../runner.js'
import type { ToolRunBase, ToolRunnerDeps } from '../runner.js'
import type { ToolResult } from '../types.js'
import { COMPUTER_ERROR_CODES, ComputerInputSchema, createComputerTool } from './index.js'
import type { ComputerInput } from './index.js'
import { FakeComputerPort, NOTES_APP, fullObservation, macGranted, makeComputerContext, makeObservation } from './testing.js'

/**
 * Spec examples E1–E9 of specs/computer/SPEC.md plus the schema, the
 * target/approvalLine/summarize tables and the capability mapping. The
 * lifecycle rules (R12–R15) live in `lifecycle.test.ts`; E10 lives in
 * `../result.test.ts` (the S-05 backfill contract).
 */

function parse(input: Record<string, unknown>): ComputerInput {
  return ComputerInputSchema.parse(input)
}

interface ToolErrorShape {
  code: string
  message: string
  effect?: ComputerEffect
}

function errorOf(result: ToolResult): ToolErrorShape {
  if (result.ok) throw new Error('expected the tool to fail')
  return result.error as ToolErrorShape
}

function outputOf(result: ToolResult): unknown {
  if (!result.ok) throw new Error('expected the tool to succeed')
  return result.output
}

describe('spec examples (S-26 E1–E9)', () => {
  it('E1: observe with an ungranted permission fails COMPUTER_PERMISSION_REQUIRED before listing apps', async () => {
    const port = new FakeComputerPort()
    port.statusResult = {
      platform: 'mac',
      permissions: [
        { id: 'accessibility', label: 'accessibility', status: 'unknown' },
        { id: 'screenRecording', label: 'screen recording', status: 'granted' },
      ],
      capabilities: [],
    }
    const tool = createComputerTool(port)
    const error = errorOf(await tool.execute(parse({ action: 'observe', app: 'Notes' }), makeComputerContext()))
    expect(error.code).toBe(COMPUTER_ERROR_CODES.permissionRequired)
    expect(error.message).toContain('accessibility')
    expect(error.message).toContain('request-access')
    expect(port.calls.listApps).toBe(0)
  })

  it('E2: request-access opens the OS flow once and answers the returned status without a gate', async () => {
    const port = new FakeComputerPort()
    const granted = macGranted()
    port.requestAccessResult = granted
    const tool = createComputerTool(port)
    const output = outputOf(await tool.execute(parse({ action: 'request-access' }), makeComputerContext()))
    expect(port.calls.requestAccess).toBe(1)
    expect(port.calls.status).toBe(0)
    expect(output).toEqual({ ...granted, action: 'request-access' })
  })

  it('E2: a closed onboarding window still answers the current status without an error', async () => {
    const port = new FakeComputerPort()
    port.requestAccessResult = {
      platform: 'mac',
      permissions: [{ id: 'accessibility', label: 'accessibility', status: 'denied' }],
      capabilities: [],
    }
    const tool = createComputerTool(port)
    const output = outputOf(await tool.execute(parse({ action: 'request-access' }), makeComputerContext()))
    expect(output).toEqual({
      platform: 'mac',
      permissions: [{ id: 'accessibility', label: 'accessibility', status: 'denied' }],
      capabilities: [],
      action: 'request-access',
    })
  })

  it('E3: an ambiguous app name fails COMPUTER_APP_AMBIGUOUS naming both candidates', async () => {
    const port = new FakeComputerPort()
    port.apps = [
      { id: 'app-edge', name: 'Edge' },
      { id: 'app-edge-lower', name: 'edge' },
    ]
    const tool = createComputerTool(port)
    const error = errorOf(await tool.execute(parse({ action: 'observe', app: 'EDGE' }), makeComputerContext()))
    expect(error.code).toBe(COMPUTER_ERROR_CODES.appAmbiguous)
    expect(error.message).toContain('Edge')
    expect(error.message).toContain('edge')
    expect(port.calls.open).toEqual([])
  })

  it('E4: observe opens then reads the app, answering tree text plus the screenshot under observe <app>', async () => {
    const port = new FakeComputerPort()
    port.apps = [NOTES_APP]
    const observation = fullObservation()
    port.observeResult = observation
    const tool = createComputerTool(port)
    expect(tool.target?.(parse({ action: 'observe', app: 'Notes' }))).toBe('observe Notes')
    const output = outputOf(await tool.execute(parse({ action: 'observe', app: 'Notes' }), makeComputerContext()))
    expect(port.calls.open).toEqual([NOTES_APP.id])
    expect(port.calls.observe).toEqual([
      { sessionId: `up-${NOTES_APP.id}`, options: { tree: true, screenshot: true } },
    ])
    expect(output).toEqual({
      action: 'observe',
      kind: 'computer-observation',
      app: 'Notes',
      window: { id: 'win-1', title: 'Notes' },
      text: 'window "Notes"\n  button 12 "Save"',
      truncated: [],
      mediaType: 'image/jpeg',
      contentBase64: 'QUJD',
      width: 800,
      height: 600,
    })
    // R10/E10: the model's tool_result is one text part (the tree) + one image part.
    const part = toToolResultPart('c_1', { ok: true, output })
    expect(part.content).toEqual([
      { type: 'text', text: 'window "Notes"\n  button 12 "Save"' },
      { type: 'image', mediaType: 'image/jpeg', data: 'QUJD' },
    ])
  })

  it('E5: an element click is judged under key Notes, acts on the stored snapshot, answers the new observation', async () => {
    const port = new FakeComputerPort()
    port.apps = [NOTES_APP]
    const tool = createComputerTool(port)
    const shared = makeComputerContext()
    await tool.execute(parse({ action: 'observe', app: 'Notes' }), shared)
    const click = parse({ action: 'click', app: 'Notes', element: '12' })
    expect(tool.capabilityOf?.(click)).toEqual({ effect: 'execute', scope: 'system' })
    expect(tool.target?.(click)).toBe('Notes')
    expect(tool.approvalLine?.(click)).toBe('click element 12 → Notes')
    port.actResult = { status: 'completed', effect: 'applied', observation: fullObservation({ snapshotId: 'snap-2' }) }
    const output = outputOf(await tool.execute(click, shared))
    expect(port.calls.act).toEqual([
      { sessionId: `up-${NOTES_APP.id}`, snapshotId: 'snap-1', action: { kind: 'click', element: '12' } },
    ])
    expect(output).toMatchObject({ action: 'click', app: 'Notes', effect: 'applied', kind: 'computer-observation' })
    expect(tool.summarize?.(output)).toBe('click element 12 → Notes')
  })

  it('E6: an element action without a prior observation fails COMPUTER_STALE_STATE and never acts', async () => {
    const port = new FakeComputerPort()
    port.apps = [NOTES_APP]
    const tool = createComputerTool(port)
    const error = errorOf(
      await tool.execute(parse({ action: 'set-value', app: 'Notes', element: '3', value: 'x' }), makeComputerContext()),
    )
    expect(error.code).toBe(COMPUTER_ERROR_CODES.staleState)
    expect(error.message).toContain('observe the app again')
    expect(port.calls.act).toEqual([])
  })

  it('E7: a failed act with a possible effect carries the upstream text and the effect', async () => {
    const port = new FakeComputerPort()
    port.apps = [NOTES_APP]
    const tool = createComputerTool(port)
    const shared = makeComputerContext()
    await tool.execute(parse({ action: 'observe', app: 'Notes' }), shared)
    port.actResult = { status: 'failed', effect: 'possible', code: 'TIMEOUT', message: 'the click timed out upstream' }
    const error = errorOf(await tool.execute(parse({ action: 'click', app: 'Notes', element: '12' }), shared))
    expect(error.code).toBe('COMPUTER_TIMEOUT')
    expect(error.message).toContain('the click timed out upstream')
    expect(error.effect).toBe('possible')
  })

  it('E8: an upstream refusal maps to COMPUTER_<upstream code> with the message kept', async () => {
    const port = new FakeComputerPort()
    port.apps = [{ id: 'app-gedit', name: 'gedit' }]
    port.statusResult = { platform: 'linux', permissions: [], capabilities: ['atspi'] }
    port.actResult = { status: 'failed', effect: 'none', code: 'UNSUPPORTED_CAPABILITY', message: 'global input is disabled' }
    const tool = createComputerTool(port)
    const shared = makeComputerContext()
    await tool.execute(parse({ action: 'observe', app: 'gedit' }), shared)
    const error = errorOf(await tool.execute(parse({ action: 'press-key', app: 'gedit', key: 'ctrl+s' }), shared))
    expect(error.code).toBe('COMPUTER_UNSUPPORTED_CAPABILITY')
    expect(error.message).toContain('global input is disabled')
    expect(error.effect).toBeUndefined()
  })

  it('E9: an allow rule for `observe Notes` leaves an input action at ask, whose request shows the approval line', async () => {
    const { outcome } = await runThroughRunner(
      '{"action":"type","app":"Notes","text":"hi"}',
      [{ tool: 'computer', match: 'observe Notes', decision: 'allow' }],
    )
    const types = outcome.events.map((event) => event.type)
    expect(types).toContain('approval.requested')
    const requested = outcome.events.find((event) => event.type === 'approval.requested')
    expect((requested?.payload as { command?: string }).command).toBe('type "hi" → Notes')
    // The decision key was `Notes`, not the rule's `observe Notes`, so the
    // ask happened; after the allow-once answer the stale check fires (E6 path).
    expect(types).toContain('tool.call.failed')
  })
})

describe('ComputerInputSchema', () => {
  it('rejects an unknown action', () => {
    expect(ComputerInputSchema.safeParse({ action: 'reboot' }).success).toBe(false)
  })

  it('rejects an unknown field (strict)', () => {
    expect(ComputerInputSchema.safeParse({ action: 'status', force: true }).success).toBe(false)
  })

  it('rejects click with neither element nor coordinates', () => {
    expect(ComputerInputSchema.safeParse({ action: 'click', app: 'Notes' }).success).toBe(false)
  })

  it('rejects click with element AND coordinates', () => {
    expect(ComputerInputSchema.safeParse({ action: 'click', app: 'Notes', element: '1', x: 2, y: 3 }).success).toBe(false)
  })

  it('rejects click with only one coordinate', () => {
    expect(ComputerInputSchema.safeParse({ action: 'click', app: 'Notes', x: 2 }).success).toBe(false)
  })

  it('rejects observe with both tree and screenshot false', () => {
    expect(ComputerInputSchema.safeParse({ action: 'observe', app: 'Notes', tree: false, screenshot: false }).success).toBe(false)
    expect(ComputerInputSchema.safeParse({ action: 'observe', app: 'Notes', tree: true, screenshot: false }).success).toBe(true)
  })

  it('rejects pages outside 1–20 and empty type text', () => {
    expect(ComputerInputSchema.safeParse({ action: 'scroll', app: 'Notes', direction: 'down', pages: 0 }).success).toBe(false)
    expect(ComputerInputSchema.safeParse({ action: 'scroll', app: 'Notes', direction: 'down', pages: 21 }).success).toBe(false)
    expect(ComputerInputSchema.safeParse({ action: 'type', app: 'Notes', text: '' }).success).toBe(false)
    expect(ComputerInputSchema.safeParse({ action: 'type', app: 'Notes', text: 'a'.repeat(2001) }).success).toBe(false)
  })

  it('rejects a key over 40 characters and a set-value over 10_000, accepts an empty set-value', () => {
    expect(ComputerInputSchema.safeParse({ action: 'press-key', app: 'Notes', key: 'k'.repeat(41) }).success).toBe(false)
    expect(ComputerInputSchema.safeParse({ action: 'press-key', app: 'Notes', key: 'Return' }).success).toBe(true)
    expect(ComputerInputSchema.safeParse({ action: 'set-value', app: 'Notes', element: '3', value: 'v'.repeat(10_001) }).success).toBe(false)
    expect(ComputerInputSchema.safeParse({ action: 'set-value', app: 'Notes', element: '3', value: '' }).success).toBe(true)
  })
})

describe('target and approvalLine (R3/R4 mapping tables)', () => {
  const tool = createComputerTool(new FakeComputerPort())
  const cases: { name: string; input: ComputerInput; target: string; approvalLine: string }[] = [
    { name: 'status', input: parse({ action: 'status' }), target: 'status', approvalLine: 'status' },
    { name: 'request-access', input: parse({ action: 'request-access' }), target: 'access', approvalLine: 'access' },
    { name: 'list-apps', input: parse({ action: 'list-apps' }), target: 'apps', approvalLine: 'apps' },
    { name: 'observe', input: parse({ action: 'observe', app: 'Notes' }), target: 'observe Notes', approvalLine: 'observe Notes' },
    { name: 'release', input: parse({ action: 'release', app: 'Notes' }), target: 'release Notes', approvalLine: 'release Notes' },
    { name: 'click element', input: parse({ action: 'click', app: 'Notes', element: '12' }), target: 'Notes', approvalLine: 'click element 12 → Notes' },
    { name: 'click coordinates', input: parse({ action: 'click', app: 'Notes', x: 120, y: 80 }), target: 'Notes', approvalLine: 'click 120,80 → Notes' },
    { name: 'press-key', input: parse({ action: 'press-key', app: 'Notes', key: 'cmd+s' }), target: 'Notes', approvalLine: 'press-key cmd+s → Notes' },
    { name: 'type', input: parse({ action: 'type', app: 'Notes', text: 'hello' }), target: 'Notes', approvalLine: 'type "hello" → Notes' },
    { name: 'scroll', input: parse({ action: 'scroll', app: 'Notes', direction: 'down', pages: 2 }), target: 'Notes', approvalLine: 'scroll down 2 pages → Notes' },
    { name: 'drag', input: parse({ action: 'drag', app: 'Notes', from: { x: 10, y: 10 }, to: { x: 200, y: 200 } }), target: 'Notes', approvalLine: 'drag 10,10 → 200,200 → Notes' },
    { name: 'set-value', input: parse({ action: 'set-value', app: 'Notes', element: '3', value: 'x' }), target: 'Notes', approvalLine: 'set-value element 3 = "x" → Notes' },
    { name: 'perform', input: parse({ action: 'perform', app: 'Notes', element: '7', actionName: 'Show Menu' }), target: 'Notes', approvalLine: 'perform element 7: "Show Menu" → Notes' },
  ]

  it('maps every action to its decision key and its approval line', () => {
    for (const c of cases) {
      expect(tool.target?.(c.input), c.name).toBe(c.target)
      expect(tool.approvalLine?.(c.input), c.name).toBe(c.approvalLine)
    }
  })

  it('truncates a quoted value to 80 characters plus an ellipsis', () => {
    const line = tool.approvalLine?.(parse({ action: 'type', app: 'Notes', text: 'x'.repeat(85) }))
    expect(line).toBe(`type "${'x'.repeat(80)}…" → Notes`)
  })
})

describe('summarize (output families)', () => {
  it('summarizes observe, lists, status and request-access outputs', async () => {
    const port = new FakeComputerPort()
    port.apps = [NOTES_APP, { id: 'app-2', name: 'TextEdit' }, { id: 'app-3', name: 'Finder' }]
    const tool = createComputerTool(port)
    const shared = makeComputerContext()
    expect(tool.summarize?.(outputOf(await tool.execute(parse({ action: 'observe', app: 'Notes' }), shared)))).toBe(
      'observe Notes (800x600)',
    )
    port.observeResult = makeObservation({ snapshotId: 'snap-2', tree: { text: 'window "Notes"', truncated: [] } })
    expect(tool.summarize?.(outputOf(await tool.execute(parse({ action: 'observe', app: 'Notes' }), shared)))).toBe(
      'observe Notes (no screenshot)',
    )
    expect(tool.summarize?.(outputOf(await tool.execute(parse({ action: 'type', app: 'Notes', text: 'hi' }), shared)))).toBe(
      'type "hi" → Notes',
    )
    expect(tool.summarize?.(outputOf(await tool.execute(parse({ action: 'list-apps' }), shared)))).toBe('listed 3 apps')
    expect(tool.summarize?.(outputOf(await tool.execute(parse({ action: 'status' }), shared)))).toBe('computer status')
    expect(tool.summarize?.(outputOf(await tool.execute(parse({ action: 'request-access' }), shared)))).toBe(
      'requested computer access',
    )
    expect(tool.summarize?.(outputOf(await tool.execute(parse({ action: 'release', app: 'Notes' }), shared)))).toBe(
      'release Notes',
    )
  })
})

describe('capabilityOf (R2)', () => {
  it('declares read+system statically and judges the input-class actions execute+system', () => {
    const tool = createComputerTool(new FakeComputerPort())
    expect(tool.capability).toEqual({ effect: 'read', scope: 'system' })
    const readCases: ComputerInput[] = [
      parse({ action: 'status' }),
      parse({ action: 'request-access' }),
      parse({ action: 'list-apps' }),
      parse({ action: 'observe', app: 'Notes' }),
      parse({ action: 'release', app: 'Notes' }),
    ]
    const executeCases: ComputerInput[] = [
      parse({ action: 'click', app: 'Notes', element: '1' }),
      parse({ action: 'press-key', app: 'Notes', key: 'Return' }),
      parse({ action: 'type', app: 'Notes', text: 'hi' }),
      parse({ action: 'scroll', app: 'Notes', direction: 'down', pages: 2 }),
      parse({ action: 'drag', app: 'Notes', from: { x: 1, y: 1 }, to: { x: 2, y: 2 } }),
      parse({ action: 'set-value', app: 'Notes', element: '3', value: 'x' }),
      parse({ action: 'perform', app: 'Notes', element: '7', actionName: 'Show Menu' }),
    ]
    for (const input of readCases) expect(tool.capabilityOf?.(input)).toEqual({ effect: 'read', scope: 'system' })
    for (const input of executeCases) expect(tool.capabilityOf?.(input)).toEqual({ effect: 'execute', scope: 'system' })
  })
})

/** E9 harness: the real runner pipeline over the fake port; the ask answers allow-once. */
async function runThroughRunner(
  argumentsText: string,
  rules: readonly UserRule[],
): Promise<{ outcome: Awaited<ReturnType<typeof runToolCall>>; port: FakeComputerPort }> {
  const port = new FakeComputerPort()
  const clock = new FakeClock()
  const fakeBroker = new FakePermissionBroker(clock)
  fakeBroker.enqueueAutoResolution({ decision: 'allow-once', by: 'user' })
  const registry = new ToolRegistry()
  registry.register(createComputerTool(port))
  let next = 1
  const deps: ToolRunnerDeps = {
    registry,
    broker: new PermissionBrokerService({ broker: fakeBroker, clock }),
    clock,
    nextSeq: () => next++,
    sandbox: 'workspace-write',
    policy: 'on-request',
    rules,
    ports: { fs: new FakeFsPort(), exec: new FakeExecPort(), http: new FakeHttpPort(), store: new FakeStorePort() },
  }
  const base: ToolRunBase = {
    sessionId: 's_1',
    turnId: 't_1',
    workspaceRoot: '/tmp/ws',
    grantedPaths: [],
    signal: new AbortController().signal,
    log: new FakeLogger(),
  }
  return { outcome: await runToolCall({ callId: 'c_1', tool: 'computer', argumentsText }, base, deps), port }
}
