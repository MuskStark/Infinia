import { describe, expect, it } from 'vitest'

import { FakeLogger } from '@infinia/v2-protocol'
import type { ComputerEffect } from '@infinia/v2-protocol'

import { COMPUTER_ERROR_CODES, ComputerInputSchema, createComputerTool } from './index.js'
import type { ComputerInput } from './index.js'
import { FakeComputerPort, NOTES_APP, fullObservation, makeComputerContext, makeObservation, sessionIdOf } from './testing.js'
import type { ToolResult } from '../types.js'

/**
 * The lifecycle rules of specs/computer/SPEC.md beyond the E1–E9 examples:
 * R5 unsupported gate, R6 resolution precedence, R7 reference invalidation,
 * R8 session reuse/refresh/release, R12 tree cap, R13 declarations, R14
 * cleanup, R15 thrown-error mapping.
 */

function parse(input: Record<string, unknown>): ComputerInput {
  return ComputerInputSchema.parse(input)
}

function errorOf(result: ToolResult): { code: string; message: string; effect?: ComputerEffect } {
  if (result.ok) throw new Error('expected the tool to fail')
  return result.error as { code: string; message: string; effect?: ComputerEffect }
}

function outputOf(result: ToolResult): unknown {
  if (!result.ok) throw new Error('expected the tool to succeed')
  return result.output
}

describe('R5: the OS permission gate', () => {
  it('fails a runtime action with COMPUTER_UNSUPPORTED when the platform is unsupported', async () => {
    const port = new FakeComputerPort()
    port.statusResult = { platform: 'unsupported', reason: 'macOS 13 is below the minimum of 14', permissions: [], capabilities: [] }
    const tool = createComputerTool(port)
    const error = errorOf(await tool.execute(parse({ action: 'observe', app: 'Notes' }), makeComputerContext()))
    expect(error.code).toBe(COMPUTER_ERROR_CODES.unsupported)
    expect(error.message).toContain('macOS 13')
    expect(port.calls.listApps).toBe(0)
  })

  it('lists every missing permission label and never gates status itself', async () => {
    const port = new FakeComputerPort()
    port.statusResult = {
      platform: 'mac',
      permissions: [
        { id: 'accessibility', label: 'accessibility', status: 'denied' },
        { id: 'screenRecording', label: 'screen recording', status: 'unknown' },
      ],
      capabilities: [],
    }
    const tool = createComputerTool(port)
    const error = errorOf(await tool.execute(parse({ action: 'observe', app: 'Notes' }), makeComputerContext()))
    expect(error.code).toBe(COMPUTER_ERROR_CODES.permissionRequired)
    expect(error.message).toContain('accessibility')
    expect(error.message).toContain('screen recording')
    const status = outputOf(await tool.execute(parse({ action: 'status' }), makeComputerContext())) as Record<string, unknown>
    expect(status.platform).toBe('mac')
    expect(status.action).toBe('status')
    expect(port.calls.status).toBe(2)
  })
})

describe('R6: app resolution', () => {
  it('resolves by bundle id first, then exact name, then case-insensitive name', async () => {
    const port = new FakeComputerPort()
    port.apps = [NOTES_APP, { id: 'app-notes-clone', name: 'notes clone' }]
    const tool = createComputerTool(port)
    // Separate Infinia sessions so every observe opens its own app session.
    await tool.execute(parse({ action: 'observe', app: 'com.apple.notes' }), makeComputerContext({ sessionId: 's-a' }))
    await tool.execute(parse({ action: 'observe', app: 'Notes' }), makeComputerContext({ sessionId: 's-b' }))
    await tool.execute(parse({ action: 'observe', app: 'NOTES' }), makeComputerContext({ sessionId: 's-c' }))
    expect(port.calls.open).toEqual([NOTES_APP.id, NOTES_APP.id, NOTES_APP.id])
    expect(port.calls.listApps).toBe(3)
  })

  it('fails COMPUTER_APP_NOT_FOUND when nothing matches', async () => {
    const port = new FakeComputerPort()
    port.apps = [NOTES_APP]
    const tool = createComputerTool(port)
    const error = errorOf(await tool.execute(parse({ action: 'observe', app: 'Safari' }), makeComputerContext()))
    expect(error.code).toBe(COMPUTER_ERROR_CODES.appNotFound)
    expect(error.message).toContain('Safari')
  })
})

