/// <reference types="node" />

import { describe, expect, it } from 'vitest'

import { FakeClock, FakeStorePort } from '@infinia/v2-protocol'
import type { ChatPort, ChatRequest, Event } from '@infinia/v2-protocol'
import { MemoryService, SettingsService } from '@infinia/v2-agent'

import {
  appendExtractionNames,
  chatMemoryExtractorPort,
  extractionLedgerKey,
  readExtractionNames,
  turnTranscript,
  wireMemoryExtraction,
} from './memory-extraction.js'

/**
 * Host memory-extraction wiring tests (specs/memory/SPEC.md R13/R14, card
 * C29): the ChatPort-backed extractor issues ONE no-tools request, the
 * transcript builder keeps user inputs + assistant finals only, the name
 * ledger round-trips, and the full wiring stores extracted entries through
 * `MemoryService`.
 */

const TS = '2026-12-04T00:00:00.000Z'

/** A ChatPort double that records requests and answers with scripted deltas. */
function scriptChatPort(deltas: readonly string[]): { port: ChatPort; requests: ChatRequest[] } {
  const requests: ChatRequest[] = []
  const port: ChatPort = {
    async *stream(request: ChatRequest) {
      requests.push(request)
      for (const delta of deltas) yield { type: 'text.delta', delta }
      yield { type: 'finish', reason: 'stop' }
    },
  }
  return { port, requests }
}

function envelope(type: Event['type'], sessionId: string, turnId: string, seq: number): Event {
  return {
    seq,
    ts: TS,
    sessionId,
    turnId,
    type,
    ...(type === 'turn.completed'
      ? { payload: { turnId, usage: { inputTokens: 1, outputTokens: 1 } } }
      : type === 'turn.failed'
        ? { payload: { turnId, error: { code: 'X', message: 'x' } } }
        : { payload: { turnId } }),
  } as Event
}

describe('chatMemoryExtractorPort', () => {
  it('R13: issues one request with no tools and returns the concatenated text', async () => {
    const { port, requests } = scriptChatPort(['Hello ', 'world'])
    const extractor = chatMemoryExtractorPort(async () => port)
    const text = await extractor.summarize('EXTRACT_PROMPT', new AbortController().signal)
    expect(text).toBe('Hello world')
    expect(requests).toHaveLength(1)
    const request = requests[0]
    if (request === undefined) throw new Error('extraction request missing')
    expect(request.tools).toBeUndefined()
    expect(request.maxOutputTokens).toBe(800)
    expect(request.messages).toHaveLength(2)
    expect(request.messages[0]?.role).toBe('system')
    expect(request.messages[0]?.content[0]).toEqual({
      type: 'text',
      text: expect.stringContaining('You extract durable facts'),
    })
    expect(request.messages[1]).toEqual({ role: 'user', content: [{ type: 'text', text: 'EXTRACT_PROMPT' }] })
  })
})

describe('turnTranscript', () => {
  it('keeps the turn\'s user inputs and assistant finals, excludes everything else', () => {
    const frames: Event[] = [
      { seq: 1, ts: TS, sessionId: 's_1', turnId: 't_1', type: 'turn.started', payload: { turnId: 't_1', input: { text: 'Remember my input.' } } },
      { seq: 2, ts: TS, sessionId: 's_1', turnId: 't_1', type: 'message.delta', payload: { messageId: 'm_1', part: 'text', text: 'Hel' } },
      { seq: 3, ts: TS, sessionId: 's_1', turnId: 't_1', type: 'message.delta', payload: { messageId: 'm_1', part: 'text', text: 'lo.' } },
      { seq: 4, ts: TS, sessionId: 's_1', turnId: 't_1', type: 'message.completed', payload: { messageId: 'm_1', part: 'text' } },
      { seq: 5, ts: TS, sessionId: 's_1', turnId: 't_1', type: 'tool.call.completed', payload: { callId: 'c_1', tool: 'read-file', effect: 'read', target: 'a', durationMs: 1, summary: 'read' } },
      { seq: 6, ts: TS, sessionId: 's_1', turnId: 't_2', type: 'turn.started', payload: { turnId: 't_2', input: { text: 'Another turn.' } } },
      { seq: 7, ts: TS, sessionId: 's_1', turnId: 't_1', type: 'turn.started', payload: { turnId: 't_1', input: { text: 'Steered follow-up.' } } },
    ]
    expect(turnTranscript(frames, 't_1')).toBe(
      'User: Remember my input.\nAssistant: Hello.\nUser: Steered follow-up.',
    )
  })

  it('keeps an empty transcript when the turn has no text at all', () => {
    expect(turnTranscript([envelope('turn.started', 's_1', 't_1', 1)], 't_1')).toBe('')
  })
})

