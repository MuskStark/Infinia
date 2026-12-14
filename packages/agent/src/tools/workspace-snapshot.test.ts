import { describe, expect, it } from 'vitest'

import type { Event, ExecOptions, ExecPort, ExecResult } from '@infinia/v2-protocol'
import {
  FakeClock,
  FakeFsPort,
  FakeHttpPort,
  FakeLogger,
  FakePermissionBroker,
  FakeSnapshotStore,
  FakeStorePort,
} from '@infinia/v2-protocol'

import { PermissionBrokerService } from '../permission/index.js'
import { runToolCall } from './runner.js'
import type { ToolCallRequest, ToolRunBase, ToolRunnerDeps, ToolRunOutcome } from './runner.js'
import { ToolRegistry } from './registry.js'
import { createRunCommandTool } from './system/run-command/index.js'

/**
 * Workspace tracking of execute/workspace tools (S-15 R32〔2026-12-03 补〕,
 * specs/tools/builtin.md §run-command): a command writes through the shell,
 * so the runner walks the workspace before the call (metadata for every file,
 * content copies within the caps) and again after it, turning created /
 * modified / deleted files into `file.changed` frames — the same change list,
 * diff and revert universe a write tool feeds. The scripted exec below plays
 * the shell by mutating the fake workspace directly.
 */

const ROOT = '/tmp/ws'
const SESSION = 's_1'
const TURN = 't_1'

/** An `ExecPort` whose "command" mutates the fake workspace, then exits 0. */
function execThat(mutate: (fs: FakeFsPort) => void, fs: FakeFsPort): ExecPort {
  return {
    run: async (_command: string, _options: ExecOptions): Promise<ExecResult> => {
      mutate(fs)
      return { stdout: '', stderr: '', exitCode: 0, timedOut: false, truncated: false }
    },
  }
}

interface RigOptions {
  fs?: FakeFsPort
  sandbox?: 'full-access' | 'read-only'
  /** `false` wires no snapshot store (the degraded pre-scan behaviour). */
  snapshots?: FakeSnapshotStore | false
}

function makeRig(mutate: (fs: FakeFsPort) => void, options: RigOptions = {}): {
  fs: FakeFsPort
  snapshots: FakeSnapshotStore | undefined
  broker: FakePermissionBroker
  run(command: string): Promise<ToolRunOutcome>
} {
  const fs = options.fs ?? new FakeFsPort()
  const snapshots = options.snapshots === undefined ? new FakeSnapshotStore() : options.snapshots || undefined
  const registry = new ToolRegistry()
  registry.register(createRunCommandTool())
  const clock = new FakeClock()
  const fakeBroker = new FakePermissionBroker(clock)
  const deps: ToolRunnerDeps = {
    registry,
    broker: new PermissionBrokerService({ broker: fakeBroker, clock }),
    clock,
    nextSeq: () => 1,
    sandbox: options.sandbox ?? 'full-access',
    policy: 'on-request',
    rules: [],
    ports: { fs, exec: execThat(mutate, fs), http: new FakeHttpPort(), store: new FakeStorePort() },
    ...(snapshots !== undefined ? { snapshots } : {}),
  }
  const base: ToolRunBase = {
    sessionId: SESSION,
    turnId: TURN,
    workspaceRoot: ROOT,
    grantedPaths: [],
    signal: new AbortController().signal,
    log: new FakeLogger(),
  }
  const request = (command: string): ToolCallRequest => ({
    callId: 'c1',
    tool: 'run-command',
    argumentsText: JSON.stringify({ command }),
  })
  return {
    fs,
    snapshots,
    broker: fakeBroker,
    run: (command) => runToolCall(request(command), base, deps),
  }
}

function changedFramesOf(outcome: ToolRunOutcome): Extract<Event, { type: 'file.changed' }>[] {
  return outcome.events.filter((event): event is Extract<Event, { type: 'file.changed' }> => event.type === 'file.changed')
}

