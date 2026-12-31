// Catalog price lookup (specs/web R169 ④, S-06 R29): against the real bundled
// registry snapshot — the same data the drawer prefills from — asserting the
// exact-currency contract (USD present, CNY absent today), the float-tail
// rounding, and the unknown/unpriced absences.
import { describe, expect, it } from 'vitest'

import { catalogPrice, currencySymbol } from './catalog-pricing.js'

describe('catalogPrice (specs/web R169 ④)', () => {
  it('returns the bundled USD price of a catalog-priced id (E292 prefill)', () => {
    expect(catalogPrice('gpt-4o', 'USD')).toEqual({ input: 2.5, output: 10 })
  })

  it('returns null under a currency the entry does not price (E292, catalog is USD-only)', () => {
    expect(catalogPrice('gpt-4o', 'CNY')).toBeNull()
  })

  it('returns null for an id the catalog does not know (E292 m-b)', () => {
    expect(catalogPrice('m-b', 'USD')).toBeNull()
    expect(catalogPrice('m-b', 'CNY')).toBeNull()
  })

  it('rounds catalog float tails to 6 decimals (R29 round₆)', () => {
    // The bundled entry carries 0.19999999999999998 (qwen3-30b-a3b).
    const price = catalogPrice('qwen3-30b-a3b', 'USD')
    expect(price).not.toBeNull()
    expect(price?.input).toBe(0.2)
  })

  it('requires both legs in the requested currency — an unpriced leg yields nothing', () => {
    // Every lookup demands input AND output in exactly that currency; ids
    // without a bundled price (null legs or no pricing key) come back null.
    expect(catalogPrice('qvq-max', 'CNY')).toBeNull()
    expect(catalogPrice('qvq-max', 'USD')).toEqual({ input: 1.147, output: 4.588 })
  })
})

describe('currencySymbol (R169 ④ unit label)', () => {
  it('maps USD and CNY to their symbols', () => {
    expect(currencySymbol('USD')).toBe('$')
    expect(currencySymbol('CNY')).toBe('¥')
  })
})
