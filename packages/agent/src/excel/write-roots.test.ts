import { describe, expect, it } from 'vitest'
import { strToU8 } from 'fflate'

import { ExcelError, runSplit } from './index.js'
import { FakeBytesFs } from './testing/fake-fs.js'
import { ROOT } from './testing/outputs.js'
import { ordersWorkbookBytes } from './testing/samples.js'

/**
 * S-23 R1 / R3 修订 and E31 / E34 (card R9.9): a split whose source and
 * output directory live under different filesystem roots — the absolute-path
 * form the builtin server addresses through the same port.
 */

const SOURCE = 'data/books/orders.xlsx'
const PLAN = { source: SOURCE, by: { mode: 'sheet' as const } }

/** Port that throws when writing one path (E12's injected failure, E34). */
class ThrowingFs extends FakeBytesFs {
  constructor(private readonly failPath: string) {
    super()
  }

  override async writeBytes(root: string, path: string, bytes: Uint8Array): Promise<{ bytesWritten: number }> {
    if (root === ROOT && path === this.failPath) {
      throw Object.assign(new Error(`disk full while writing ${path}`), { code: 'IO' })
    }
    return super.writeBytes(root, path, bytes)
  }
}

async function errorOf(run: Promise<unknown>): Promise<ExcelError> {
  try {
    await run
  } catch (error) {
    if (error instanceof ExcelError) return error
    throw error
  }
  throw new Error('expected the split to fail')
}

describe('runSplit with source and output under different roots (E31)', () => {
  it('reads the source under the source root and writes only under outputRoot', async () => {
    const fs = new FakeBytesFs()
    fs.seedBytes('/', SOURCE, ordersWorkbookBytes())
    const result = await runSplit(fs, '/', PLAN, { outputDir: 'out', outputRoot: ROOT })
    expect(result).toEqual({ outputDir: 'out', fileCount: 2, files: ['Notes.xlsx', 'Orders.xlsx'] })
    expect((await fs.stat(ROOT, 'out/Orders.xlsx'))?.kind).toBe('file')
    expect((await fs.stat(ROOT, 'out/Notes.xlsx'))?.kind).toBe('file')
    expect(fs.writtenBytes.map((call) => [call.root, call.path])).toEqual([
      [ROOT, 'out/Notes.xlsx'],
      [ROOT, 'out/Orders.xlsx'],
    ])
    // Nothing was created beside the source.
    expect(await fs.stat('/', 'data/books/split')).toBeNull()
    expect(fs.calls).not.toContain('remove')
  })

  it('the default directory sits beside the source, under the source root (R3 修订)', async () => {
    const fs = new FakeBytesFs()
    fs.seedBytes('/', SOURCE, ordersWorkbookBytes())
    const result = await runSplit(fs, '/', PLAN)
    expect(result.outputDir).toBe('data/books/split/orders')
    expect(fs.writtenBytes.every((call) => call.root === '/')).toBe(true)
    expect(fs.writtenBytes.map((call) => call.path)).toEqual([
      'data/books/split/orders/Notes.xlsx',
      'data/books/split/orders/Orders.xlsx',
    ])
  })

  it('rejects the filesystem root as outputDir with INVALID_PLAN at outputDir', async () => {
    const fs = new FakeBytesFs()
    fs.seedBytes('/', SOURCE, ordersWorkbookBytes())
    for (const outputDir of ['/', '.', '']) {
      await expect(runSplit(fs, '/', PLAN, { outputDir, outputRoot: '/' })).rejects.toMatchObject({
        code: 'INVALID_PLAN',
        details: { path: 'outputDir' },
      })
    }
    expect(fs.writtenBytes).toHaveLength(0)
  })

  it('a missing workspace still answers WORKSPACE_UNAVAILABLE for the source root', async () => {
    const fs = new FakeBytesFs()
    await expect(runSplit(fs, '', PLAN, { outputDir: 'out', outputRoot: ROOT })).rejects.toMatchObject({
      code: 'WORKSPACE_UNAVAILABLE',
    })
  })
})

describe('undo under another root (E34)', () => {
  it('restores the replaced file and removes the new one, both under outputRoot', async () => {
    const fs = new ThrowingFs('out/Notes.xlsx')
    fs.seedBytes('/', SOURCE, ordersWorkbookBytes())
    const old = strToU8('old split result')
    fs.seedBytes(ROOT, 'out/Orders.xlsx', old)
    const error = await errorOf(runSplit(fs, '/', PLAN, { outputDir: 'out', outputRoot: ROOT }))
    expect(error.code).toBe('SPLIT_FAILED')
    const restores = fs.writtenBytes.filter((call) => call.path === 'out/Orders.xlsx')
    expect(restores.at(-1)?.bytes).toEqual(old)
    expect(restores.at(-1)?.root).toBe(ROOT)
    expect(await fs.stat(ROOT, 'out/Notes.xlsx')).toBeNull()
  })

  it('prunes the directories it created under outputRoot, never under the source root', async () => {
    const fs = new ThrowingFs('tmp/xl-out/Orders.xlsx')
    fs.seedBytes('/', SOURCE, ordersWorkbookBytes())
    await errorOf(runSplit(fs, '/', PLAN, { outputDir: 'tmp/xl-out', outputRoot: ROOT }))
    expect(await fs.stat(ROOT, 'tmp/xl-out')).toBeNull()
    expect(await fs.stat(ROOT, 'tmp')).toBeNull()
    expect((await fs.stat('/', 'data/books'))?.kind).toBe('directory')
  })
})
