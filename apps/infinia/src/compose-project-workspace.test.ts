/// <reference types="node" />

import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { createNodeFsPort, createSqliteStore } from '@infinia/v2-adapters'
import { noopLogger, ScriptedChatPort, SkillService, waitFor } from '@infinia/v2-agent'
import type { ProjectService } from '@infinia/v2-agent'
import type { Event, Project } from '@infinia/v2-protocol'
import { FakeClock } from '@infinia/v2-protocol'
import { InMemoryEventBus } from '@infinia/v2-server'
import { afterAll, describe, expect, it } from 'vitest'

import { wireHostServices } from './compose/host-services.js'
import { wireProjects } from './compose/projects.js'
import { wireAgentServices } from './compose/services.js'
import { createSystemClock } from './ports/clock.js'

/**
 * specs/projects R4 through the REAL composition wiring (card P2): the
 * workspace root of a turn must be the owning project's directory (E5 file
 * effects, E6 permission scope, E7 command cwd), the host binding for legacy
 * sessions (E10 turn half), and two project sessions must run their turns
 * concurrently without sharing roots (E13). The chat port is scripted and the
 * filesystem/exec effects land on real temp directories — same model as the
 * other `compose*.test.ts` files.
 */

const root = mkdtempSync(join(tmpdir(), 'infinia-compose-proj-ws-'))

afterAll(() => {
  rmSync(root, { recursive: true, force: true })
})

/** One plain-text closing round (interchangeable between sessions). */
const closingScript: Parameters<ScriptedChatPort['enqueue']>[0] = {
  steps: [{ event: { type: 'text.delta', delta: 'done' } }, { event: { type: 'finish', reason: 'stop' } }],
}

/** Scripts one write-file tool round; pair with a closing script per turn. */
function writeFileScript(path: string, content: string, callId = 'c_1'): Parameters<ScriptedChatPort['enqueue']>[0] {
  return {
    steps: [
      { event: { type: 'tool_call.begin', callId, name: 'write-file' } },
      { event: { type: 'tool_call.delta', callId, argumentsDelta: JSON.stringify({ path, content }) } },
      { event: { type: 'tool_call.end', callId } },
      { event: { type: 'finish', reason: 'tool_calls' } },
    ],
  }
}

/** Scripts one run-command round (`pwd`); pair with a closing script. */
function pwdScript(): Parameters<ScriptedChatPort['enqueue']>[0] {
  return {
    steps: [
      { event: { type: 'tool_call.begin', callId: 'c_1', name: 'run-command' } },
      { event: { type: 'tool_call.delta', callId: 'c_1', argumentsDelta: JSON.stringify({ command: 'pwd' }) } },
      { event: { type: 'tool_call.end', callId: 'c_1' } },
      { event: { type: 'finish', reason: 'tool_calls' } },
    ],
  }
}

interface ProjectStack {
  sessions: ReturnType<typeof wireAgentServices>['sessions']
  store: ReturnType<typeof createSqliteStore>
  projects: ProjectService
  chat: ScriptedChatPort
  bus: InMemoryEventBus
  hostRoot: string
}

/**
 * The agent-stack wiring exactly as `compose.ts` builds it: real host services
 * (settings/workspace/snapshots), the real project service over the shared
 * store, and `wireAgentServices` with the per-session root resolver bound to
 * `ProjectService.resolveWorkspaceRoot` — the seam card P2 adds.
 */
function wireProjectStack(options: { hostRoot: string }): ProjectStack {
  const clock = createSystemClock()
  const store = createSqliteStore(join(root, `data-${Math.random().toString(36).slice(2, 8)}.sqlite`))
  const dataDir = join(root, `host-${Math.random().toString(36).slice(2, 8)}`)
  mkdirSync(dataDir, { recursive: true })
  const host = wireHostServices({ store, clock, logger: noopLogger, dataDir, version: 'test', traceDir: undefined })
  const bus = new InMemoryEventBus()
  const skills = new SkillService({
    fs: createNodeFsPort(),
    logger: noopLogger,
    dataDir,
    builtinRoot: null,
    workspaceRoot: options.hostRoot,
  })
  const chat = new ScriptedChatPort(new FakeClock(Date.parse('2026-12-09T08:00:00.000Z')))
  const stackRef: { projects: ProjectService | null } = { projects: null }
  const wired = wireAgentServices({
    store,
    chat,
    bus,
    workspaceRoot: options.hostRoot,
    execEnv: { PATH: process.env['PATH'] ?? '' },
    dataDir,
    skills,
    logger: noopLogger,
    snapshots: host.snapshots,
    // The P2 seam: the session stack resolves each session's root through the
    // project service, falling back to the host binding (specs/projects R4).
    resolveWorkspaceRoot: async (sessionId) => {
      const projects = stackRef.projects
      if (projects === null) return options.hostRoot
      const resolution = await projects.resolveWorkspaceRoot(sessionId)
      return resolution.kind === 'project' ? resolution.directory : options.hostRoot
    },
  })
  const { projects } = wireProjects({
    store,
    clock,
    sessions: wired.sessions,
    settings: host.settings,
    workspaceService: host.workspaceService,
  })
  stackRef.projects = projects
  return {
    sessions: wired.sessions,
    store,
    projects,
    chat,
    bus,
    hostRoot: options.hostRoot,
  }
}

