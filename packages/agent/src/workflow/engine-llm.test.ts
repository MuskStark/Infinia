import type { ChatEvent, ChatPort, ChatRequest, Event } from '@infinia/v2-protocol'
import { describe, expect, it } from 'vitest'
import { z } from 'zod'

import { findRunFrame, makeRecord, newRig, stepFrame, frameLabel } from './engine-rig.js'
import type { ResolveModel } from './engine-llm.js'
import type { Tool } from '../tools/types.js'

/**
 * The `llm` step body (S-10 R26〔2026-12-15 补〕) and the R27 condition
 * operators at the engine level: template-rendered prompt/system through the
 * injected ChatPort seam, `{text}`/`{text, data}` outputs, `run.usage` frames
 * with the billed model (R22), `LLM_OUTPUT_INVALID` applying `onFailure`,
 * timeouts/cancel as for tool steps, and no approval pause.
 */

const ANSWER: ChatEvent[] = [
  { type: 'text.delta', delta: 'ANSWER' },
  { type: 'finish', reason: 'stop' },
]

const E22_GRAPH = {
  nodes: [
    { id: 'start', type: 'start', inputs: [{ id: 'topic', type: 'string', label: 't', required: true }] },
    { id: 'read', type: 'tool', tool: 'read-source', params: { path: 'n.txt' } },
    {
      id: 'ask',
      type: 'llm',
      prompt: 'Topic {{input.topic}}, source says {{nodes.read.output.content}}',
      system: 'Be terse.',
      temperature: 1,
    },
    { id: 'save', type: 'tool', tool: 'write-sink', params: { path: 'out.md', content: '{{nodes.ask.output.text}}' } },
  ],
  edges: [
    { from: 'start', to: 'read' },
    { from: 'read', to: 'ask' },
    { from: 'ask', to: 'save' },
  ],
}

const E23_SCHEMA = {
  type: 'object',
  required: ['title'],
  properties: { title: { type: 'string' }, score: { type: 'number' } },
}

const E23_GRAPH = {
  nodes: [
    { id: 'start', type: 'start', inputs: [] },
    { id: 'ask', type: 'llm', prompt: 'Return JSON', responseSchema: E23_SCHEMA },
    { id: 'save', type: 'tool', tool: 'write-sink', params: { path: 'out.md', content: '{{nodes.ask.output.data.title}}' } },
  ],
  edges: [
    { from: 'start', to: 'ask' },
    { from: 'ask', to: 'save' },
  ],
}

const E25_GRAPH = {
  nodes: [
    { id: 'start', type: 'start', inputs: [] },
    {
      id: 'ask',
      type: 'llm',
      prompt: 'Return JSON',
      responseSchema: E23_SCHEMA,
      onFailure: { goto: 'fallback' },
    },
    { id: 'fallback', type: 'tool', tool: 'write-sink', params: { path: 'fallback.txt', content: 'f' } },
  ],
  edges: [
    { from: 'start', to: 'ask' },
    { from: 'ask', to: 'fallback' },
  ],
}

const E24_GRAPH = {
  nodes: [
    { id: 'start', type: 'start', inputs: [{ id: 'flag', type: 'object', label: 'f' }] },
    { id: 'gate', type: 'condition', expr: { left: '{{input.flag}}', op: 'not_exists' } },
    { id: 'missing', type: 'tool', tool: 'write-sink', params: { path: 'missing.txt', content: 'm' } },
    { id: 'present', type: 'tool', tool: 'write-sink', params: { path: 'present.txt', content: 'p' } },
  ],
  edges: [
    { from: 'start', to: 'gate' },
    { from: 'gate', fromPort: 'then', to: 'missing' },
    { from: 'gate', fromPort: 'else', to: 'present' },
  ],
}

/** A scripted port: one script entry per stream; Errors throw, arrays play. */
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

