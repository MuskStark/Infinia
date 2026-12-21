import { describe, expect, it } from 'vitest'

import { FakeClock, FakeStorePort } from '@infinia/v2-protocol'

import { HISTORY_KEY_PREFIX, QrsyncHistory, truncateFileName } from './qrsync-history.js'

/**
 * The history row rules (specs/qrsync R10): file names truncate to 500
 * UTF-16 code units without splitting a surrogate pair, `sha256` is
 * lowercased before storage, rows live under `qrsync.history.<id>`, and
 * `list` answers newest first with the stored fields intact.
 */

describe('truncateFileName (R10)', () => {
  it('keeps names at or under 500 code units whole', () => {
    expect(truncateFileName('short.txt')).toBe('short.txt')
    expect(truncateFileName('a'.repeat(500))).toHaveLength(500)
    expect(truncateFileName('a'.repeat(501))).toHaveLength(500)
  })

  it('never splits a surrogate pair at the boundary', () => {
    // 499 ASCII chars + one emoji (2 code units): cutting at 500 would split it.
    const name = `${'a'.repeat(499)}👍 tail`
    const cut = truncateFileName(name)
    expect(cut.length).toBeLessThanOrEqual(500)
    expect(Array.from(cut).at(-1)).not.toBe('\u{1F44D}'.at(-1))
    expect(cut).toBe('a'.repeat(499))
  })
})

describe('QrsyncHistory (R10)', () => {
  it('stores rows under qrsync.history.<id>, lowercasing sha256, and lists newest first', async () => {
    const store = new FakeStorePort()
    const clock = new FakeClock()
    let counter = 0
    const history = new QrsyncHistory(store, () => `h${String((counter += 1)).padStart(4, '0')}`, () => clock.now())

    const first = await history.record({ direction: 'send', fileName: 'a.txt', size: 3, chunks: 1, sha256: 'ABCDEF' })
    clock.advance(1000)
    await history.record({ direction: 'receive', fileName: 'b.txt', size: 5, chunks: 2, sha256: 'abcdef', source: 'screen', durationMs: 120 })

    const keys = await store.list(HISTORY_KEY_PREFIX)
    expect(keys.length).toBe(2)
    expect(keys.every((key) => key.startsWith(HISTORY_KEY_PREFIX))).toBe(true)
    expect(first.sha256).toBe('abcdef')

    const listed = await history.list(50, 0)
    expect(listed.total).toBe(2)
    expect(listed.items[0]).toMatchObject({ direction: 'receive', fileName: 'b.txt', source: 'screen', durationMs: 120 })
    expect(listed.items[1]).toMatchObject({ direction: 'send', fileName: 'a.txt' })
    // Rows carry no extra fields beyond R10's shape.
    expect(Object.keys(listed.items[1] ?? {}).sort()).toEqual([
      'chunks',
      'createdAt',
      'direction',
      'fileName',
      'id',
      'sha256',
      'size',
    ])

    expect(await history.delete(listed.items[0]?.id ?? '')).toBe(true)
    expect(await history.delete(listed.items[0]?.id ?? '')).toBe(false)
    expect((await history.list(50, 0)).total).toBe(1)
  })

  it('applies offset and limit for the paging window', async () => {
    const store = new FakeStorePort()
    const clock = new FakeClock()
    let counter = 0
    const history = new QrsyncHistory(store, () => `h${String((counter += 1)).padStart(4, '0')}`, () => clock.now())
    for (let i = 0; i < 3; i += 1) {
      await history.record({ direction: 'send', fileName: `f${i}.txt`, size: i, chunks: 1, sha256: 'aa' })
      clock.advance(1000)
    }
    const paged = await history.list(1, 1)
    expect(paged.total).toBe(3)
    expect(paged.items.map((item) => item.fileName)).toEqual(['f1.txt'])
  })
})