const stack = wireProjectStack({ hostRoot: mkdtempSync(join(root, 'host-ws-')) })
const dirA = mkdtempSync(join(root, 'proj-a-'))
const dirB = mkdtempSync(join(root, 'proj-b-'))
const outsideDir = mkdtempSync(join(root, 'outside-'))

let projectA: Project
let projectB: Project

/** Types a session for tool work and waits for its first model request. */
async function toolSession(projectId: string | undefined, sandbox: 'workspace-write' | 'full-access'): Promise<string> {
  const state = await stack.sessions.createSession(projectId)
  await stack.sessions.update(state.id, { sandbox, model: 'test-model' })
  return state.id
}

/** Starts a turn and pins its first script consumption before the next start. */
async function startPinned(sessionId: string, text: string): Promise<{ done: Promise<unknown> }> {
  const before = stack.chat.requests.length
  const turn = await stack.sessions.startTurn(sessionId, { text })
  await waitFor(() => stack.chat.requests.length > before)
  return { done: turn.done }
}

/** Approval ids captured live from the bus while a turn is in flight. */
function requestedApprovals(): { ids: string[]; unsubscribe(): void } {
  const ids: string[] = []
  const unsubscribe = stack.bus.subscribe((event: Event) => {
    if (event.type === 'approval.requested') {
      const approvalId = (event.payload as { approvalId?: unknown }).approvalId
      if (typeof approvalId === 'string') ids.push(approvalId)
    }
  })
  return { ids, unsubscribe }
}

/** `file.changed` payload paths of one session's log. */
async function changedPathsOf(sessionId: string): Promise<string[]> {
  const frames = await stack.store.read(sessionId)
  return frames
    .filter((frame) => frame.type === 'file.changed')
    .map((frame) => (frame.payload as { path: string }).path)
}