/** A port that only unblocks when its signal aborts (timeout/cancel tests). */
function hangingModel(): ResolveModel {
  const port: ChatPort = {
    async *stream(_request, signal) {
      await new Promise<void>((resolve) => {
        signal.addEventListener('abort', () => resolve(), { once: true })
      })
      yield { type: 'finish', reason: 'stop' } as ChatEvent
    },
  }
  return async () => ({ chat: port, modelId: 'm-alpha', providerId: 'p_alpha' })
}

/** A rig tool whose output is JSON null — the `exists`/`not_exists` operand. */
const nullSource: Tool<Record<string, never>> = {
  name: 'null-source',
  description: 'completes with a null output',
  inputSchema: z.object({}),
  capability: { effect: 'read', scope: 'workspace' },
  execute: () => Promise.resolve({ ok: true, output: null }),
}

const wait = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))

function usages(frames: readonly Event[]): Event[] {
  return frames.filter((frame) => frame.type === 'run.usage')
}

describe('engine — llm steps (S-10 R26)', () => {
  it('renders prompt/system through templates, sends them to the chat port and outputs {text} (E22)', async () => {
    const model = scriptedModel([ANSWER])
    const rig = newRig({ resolveModel: model.resolve })
    const record = await makeRecord(rig.runStore, E22_GRAPH, { input: { topic: 'llama' } })
    await rig.engine.execute(record)

    const fold = await rig.runStore.fold(record.id)
    expect(fold?.status).toBe('completed')
    expect(fold?.steps.get('ask')?.output).toEqual({ text: 'ANSWER' })
    // The rendered prompt (nested reference + literals) and the system text.
    expect(model.requests).toEqual([
      {
        messages: [
          { role: 'system', content: [{ type: 'text', text: 'Be terse.' }] },
          { role: 'user', content: [{ type: 'text', text: 'Topic llama, source says 7' }] },
        ],
        temperature: 1,
      },
    ])
    // Downstream references {{nodes.ask.output.text}} (R26).
    expect(rig.sink.writes).toEqual([{ path: 'out.md', content: 'ANSWER' }])
  })

  it('parses a fenced answer against responseSchema and records run.usage with the model (E23, R22)', async () => {
    const model = scriptedModel([
      [
        { type: 'text.delta', delta: '```json\n{"title":"Weekly","score":5}\n```' },
        { type: 'usage', usage: { inputTokens: 120, outputTokens: 45 } },
        { type: 'finish', reason: 'stop' },
      ],
    ])
    const rig = newRig({ resolveModel: model.resolve })
    const record = await makeRecord(rig.runStore, E23_GRAPH)
    await rig.engine.execute(record)

    const fold = await rig.runStore.fold(record.id)
    expect(fold?.status).toBe('completed')
    expect(fold?.steps.get('ask')?.output).toEqual({ text: '```json\n{"title":"Weekly","score":5}\n```', data: { title: 'Weekly', score: 5 } })
    expect(rig.sink.writes).toEqual([{ path: 'out.md', content: 'Weekly' }])
    const usagesOfRun = usages(rig.frames)
    expect(usagesOfRun).toEqual([
      expect.objectContaining({
        type: 'run.usage',
        sessionId: record.id,
        turnId: null,
        payload: { runId: record.id, inputTokens: 120, outputTokens: 45, modelId: 'm-alpha' },
      }),
    ])
    // The usage frame precedes the step's completed frame (S-10 R22).
    const order = rig.frames.map(frameLabel)
    expect(order.indexOf('run.usage')).toBeLessThan(order.indexOf('step:ask:completed'))
  })

  it('fails LLM_OUTPUT_INVALID on a non-JSON answer and applies the goto (E25)', async () => {
    const model = scriptedModel([[{ type: 'text.delta', delta: 'no JSON here' }, { type: 'finish', reason: 'stop' }]])
    const rig = newRig({ resolveModel: model.resolve })
    const record = await makeRecord(rig.runStore, E25_GRAPH)
    await rig.engine.execute(record)

    const fold = await rig.runStore.fold(record.id)
    expect(fold?.status).toBe('completed')
    expect(fold?.steps.get('ask')?.status).toBe('failed')
    expect(stepFrame(rig.frames, 'fallback', 'completed')).toBeDefined()
    expect(rig.sink.writes).toEqual([{ path: 'fallback.txt', content: 'f' }])
  })

  it('fails the run when the answer misses the schema and onFailure keeps its default stop', async () => {
    const model = scriptedModel([[{ type: 'text.delta', delta: '{"score":"high"}' }, { type: 'finish', reason: 'stop' }]])
    const rig = newRig({ resolveModel: model.resolve })
    const record = await makeRecord(rig.runStore, {
      ...E23_GRAPH,
      nodes: E23_GRAPH.nodes.slice(0, 2),
      edges: [E23_GRAPH.edges[0] ?? { from: 'start', to: 'ask' }],
    })
    await rig.engine.execute(record)

    const fold = await rig.runStore.fold(record.id)
    expect(fold?.status).toBe('failed')
    const persisted = await rig.runStore.get(record.id)
    expect(persisted?.error?.code).toBe('STEP_FAILED')
    expect(persisted?.error?.message).toContain('ask')
    expect(persisted?.error?.message).toContain('LLM_OUTPUT_INVALID')
    expect(persisted?.error?.message).toContain('title')
  })

  it('propagates the provider error code when the stream throws', async () => {
    const failure = Object.assign(new Error('gateway 502'), { code: 'UPSTREAM_PROVIDER_FAILED' })
    const model = scriptedModel([failure])
    const rig = newRig({ resolveModel: model.resolve })
    const record = await makeRecord(rig.runStore, {
      nodes: [
        { id: 'start', type: 'start', inputs: [] },
        { id: 'ask', type: 'llm', prompt: 'p' },
      ],
      edges: [{ from: 'start', to: 'ask' }],
    })
    await rig.engine.execute(record)

    const persisted = await rig.runStore.get(record.id)
    expect(await foldStatus(rig, record.id)).toBe('failed')
    expect(persisted?.error?.message).toContain('UPSTREAM_PROVIDER_FAILED')
    expect(stepFrame(rig.frames, 'ask', 'failed')).toBeDefined()
  })

  it('fails UNPROCESSABLE_NO_MODEL when no model resolver is wired or it throws', async () => {
    const bare = newRig() // no resolveModel dep
    const bareRecord = await makeRecord(bare.runStore, {
      nodes: [
        { id: 'start', type: 'start', inputs: [] },
        { id: 'ask', type: 'llm', prompt: 'p' },
      ],
      edges: [{ from: 'start', to: 'ask' }],
    })
    await bare.engine.execute(bareRecord)
    const bareError = (await bare.runStore.get(bareRecord.id))?.error
    expect(bareError?.message).toContain('UNPROCESSABLE_NO_MODEL')

    const failing = scriptedModel([Object.assign(new Error('unset'), { code: 'UNPROCESSABLE_NO_MODEL' })])
    const rig = newRig({ resolveModel: failing.resolve })
    const record = await makeRecord(rig.runStore, {
      nodes: [
        { id: 'start', type: 'start', inputs: [] },
        { id: 'ask', type: 'llm', prompt: 'p' },
      ],
      edges: [{ from: 'start', to: 'ask' }],
    })
    await rig.engine.execute(record)
    expect((await rig.runStore.get(record.id))?.error?.message).toContain('UNPROCESSABLE_NO_MODEL')
  })

  it('times out a hung stream with STEP_TIMEOUT (R13/R26)', async () => {
    const rig = newRig({ resolveModel: hangingModel() })
    const record = await makeRecord(rig.runStore, {
      nodes: [
        { id: 'start', type: 'start', inputs: [] },
        { id: 'ask', type: 'llm', prompt: 'p', timeoutMs: 1000 },
      ],
      edges: [{ from: 'start', to: 'ask' }],
    })
    void rig.engine.execute(record)
    await wait(10)
    rig.clock.advance(1000)
    await wait(20)

    expect(await rig.runStore.fold(record.id).then((fold) => fold?.status)).toBe('failed')
    expect(stepFrame(rig.frames, 'ask', 'failed')).toBeDefined()
    expect((await rig.runStore.get(record.id))?.error?.message).toContain('timed out')
    expect(findRunFrame(rig.frames, 'completed')).toBeUndefined()
  })

  it('cancel aborts the in-flight stream and closes the run cancelled', async () => {
    const rig = newRig({ resolveModel: hangingModel() })
    const record = await makeRecord(rig.runStore, {
      nodes: [
        { id: 'start', type: 'start', inputs: [] },
        { id: 'ask', type: 'llm', prompt: 'p' },
      ],
      edges: [{ from: 'start', to: 'ask' }],
    })
    void rig.engine.execute(record)
    await wait(10)
    await rig.engine.cancel(record.id)

    expect(await rig.runStore.fold(record.id).then((fold) => fold?.status)).toBe('cancelled')
    expect(stepFrame(rig.frames, 'ask', 'skipped')).toBeDefined()
  })

  it('runs without an approval pause even under the read-only sandbox (R26)', async () => {
    const model = scriptedModel([ANSWER])
    const rig = newRig({ resolveModel: model.resolve })
    const record = await makeRecord(rig.runStore, {
      nodes: [
        { id: 'start', type: 'start', inputs: [] },
        { id: 'ask', type: 'llm', prompt: 'p' },
      ],
      edges: [{ from: 'start', to: 'ask' }],
    }, { sandbox: 'read-only' })
    await rig.engine.execute(record)

    expect(rig.frames.find((frame) => frame.type === 'approval.requested')).toBeUndefined()
    expect(await foldStatus(rig, record.id)).toBe('completed')
    expect(await foldStep(rig, record.id, 'ask')).toBe('completed')
  })
})

