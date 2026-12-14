/*
 * The store page's pure model (cards R10.22 / R10.23, specs/web R131 E249):
 * the card action over ledger + update check, the category rail's client-side
 * filter, the nav→kind mapping, and the locale formatting the meta lines use.
 */
import { describe, expect, it } from 'vitest'

import {
  CATEGORY_KEYS,
  actionOf,
  filterByCategory,
  formatDate,
  formatCount,
  kindOf,
} from './model.js'
import { makeEntry, makeInstalled, makeUpdate } from './harness.js'

const A = makeEntry({ id: 'app.infinia.a', name: '表格大师' })
const B = makeEntry({ id: 'app.infinia.b', name: '写作助手', latest: { ...A.latest, version: '1.1.0' } })

describe('actionOf (E249)', () => {
  it('offers 安装 for an entry with no ledger record', () => {
    expect(actionOf(A, [], [])).toBe('install')
  })

  it('offers 更新 when the update check has a newer version', () => {
    expect(actionOf(B, [makeInstalled({ packageId: B.id, name: B.name })], [makeUpdate({ packageId: B.id })])).toBe(
      'update',
    )
  })

  it('shows 已安装 when the ledger record is at the latest version', () => {
    expect(actionOf(B, [makeInstalled({ packageId: B.id, name: B.name, version: '1.1.0' })], [])).toBe('installed')
  })

  it('shows 本地 for a locally-installed package even with a candidate (R11)', () => {
    expect(
      actionOf(A, [makeInstalled({ packageId: A.id, name: A.name, source: 'local' })], [
        makeUpdate({ packageId: A.id }),
      ]),
    ).toBe('local')
  })
})

describe('kindOf + category filter (E249: categories never reach the query string)', () => {
  it('maps the nav selection to the kind parameter', () => {
    expect(kindOf('all')).toBeUndefined()
    expect(kindOf('mcp')).toBe('mcp')
    expect(kindOf('skill')).toBe('skill')
    expect(kindOf('installed')).toBeUndefined()
  })

  it('filters client-side by entry.category', () => {
    const items = [
      makeEntry({ id: 'app.infinia.p', name: '效率', category: 'productivity' }),
      makeEntry({ id: 'app.infinia.w', name: '写作', category: 'writing' }),
      makeEntry({ id: 'app.infinia.d', name: '数据', category: 'data' }),
    ]
    expect(filterByCategory(items, 'all')).toHaveLength(3)
    const productivity = filterByCategory(items, 'productivity')
    expect(productivity).toHaveLength(1)
    expect(productivity[0]!.id).toBe('app.infinia.p')
    expect(filterByCategory(items, 'media')).toEqual([])
  })

  it('keeps the fixed rail order with 全部 first', () => {
    expect(CATEGORY_KEYS[0]).toBe('all')
    expect(CATEGORY_KEYS).toHaveLength(7)
  })
})

describe('locale formatting (E249 pins 「6203 次下载」verbatim)', () => {
  it('formats counts without grouping', () => {
    expect(formatCount(6203, 'zh')).toBe('6203')
    expect(formatCount(6203, 'en')).toBe('6203')
    expect(formatCount(0, 'zh')).toBe('0')
  })

  it('formats dates through Intl', () => {
    expect(formatDate('2026-12-01T08:00:00.000Z', 'zh')).toMatch(/2026/)
    expect(formatDate('2026-12-01T08:00:00.000Z', 'en')).toMatch(/Dec/)
  })
})