describe('R7: element references', () => {
  it('fails stale for element actions after a screenshot-only observation, coordinates still work', async () => {
    const port = new FakeComputerPort()
    port.observeResult = makeObservation({ tree: undefined, image: { mediaType: 'image/jpeg', width: 800, height: 600, contentBase64: 'QUJD' } })
    const tool = createComputerTool(port)
    const shared = makeComputerContext()
    await tool.execute(parse({ action: 'observe', app: 'Notes', screenshot: true, tree: false }), shared)
    const error = errorOf(await tool.execute(parse({ action: 'click', app: 'Notes', element: '12' }), shared))
    expect(error.code).toBe(COMPUTER_ERROR_CODES.staleState)
    expect(error.message).toContain('observe the app again')
    expect(port.calls.act).toEqual([])
    await tool.execute(parse({ action: 'click', app: 'Notes', x: 120, y: 80, button: 'right', count: 2 }), shared)
    expect(port.calls.act).toEqual([
      { sessionId: sessionIdOf(NOTES_APP.id), snapshotId: 'snap-1', action: { kind: 'click', x: 120, y: 80, button: 'right', count: 2 } },
    ])
  })

  it('fails stale for coordinate, keyboard and typing actions without a prior observation', async () => {
    const port = new FakeComputerPort()
    const tool = createComputerTool(port)
    const shared = makeComputerContext()
    const codes = []
    for (const input of [
      parse({ action: 'click', app: 'Notes', x: 1, y: 2 }),
      parse({ action: 'press-key', app: 'Notes', key: 'Return' }),
      parse({ action: 'type', app: 'Notes', text: 'hi' }),
      parse({ action: 'scroll', app: 'Notes', direction: 'down', pages: 1 }),
      parse({ action: 'drag', app: 'Notes', from: { x: 1, y: 1 }, to: { x: 2, y: 2 } }),
    ]) {
      codes.push(errorOf(await tool.execute(input, shared)).code)
    }
    expect(codes).toEqual(['COMPUTER_STALE_STATE', 'COMPUTER_STALE_STATE', 'COMPUTER_STALE_STATE', 'COMPUTER_STALE_STATE', 'COMPUTER_STALE_STATE'])
  })
})

describe('R8: session lifecycle', () => {
  it('release stops the stored session and answers released:true; a release without one never stops', async () => {
    const port = new FakeComputerPort()
    const tool = createComputerTool(port)
    const shared = makeComputerContext()
    await tool.execute(parse({ action: 'observe', app: 'Notes' }), shared)
    const output = outputOf(await tool.execute(parse({ action: 'release', app: 'Notes' }), shared))
    expect(port.calls.stop).toEqual([sessionIdOf(NOTES_APP.id)])
    expect(output).toEqual({ action: 'release', app: 'Notes', released: true })
    const second = outputOf(await tool.execute(parse({ action: 'release', app: 'Notes' }), shared))
    expect(second).toEqual({ action: 'release', app: 'Notes', released: true })
    expect(port.calls.stop).toHaveLength(1)
  })

  it('a second observe reuses the stored session, and the newest snapshot wins', async () => {
    const port = new FakeComputerPort()
    port.observeResult = fullObservation({ snapshotId: 'snap-1' })
    const tool = createComputerTool(port)
    const shared = makeComputerContext()
    await tool.execute(parse({ action: 'observe', app: 'Notes' }), shared)
    port.observeResult = fullObservation({ snapshotId: 'snap-2' })
    await tool.execute(parse({ action: 'observe', app: 'Notes' }), shared)
    expect(port.calls.open).toEqual([NOTES_APP.id])
    expect(port.calls.observe).toHaveLength(2)
    await tool.execute(parse({ action: 'click', app: 'Notes', element: '12' }), shared)
    expect(port.calls.act[0]?.snapshotId).toBe('snap-2')
  })

  it('an observation returned by an action becomes the next snapshot and re-arms element references', async () => {
    const port = new FakeComputerPort()
    const tool = createComputerTool(port)
    const shared = makeComputerContext()
    await tool.execute(parse({ action: 'observe', app: 'Notes' }), shared)
    port.actResult = {
      status: 'completed',
      effect: 'applied',
      observation: makeObservation({ snapshotId: 'snap-3', tree: { text: 'window "Notes"', truncated: [] } }),
    }
    await tool.execute(parse({ action: 'click', app: 'Notes', x: 1, y: 2 }), shared)
    await tool.execute(parse({ action: 'click', app: 'Notes', element: '5' }), shared)
    expect(port.calls.act[1]).toEqual({ sessionId: sessionIdOf(NOTES_APP.id), snapshotId: 'snap-3', action: { kind: 'click', element: '5' } })
  })
})

