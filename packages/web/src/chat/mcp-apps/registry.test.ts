// Card R6.7 §2 acceptance (specs/mcp R25): at most 4 open Apps per window —
// the 5th claim evicts the least-recently-interacted open App by invoking its
// `onClose`; release frees the slot; a re-claim of the same key is idempotent.
import { afterEach, describe, expect, it, vi } from 'vitest'

import { claimOpenApp, resetOpenAppsForTests, touchOpenApp } from './registry.js'

afterEach(() => {
  resetOpenAppsForTests()
})

describe('open-app registry (R25)', () => {
  it('allows four concurrent claims', () => {
    const closers = ['a', 'b', 'c', 'd'].map((key) => vi.fn())
    const handles = ['a', 'b', 'c', 'd'].map((key, i) => claimOpenApp(key, closers[i] ?? (() => {})))
    closers.forEach((closer) => expect(closer).not.toHaveBeenCalled())
    handles.forEach((handle) => handle.release())
  })

  it('the 5th claim evicts the least-recently-interacted App', () => {
    const closers = {
      a: vi.fn(),
      b: vi.fn(),
      c: vi.fn(),
      d: vi.fn(),
    }
    claimOpenApp('a', closers.a)
    claimOpenApp('b', closers.b)
    claimOpenApp('c', closers.c)
    claimOpenApp('d', closers.d)
    // Interaction order after open: d, then a — b stays the oldest untouched.
    touchOpenApp('d')
    touchOpenApp('a')
    claimOpenApp('e', () => {})
    expect(closers.b).toHaveBeenCalledTimes(1)
    expect(closers.a).not.toHaveBeenCalled()
    expect(closers.c).not.toHaveBeenCalled()
    expect(closers.d).not.toHaveBeenCalled()
  })

  it('without interactions the first-claimed App is evicted', () => {
    const closers = { a: vi.fn(), b: vi.fn(), c: vi.fn(), d: vi.fn() }
    claimOpenApp('a', closers.a)
    claimOpenApp('b', closers.b)
    claimOpenApp('c', closers.c)
    claimOpenApp('d', closers.d)
    claimOpenApp('e', () => {})
    expect(closers.a).toHaveBeenCalledTimes(1)
  })

  it('a released slot frees room without eviction', () => {
    const closers = { a: vi.fn(), b: vi.fn(), c: vi.fn(), d: vi.fn() }
    const first = claimOpenApp('a', closers.a)
    claimOpenApp('b', closers.b)
    claimOpenApp('c', closers.c)
    claimOpenApp('d', closers.d)
    first.release()
    claimOpenApp('e', () => {})
    expect(closers.a).not.toHaveBeenCalled()
    expect(closers.b).not.toHaveBeenCalled()
  })

  it('re-claiming a live key is idempotent and does not evict', () => {
    const closer = vi.fn()
    claimOpenApp('a', closer)
    claimOpenApp('b', () => {})
    claimOpenApp('c', () => {})
    claimOpenApp('d', () => {})
    const again = claimOpenApp('a', closer)
    expect(closer).not.toHaveBeenCalled()
    again.release()
    expect(closer).not.toHaveBeenCalled()
  })
})