describe('extraction name ledger', () => {
  it('R14: round-trips names, normalized and deduped, newest kept within the cap', async () => {
    const store = new FakeStorePort()
    const key = extractionLedgerKey('project', '/work/a')
    expect(await readExtractionNames(store, key)).toEqual([])
    await appendExtractionNames(store, key, ['Prefers Tea!', 'prefers-tea', ''])
    expect(await readExtractionNames(store, key)).toEqual(['prefers-tea'])
    await appendExtractionNames(store, key, ['other-fact'])
    expect(await readExtractionNames(store, key)).toEqual(['prefers-tea', 'other-fact'])
    const globalKey = extractionLedgerKey('global', null)
    expect(globalKey).not.toBe(key)
  })
})

describe('wireMemoryExtraction', () => {
  it('stores a completed turn\'s facts through MemoryService and records the ledger', async () => {
    const store = new FakeStorePort()
    const settings = new SettingsService({ store, system: { dataDir: '/data', version: '1.0.0' } })
    const memory = new MemoryService({ store, clock: new FakeClock(), workspaceRoot: async () => '/work/a' })
    const { port, requests } = scriptChatPort([
      '[{"type":"user","name":"Prefers Tea!","text":"The user prefers tea."}]',
    ])
    const busHandlers: Array<(event: Event) => void> = []
    const wired = wireMemoryExtraction({
      bus: { subscribe: (handler) => {
        busHandlers.push(handler)
        return () => {
          busHandlers.splice(busHandlers.indexOf(handler), 1)
        }
      } },
      store,
      memory,
      settings,
      providers: {
        resolveChat: async () => ({ port, modelId: 'm', providerId: 'p', contextWindow: 1, maxOutput: 1, reasoning: false, compat: [] }),
      },
      sessions: { get: () => ({ model: 'm' }) },
      workspaceService: { get: async () => ({ rootPath: '/work/a', name: 'a' }) },
    })
    // The finished turn's frames (user input + the assistant's final text).
    await store.append('s_1', { ts: TS, sessionId: 's_1', turnId: 't_1', type: 'turn.started', payload: { turnId: 't_1', input: { text: 'Remember: I prefer tea.' } } })
    await store.append('s_1', { ts: TS, sessionId: 's_1', turnId: 't_1', type: 'message.delta', payload: { messageId: 'm_1', part: 'text', text: 'Noted.' } })
    await store.append('s_1', { ts: TS, sessionId: 's_1', turnId: 't_1', type: 'message.completed', payload: { messageId: 'm_1', part: 'text' } })
    for (const handler of busHandlers) handler(envelope('turn.completed', 's_1', 't_1', 1))
    await wired.scheduler.whenIdle()
    wired.dispose()

    // One extraction request, no tools; the entry landed in the project scope.
    expect(requests).toHaveLength(1)
    expect(requests[0]?.tools).toBeUndefined()
    const page = await memory.list({ scope: 'project' })
    expect(page.items).toHaveLength(1)
    expect(page.items[0]?.scope).toBe('project')
    expect(page.items[0]?.workspaceRoot).toBe('/work/a')
    expect(page.items[0]?.text).toBe('The user prefers tea.')
    expect(await readExtractionNames(store, extractionLedgerKey('project', '/work/a'))).toEqual(['prefers-tea'])
  })

  it('failed turns never trigger and dispose stops the subscription', async () => {
    const store = new FakeStorePort()
    const settings = new SettingsService({ store, system: { dataDir: '/data', version: '1.0.0' } })
    const memory = new MemoryService({ store, clock: new FakeClock(), workspaceRoot: async () => '/work/a' })
    const { port, requests } = scriptChatPort(['[]'])
    const busHandlers: Array<(event: Event) => void> = []
    const wired = wireMemoryExtraction({
      bus: { subscribe: (handler) => {
        busHandlers.push(handler)
        return () => undefined
      } },
      store,
      memory,
      settings,
      providers: {
        resolveChat: async () => ({ port, modelId: 'm', providerId: 'p', contextWindow: 1, maxOutput: 1, reasoning: false, compat: [] }),
      },
      sessions: { get: () => ({ model: 'm' }) },
      workspaceService: { get: async () => ({ rootPath: '/work/a', name: 'a' }) },
    })
    for (const handler of busHandlers) handler(envelope('turn.failed', 's_1', 't_1', 1))
    await wired.scheduler.whenIdle()
    wired.dispose()
    expect(requests).toHaveLength(0)
    expect((await memory.list({ scope: 'project' })).items).toHaveLength(0)
  })
})
