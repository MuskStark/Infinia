import { describe, expect, it } from 'vitest'

import {
  FakeClock,
  FakeExecPort,
  FakeFsPort,
  FakeHttpPort,
  FakeLogger,
  FakePermissionBroker,
  FakeStorePort,
} from '@infinia/v2-protocol'
import type { Event } from '@infinia/v2-protocol'

import { PermissionBrokerService } from '../permission/index.js'
import { createEditFileTool } from './files/edit-file/index.js'
import { createReadFileTool } from './files/read-file/index.js'
import { createWriteFileTool } from './files/write-file/index.js'
import { runToolCall } from './runner.js'
import type { ToolCallRequest, ToolRunBase, ToolRunnerDeps, ToolRunOutcome } from './runner.js'
import { ToolRegistry } from './registry.js'
import { createReadFileStateMap, readStateKey } from './internal/read-state.js'
import type { ReadFileStateMap } from './internal/read-state.js'

/**
 * Runner-level read-state wiring (card C9, builtin.md 〔2026-12-04 补〕): the
 * runner hands one per-session `ReadFileStateMap` to every call's context, so
 * the guard survives across calls of the same session runtime and a refused
 * edit leaves the turn alive for the next call.
 */

const ROOT = '/tmp/ws'
const SESSION = 's_1'
const TURN = 't_1'

interface Harness {
  fs: FakeFsPort
  readState: ReadFileStateMap
  run(request: ToolCallRequest): Promise<ToolRunOutcome>
}

function makeHarness(): Harness {
  const clock = new FakeClock()
  const fs = new FakeFsPort()
  const registry = new ToolRegistry()
  registry.register(createReadFileTool())
  registry.register(createWriteFileTool())
  registry.register(createEditFileTool())
  let next = 1
  const readState = createReadFileStateMap(() => clock.now())
  const deps: ToolRunnerDeps = {
    registry,
    broker: new PermissionBrokerService({ broker: new FakePermissionBroker(clock), clock }),
    clock,
    nextSeq: () => next++,
    sandbox: 'workspace-write',
    policy: 'on-request',
    rules: [],
    ports: { fs, exec: new FakeExecPort(), http: new FakeHttpPort(), store: new FakeStorePort() },
    readState,
  }
  const base: ToolRunBase = {
    sessionId: SESSION,
    turnId: TURN,
    workspaceRoot: ROOT,
    grantedPaths: [],
    signal: new AbortController().signal,
    log: new FakeLogger(),
  }
  return { fs, readState, run: (request) => runToolCall(request, base, deps) }
}

describe('runToolCall read-state wiring', () => {
  it('fails an unread edit with FILE_NOT_READ and the turn continues', async () => {
    const h = makeHarness()
    h.fs.seedFile(ROOT, 'a.ts', 'const a = 1;\n')

    const refused = await h.run({ callId: 'c1', tool: 'edit-file', argumentsText: '{"path":"a.ts","oldText":"const a = 1;","newText":"const a = 2;"}' })
    expect(refused.result.ok).toBe(false)
    if (refused.result.ok) throw new Error('expected the refused call to fail')
    expect(refused.result.error.code).toBe('FILE_NOT_READ')
    const failed = refused.events.find((event: Event) => event.type === 'tool.call.failed')
    expect((failed?.payload as { error?: { code?: string } }).error?.code).toBe('FILE_NOT_READ')

    // The turn is not poisoned: the next call — a read — completes normally.
    const next = await h.run({ callId: 'c2', tool: 'read-file', argumentsText: '{"path":"a.ts"}' })
    expect(next.result.ok).toBe(true)
    expect(next.events.map((event: Event) => event.type)).toEqual([
      'tool.call.created',
      'tool.call.running',
      'tool.call.completed',
    ])
  })

  it('lets a read-then-edit sequence through the runner pipeline', async () => {
    const h = makeHarness()
    h.fs.seedFile(ROOT, 'a.ts', 'const a = 1;\n')
    await h.run({ callId: 'c1', tool: 'read-file', argumentsText: '{"path":"a.ts"}' })

    const edited = await h.run({ callId: 'c2', tool: 'edit-file', argumentsText: '{"path":"a.ts","oldText":"const a = 1;","newText":"const a = 2;"}' })
    expect(edited.result.ok).toBe(true)
    await expect(h.fs.readFile(ROOT, 'a.ts')).resolves.toMatchObject({ content: 'const a = 2;\n' })
  })

  it('fails with FILE_STALE when the file changed on disk between the read and the edit', async () => {
    const h = makeHarness()
    h.fs.seedFile(ROOT, 'a.ts', 'const a = 1;\n')
    await h.run({ callId: 'c1', tool: 'read-file', argumentsText: '{"path":"a.ts"}' })

    await h.fs.writeFile(ROOT, 'a.ts', 'const a = 0; // externally formatted\n')
    const stale = await h.run({ callId: 'c2', tool: 'edit-file', argumentsText: '{"path":"a.ts","oldText":"const a = 1;","newText":"const a = 2;"}' })
    expect(stale.result).toEqual({
      ok: false,
      error: { code: 'FILE_STALE', message: 'the file changed on disk since it was read; read it again: a.ts' },
    })
  })

  it('lets write-file create a new file without a prior read and records the state', async () => {
    const h = makeHarness()
    const written = await h.run({ callId: 'c1', tool: 'write-file', argumentsText: '{"path":"docs/new.md","content":"# hi\\n"}' })
    expect(written.result.ok).toBe(true)
    expect(h.readState.get(readStateKey(ROOT, 'docs/new.md'))).toMatchObject({ partial: false })
  })
})