describe('engine — new condition operators at run time (E24, R27)', () => {
  it('not_exists walks then when the input value is null', async () => {
    const rig = newRig({ extraTools: [nullSource] })
    const record = await makeRecord(rig.runStore, E24_GRAPH, { input: { flag: null } })
    await rig.engine.execute(record)

    const fold = await rig.runStore.fold(record.id)
    expect(fold?.status).toBe('completed')
    expect(fold?.steps.get('gate')?.output).toEqual({ branch: 'then' })
    expect(rig.sink.writes).toEqual([{ path: 'missing.txt', content: 'm' }])
    expect(stepFrame(rig.frames, 'present', 'skipped')).toBeDefined()
  })

  it('starts_with gates the notify branch on the rendered prefix', async () => {
    const rig = newRig()
    const graph = {
      nodes: [
        { id: 'start', type: 'start', inputs: [{ id: 'title', type: 'string', label: 't' }] },
        { id: 'gate', type: 'condition', expr: { left: '{{input.title}}', op: 'starts_with', right: 'urgent' } },
        { id: 'notify', type: 'tool', tool: 'write-sink', params: { path: 'notify.txt', content: 'n' } },
        { id: 'calm', type: 'tool', tool: 'write-sink', params: { path: 'calm.txt', content: 'c' } },
      ],
      edges: [
        { from: 'start', to: 'gate' },
        { from: 'gate', fromPort: 'then', to: 'notify' },
        { from: 'gate', fromPort: 'else', to: 'calm' },
      ],
    }
    const record = await makeRecord(rig.runStore, graph, { input: { title: 'urgent: server down' } })
    await rig.engine.execute(record)
    expect(rig.sink.writes).toEqual([{ path: 'notify.txt', content: 'n' }])
  })
})

async function foldStatus(rig: ReturnType<typeof newRig>, runId: string): Promise<string | undefined> {
  return (await rig.runStore.fold(runId))?.status
}

async function foldStep(rig: ReturnType<typeof newRig>, runId: string, stepId: string): Promise<string | undefined> {
  return (await rig.runStore.fold(runId))?.steps.get(stepId)?.status
}
