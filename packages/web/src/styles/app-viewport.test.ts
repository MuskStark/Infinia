/*
 * App viewport stylesheet contract (card U19, specs/web/SPEC.md R118/R119).
 * jsdom cannot load CSS, so the contract is structural: the stylesheet text
 * itself and its import in the entry module (the established pattern for
 * jsdom-invisible styling like the scrollbar rules). The toast viewport's
 * floor lives in the ui package's own style entry (packages/ui/src/styles/
 * index.css, beside the component) and is pinned there.
 */
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const here = dirname(fileURLToPath(import.meta.url))

const css = readFileSync(join(here, 'app-viewport.css'), 'utf8')
const mainEntry = readFileSync(join(here, '..', 'main.tsx'), 'utf8')

describe('styles/app-viewport.css (card U19, R118/R119)', () => {
  it('is imported by the app entry', () => {
    expect(mainEntry).toContain('./styles/app-viewport.css')
  })

  it('keeps the zoom-compensated viewport height contract', () => {
    expect(css).toContain('--app-zoom: 1')
    expect(css).toContain('.app-vh')
    expect(css).toContain('calc(100dvh / var(--app-zoom))')
  })

  it('keeps the document unscrollable (the shell owns the scrollers)', () => {
    expect(css).toContain('body {')
    expect(css).toMatch(/body\s*\{[^}]*overflow:\s*hidden;/)
  })
})
