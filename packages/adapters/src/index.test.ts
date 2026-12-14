import { describe, expect, it } from 'vitest'
import * as entry from './index.js'

describe('@infinia/adapters', () => {
  it('imports cleanly and exports a module object', () => {
    expect(typeof entry).toBe('object')
  })
})