describe('execute/workspace workspace tracking (S-15 R32〔2026-12-03 补〕)', () => {
  it('a command-created file emits file.changed (added) after the completed frame', async () => {
    const rig = makeRig((fs) => fs.seedFile(ROOT, 'gen.txt', 'alpha\nbeta\n'))

    const outcome = await rig.run("printf 'alpha\\nbeta\\n' > gen.txt")

    expect(outcome.result.ok).toBe(true)
    expect(outcome.events.map((event) => event.type)).toEqual([
      'tool.call.created',
      'tool.call.running',
      'tool.call.completed',
      'file.changed',
    ])
    const changed = changedFramesOf(outcome)[0]
    expect(changed?.turnId).toBeNull()
    expect(changed?.payload).toEqual({ path: 'gen.txt', kind: 'added', additions: 2, deletions: 0 })
    // Created, not modified: no baseline copy was stored for it.
    await expect(rig.snapshots?.list(SESSION)).resolves.toEqual([])
  })

  it('a command-modified file baselines pre-execution and diffs against the copy', async () => {
    const fs = new FakeFsPort()
    fs.seedFile(ROOT, 'a.txt', 'line1\nline2\nline3\n')
    const rig = makeRig((fake) => fake.seedFile(ROOT, 'a.txt', 'line1\ntwo\nline3\nline4\n'), { fs })

    const outcome = await rig.run('printf "x" > a.txt')

    expect(outcome.result.ok).toBe(true)
    await expect(rig.snapshots?.load(SESSION, 'a.txt')).resolves.toEqual(
      new TextEncoder().encode('line1\nline2\nline3\n'),
    )
    expect(changedFramesOf(outcome)[0]?.payload).toEqual({
      path: 'a.txt',
      kind: 'modified',
      additions: 2,
      deletions: 1,
    })
  })

  it('an identical-content rewrite emits no frame but keeps the baseline', async () => {
    const fs = new FakeFsPort()
    fs.seedFile(ROOT, 'a.txt', 'same\ncontent\n')
    const rig = makeRig((fake) => fake.seedFile(ROOT, 'a.txt', 'same\ncontent\n'), { fs })

    const outcome = await rig.run('cp a.txt a.txt')

    expect(outcome.result.ok).toBe(true)
    expect(outcome.events.map((event) => event.type)).not.toContain('file.changed')
    await expect(rig.snapshots?.load(SESSION, 'a.txt')).resolves.toEqual(
      new TextEncoder().encode('same\ncontent\n'),
    )
  })

  it('a command-deleted file emits file.changed (removed) with the old line count', async () => {
    const fs = new FakeFsPort()
    fs.seedFile(ROOT, 'gone.txt', 'one\ntwo\nthree\n')
    const rig = makeRig((fake) => void fake.remove(ROOT, 'gone.txt'), { fs })

    const outcome = await rig.run('rm gone.txt')

    expect(outcome.result.ok).toBe(true)
    expect(changedFramesOf(outcome)[0]?.payload).toEqual({
      path: 'gone.txt',
      kind: 'removed',
      additions: 0,
      deletions: 3,
    })
  })

  it('untouched files produce no frames; nested creations are found', async () => {
    const fs = new FakeFsPort()
    fs.seedFile(ROOT, 'keep.txt', 'untouched\n')
    const rig = makeRig((fake) => fake.seedFile(ROOT, 'sub/deep/x.txt', 'x\n'), { fs })

    const outcome = await rig.run('mkdir -p sub/deep && echo x > sub/deep/x.txt')

    expect(outcome.result.ok).toBe(true)
    const changed = changedFramesOf(outcome)
    expect(changed).toHaveLength(1)
    expect(changed[0]?.payload).toEqual({ path: 'sub/deep/x.txt', kind: 'added', additions: 1, deletions: 0 })
  })

  it('oversized new files are reported with zero line counts (no copy, R32)', async () => {
    const rig = makeRig((fs) => fs.seedFile(ROOT, 'big.txt', `${'x'.repeat(1_048_576)}\ntail\n`))

    const outcome = await rig.run('yes x > big.txt')

    expect(outcome.result.ok).toBe(true)
    expect(changedFramesOf(outcome)[0]?.payload).toEqual({
      path: 'big.txt',
      kind: 'added',
      additions: 0,
      deletions: 0,
    })
  })

  it('read-only sessions track nothing (the command never runs)', async () => {
    const fs = new FakeFsPort()
    fs.seedFile(ROOT, 'a.txt', 'original\n')
    const rig = makeRig((fake) => fake.seedFile(ROOT, 'gen.txt', 'nope\n'), { fs, sandbox: 'read-only' })
    // execute/read-only is an ask; grant it once so the pruned exec is reached.
    rig.broker.enqueueAutoResolution({ decision: 'allow-once', by: 'user' })

    const outcome = await rig.run('echo nope > gen.txt')

    expect(outcome.result.ok).toBe(false)
    expect(outcome.events.map((event) => event.type)).not.toContain('file.changed')
    await expect(rig.snapshots?.list(SESSION)).resolves.toEqual([])
    expect(changedFramesOf(outcome)).toEqual([])
  })

  it('without a snapshot store the command runs but nothing is tracked', async () => {
    const rig = makeRig((fs) => fs.seedFile(ROOT, 'gen.txt', 'x\n'), { snapshots: false })

    const outcome = await rig.run('echo x > gen.txt')

    expect(outcome.result.ok).toBe(true)
    expect(changedFramesOf(outcome)).toEqual([])
  })
})
