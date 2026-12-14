import { describe, expect, it } from 'vitest'
import { strToU8, unzipSync } from 'fflate'

import { ExcelError, runSplit } from './index.js'
import { FakeBytesFs } from './testing/fake-fs.js'
import { ROOT } from './testing/outputs.js'
import { ordersWorkbookBytes } from './testing/samples.js'

const PLAN = { source: 'orders.xlsx', by: { mode: 'sheet' } }

/** Port that throws when writing one path (E12's injected failure). */
class ThrowingFs extends FakeBytesFs {
  constructor(private readonly failPath: string) {
    super()
  }

  override async writeBytes(
    root: string,
    path: string,
    bytes: Uint8Array,
  ): Promise<{ bytesWritten: number }> {
    if (path === this.failPath) {
      throw Object.assign(new Error(`disk full while writing ${path}`), { code: 'IO' })
    }
    return super.writeBytes(root, path, bytes)
  }
}

/** Port that aborts the split signal right after the first write (E12). */
class AbortAfterFirstFs extends FakeBytesFs {
  private writes = 0

  constructor(private readonly controller: AbortController) {
    super()
  }

  override async writeBytes(
    root: string,
    path: string,
    bytes: Uint8Array,
  ): Promise<{ bytesWritten: number }> {
    const result = await super.writeBytes(root, path, bytes)
    this.writes += 1
    if (this.writes === 1) this.controller.abort()
    return result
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

describe('runSplit replaces same-name files (E11)', () => {
  it('overwrites the pre-existing output and reports the sorted names', async () => {
    const fs = new FakeBytesFs()
    fs.seedBytes(ROOT, 'orders.xlsx', ordersWorkbookBytes())
    const old = strToU8('old split result')
    fs.seedBytes(ROOT, 'split/orders/Orders.xlsx', old)
    const result = await runSplit(fs, ROOT, PLAN)
    expect(result).toEqual({
      outputDir: 'split/orders',
      fileCount: 2,
      files: ['Notes.xlsx', 'Orders.xlsx'],
    })
    const replaced = unzipSync((await fs.readBytes(ROOT, 'split/orders/Orders.xlsx')).bytes)
    expect(replaced['xl/workbook.xml']).toBeDefined()
    const notes = unzipSync((await fs.readBytes(ROOT, 'split/orders/Notes.xlsx')).bytes)
    expect(notes['xl/workbook.xml']).toBeDefined()
  })

  it('writes into a caller-provided outputDir', async () => {
    const fs = new FakeBytesFs()
    fs.seedBytes(ROOT, 'orders.xlsx', ordersWorkbookBytes())
    const result = await runSplit(fs, ROOT, PLAN, { outputDir: 'exports/q1' })
    expect(result.outputDir).toBe('exports/q1')
    expect((await fs.stat(ROOT, 'exports/q1/Orders.xlsx'))?.kind).toBe('file')
  })
})

describe('runSplit undoes a failed write (E12, R18)', () => {
  it('restores the pre-existing bytes and fails with SPLIT_FAILED', async () => {
    const fs = new ThrowingFs('split/orders/Notes.xlsx')
    fs.seedBytes(ROOT, 'orders.xlsx', ordersWorkbookBytes())
    const old = strToU8('old split result')
    fs.seedBytes(ROOT, 'split/orders/Orders.xlsx', old)
    const error = await errorOf(runSplit(fs, ROOT, PLAN))
    expect(error.code).toBe('SPLIT_FAILED')
    expect(error.details?.cause).toBe('disk full while writing split/orders/Notes.xlsx')
    const writes = fs.writtenBytes.filter((call) => call.path === 'split/orders/Orders.xlsx')
    expect(writes.at(-1)?.bytes).toEqual(old)
    expect(await fs.stat(ROOT, 'split/orders/Notes.xlsx')).toBeNull()
  })

  it('removes the first file and reports SPLIT_CANCELLED when aborted mid-way', async () => {
    const controller = new AbortController()
    const fs = new AbortAfterFirstFs(controller)
    fs.seedBytes(ROOT, 'orders.xlsx', ordersWorkbookBytes())
    const old = strToU8('old split result')
    fs.seedBytes(ROOT, 'split/orders/Orders.xlsx', old)
    const error = await errorOf(runSplit(fs, ROOT, PLAN, { signal: controller.signal }))
    expect(error.code).toBe('SPLIT_CANCELLED')
    expect(await fs.stat(ROOT, 'split/orders/Notes.xlsx')).toBeNull()
    expect((await fs.readBytes(ROOT, 'split/orders/Orders.xlsx')).bytes).toEqual(old)
  })

  it('prunes a newly created output dir but keeps a pre-existing parent', async () => {
    const fs = new ThrowingFs('split/orders/Orders.xlsx')
    fs.seedBytes(ROOT, 'orders.xlsx', ordersWorkbookBytes())
    fs.seedDir(ROOT, 'split')
    await errorOf(runSplit(fs, ROOT, PLAN))
    expect(await fs.stat(ROOT, 'split/orders')).toBeNull()
    expect(await fs.stat(ROOT, 'split')).toEqual({ kind: 'directory', size: 0 })
  })

  it('removes every directory it had to create', async () => {
    const fs = new ThrowingFs('split/orders/Orders.xlsx')
    fs.seedBytes(ROOT, 'orders.xlsx', ordersWorkbookBytes())
    await errorOf(runSplit(fs, ROOT, PLAN))
    expect(await fs.stat(ROOT, 'split/orders')).toBeNull()
    expect(await fs.stat(ROOT, 'split')).toBeNull()
  })
})

describe('runSplit preconditions', () => {
  it('rejects an empty workspace root with WORKSPACE_UNAVAILABLE', async () => {
    const fs = new FakeBytesFs()
    await expect(runSplit(fs, '', PLAN)).rejects.toMatchObject({ code: 'WORKSPACE_UNAVAILABLE' })
  })

  it('rejects an empty or root outputDir with INVALID_PLAN at outputDir', async () => {
    const fs = new FakeBytesFs()
    fs.seedBytes(ROOT, 'orders.xlsx', ordersWorkbookBytes())
    for (const outputDir of ['', '.']) {
      await expect(runSplit(fs, ROOT, PLAN, { outputDir })).rejects.toMatchObject({
        code: 'INVALID_PLAN',
        details: { path: 'outputDir' },
      })
    }
  })

  it('surfaces plan errors before anything is written', async () => {
    const fs = new FakeBytesFs()
    fs.seedBytes(ROOT, 'orders.xlsx', ordersWorkbookBytes())
    await expect(
      runSplit(fs, ROOT, { source: 'orders.xlsx', by: { mode: 'sheet', sheets: ['Nope'] } }),
    ).rejects.toMatchObject({ code: 'UNKNOWN_SHEET' })
    expect(await fs.stat(ROOT, 'split/orders')).toBeNull()
    expect(fs.writtenBytes).toHaveLength(0)
  })
})
