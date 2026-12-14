/*
 * Global scrollbar stylesheet contract (card U20, specs/web/SPEC.md R120,
 * user defect: scrollbars were thick classic bars that never auto-hide).
 * jsdom cannot load CSS, so the contract is structural: the stylesheet text
 * itself and its import in the entry module (the established pattern for
 * jsdom-invisible styling like the app-viewport rules).
 */
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const here = dirname(fileURLToPath(import.meta.url))

const css = readFileSync(join(here, 'scrollbar.css'), 'utf8')
const mainEntry = readFileSync(join(here, '..', 'main.tsx'), 'utf8')

describe('styles/scrollbar.css (card U20, R120)', () => {
  it('is imported by the app entry, after the other global styles', () => {
    expect(mainEntry).toContain("./styles/scrollbar.css")
    const viewport = mainEntry.indexOf('./styles/app-viewport.css')
    const fontScale = mainEntry.indexOf('./styles/font-scale.css')
    const scrollbar = mainEntry.indexOf('./styles/scrollbar.css')
    expect(scrollbar).toBeGreaterThan(fontScale)
    expect(fontScale).toBeGreaterThan(viewport)
  })

  it('styles every scrollbar thin with a transparent track (Cherry scrollbar.css port)', () => {
    // 6px thumb width/height through the Cherry variable names.
    expect(css).toContain('--scrollbar-width: 6px')
    expect(css).toContain('--scrollbar-height: 6px')
    expect(css).toMatch(/::-webkit-scrollbar\s*{[^}]*width:\s*var\(--scrollbar-width\)/)
    expect(css).toMatch(/::-webkit-scrollbar\s*{[^}]*height:\s*var\(--scrollbar-height\)/)
    // Transparent track and corner, rounded translucent thumb.
    expect(css).toMatch(/::-webkit-scrollbar-track,[^}]*::-webkit-scrollbar-corner\s*{[^}]*background:\s*transparent/)
    expect(css).toContain('--scrollbar-thumb-radius: 10px')
    expect(css).toMatch(/::-webkit-scrollbar-thumb\s*{[^}]*border-radius:\s*var\(--scrollbar-thumb-radius\)/)
    expect(css).toMatch(/::-webkit-scrollbar-thumb\s*{[^}]*background:\s*var\(--scrollbar-thumb\)/)
    expect(css).toMatch(/::-webkit-scrollbar-thumb:hover\s*{[^}]*background:\s*var\(--scrollbar-thumb-hover\)/)
  })

  it('auto-hides: the thumb paints only on a hovered/focused/pressed scroller', () => {
    // The rest state is invisible — the translucent thumb variable only
    // applies under :hover / :focus-within / :active (the port of Cherry's
    // Radix ScrollArea type='scroll' hiding to native scrollbars).
    const thumbRule = css.match(/::-webkit-scrollbar-thumb\s*{[^}]*}/)?.[0] ?? ''
    expect(thumbRule).toContain('background: transparent')
    expect(css).toMatch(/:hover::-webkit-scrollbar-thumb[^{]*{[^}]*var\(--scrollbar-thumb\)/)
    expect(css).toMatch(/:focus-within::-webkit-scrollbar-thumb/)
    expect(css).toMatch(/:active::-webkit-scrollbar-thumb/)
  })

  it('carries light and dark thumb tones through the theme attribute', () => {
    // Light defaults on :root, dark override — Cherry switches via body.light,
    // this repo via the tokens' data-theme attribute.
    expect(css).toMatch(/:root\s*{[^}]*--scrollbar-thumb:\s*rgba\(0,\s*0,\s*0,\s*0\.15\)/)
    expect(css).toMatch(/data-theme=['"]dark['"]\]\s*{[^}]*--scrollbar-thumb:\s*rgba\(255,\s*255,\s*255,\s*0\.15\)/)
  })

  it('gives engines without ::-webkit-scrollbar the standard thin scrollbar', () => {
    expect(css).toMatch(/@supports not selector\(::-webkit-scrollbar\)\s*{[^}]*scrollbar-width:\s*thin/)
    expect(css).toMatch(/@supports not selector\(::-webkit-scrollbar\)\s*{[^}]*scrollbar-color:\s*var\(--scrollbar-thumb\)\s*transparent/)
  })

  it('carries the upstream notice for the Cherry port', () => {
    expect(css).toContain('Cherry Studio contributors')
    expect(css).toContain('AGPL-3.0')
    expect(css).toContain('MODIFIED')
  })
})
