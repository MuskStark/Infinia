import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { IpcError } from '../ipc-contracts.js'
import { MAX_PICKED_FILE_BYTES, readPickedFiles } from './pickers.js'

/**
 * `platform:pickFiles` size cap (〔2026-12-13 补 · 代码审查〕, spec S-20 R28):
 * a chosen file is read into memory and base64-encoded for the renderer, so
 * it carries the same 20 MiB cap as an upload — checked through `stat` before
 * a single byte is read.
 */
let root: string

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'infinia-pickers-'))
})

afterEach(() => {
  rmSync(root, { recursive: true, force: true })
})

describe('readPickedFiles', () => {
  it('reads the chosen files with name, media type and base64 content', async () => {
    writeFileSync(join(root, 'note.txt'), 'hello')
    expect(await readPickedFiles([join(root, 'note.txt')])).toEqual([
      { name: 'note.txt', mediaType: 'text/plain', sizeBytes: 5, contentBase64: Buffer.from('hello').toString('base64') },
    ])
    expect(await readPickedFiles([])).toEqual([])
  })

  it('refuses a file over the cap without reading it', async () => {
    const big = join(root, 'big.bin')
    writeFileSync(big, Buffer.alloc(MAX_PICKED_FILE_BYTES + 1))
    let reads = 0
    let raised: unknown
    try {
      await readPickedFiles([big], {
        readFile: async (path) => {
          reads += 1
          throw new Error(`must not read ${path}`)
        },
      })
    } catch (error) {
      raised = error
    }
    expect(raised).toBeInstanceOf(IpcError)
    expect((raised as IpcError).code).toBe('FILE_TOO_LARGE')
    expect((raised as IpcError).message).toContain('big.bin')
    expect(reads).toBe(0)
  })

  it('accepts a file exactly at the cap', async () => {
    const edge = join(root, 'edge.bin')
    writeFileSync(edge, Buffer.alloc(MAX_PICKED_FILE_BYTES))
    const files = await readPickedFiles([edge])
    expect(files[0]?.sizeBytes).toBe(MAX_PICKED_FILE_BYTES)
  })

  it('reads nothing when one file of the selection is over the cap', async () => {
    const small = join(root, 'small.txt')
    const big = join(root, 'big.bin')
    writeFileSync(small, 'ok')
    writeFileSync(big, Buffer.alloc(MAX_PICKED_FILE_BYTES + 1))
    const read: string[] = []
    let raised: unknown
    try {
      await readPickedFiles([small, big], {
        readFile: async (path) => {
          read.push(path)
          return Buffer.from('ok')
        },
      })
    } catch (error) {
      raised = error
    }
    expect((raised as IpcError).code).toBe('FILE_TOO_LARGE')
    expect(read).toEqual([])
  })
})
