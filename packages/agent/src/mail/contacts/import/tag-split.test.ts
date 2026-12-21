import { describe, expect, it } from 'vitest'

import { splitTagCell } from './tag-split.js'

/** R13 tag-cell splitting: auto `, ; |` + newlines, explicit single character, trim/dedupe. */

describe('splitTagCell (R13)', () => {
  it('splits on comma, semicolon, pipe and any newline in auto mode', () => {
    expect(splitTagCell('Marketing|VIP', 'auto')).toEqual(['Marketing', 'VIP'])
    expect(splitTagCell('Marketing;Sales', 'auto')).toEqual(['Marketing', 'Sales'])
    expect(splitTagCell('A,B\nC\r\nD\rE', 'auto')).toEqual(['A', 'B', 'C', 'D', 'E'])
  })

  it('splits on the one requested character in explicit mode', () => {
    expect(splitTagCell('Sales;Priority', ';')).toEqual(['Sales', 'Priority'])
    expect(splitTagCell('Marketing|VIP', ';')).toEqual(['Marketing|VIP'])
  })

  it('trims fragments, drops empties and dedupes preserving the first occurrence', () => {
    expect(splitTagCell('  Marketing , , VIP ,Marketing ', 'auto')).toEqual(['Marketing', 'VIP'])
  })
})
