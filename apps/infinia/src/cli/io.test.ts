/// <reference types="node" />
import { EventEmitter } from 'node:events'

import { describe, expect, it, vi } from 'vitest'

import { nodeIo, type CliProcessStreams } from './serve.js'

/*
 * The real process output (spec specs/cli R1): a closed pipe ends the command
 * quietly. `infinia cloud admin list | head -1` is a normal way to read a
 * listing; before the guard the next write surfaced as an unhandled EPIPE and
 * the process died with a stack trace.
 */

/** A stand-in for a process stream: records writes, lets the test raise stream errors. */
function fakeStream(isTTY: false): EventEmitter & { write: ReturnType<typeof vi.fn>; isTTY: false } {
  const stream = new EventEmitter() as unknown as EventEmitter & { write: ReturnType<typeof vi.fn>; isTTY: false }
  stream.write = vi.fn()
  stream.isTTY = isTTY
  return stream
}

function streams(stdout: ReturnType<typeof fakeStream>, stderr: ReturnType<typeof fakeStream>): CliProcessStreams {
  return { stdout: stdout as unknown as NodeJS.WriteStream, stderr: stderr as unknown as NodeJS.WriteStream, stdin: { isTTY: false } }
}

describe('nodeIo', () => {
  it('writes results to stdout and diagnostics to stderr, one line each', () => {
    const stdout = fakeStream(false)
    const stderr = fakeStream(false)
    const io = nodeIo(streams(stdout, stderr), () => undefined)
    io.out('app.infinia.a\tpublished')
    io.err('infinia: package not found')
    expect(stdout.write).toHaveBeenCalledWith('app.infinia.a\tpublished\n')
    expect(stderr.write).toHaveBeenCalledWith('infinia: package not found\n')
    expect(io.interactive).toBe(false)
  })

  it('ends quietly when the reader of a listing closes the pipe (EPIPE)', () => {
    const stdout = fakeStream(false)
    const exit = vi.fn()
    nodeIo(streams(stdout, fakeStream(false)), exit)
    stdout.emit('error', Object.assign(new Error('write EPIPE'), { code: 'EPIPE' }))
    expect(exit).toHaveBeenCalledTimes(1)
    expect(exit).toHaveBeenCalledWith(0)
  })

  it('still raises any other stream error, and guards each stream once', () => {
    const stdout = fakeStream(false)
    const exit = vi.fn()
    nodeIo(streams(stdout, fakeStream(false)), exit)
    // A second IO over the same streams must not stack a second listener.
    nodeIo(streams(stdout, fakeStream(false)), exit)
    expect(stdout.listenerCount('error')).toBe(1)
    expect(() => stdout.emit('error', new Error('disk full'))).toThrow('disk full')
    expect(exit).not.toHaveBeenCalled()
  })
})
