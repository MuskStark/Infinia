import { FakeClock, FakeExecPort, FakeFsPort, FakeHttpPort, FakeStorePort } from '@infinia/v2-protocol'
import type { BackgroundExecPort, ChatTool, Event, TaskOutputReader, TurnInput } from '@infinia/v2-protocol'

import type { Sandbox } from '../permission/index.js'
import type { ProjectRulesSource } from '../permission/rules.js'
import { snapshotToChatTools, ToolRegistry } from '../tools/index.js'
import { FakeToolRunner, ScriptedChatPort, TURN_TEST_EPOCH } from '../turn/testing.js'
import type { ScriptedStream } from '../turn/testing.js'
import { MemoryLineStore } from './memory-store.js'
import { SessionLogService } from './service.js'
import { SessionService } from './service-orchestrator.js'
import { e7Frames, frameInput } from './testing.js'
import type { SessionServiceOptions } from './session-wiring.js'

/**
 * Shared rig of the session orchestration tests (card R1.6): the R1.4 fake
 * chat port and tool runner behind a real `SessionLogService` + `SessionService`
 * stack, with every published event captured in order.
 */

/** Spec fixture time: 2026-12-02T08:00:00.000Z (S-01/S-04 公共夹具). */
export const T0_MS = TURN_TEST_EPOCH

const iso = (): string => new Date(T0_MS).toISOString()

export const plainScript = (startAt: number): ScriptedStream => ({ startAt, steps: [] })

export interface Rig {
  store: MemoryLineStore
  logs: SessionLogService
  clock: FakeClock
  chat: ScriptedChatPort
  published: Event[]
  service: SessionService
  /** The tool ports when `registry` wiring is on; `exec` records every run. */
  exec: FakeExecPort
}

export interface RigOptions {
  scripts?: ScriptedStream[]
  runner?: FakeToolRunner
  tools?: readonly ChatTool[]
  registry?: ToolRegistry
  catalog?: { id: string; contextWindow: number; maxOutput: number }[]
  approvalTimeoutMs?: number
  generateId?: () => string
  /** Sync settings default sandbox (`chat.defaultSandbox`, S-14) for the runner. */
  defaultSandbox?: () => Sandbox | null
  /** 宿主接线卡: per-session system prompt source (turn R33/R41 tests). */
  systemPrompt?: (sessionId: string) => string | null | Promise<string | null>
  /** turn R40 chat facts resolver (session leg of the R11 chain). */
  resolveChatFacts?: NonNullable<SessionServiceOptions['resolveChatFacts']>
  /** S-03 R7/R12: the project rules source behind the session runner. */
  projectRules?: ProjectRulesSource
  /** The static workspace binding; a root is what makes `allow-always` offered. */
  workspaceRoot?: string
  /** Card C33: the background exec port + output reader behind the task registry. */
  backgroundExec?: BackgroundExecPort
  taskOutputReader?: TaskOutputReader
  /** R20 宿主接线: the message entries' budget gate (see `SessionServiceOptions`). */
  checkBudget?: NonNullable<SessionServiceOptions['checkBudget']>
}

export async function createRig(options: RigOptions = {}): Promise<Rig> {
  const clock = new FakeClock(T0_MS)
  const store = new MemoryLineStore()
  const logs = new SessionLogService({ store, clock })
  const chat = new ScriptedChatPort(clock, options.scripts)
  const published: Event[] = []
  const exec = new FakeExecPort()
  const service = new SessionService({
    logs,
    store,
    chat,
    clock,
    publish: (event) => {
      published.push(event)
    },
    ...(options.generateId !== undefined ? { generateId: options.generateId } : {}),
    ...(options.runner !== undefined ? { runner: options.runner } : {}),
    ...(options.tools !== undefined ? { tools: options.tools } : {}),
    ...(options.defaultSandbox !== undefined ? { defaultSandbox: options.defaultSandbox } : {}),
    ...(options.systemPrompt !== undefined ? { systemPrompt: options.systemPrompt } : {}),
    ...(options.resolveChatFacts === undefined ? {} : { resolveChatFacts: options.resolveChatFacts }),
    ...(options.backgroundExec === undefined ? {} : { backgroundExec: options.backgroundExec }),
    ...(options.taskOutputReader === undefined ? {} : { taskOutputReader: options.taskOutputReader }),
    ...(options.checkBudget === undefined ? {} : { checkBudget: options.checkBudget }),
    ...(options.registry !== undefined
      ? {
          registry: options.registry,
          ports: {
            fs: new FakeFsPort(),
            exec,
            http: new FakeHttpPort(),
            store: new FakeStorePort(),
          },
        }
      : {}),
    ...(options.catalog !== undefined ? { catalog: options.catalog } : {}),
    ...(options.approvalTimeoutMs !== undefined ? { approvalTimeoutMs: options.approvalTimeoutMs } : {}),
    ...(options.projectRules === undefined ? {} : { projectRules: options.projectRules }),
    ...(options.workspaceRoot === undefined ? {} : { workspaceRoot: options.workspaceRoot }),
  })
  return { store, logs, clock, chat, published, service, exec }
}

export async function seed(rig: Rig, frames: Event[], sessionId = 's_1'): Promise<void> {
  for (const frame of frames) await rig.logs.append(sessionId, frameInput(frame))
}

export async function modelSession(rig: Rig): Promise<string> {
  const state = await rig.service.createSession()
  await rig.service.update(state.id, { model: 'test-model' })
  return state.id
}

export function ofType<T extends Event['type']>(
  events: Event[],
  type: T,
): Extract<Event, { type: T }>[] {
  return events.filter((event): event is Extract<Event, { type: T }> => event.type === type)
}

export { iso }

/** Chat script that asks for one tool call and finishes. */
export function toolScript(startAt: number, callId: string, name = 'read'): ScriptedStream {
  return {
    startAt,
    steps: [
      { at: startAt, event: { type: 'tool_call.begin', callId, name } },
      { at: startAt, event: { type: 'tool_call.end', callId } },
      { at: startAt, event: { type: 'finish', reason: 'tool_calls' } },
    ],
  }
}

/** e7Frames with the model set in one of its patch frames (seq stays 1..30). */
export function e7FramesWithModel(): Event[] {
  return e7Frames().map((frame) =>
    frame.seq === 4 && frame.type === 'session.updated'
      ? {
          ...frame,
          payload: { sessionId: frame.sessionId, patch: { ...frame.payload.patch, model: 'test-model' } },
        }
      : frame,
  )
}

/** A `TurnInput` with the E2 attachments and mentions attached. */
export function fullInput(text = '总结这份文档'): TurnInput {
  return {
    text,
    attachments: [{ id: 'at_1', name: 'spec.md', mediaType: 'text/markdown' }],
    mentions: ['@file:README.md'],
  }
}
