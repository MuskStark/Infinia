import { describe, expect, it } from 'vitest'

import { FrontMatterError, parseFrontMatter } from './front-matter.js'

const FILE = 'src/en/quick-start/index.md'

describe('parseFrontMatter', () => {
  it('parses title, audience and an optional order', () => {
    const matter = parseFrontMatter(
      '---\ntitle: Quick start\naudience: end-user\norder: 3\n---\n\nBody text.\n',
      FILE,
    )
    expect(matter.title).toBe('Quick start')
    expect(matter.audience).toBe('end-user')
    expect(matter.order).toBe(3)
    expect(matter.body).toBe('\nBody text.\n')
  })

  it('keeps colons in title values', () => {
    const matter = parseFrontMatter('---\ntitle: Serve: flags and env\naudience: operator\n---\nbody', FILE)
    expect(matter.title).toBe('Serve: flags and env')
  })

  it('rejects a missing opening fence', () => {
    expect(() => parseFrontMatter('title: x\n', FILE)).toThrow(FrontMatterError)
  })

  it('rejects an unclosed block', () => {
    expect(() => parseFrontMatter('---\ntitle: x\n', FILE)).toThrow(/never closed/)
  })

  it('rejects a missing title', () => {
    expect(() => parseFrontMatter('---\naudience: end-user\n---\nbody', FILE)).toThrow(/'title'/)
  })

  it('rejects an audience outside the three enums', () => {
    expect(() => parseFrontMatter('---\ntitle: x\naudience: developer\n---\nbody', FILE)).toThrow(
      /audience.*end-user/,
    )
  })

  it('rejects unknown keys', () => {
    expect(() => parseFrontMatter('---\ntitle: x\naudience: end-user\nlayout: wide\n---\nbody', FILE)).toThrow(
      /unknown front-matter key 'layout'/,
    )
  })

  it('rejects a non-integer order', () => {
    expect(() => parseFrontMatter('---\ntitle: x\naudience: end-user\norder: first\n---\nbody', FILE)).toThrow(
      /'order' must be an integer/,
    )
  })
})
