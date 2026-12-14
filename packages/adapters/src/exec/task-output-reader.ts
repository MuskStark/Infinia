/// <reference types="node" />

import { open } from 'node:fs/promises'

import type { TaskOutputRead, TaskOutputReader } from '@infinia/v2-protocol'

/**
 * Node implementation of `TaskOutputReader` (card C33): one byte window of a
 * task's output log, read at the requested offsets with the file's full size.
 * `offset`/`limit` are clamped into the file; a missing or unreadable file
 * rejects — the registry maps that onto `TASK_OUTPUT_UNAVAILABLE`.
 */
export function createNodeTaskOutputReader(): TaskOutputReader {
  return {
    async readSlice(outputPath: string, offsetBytes: number, limitBytes: number): Promise<TaskOutputRead> {
      const handle = await open(outputPath, 'r')
      try {
        const total = (await handle.stat()).size
        const start = Math.max(0, Math.min(Math.trunc(offsetBytes), total))
        const length = Math.max(0, Math.min(Math.trunc(limitBytes), total - start))
        if (length === 0) {
          return { text: '', totalBytes: total, truncated: start < total }
        }
        const buffer = Buffer.alloc(length)
        await handle.read(buffer, 0, length, start)
        return { text: buffer.toString('utf8'), totalBytes: total, truncated: start + length < total }
      } finally {
        await handle.close()
      }
    },
  }
}
