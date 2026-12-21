import { AssistEventSchema, type AssistCanvas, type AssistEvent, type AssistRequest, type ChatEvent, type ChatMessage, type ChatPort, type ChatRequest, type ToolCatalogEntry } from '@infinia/v2-protocol'
import { describe, expect, it } from 'vitest'

import { runWorkflowAssist } from './authoring.js'
import type { WorkflowAssistDeps } from './authoring.js'
import { ASSIST_EDIT_TOOL, ASSIST_INSPECT_TOOL } from './authoring-tools.js'
import type { ResolveModel, WorkflowModelResolution } from './engine-llm.js'

/**
 * The AI 搭建 service (ui-workflow R30〔2026-12-15 补 · 卡 E5a〕): the round
 * loop over the card-E1 `resolveModel` seam with exactly the two authoring
 * tools — valid edits stream as assist.applied, invalid ones answer the compiler errors
 * with no edit, text-only turns stream deltas, aborts end quietly,
 * failures emit the coded error event, and the prompt carries the canvas and
 * the live catalog. The request's `model` (the builder's model picker,
 * ui-workflow R39) selects the chat; absent falls to the settings default.
 */

/** The assist turn's resolver: the request's model id (or undefined = default). */
type AssistResolver = NonNullable<WorkflowAssistDeps['resolveModel']>

const CATALOG: ToolCatalogEntry[] = [
  {
    name: 'read-source',
    description: 'Reads a text file.',
    inputSchema: { type: 'object', properties: { path: { type: 'string' } }, required: ['path'] },
  },
]

const CANVAS: AssistCanvas = {
  name: '周报生成',
  graph: {
    nodes: [
      { id: 'start', type: 'start', inputs: [{ id: 'topic', type: 'string', label: '主题', required: true }] },
    ],
    edges: [],
  },
}

const REQUEST: AssistRequest = {
  message: '加一个抓取节点',
  history: [{ role: 'assistant', content: '好的，看当前画布。' }],
  canvas: CANVAS,
  diagnostics: ['节点 draft: 引用不存在'],
}

const READ_NODE = { id: 'read', type: 'tool', label: '读取', tool: 'read-source', params: { path: 'a.txt' } }

/** A valid edit: add a `read-source` tool node and connect it, in one call. */
function validEditArgs(summary: string, nodeId = 'read'): Record<string, unknown> {
  return {
    summary,
    ops: [
      { op: 'add_node', node: { ...READ_NODE, id: nodeId } },
      { op: 'connect', from: 'start', to: nodeId },
    ],
  }
}

function invalidEditArgs(): Record<string, unknown> {
  return {
    summary: '改用不存在的工具',
    ops: [
      { op: 'add_node', node: { id: 'ghost', type: 'tool', tool: 'ghost-tool', params: {} } },
      { op: 'connect', from: 'start', to: 'ghost' },
    ],
  }
}

function toolRound(name: string, callId: string, args: unknown): ChatEvent[] {
  return [
    { type: 'text.delta', delta: '让我改一下。' },
    { type: 'tool_call.begin', callId, name },
    { type: 'tool_call.delta', callId, argumentsDelta: JSON.stringify(args) },
    { type: 'tool_call.end', callId },
    { type: 'finish', reason: 'tool_calls' },
  ]
}

const FINAL: ChatEvent[] = [
  { type: 'text.delta', delta: '已提出修改。' },
  { type: 'finish', reason: 'stop' },
]

/** A scripted port: one entry per stream; Errors throw. Records every request. */
function scriptedModel(script: Array<ChatEvent[] | Error>): { resolve: ResolveModel; requests: ChatRequest[] } {
  const requests: ChatRequest[] = []
  const port: ChatPort = {
    async *stream(request, signal) {
      requests.push(request)
      const next = script.shift()
      if (next === undefined) throw new Error('no scripted stream left')
      if (next instanceof Error) throw next
      for (const event of next) {
        if (signal.aborted) return
        yield event
      }
    },
  }
  return { resolve: async () => ({ chat: port, modelId: 'm-alpha', providerId: 'p_alpha' }), requests }
}

function depsOf(resolve: AssistResolver, tools: ToolCatalogEntry[] = CATALOG): WorkflowAssistDeps {
  return {
    clock: { now: () => 0, setTimeout: () => ({ cancel: () => undefined }), clearTimeout: () => undefined },
    tools,
    resolveModel: resolve,
  }
}

