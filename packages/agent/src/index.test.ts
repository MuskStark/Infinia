import { describe, expect, it } from 'vitest'
import * as entry from './index.js'

describe('@infinia/agent', () => {
  it('imports cleanly and exports a module object', () => {
    expect(typeof entry).toBe('object')
  })
})
