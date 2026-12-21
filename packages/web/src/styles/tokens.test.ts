/*
 * Design token values (card R9.1, specs/web/SPEC.md R125 / E240): the neutral
 * colours, the radius input and the layout metrics follow Cherry Studio's
 * current values; the brand accent stays Infinia's. jsdom cannot load CSS, so
 * the contract is read off the stylesheet text — the token source
 * (`packages/ui/src/styles/tokens.css`), its verbatim copies, the shadcn radius input and
 * the interface font-scale tiers.
 */
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const here = dirname(fileURLToPath(import.meta.url))
const read = (...segments: string[]): string => readFileSync(join(here, ...segments), 'utf8')

const designTokens = read('..', '..', '..', 'ui', 'src', 'styles', 'tokens.css')
const excelTokens = read('..', '..', '..', 'excel-app', 'src', 'styles', 'tokens.css')
const theme = read('..', '..', '..', 'ui', 'src', 'styles', 'theme.css')
const fontScale = read('font-scale.css')

/** `--name: value;` declarations of the block that starts with `selector`. */
function declarationsOf(css: string, selector: string): Record<string, string> {
  // Comments go first: a group caption in front of a declaration would otherwise
  // glue itself to it.
  const text = css.replace(/\/\*[\s\S]*?\*\//g, '')
  const start = text.indexOf(selector)
  expect(start, `block ${selector} exists`).toBeGreaterThanOrEqual(0)
  const open = text.indexOf('{', start)
  const close = text.indexOf('}', open)
  const block = text.slice(open + 1, close)
  const entries: Record<string, string> = {}
  for (const line of block.split(';')) {
    const match = /^\s*(--[\w-]+)\s*:\s*(.+?)\s*$/.exec(line.trim())
    if (match?.[1] !== undefined && match[2] !== undefined) entries[match[1]] = match[2]
  }
  return entries
}

describe('design tokens (R125 / E240)', () => {
  it('keeps the token source and its copies verbatim', () => {
    expect(excelTokens.endsWith(designTokens)).toBe(true)
  })

  it('takes the light neutrals from Cherry Studio and keeps the honey accent', () => {
    const light = declarationsOf(designTokens, ':root')
    expect(light['--text']).toBe('#191919')
    expect(light['--text-2']).toBe('#737373')
    expect(light['--text-3']).toBe('#959595')
    expect(light['--border']).toBe('rgb(0 0 0 / .1)')
    expect(light['--border-strong']).toBe('rgb(0 0 0 / .2)')
    expect(light['--bg-muted']).toBe('rgb(0 0 0 / .05)')
    expect(light['--bg-hover']).toBe('rgb(0 0 0 / .1)')
    expect(light['--bg-inverse']).toBe('#191919')
    expect(light['--accent']).toBe('#e9a312')
  })

  it('takes the dark neutrals from Cherry Studio and keeps the honey accent', () => {
    const dark = declarationsOf(designTokens, '[data-theme="dark"]')
    expect(dark['--text']).toBe('#e8e8e8')
    expect(dark['--text-2']).toBe('#a1a1a1')
    expect(dark['--text-3']).toBe('#747474')
    expect(dark['--border']).toBe('rgb(255 255 255 / .1)')
    expect(dark['--border-strong']).toBe('rgb(255 255 255 / .2)')
    expect(dark['--bg']).toBe('#1a1a1a')
    expect(dark['--bg-inverse']).toBe('#e8e8e8')
    expect(dark['--accent']).toBe('#f0b032')
  })

  // Card V-D (R154 / E277): the warning pair ships like the other status
  // colours — Cherry amber values (providers.css:19/102, status-legacy.css
  // :32/65) — and the excel-app copy declares the same four lines.
  it('adds the Cherry amber warning pair in both themes and its verbatim copy', () => {
    const light = declarationsOf(designTokens, ':root')
    expect(light['--warning']).toBe('oklch(0.77 0.165 71)')
    expect(light['--warning-soft']).toBe('oklch(0.99 0.021 95)')
    const dark = declarationsOf(designTokens, '[data-theme="dark"]')
    expect(dark['--warning']).toBe('oklch(0.83 0.164 84)')
    expect(dark['--warning-soft']).toBe('oklch(0.41 0.105 46)')
    const excelLight = declarationsOf(excelTokens, ':root')
    expect(excelLight['--warning']).toBe('oklch(0.77 0.165 71)')
    expect(excelLight['--warning-soft']).toBe('oklch(0.99 0.021 95)')
    const excelDark = declarationsOf(excelTokens, '[data-theme="dark"]')
    expect(excelDark['--warning']).toBe('oklch(0.83 0.164 84)')
    expect(excelDark['--warning-soft']).toBe('oklch(0.41 0.105 46)')
  })

  it('carries the layout metrics once, in the token source', () => {
    const light = declarationsOf(designTokens, ':root')
    expect(light['--rail-w']).toBe('50px')
    expect(light['--list-w']).toBe('275px')
    expect(light['--tabbar-h']).toBe('44px')
    expect(light['--shell-inset']).toBe('6px')
    expect(light['--content-w']).toBe('768px')
    expect(light['--content-w-wide']).toBe('1024px')
    expect(light['--chat-w']).toBe('800px')
    expect(light['--fs-13-5']).toBe('13.5px')
  })

  it('feeds the shadcn radius input with 10px in both themes', () => {
    expect(declarationsOf(theme, ':root')['--radius']).toBe('10px')
    expect(declarationsOf(theme, '.dark')['--radius']).toBe('10px')
  })

  it('scales the 13.5px row-label size with the interface font scale', () => {
    expect(declarationsOf(fontScale, ":root[data-font-scale='large']")['--fs-13-5']).toBe('14.85px')
    expect(declarationsOf(fontScale, ":root[data-font-scale='xlarge']")['--fs-13-5']).toBe('16.2px')
  })
})
