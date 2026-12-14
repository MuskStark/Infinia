import { describe, expect, it } from 'vitest'
import * as entry from './index.js'

describe('@infinia/protocol', () => {
  it('imports cleanly and exports a module object', () => {
    expect(typeof entry).toBe('object')
  })
})