describe('specs/projects R4 — the turn workspace root follows the owning project (card P2)', () => {
  it('wires the project service before any turn (fixture)', async () => {
    projectA = await stack.projects.create({ directory: dirA })
    projectB = await stack.projects.create({ directory: dirB })
    expect(projectA.id).toMatch(/^p_/)
    expect(projectB.id).toMatch(/^p_/)
  })

  it('E5: write-file in project A lands in A only, and the file.changed frame only in A\'s log', async () => {
    const sessionA = await toolSession(projectA.id, 'workspace-write')
    const sessionB = await toolSession(projectB.id, 'workspace-write')
    stack.chat.enqueue(writeFileScript('notes.txt', 'hello from A'))
    stack.chat.enqueue(closingScript)
    stack.chat.enqueue(closingScript)
    const turnA = await startPinned(sessionA, 'write notes')
    const turnB = await startPinned(sessionB, 'just talk')
    await Promise.all([turnA.done, turnB.done])

    // E5: the file is in A's directory and nowhere in B's.
    expect(existsSync(join(dirA, 'notes.txt'))).toBe(true)
    expect(existsSync(join(dirB, 'notes.txt'))).toBe(false)
    expect(await changedPathsOf(sessionA)).toEqual(['notes.txt'])
    expect(await changedPathsOf(sessionB)).toEqual([])
  })

  it('E7: run-command pwd executes with the project directory as cwd', async () => {
    const sessionId = await toolSession(projectA.id, 'full-access')
    stack.chat.enqueue(pwdScript())
    stack.chat.enqueue(closingScript)
    const turn = await startPinned(sessionId, 'where am i')
    await turn.done
    const frames = await stack.store.read(sessionId)
    const completed = frames.find((frame) => frame.type === 'tool.call.completed')
    expect(completed).toBeDefined()
    const output = (completed!.payload as { output?: { stdout?: string } }).output
    // macOS /var is a symlink to /private/var — compare the real path.
    expect(output?.stdout?.trim()).toBe(realpathSync(dirA))
  })

  it('E6: a write outside the session root asks for approval (outside), inside the sibling project too', async () => {
    const sessionId = await toolSession(projectA.id, 'workspace-write')
    const approvals = requestedApprovals()

    // Turn 1: a path in neither A nor B (absolute, outside) → approval ask.
    // The realpath form keeps the raw path consistent with the symlinked
    // macOS tmpdir for the approved execution in turn 3 below.
    const outsidePath = join(realpathSync(outsideDir), 'x.txt')
    stack.chat.enqueue(writeFileScript(outsidePath, 'outside'))
    stack.chat.enqueue(closingScript)
    const turn1 = await startPinned(sessionId, 'write outside')
    await waitFor(() => approvals.ids.length >= 1)
    stack.sessions.resolveApproval(approvals.ids[0]!, 'deny')
    await turn1.done
    const frames1 = await stack.store.read(sessionId)
    const failed = frames1.find((frame) => frame.type === 'tool.call.failed')
    expect(failed).toBeDefined()
    expect((failed!.payload as { error?: { code?: string } }).error?.code).toBe('PERMISSION_DENIED')
    expect((failed!.payload as { error?: { message?: string } }).error?.message).toContain('write/outside')
    expect(existsSync(outsidePath)).toBe(false)

    // Turn 2: a path inside project B — still outside by A's directory (E6).
    const inB = join(dirB, 'from-a.txt')
    stack.chat.enqueue(writeFileScript(inB, 'cross'))
    stack.chat.enqueue(closingScript)
    const turn2 = await startPinned(sessionId, 'write into B')
    await waitFor(() => approvals.ids.length >= 2)
    stack.sessions.resolveApproval(approvals.ids[1]!, 'deny')
    await turn2.done
    expect(existsSync(inB)).toBe(false)

    // Turn 3: approval granted → the call executes at the approved location.
    stack.chat.enqueue(writeFileScript(outsidePath, 'approved'))
    stack.chat.enqueue(closingScript)
    const turn3 = await startPinned(sessionId, 'write outside again')
    await waitFor(() => approvals.ids.length >= 3)
    stack.sessions.resolveApproval(approvals.ids[2]!, 'allow-once')
    await turn3.done
    expect(existsSync(outsidePath)).toBe(true)
    approvals.unsubscribe()
  })

  it('E10 (turn half): a session without projectId turns against the host binding', async () => {
    const sessionId = await toolSession(undefined, 'workspace-write')
    stack.chat.enqueue(writeFileScript('host-rooted.txt', 'legacy'))
    stack.chat.enqueue(closingScript)
    const turn = await startPinned(sessionId, 'write at host root')
    await turn.done
    expect(existsSync(join(stack.hostRoot, 'host-rooted.txt'))).toBe(true)
    expect(existsSync(join(dirA, 'host-rooted.txt'))).toBe(false)
  })

  it('E13: two project sessions run turns concurrently, each against its own directory', async () => {
    const sessionA = await toolSession(projectA.id, 'workspace-write')
    const sessionB = await toolSession(projectB.id, 'workspace-write')
    stack.chat.enqueue(writeFileScript('a-concurrent.txt', 'A', 'c_a1'))
    stack.chat.enqueue(writeFileScript('b-concurrent.txt', 'B', 'c_b1'))
    stack.chat.enqueue(closingScript)
    stack.chat.enqueue(closingScript)
    const turnA = await startPinned(sessionA, 'write A file')
    const turnB = await startPinned(sessionB, 'write B file')
    // E13 互不阻塞: both machines are running at the same time.
    await waitFor(
      () => stack.sessions.get(sessionA).status === 'running' && stack.sessions.get(sessionB).status === 'running',
    )
    await Promise.all([turnA.done, turnB.done])

    expect(existsSync(join(dirA, 'a-concurrent.txt'))).toBe(true)
    expect(existsSync(join(dirB, 'a-concurrent.txt'))).toBe(false)
    expect(existsSync(join(dirB, 'b-concurrent.txt'))).toBe(true)
    expect(existsSync(join(dirA, 'b-concurrent.txt'))).toBe(false)
    expect(await changedPathsOf(sessionA)).toEqual(['a-concurrent.txt'])
    expect(await changedPathsOf(sessionB)).toEqual(['b-concurrent.txt'])
  })
})
