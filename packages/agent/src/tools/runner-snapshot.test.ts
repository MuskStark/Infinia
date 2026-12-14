import { describe, expect, it } from 'vitest'
import { z } from 'zod'

import {
  FakeClock,
  FakeExecPort,
  FakeFsPort,
  FakeHttpPort,
  FakeLogger,
  FakePermissionBroker,
  FakeSnapshotStore,
  FakeStorePort,
} from '@infinia/v2-protocol'
import type { Event, Logger } from '@infinia/v2-protocol'

import { PermissionBrokerService } from '../permission/index.js'
import { runToolCall } from './runner.js'
import type { ToolCallRequest, ToolRunBase, ToolRunnerDeps, ToolRunOutcome } from './runner.js'
import { ToolRegistry } from './registry.js'
import type { Tool, ToolResult } from './types.js'

/**
 * Snapshot hook tests (S-15 R32/R33, card 工作区快照): every write-effect
 * call baselines its declared targets before execution, creations are marked
 * by absence, the earliest baseline survives later saves, a failing snapshot
 * store fails the call without executing it, and each changed target emits
 * one `file.changed` after the completed frame.
 */

const ROOT = '/tmp/ws'
const SESSION = 's_1'
const TURN = 't_1'

interface RigOptions {
  fs?: FakeFsPort
  snapshots?: FakeSnapshotStore
  /** User rules of the synchronous decision (specs/projects E6 补, card P2). */
  rules?: { tool: string; match?: string; decision: 'allow' | 'ask' | 'deny' }[]
}

interface Rig {
  fs: FakeFsPort
  snapshots: FakeSnapshotStore | undefined
  registry: ToolRegistry
  run(request: ToolCallRequest): Promise<ToolRunOutcome>
}

function makeRig(tool: Tool<unknown>, options: RigOptions = {}): Rig {
  const fs = options.fs ?? new FakeFsPort()
  const snapshots = options.snapshots ?? new FakeSnapshotStore()
  const registry = new ToolRegistry()
  registry.register(tool)
  const clock = new FakeClock()
  const deps: ToolRunnerDeps = {
    registry,
    broker: new PermissionBrokerService({ broker: new FakePermissionBroker(clock), clock }),
    clock,
    nextSeq: () => 1,
    sandbox: 'workspace-write',
    policy: 'on-request',
    rules: options.rules ?? [],
    ports: { fs, exec: new FakeExecPort(), http: new FakeHttpPort(), store: new FakeStorePort() },
    snapshots,
  }
  const base: ToolRunBase = {
    sessionId: SESSION,
    turnId: TURN,
    workspaceRoot: ROOT,
    grantedPaths: [],
    signal: new AbortController().signal,
    log: new FakeLogger(),
  }
  return {
    fs,
    snapshots,
    registry,
    run: (request) => runToolCall(request, base, deps),
  }
}

/** A write tool with a declared target, reporting the given diff counts. */
function makeTargetedWriteTool(
  counts: { addedLines: number; removedLines: number },
  calls: string[],
): Tool<{ path: string; content: string }> {
  return {
    name: 'write-file',
    description: 'test write tool',
    inputSchema: z.object({ path: z.string(), content: z.string() }),
    capability: { effect: 'write', scope: 'workspace' },
    async execute(input): Promise<ToolResult> {
      calls.push(input.path)
      return { ok: true, output: { path: input.path, ...counts, diff: '' } }
    },
    target: (input) => input.path,
    targets: (input) => [input.path],
  }
}

function framesOf(outcome: ToolRunOutcome): Event[] {
  return outcome.events
}

async function storedText(store: FakeSnapshotStore, path: string): Promise<string> {
  const bytes = await store.load(SESSION, path)
  return bytes === null ? '<none>' : new TextDecoder().decode(bytes)
}

