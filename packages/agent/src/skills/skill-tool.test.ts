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
import type { Logger } from '@infinia/v2-protocol'

import { PermissionBrokerService } from '../permission/index.js'
import { runToolCall } from '../tools/runner.js'
import type { ToolCallRequest, ToolRunBase, ToolRunnerDeps } from '../tools/runner.js'
import { ToolRegistry } from '../tools/registry.js'
import { SkillService } from './service.js'
import { createSkillTool } from './skill-tool.js'

/**
 * The `skill` tool contract (spec S-08 工具契约, examples E6–E8): read +
 * workspace capability (R8 — loading guidance text needs no approval in any
 * sandbox), `{id}` input, full-record output, and the two domain error codes.
 * `runToolCall` is the same runner seam the turn loop uses, so the capability
 * decision, schema validation and summary mapping are exercised end to end.
 */

const BUILTIN_ROOT = 'builtin-root'
const DATA_DIR = 'data-dir'

function skillFile(name: string, description: string, body: string): string {
  return ['---', `name: ${name}`, `description: ${description}`, '---', '', body, ''].join('\n')
}

async function serviceWithFixture(): Promise<SkillService> {
  const fs = new FakeFsPort()
  fs.seedFile(
    BUILTIN_ROOT,
    'deploy-notes/SKILL.md',
    skillFile('Deploy notes', 'Write release notes.', 'Step one. Step two.'),
  )
  const service = new SkillService({
    fs,
    logger: new FakeLogger(),
    dataDir: DATA_DIR,
    builtinRoot: BUILTIN_ROOT,
    workspaceRoot: null,
  })
  // The tool reads the in-memory registry; the startup scan (S-08 R1) is what
  // populates it before any turn runs.
  await service.scan()
  return service
}

interface Harness {
  run(args: string, sandbox?: 'read-only' | 'workspace-write' | 'full-access'): Promise<{
    ok: boolean
    code?: string
    output?: unknown
    approvalFrames: number
  }>
}

function harness(tool: ReturnType<typeof createSkillTool>, sandbox: 'read-only' | 'workspace-write' | 'full-access' = 'read-only'): Harness {
  const registry = new ToolRegistry()
  registry.register(tool)
  const clock = new FakeClock()
  let next = 1
  const deps: ToolRunnerDeps = {
    registry,
    broker: new PermissionBrokerService({ broker: new FakePermissionBroker(clock), clock }),
    clock,
    nextSeq: () => next++,
    sandbox,
    policy: 'on-request',
    rules: [],
    ports: { fs: new FakeFsPort(), exec: new FakeExecPort(), http: new FakeHttpPort(), store: new FakeStorePort() },
  }
  const base: ToolRunBase = {
    sessionId: 's_1',
    turnId: 't_1',
    workspaceRoot: 'ws',
    grantedPaths: [],
    signal: new AbortController().signal,
    log: new FakeLogger() as Logger,
  }
  return {
    async run(args, level = sandbox) {
      deps.sandbox = level
      const request: ToolCallRequest = { callId: 'c_1', tool: 'skill', argumentsText: args }
      const outcome = await runToolCall(request, base, deps)
      const approvals = outcome.events.filter((event) => event.type === 'approval.requested').length
      if (outcome.result.ok) {
        return { ok: true, output: outcome.result.output, approvalFrames: approvals }
      }
      return { ok: false, code: outcome.result.error.code, approvalFrames: approvals }
    },
  }
}

describe('createSkillTool (S-08 工具契约)', () => {
  it('declares the name, description and the read+workspace capability (R8)', async () => {
    const tool = createSkillTool(await serviceWithFixture())
    expect(tool.name).toBe('skill')
    expect(tool.description).toBe(
      "Load the full instructions of an available skill by id. Call this before following a skill's guidance.",
    )
    expect(tool.capability).toEqual({ effect: 'read', scope: 'workspace' })
  })

  it('E6: loads the full record in a read-only session with no approval frame', async () => {
    const harness_ = harness(createSkillTool(await serviceWithFixture()), 'read-only')
    const outcome = await harness_.run('{"id":"deploy-notes"}')
    expect(outcome.ok).toBe(true)
    expect(outcome.approvalFrames).toBe(0)
    expect(outcome.output).toEqual({
      id: 'deploy-notes',
      name: 'Deploy notes',
      description: 'Write release notes.',
      content: '\nStep one. Step two.\n',
    })
    const tool = createSkillTool(await serviceWithFixture())
    expect(tool.target?.({ id: 'deploy-notes' })).toBe('deploy-notes')
    expect(tool.summarize?.({ id: 'deploy-notes' })).toBe('loaded skill deploy-notes')
  })

  it('E8: an unknown id fails with SKILL_NOT_FOUND', async () => {
    const harness_ = harness(createSkillTool(await serviceWithFixture()))
    const outcome = await harness_.run('{"id":"nope"}')
    expect(outcome).toMatchObject({ ok: false, code: 'SKILL_NOT_FOUND' })
  })

  it('E7: a disabled skill fails with SKILL_DISABLED', async () => {
    const service = await serviceWithFixture()
    await service.setEnabled('deploy-notes', false)
    const outcome = await harness(createSkillTool(service)).run('{"id":"deploy-notes"}')
    expect(outcome).toMatchObject({ ok: false, code: 'SKILL_DISABLED' })
  })

  it('the runner rejects an id outside the skill-id grammar (S-02 R4)', async () => {
    const harness_ = harness(createSkillTool(await serviceWithFixture()))
    const outcome = await harness_.run('{"id":"NOPE"}')
    expect(outcome.ok).toBe(false)
    expect(outcome.code).not.toBe('SKILL_NOT_FOUND')
  })
})
