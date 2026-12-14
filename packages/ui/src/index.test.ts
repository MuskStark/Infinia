import { describe, expect, it } from 'vitest'
import * as ui from './index.js'

describe('@infinia/ui upstream re-export', () => {
  it('exposes the core upstream components as callable functions', () => {
    expect(typeof ui.Button).toBe('function')
    expect(typeof ui.Input).toBe('function')
    expect(typeof ui.Dialog).toBe('function')
  })

  it('re-exports the full upstream surface (299 names)', () => {
    expect(Object.keys(ui).length).toBeGreaterThan(250)
  })

  it('exposes the project naming table aliases (F0.2)', () => {
    // memo()/forwardRef() upstream components are objects with a $$typeof
    // symbol, plain components are functions — both are valid React components.
    const componentLike = (value: unknown): boolean =>
      typeof value === 'function' ||
      (typeof value === 'object' &&
        value !== null &&
        '$$typeof' in value &&
        typeof value.$$typeof === 'symbol')
    for (const name of ['Tag', 'LabeledDivider', 'TruncateText', 'HStack', 'VStack', 'SpreadRow']) {
      expect(componentLike(ui[name as keyof typeof ui]), name).toBe(true)
    }
  })

  it('exposes the Infinia primitives (F0.2)', () => {
    expect(typeof ui.IconCircle).toBe('function')
    expect(typeof ui.StatusDot).toBe('function')
    expect(typeof ui.EffectBadge).toBe('function')
  })
})
