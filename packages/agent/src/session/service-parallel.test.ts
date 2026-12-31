/// <reference types="node" />

import { describe, expect, it } from 'vitest'

import { FakeClock, FakeExecPort, FakeHttpPort } from '@infinia/v2-protocol'
import type { ChatEvent, FileBytesReadResult, FileReadResult, FileStat, FsEntry, FsPort, FsWriteResult } from '@infinia/v2-protocol'

import { ToolRegistry } from '../tools/registry.js'
import { registerFileTools } from '../tools/files/index.js'
import { ScriptedChatPort, TURN_TEST_EPOCH } from '../turn/testing.js'
import type { ScriptedStream } from '../turn/testing.js'
import { MemoryLineStore } from './memory-store.js'
import { SessionLogService } from './service.js'
import { SessionService } from './service-orchestrator.js'

/**
 * C26 integration (specs/turn/SPEC.md「R38/R39 生产接线」(a)): the production
 * runner assembly must give the real `ToolCallRunner` seam a `judgeParallel`,
 * so one model step's consecutive concurrent-safe read calls OVERLAP through
 * the real pipeline (registry → permission decision → delaying fs port) while
 * the serial write after them still waits for the whole group. Observed at
 * the fs port itself: a read concurrency peak of 2, and the write starting
 * only after both reads ended. Without the wiring every call is serial (peak
 * 1) and the overlap assertion fails.
 */

const T0 = TURN_TEST_EPOCH

/** Real-timer delay — the fake clock must not fire these for us. */
function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms)
  })
}

/**
 * FsPort fake over in-memory strings that records start/end of every read and
 * write into a shared event list and counts read overlap (real 30 ms delays,
 * so concurrent calls genuinely interleave).
 */
class SlowFakeFs implements FsPort {
  readonly events: string[] = []
  reading = 0
  peakReads = 0

  readFile = async (root: string, path: string): Promise<FileReadResult> => {
    this.events.push(`start:read:${path}`)
    this.reading += 1
    this.peakReads = Math.max(this.peakReads, this.reading)
    await sleep(30)
    this.reading -= 1
    this.events.push(`end:read:${path}`)
    return { content: `${root} 内容 ${path}`, binary: false, truncated: false, size: 10 }
  }

  readBytes = async (root: string, path: string): Promise<FileBytesReadResult> => {
    await this.readFile(root, path)
    return { bytes: new Uint8Array(), truncated: false, size: 10 }
  }

  writeFile = async (_root: string, path: string, _content: string): Promise<FsWriteResult> => {
    this.events.push(`start:write:${path}`)
    await sleep(10)
    this.events.push(`end:write:${path}`)
    return { bytesWritten: 6 }
  }

  writeBytes = async (_root: string, path: string, _bytes: Uint8Array): Promise<FsWriteResult> => {
    this.events.push(`start:write:${path}`)
    await sleep(10)
    this.events.push(`end:write:${path}`)
    return { bytesWritten: 6 }
  }

  listDir = async (): Promise<FsEntry[]> => []
  link = async (): Promise<void> => {
    throw new Error('not implemented: link')
  }
  stat = async (): Promise<FileStat | null> => null
  normalize = async (_root: string, path: string): Promise<string> => path
  rename = async (): Promise<void> => undefined
  remove = async (): Promise<void> => undefined
}

/** One model step emitting three calls (two reads, one write), then a finish. */
function stepScript(startAt: number): ScriptedStream {
  const calls: { callId: string; name: string; argumentsText: string }[] = [
    { callId: 'c_1', name: 'read-file', argumentsText: '{"path":"a.md"}' },
    { callId: 'c_2', name: 'read-file', argumentsText: '{"path":"b.md"}' },
    { callId: 'c_3', name: 'write-file', argumentsText: '{"path":"out.md","content":"结果"}' },
  ]
  const steps: ChatEvent[] = calls.flatMap((call) => [
    { type: 'tool_call.begin', callId: call.callId, name: call.name } as ChatEvent,
    { type: 'tool_call.delta', callId: call.callId, argumentsDelta: call.argumentsText } as ChatEvent,
    { type: 'tool_call.end', callId: call.callId } as ChatEvent,
  ])
  steps.push({ type: 'finish', reason: 'tool_calls' })
  return { startAt, steps: steps.map((event) => ({ at: startAt, event })) }
}

function finalScript(startAt: number): ScriptedStream {
  return { startAt, steps: [{ at: startAt, event: { type: 'finish', reason: 'stop' } }] }
}

async function createWiredService(fs: FsPort): Promise<{ service: SessionService; chat: ScriptedChatPort }> {
  const clock = new FakeClock(T0)
  const store = new MemoryLineStore()
  const logs = new SessionLogService({ store, clock })
  const chat = new ScriptedChatPort(clock)
  const registry = new ToolRegistry()
  registerFileTools(registry)
  const service = new SessionService({
    logs,
    store,
    chat,
    clock,
    publish: () => {},
    registry,
    ports: {
      fs,
      exec: new FakeExecPort(),
      http: new FakeHttpPort(),
      store: new MemoryLineStore(),
    },
  })
  return { service, chat }
}

interface ResultView {
  callId: string
  isError: boolean
}

/** Tool results of the second model request, in history order. */
function resultsOf(chat: ScriptedChatPort): ResultView[] {
  const request = chat.requests[1]
  return (request?.messages ?? [])
    .filter((message) => message.role === 'tool')
    .flatMap((message) =>
      message.content
        .filter((part) => part.type === 'tool_result')
        .map((part) => ({ callId: part.callId, isError: part.isError === true })),
    )
}

describe('production parallel scheduling through the session service (C26, R38 接线)', () => {
  it('two read-file calls overlap and the write starts only after both finished', async () => {
    const fs = new SlowFakeFs()
    const { service, chat } = await createWiredService(fs)
    const state = await service.createSession()
    await service.update(state.id, { model: 'test-model', sandbox: 'workspace-write' })

    chat.enqueue(stepScript(T0 + 100))
    chat.enqueue(finalScript(T0 + 400))
    const outcome = await service.startTurn(state.id, { text: '读两个文件再写结果' }).then((started) => started.done)
    expect(outcome.status).toBe('completed')

    // The two reads genuinely overlapped (observed at the fs port).
    expect(fs.peakReads).toBe(2)
    // The serial write waited for the WHOLE group: both reads ended first.
    const writeStart = fs.events.indexOf('start:write:out.md')
    expect(writeStart).toBeGreaterThan(fs.events.indexOf('end:read:a.md'))
    expect(writeStart).toBeGreaterThan(fs.events.indexOf('end:read:b.md'))
    // History backfills in call order, all successful.
    expect(resultsOf(chat)).toEqual([
      { callId: 'c_1', isError: false },
      { callId: 'c_2', isError: false },
      { callId: 'c_3', isError: false },
    ])
  })
})
