/// <reference types="node" />

import type { ChildProcess } from 'node:child_process'
import { closeSync, writeSync } from 'node:fs'

/**
 * 〔2026-12-29 补 · 安全审查〕 the background log used to be the child's own
 * file descriptor with no byte bound: one approved verbose command could
 * write at disk speed until the host disk filled. The parent now relays both
 * streams into the log and stops at `maxBytes`, appending one marker; the
 * child keeps running (it is still read, the overflow is dropped).
 */

export const BACKGROUND_LOG_MAX_BYTES = 16 * 1024 * 1024

const TRUNCATED_MARKER = '\n[infinia] output truncated: the task log reached its size limit\n'

/** Relay the child's stdout+stderr into `fd` up to `maxBytes`, then close `fd` once both streams end. */
export function relayToLog(child: ChildProcess, fd: number, maxBytes: number): void {
  let written = 0
  let overflowed = false
  let open = 2
  const take = (chunk: Buffer | string): void => {
    if (overflowed) return
    const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk, 'utf8')
    const room = maxBytes - written
    if (bytes.length > room) {
      if (room > 0) writeSync(fd, bytes.subarray(0, room))
      overflowed = true
      return
    }
    if (bytes.length > 0) writeSync(fd, bytes)
    written += bytes.length
  }
  const done = (): void => {
    open -= 1
    if (open > 0) return
    try {
      if (overflowed) writeSync(fd, TRUNCATED_MARKER)
    } finally {
      closeSync(fd)
    }
  }
  child.stdout?.on('data', take)
  child.stderr?.on('data', take)
  child.stdout?.on('end', done)
  child.stderr?.on('end', done)
  child.stdout?.resume()
  child.stderr?.resume()
}
