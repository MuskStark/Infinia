import { describe, expect, it } from 'vitest'

import { parseProgressLine } from './types.js'

describe('parseProgressLine (specs/mail R28)', () => {
  it('reads a line whose total the server knows', () => {
    expect(parseProgressLine('3/10 new=2 skipped=1 failed=0')).toEqual({ done: 3, total: 10, fresh: 2, skipped: 1, failed: 0 })
  })

  it("reads a line whose total the server does not know (it streams, so it writes '?')", () => {
    expect(parseProgressLine('4/? new=3 skipped=1 failed=0')).toEqual({ done: 4, total: null, fresh: 3, skipped: 1, failed: 0 })
  })

  it('ignores lines that are not progress lines', () => {
    expect(parseProgressLine('failed uid=12: bad charset')).toBeNull()
    expect(parseProgressLine('')).toBeNull()
  })
})