/**
 * A resolver that records the requested model id and answers a distinct
 * scripted port per id (`undefined` = the settings default → key 'default').
 */
function pickingModel(ports: Record<string, ChatPort>): { resolve: AssistResolver; requested: Array<string | undefined> } {
  const requested: Array<string | undefined> = []
  return {
    requested,
    resolve: async (modelId) => {
      requested.push(modelId)
      const port = ports[modelId ?? 'default']
      if (port === undefined) throw Object.assign(new Error(`no model '${String(modelId)}'`), { code: 'UNPROCESSABLE_NO_MODEL' })
      return { chat: port, modelId: modelId ?? 'm-default', providerId: 'p_alpha' }
    },
  }
}

/** A one-shot text port: streams `text`, then finishes. */
function textPort(text: string): ChatPort {
  return {
    async *stream(_request: ChatRequest, signal: AbortSignal) {
      if (signal.aborted) return
      yield { type: 'text.delta', delta: text }
      yield { type: 'finish', reason: 'stop' }
    },
  }
}

async function collect(generator: AsyncGenerator<AssistEvent>): Promise<AssistEvent[]> {
  const events: AssistEvent[] = []
  for await (const event of generator) {
    const parsed = AssistEventSchema.safeParse(event)
    expect(parsed.success, JSON.stringify(event)).toBe(true)
    events.push(event)
  }
  return events
}

