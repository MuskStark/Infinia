/// <reference types="node" />

import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { createNodeFsPort, createSqliteStore } from '@infinia/v2-adapters'
import { noopLogger, SkillService } from '@infinia/v2-agent'
import type { ChatEvent, ChatPort, ChatRequest, ChatTool, JsonValue } from '@infinia/v2-protocol'
import { InMemoryEventBus } from '@infinia/v2-server'
import { afterAll, describe, expect, it } from 'vitest'

import { wireAgentServices } from './services.js'

/**
 * Host wiring of the model-facing tool list (宿主接线卡): the session service
 * built by the real `wireAgentServices` must hand the shared registry's
 * snapshot to the model as the request `tools`, so the model sees the real
 * argument names (`list-dir` asks for `dir`, not a guessed `path`). Over an
 * in-memory SQLite store and a temp workspace root; the chat stub records the
 * assembled request and answers with one delta and a clean finish.
 */

const root = mkdtempSync(join(tmpdir(), 'infinia-host-tools-'))

afterAll(() => {
  rmSync(root, { recursive: true, force: true })
})

/** Chat stub: records every request; one text delta, then `finish stop`. */
class RecordingChatPort implements ChatPort {
  readonly requests: ChatRequest[] = []

  stream(request: ChatRequest, _signal: AbortSignal): AsyncIterable<ChatEvent> {
    this.requests.push(request)
    return (async function* () {
      yield { type: 'text.delta', delta: 'ok' }
      yield { type: 'finish', reason: 'stop' }
    })()
  }
}

interface Host {
  sessions: ReturnType<typeof wireAgentServices>['sessions']
  chat: RecordingChatPort
  close(): void
}

/**
 * The agent-stack wiring exactly as `compose.ts` builds it, minus the pieces
 * a streaming turn never touches (per-session provider forwarding, uploads,
 * MCP). No `registry` passed → `wireAgentServices` builds its own builtin
 * registry over the skill service, so the test exercises the host path where
 * the registry is shared and MCP projections join it later.
 */
function wireHost(): Host {
  const store = createSqliteStore(':memory:')
  const chat = new RecordingChatPort()
  const skills = new SkillService({
    fs: createNodeFsPort(),
    logger: noopLogger,
    dataDir: root,
    builtinRoot: null,
    workspaceRoot: root,
  })
  const wired = wireAgentServices({
    store,
    chat,
    bus: new InMemoryEventBus(),
    workspaceRoot: root,
    execEnv: {},
    skills,
    logger: noopLogger,
    defaultModelId: () => 'test-model',
  })
  return { sessions: wired.sessions, chat, close: () => store.close() }
}

/** The recorded request's tool list; fails with the wire state when absent. */
function requireRecordedTools(chat: RecordingChatPort): readonly ChatTool[] {
  const request = chat.requests[0]
  if (request === undefined) throw new Error('the chat stub recorded no request')
  if (request.tools === undefined || request.tools.length === 0) {
    throw new Error(`the request carried no tool definitions: ${JSON.stringify(request.tools ?? null)}`)
  }
  return request.tools
}

/** The JSON Schema `properties` record, narrowed out of the `JsonValue`. */
function schemaProperties(tool: ChatTool): Record<string, JsonValue> {
  const value: JsonValue | undefined = tool.parameters['properties']
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error(`tool '${tool.name}' carries no JSON Schema properties object`)
  }
  return value as Record<string, JsonValue>
}

describe('wireAgentServices — model-facing tools (宿主接线卡)', () => {
  it('sends the registry snapshot as the tools of a real turn request', async () => {
    const host = wireHost()
    try {
      const state = await host.sessions.createSession()
      const turn = await host.sessions.startTurn(state.id, { text: '列出工作区文件' })
      const outcome = await turn.done
      expect(outcome.status).toBe('completed')

      expect(host.chat.requests).toHaveLength(1)
      const tools = requireRecordedTools(host.chat)
      const names = tools.map((tool) => tool.name)
      expect(names).toContain('list-dir')
      expect(names).toContain('read-file')

      // The model sees the registry's real argument names: `dir`, not `path`.
      const listDir = tools.find((tool) => tool.name === 'list-dir')
      if (listDir === undefined) throw new Error('list-dir was not projected to the model')
      const properties = schemaProperties(listDir)
      expect(Object.keys(properties)).toContain('dir')
      expect(Object.keys(properties)).not.toContain('path')
    } finally {
      host.close()
    }
  })
})