describe('R10/R12: observation output shape', () => {
  it('caps tree.text at 24_000 characters, marks truncated, and drops the image fields for a tree-only read', async () => {
    const port = new FakeComputerPort()
    port.observeResult = makeObservation({
      snapshotId: 'snap-1',
      tree: { text: 'a'.repeat(24_001), truncated: ['elements'] },
    })
    const tool = createComputerTool(port)
    const output = outputOf(await tool.execute(parse({ action: 'observe', app: 'Notes' }), makeComputerContext())) as Record<string, unknown>
    expect(output.text).toBe('a'.repeat(24_000))
    expect(output.truncated).toEqual(['elements', 'text'])
    expect('mediaType' in output).toBe(false)
    expect('width' in output).toBe(false)
    expect(output.kind).toBe('computer-observation')
  })

  it('fails COMPUTER_OBSERVATION_UNAVAILABLE when neither tree nor image came back', async () => {
    const port = new FakeComputerPort()
    port.observeResult = makeObservation({})
    const tool = createComputerTool(port)
    const error = errorOf(await tool.execute(parse({ action: 'observe', app: 'Notes' }), makeComputerContext()))
    expect(error.code).toBe(COMPUTER_ERROR_CODES.observationUnavailable)
  })
})

describe('R13: timeout and concurrency declarations', () => {
  it('declares the 300 s ceiling and is never concurrent-safe', () => {
    const tool = createComputerTool(new FakeComputerPort())
    expect(tool.timeoutMs).toBe(300_000)
    expect(tool.concurrentSafe?.(parse({ action: 'observe', app: 'Notes' }))).toBe(false)
    expect(tool.concurrentSafe?.(parse({ action: 'status' }))).toBe(false)
  })
})

describe('R14: idle-session cleanup', () => {
  it('stops and drops other sessions idle for over 30 minutes, keeping the current session', async () => {
    const port = new FakeComputerPort()
    let now = 1_000_000_000_000
    const tool = createComputerTool(port, { now: () => now })
    await tool.execute(parse({ action: 'observe', app: 'Notes' }), makeComputerContext({ sessionId: 's-old' }))
    now += 31 * 60_000
    const log = new FakeLogger()
    await tool.execute(parse({ action: 'status' }), makeComputerContext({ sessionId: 's-new', log }))
    expect(port.calls.stop).toEqual([sessionIdOf(NOTES_APP.id)])
    // the current session's own entries are never cleaned by its own calls
    await tool.execute(parse({ action: 'status' }), makeComputerContext({ sessionId: 's-old', log }))
    expect(port.calls.stop).toHaveLength(1)
  })

  it('a dropped session must observe again; a stop failure is only logged', async () => {
    const port = new FakeComputerPort()
    let now = 1_000_000_000_000
    const tool = createComputerTool(port, { now: () => now })
    await tool.execute(parse({ action: 'observe', app: 'Notes' }), makeComputerContext({ sessionId: 's-old' }))
    now += 31 * 60_000
    port.stopError = new Error('ipc gone')
    const log = new FakeLogger()
    await tool.execute(parse({ action: 'status' }), makeComputerContext({ sessionId: 's-new', log }))
    const warns = log.entries.filter((entry) => entry.level === 'warn')
    expect(warns.length).toBeGreaterThan(0)
    expect(warns[0]?.message).toContain('up-app-notes')
    // the entry is dropped either way, so the next act fails stale
    const error = errorOf(await tool.execute(parse({ action: 'click', app: 'Notes', element: '1' }), makeComputerContext({ sessionId: 's-old' })))
    expect(error.code).toBe(COMPUTER_ERROR_CODES.staleState)
  })
})

describe('R15: thrown port errors', () => {
  it('prefixes a string code and falls back to COMPUTER_UNAVAILABLE', async () => {
    const coded = new FakeComputerPort()
    coded.observeError = Object.assign(new Error('ipc down'), { code: 'IPC_DOWN' })
    const error = errorOf(
      await createComputerTool(coded).execute(parse({ action: 'observe', app: 'Notes' }), makeComputerContext()),
    )
    expect(error.code).toBe('COMPUTER_IPC_DOWN')
    expect(error.message).toContain('ipc down')

    const plain = new FakeComputerPort()
    plain.observeError = new Error('socket died')
    const error2 = errorOf(
      await createComputerTool(plain).execute(parse({ action: 'observe', app: 'Notes' }), makeComputerContext()),
    )
    expect(error2.code).toBe(COMPUTER_ERROR_CODES.unavailable)
    expect(error2.message).toContain('socket died')
  })

  it('reads CANCELLED when the call signal aborted', async () => {
    const port = new FakeComputerPort()
    port.observeError = new Error('aborted mid-flight')
    const tool = createComputerTool(port)
    const controller = new AbortController()
    controller.abort()
    const error = errorOf(await tool.execute(parse({ action: 'observe', app: 'Notes' }), makeComputerContext({ signal: controller.signal })))
    expect(error.code).toBe(COMPUTER_ERROR_CODES.cancelled)
    expect(error.message.toLowerCase()).toContain('cancel')
  })
})