describe('runWorkflowAssist', () => {
  it('streams a tool call and a valid edit as assist.tool + assist.applied + assist.done', async () => {
    const { resolve, requests } = scriptedModel([toolRound('edit_flow', 'c1', validEditArgs('新增读取节点')), FINAL])
    const events = await collect(runWorkflowAssist(REQUEST, depsOf(resolve), new AbortController().signal))
    expect(events.map((event) => event.type)).toEqual([
      'assist.delta',
      'assist.tool',
      'assist.tool',
      'assist.applied',
      'assist.delta',
      'assist.done',
    ])
    const calling = events[1]
    expect(calling).toMatchObject({ type: 'assist.tool', id: 'c1', name: 'edit_flow', state: 'calling' })
    const finished = events[2]
    expect(finished).toMatchObject({ type: 'assist.tool', id: 'c1', state: 'done', detail: '新增读取节点' })
    const applied = events[3]
    expect(applied).toMatchObject({
      type: 'assist.applied',
      summary: '新增读取节点',
      changedNodeIds: ['read'],
      receipt: { addedNodes: 1, removedNodes: 0, updatedNodes: 0, addedEdges: 1, removedEdges: 0 },
    })
    if (applied !== undefined && applied.type === 'assist.applied') {
      expect(applied.graph.nodes.map((node) => node.id)).toEqual(['start', 'read'])
    }
    // The tool answer rides the second round's tool_result back to the model.
    const toolAnswer = secondRoundToolText(requests)
    expect(toolAnswer).toContain('"ok":true')
    expect(requests[1]?.tools?.map((tool) => tool.name)).toEqual([ASSIST_INSPECT_TOOL.name, ASSIST_EDIT_TOOL.name])
  })

  it('answers an invalid edit with the compiler errors and emits no assist.applied', async () => {
    const { resolve, requests } = scriptedModel([toolRound('edit_flow', 'c1', invalidEditArgs()), FINAL])
    const events = await collect(runWorkflowAssist(REQUEST, depsOf(resolve), new AbortController().signal))
    expect(events.some((event) => event.type === 'assist.applied')).toBe(false)
    const failed = events.find((event) => event.type === 'assist.tool' && event.state === 'failed')
    expect(failed).toMatchObject({ type: 'assist.tool', id: 'c1', name: 'edit_flow', state: 'failed' })
    expect(events.at(-1)).toMatchObject({ type: 'assist.done' })
    const toolAnswer = secondRoundToolText(requests)
    expect(toolAnswer).toContain('UNKNOWN_TOOL')
    expect(toolAnswer).toContain('ghost-tool')
  })

  it('streams every successful edit of a turn, each building on the last', async () => {
    const round: ChatEvent[] = [
      { type: 'tool_call.begin', callId: 'c1', name: 'edit_flow' },
      { type: 'tool_call.delta', callId: 'c1', argumentsDelta: JSON.stringify(validEditArgs('第一步')) },
      { type: 'tool_call.end', callId: 'c1' },
      { type: 'tool_call.begin', callId: 'c2', name: 'edit_flow' },
      { type: 'tool_call.delta', callId: 'c2', argumentsDelta: JSON.stringify({
        summary: '第二步',
        ops: [
          { op: 'add_node', node: { id: 'summarize', type: 'llm', prompt: '总结：{{nodes.read.output}}' } },
          { op: 'connect', from: 'read', to: 'summarize' },
        ],
      }) },
      { type: 'tool_call.end', callId: 'c2' },
      { type: 'finish', reason: 'tool_calls' },
    ]
    const { resolve } = scriptedModel([round, FINAL])
    const events = await collect(runWorkflowAssist(REQUEST, depsOf(resolve), new AbortController().signal))
    const applied = events.filter((event) => event.type === 'assist.applied')
    expect(applied.map((event) => event.summary)).toEqual(['第一步', '第二步'])
    // The second edit sees the first one's node, so its edge is valid.
    expect(applied[1]?.graph.nodes.map((node) => node.id)).toEqual(['start', 'read', 'summarize'])
  })

  it('answers a malformed edit call with BAD_EDIT and no edit', async () => {
    const round: ChatEvent[] = [
      { type: 'tool_call.begin', callId: 'c1', name: 'edit_flow' },
      { type: 'tool_call.delta', callId: 'c1', argumentsDelta: JSON.stringify({ summary: '', ops: [] }) },
      { type: 'tool_call.end', callId: 'c1' },
      { type: 'finish', reason: 'tool_calls' },
    ]
    const { resolve, requests } = scriptedModel([round, FINAL])
    const events = await collect(runWorkflowAssist(REQUEST, depsOf(resolve), new AbortController().signal))
    expect(events.some((event) => event.type === 'assist.applied')).toBe(false)
    expect(secondRoundToolText(requests)).toContain('BAD_EDIT')
  })

  it('answers inspect_current_flow with the canvas as the turn has left it, selection included', async () => {
    const round: ChatEvent[] = [
      { type: 'tool_call.begin', callId: 'c1', name: 'edit_flow' },
      { type: 'tool_call.delta', callId: 'c1', argumentsDelta: JSON.stringify(validEditArgs('第一步')) },
      { type: 'tool_call.end', callId: 'c1' },
      { type: 'tool_call.begin', callId: 'c2', name: 'inspect_current_flow' },
      { type: 'tool_call.delta', callId: 'c2', argumentsDelta: '{}' },
      { type: 'tool_call.end', callId: 'c2' },
      { type: 'finish', reason: 'tool_calls' },
    ]
    const { resolve, requests } = scriptedModel([round, FINAL])
    await collect(
      runWorkflowAssist(
        { ...REQUEST, canvas: { ...CANVAS, selection: ['start'] } },
        depsOf(resolve),
        new AbortController().signal,
      ),
    )
    const answer = lastToolText(requests, 'c2')
    expect(answer).toContain('"周报生成"')
    expect(answer).toContain('"selection":["start"]')
    expect(answer).toContain('"read"')
    // The opening prompt carries the selection too.
    const system = requests[0]?.messages[0]?.content[0]
    expect(system?.type === 'text' ? system.text : '').toContain('"selection":["start"]')
  })

  it('streams a text-only turn as deltas + done with no edit', async () => {
    const { resolve } = scriptedModel([FINAL])
    const events = await collect(runWorkflowAssist(REQUEST, depsOf(resolve), new AbortController().signal))
    expect(events.map((event) => event.type)).toEqual(['assist.delta', 'assist.done'])
  })

  it('builds the prompt from the system text, canvas, diagnostics, history and message', async () => {
    const { resolve, requests } = scriptedModel([FINAL])
    await collect(runWorkflowAssist(REQUEST, depsOf(resolve), new AbortController().signal))
    const first = requests[0]
    expect(first?.messages[0]?.role).toBe('system')
    const system = first?.messages[0]?.content[0]
    expect(system).toBeDefined()
    if (system?.type === 'text') {
      expect(system.text).toContain('## Current canvas')
      expect(system.text).toContain('周报生成')
      expect(system.text).toContain('read-source')
      expect(system.text).toContain('inspect_current_flow')
      expect(system.text).toContain('edit_flow')
      // The catalog renders every declared parameter, required ones flagged.
      expect(system.text).toContain('path: string')
      expect(system.text).toContain('[required]')
      expect(system.text).toContain('{{nodes.<nodeId>.output.<path>}}')
      expect(system.text).toContain('节点 draft: 引用不存在')
    }
    const roles = first?.messages.map((message: ChatMessage) => message.role)
    expect(roles).toEqual(['system', 'assistant', 'user'])
  })

  it('emits the coded error event on a model failure and skips assist.done', async () => {
    const failure = new Error('upstream down')
    ;(failure as Error & { code?: string }).code = 'UPSTREAM_PROVIDER_FAILED'
    const { resolve } = scriptedModel([failure])
    const events = await collect(runWorkflowAssist(REQUEST, depsOf(resolve), new AbortController().signal))
    expect(events).toEqual([
      { type: 'error', error: { code: 'UPSTREAM_PROVIDER_FAILED', message: 'upstream down' } },
    ])
  })

  it('reports UNPROCESSABLE_NO_MODEL without a resolver or on resolution failure', async () => {
    const clock = { now: () => 0, setTimeout: () => ({ cancel: () => undefined }), clearTimeout: () => undefined }
    const events = await collect(runWorkflowAssist(REQUEST, { clock }, new AbortController().signal))
    expect(events).toEqual([
      { type: 'error', error: { code: 'UNPROCESSABLE_NO_MODEL', message: 'no model resolver is wired for workflow assist' } },
    ])
    const failing: ResolveModel = async () => {
      throw Object.assign(new Error('no default model'), { code: 'UNPROCESSABLE_NO_MODEL' })
    }
    const events2 = await collect(runWorkflowAssist(REQUEST, depsOf(failing), new AbortController().signal))
    expect(events2[0]).toMatchObject({ type: 'error', error: { code: 'UNPROCESSABLE_NO_MODEL' } })
  })

  it('resolves the settings default (undefined) when the request carries no model', async () => {
    const { resolve, requested } = pickingModel({ default: textPort('默认模型的回答') })
    const events = await collect(runWorkflowAssist(REQUEST, depsOf(resolve), new AbortController().signal))
    expect(requested).toEqual([undefined])
    expect(events).toEqual([
      { type: 'assist.delta', text: '默认模型的回答' },
      { type: 'assist.done' },
    ])
  })

  it("streams through the chat resolved for the request's model id", async () => {
    const { resolve, requested } = pickingModel({
      default: textPort('默认模型的回答'),
      m_picked: textPort('picked 的回答'),
    })
    const events = await collect(
      runWorkflowAssist({ ...REQUEST, model: 'm_picked' }, depsOf(resolve), new AbortController().signal),
    )
    expect(requested).toEqual(['m_picked'])
    // The picked port's stream is the answer — not the default port's.
    expect(events).toEqual([
      { type: 'assist.delta', text: 'picked 的回答' },
      { type: 'assist.done' },
    ])
  })

  it('ends the generator quietly when the signal aborts mid-stream', async () => {
    const controller = new AbortController()
    const port: ChatPort = {
      async *stream(_request, signal) {
        yield { type: 'text.delta', delta: 'a' }
        // The model call only ends on abort — settled immediately when the
        // signal already fired before the await began.
        await new Promise<void>((resolve) => {
          if (signal.aborted) {
            resolve()
            return
          }
          signal.addEventListener('abort', () => resolve(), { once: true })
        })
      },
    }
    const resolve: ResolveModel = async () => ({ chat: port, modelId: 'm-alpha', providerId: 'p_alpha' })
    const iterator = runWorkflowAssist(REQUEST, depsOf(resolve), controller.signal)
    const first = await iterator.next()
    expect(first.value).toEqual({ type: 'assist.delta', text: 'a' })
    controller.abort()
    const second = await iterator.next()
    expect(second.done).toBe(true)
  })
})

/** The tool_result text the second round carries back to the model. */
function secondRoundToolText(requests: ChatRequest[]): string {
  const message = requests[1]?.messages.find((candidate) => candidate.role === 'tool')
  const part = message?.content[0]
  return part !== undefined && part.type === 'tool_result' && part.content[0]?.type === 'text' ? part.content[0].text : ''
}

/** The tool_result text answering one call id. */
function lastToolText(requests: ChatRequest[], callId: string): string {
  for (const request of requests) {
    for (const message of request.messages) {
      if (message.role !== 'tool') continue
      const part = message.content[0]
      if (part !== undefined && part.type === 'tool_result' && part.callId === callId) {
        return part.content[0]?.type === 'text' ? part.content[0].text : ''
      }
    }
  }
  return ''
}