describe('snapshot hook (S-15 R32/R33)', () => {
  it('baselines an existing target before execution and emits file.changed (modified)', async () => {
    const fs = new FakeFsPort()
    fs.seedFile(ROOT, 'a.txt', 'original')
    const calls: string[] = []
    const rig = makeRig(makeTargetedWriteTool({ addedLines: 3, removedLines: 1 }, calls), { fs })

    const outcome = await rig.run({
      callId: 'c1',
      tool: 'write-file',
      argumentsText: '{"path":"a.txt","content":"rewritten"}',
    })

    expect(calls).toEqual(['a.txt'])
    expect(await storedText(rig.snapshots as FakeSnapshotStore, 'a.txt')).toBe('original')
    const types = framesOf(outcome).map((event) => event.type)
    expect(types).toEqual(['tool.call.created', 'tool.call.running', 'tool.call.completed', 'file.changed'])
    const changed = framesOf(outcome)[3]
    expect(changed?.type).toBe('file.changed')
    if (changed?.type === 'file.changed') {
      expect(changed.turnId).toBeNull()
      expect(changed.payload).toEqual({ path: 'a.txt', kind: 'modified', additions: 3, deletions: 1 })
    }
  })

  it('records a creation by absence and emits file.changed (added)', async () => {
    const calls: string[] = []
    const rig = makeRig(makeTargetedWriteTool({ addedLines: 10, removedLines: 0 }, calls))

    const outcome = await rig.run({
      callId: 'c1',
      tool: 'write-file',
      argumentsText: '{"path":"new.txt","content":"brand new"}',
    })

    expect(calls).toEqual(['new.txt'])
    await expect((rig.snapshots as FakeSnapshotStore).list(SESSION)).resolves.toEqual([])
    const changed = framesOf(outcome).find((event) => event.type === 'file.changed')
    expect(changed?.type).toBe('file.changed')
    if (changed?.type === 'file.changed') {
      expect(changed.payload).toEqual({ path: 'new.txt', kind: 'added', additions: 10, deletions: 0 })
    }
  })

  it('keeps the earliest baseline across repeated edits of the same file', async () => {
    const fs = new FakeFsPort()
    fs.seedFile(ROOT, 'a.txt', 'v1')
    const calls: string[] = []
    const rig = makeRig(makeTargetedWriteTool({ addedLines: 1, removedLines: 1 }, calls), { fs })
    const request = (content: string): ToolCallRequest => ({
      callId: `c_${content}`,
      tool: 'write-file',
      argumentsText: JSON.stringify({ path: 'a.txt', content }),
    })

    await rig.run(request('v2'))
    await rig.run(request('v3'))

    expect(await storedText(rig.snapshots as FakeSnapshotStore, 'a.txt')).toBe('v1')
    expect(calls).toEqual(['a.txt', 'a.txt'])
  })

  it('emits no file.changed when the write reports no line change (R32)', async () => {
    const fs = new FakeFsPort()
    fs.seedFile(ROOT, 'a.txt', 'same')
    const calls: string[] = []
    const rig = makeRig(makeTargetedWriteTool({ addedLines: 0, removedLines: 0 }, calls), { fs })

    const outcome = await rig.run({
      callId: 'c1',
      tool: 'write-file',
      argumentsText: '{"path":"a.txt","content":"same"}',
    })

    expect(calls).toEqual(['a.txt'])
    expect(framesOf(outcome).map((event) => event.type)).not.toContain('file.changed')
  })

  it('fails the call with SNAPSHOT_FAILED before execution when the store fails (R33)', async () => {
    const fs = new FakeFsPort()
    fs.seedFile(ROOT, 'a.txt', 'precious')
    const calls: string[] = []
    const failing = new FakeSnapshotStore()
    failing.save = () => Promise.reject(new Error('disk full'))
    const rig = makeRig(makeTargetedWriteTool({ addedLines: 1, removedLines: 0 }, calls), {
      fs,
      snapshots: failing,
    })

    const outcome = await rig.run({
      callId: 'c1',
      tool: 'write-file',
      argumentsText: '{"path":"a.txt","content":"rewritten"}',
    })

    expect(calls).toEqual([])
    expect(outcome.result.ok).toBe(false)
    if (!outcome.result.ok) {
      expect(outcome.result.error.code).toBe('SNAPSHOT_FAILED')
      expect(outcome.result.error.message).toContain('disk full')
    }
    const types = framesOf(outcome).map((event) => event.type)
    expect(types).toEqual(['tool.call.created', 'tool.call.failed'])
    await expect(rig.fs.readFile(ROOT, 'a.txt')).resolves.toMatchObject({ content: 'precious' })
  })

  it('does nothing special without a snapshot store wired', async () => {
    const fs = new FakeFsPort()
    fs.seedFile(ROOT, 'a.txt', 'original')
    const calls: string[] = []
    const registry = new ToolRegistry()
    registry.register(makeTargetedWriteTool({ addedLines: 2, removedLines: 0 }, calls))
    const clock = new FakeClock()
    const deps: ToolRunnerDeps = {
      registry,
      broker: new PermissionBrokerService({ broker: new FakePermissionBroker(clock), clock }),
      clock,
      nextSeq: () => 1,
      sandbox: 'workspace-write',
      policy: 'on-request',
      rules: [],
      ports: { fs, exec: new FakeExecPort(), http: new FakeHttpPort(), store: new FakeStorePort() },
      // No `snapshots`: the degraded pre-snapshot behaviour (R35 revert refuses).
    }

    const outcome = await runToolCall(
      { callId: 'c1', tool: 'write-file', argumentsText: '{"path":"a.txt","content":"next"}' },
      {
        sessionId: SESSION,
        turnId: TURN,
        workspaceRoot: ROOT,
        grantedPaths: [],
        signal: new AbortController().signal,
        log: new FakeLogger(),
      },
      deps,
    )
    expect(calls).toEqual(['a.txt'])
    expect(outcome.result.ok).toBe(true)
    expect(outcome.events.map((event) => event.type)).not.toContain('file.changed')
  })

  it('never snapshots read-effect calls, even when they declare targets', async () => {
    const fs = new FakeFsPort()
    fs.seedFile(ROOT, 'a.txt', 'original')
    const rig = makeRig(
      {
        name: 'read-file',
        description: 'test read tool',
        inputSchema: z.object({ path: z.string() }),
        capability: { effect: 'read', scope: 'workspace' },
        async execute() {
          return { ok: true, output: 'x' }
        },
        targets: (input: { path: string }) => [input.path],
      },
      { fs, snapshots: new FakeSnapshotStore() },
    )

    const outcome = await rig.run({
      callId: 'c2',
      tool: 'read-file',
      argumentsText: '{"path":"a.txt"}',
    })
    expect(outcome.result.ok).toBe(true)
    await expect(rig.snapshots?.list(SESSION)).resolves.toEqual([])
    expect(outcome.events.map((event) => event.type)).not.toContain('file.changed')
  })

  it('skips targets that resolve outside the workspace (the tool reports them)', async () => {
    const calls: string[] = []
    // specs/projects E6 (card P2): an outside-target write is now judged
    // `outside` and asks; this scenario allows the call through a user rule
    // so the hook-skip behaviour under test is unchanged.
    const rig = makeRig(makeTargetedWriteTool({ addedLines: 1, removedLines: 0 }, calls), {
      rules: [{ tool: 'write-file', match: '../outside.txt', decision: 'allow' }],
    })

    const outcome = await rig.run({
      callId: 'c1',
      tool: 'write-file',
      argumentsText: '{"path":"../outside.txt","content":"x"}',
    })

    // The hook skipped the unresolvable target; no snapshot, no frame, and
    // the tool still ran (its own result governs).
    expect(calls).toEqual(['../outside.txt'])
    await expect(rig.snapshots?.list(SESSION)).resolves.toEqual([])
    expect(outcome.result.ok).toBe(true)
  })
})
