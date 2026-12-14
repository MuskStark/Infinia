/// <reference types="node" />
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

describe('design tokens (spec R28)', () => {
  it('styles/tokens.css is the design system tokens verbatim behind a two-line header', () => {
    // jsdom's global URL cannot resolve against a file: base, so turn the module URL
    // into a path first and join the relative segments with node:path.
    const here = dirname(fileURLToPath(import.meta.url))
    const app = readFileSync(join(here, 'tokens.css'), 'utf8')
    const source = readFileSync(join(here, '../../../ui/src/styles/tokens.css'), 'utf8')
    expect(app.endsWith(source)).toBe(true)
  })
})
