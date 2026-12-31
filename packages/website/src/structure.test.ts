import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import ts from 'typescript'
import { describe, expect, it } from 'vitest'

/*
 * Structural rules of the website source (S-25 E6 second half, E19): no
 * colour literal anywhere, and no user-facing sentence outside the i18n
 * tables — components speak only through `t(...)`. R47 adds the one
 * legitimate home of literals, `src/styles/tokens-override.css`, and R46
 * the self-hosted fonts (E37).
 */

const SRC = import.meta.dirname
const PUBLIC = join(SRC, '..', 'public')

/** The one file R47 exempts from the no-literal scan, by exact path. */
const TOKEN_OVERRIDES = join(SRC, 'styles', 'tokens-override.css')

function sourceFiles(dir: string, extensions: string[], skip: string[] = []): string[] {
  const found: string[] = []
  for (const name of readdirSync(dir)) {
    const full = join(dir, name)
    if (skip.some((part) => full.includes(part))) continue
    if (statSync(full).isDirectory()) found.push(...sourceFiles(full, extensions, skip))
    else if (extensions.some((extension) => name.endsWith(extension))) found.push(full)
  }
  return found
}

const COMPONENT_EXTENSIONS = ['.ts', '.tsx']

describe('R53 the header and container stylesheet', () => {
  const css = (): string => readFileSync(join(SRC, 'styles', 'site.css'), 'utf8')

  it('styles the bar: sticky, 64px tall, hairline, the 88% blurred sheet', () => {
    const text = css()
    const head = text.slice(text.indexOf('.site-header'), text.indexOf('.site-menu-btn'))
    expect(head).toContain('position: sticky')
    expect(head).toContain('height: 64px')
    expect(head).toContain('border-bottom: 1px solid var(--border)')
    expect(head).toContain('backdrop-filter: blur(10px)')
    expect(head).toContain('color-mix(in srgb, var(--bg) 88%, transparent)')
    // Everything that offsets against the bar reads the same number (R53).
    expect(text).toContain('--header-h: 64px')
    expect(text).not.toContain('--header-h: 72px')
  })

  it('widens the container to 1256px of content (1320 / 32, 20 below 720px)', () => {
    const text = css()
    expect(text).toMatch(/\.site-container\s*\{[^}]*max-width: 1320px/)
    expect(text).toMatch(/\.site-container\s*\{[^}]*padding-inline: 32px/)
    const fold = text.slice(text.indexOf('@media (max-width: 719.98px)'))
    expect(fold).toMatch(/\.site-container\s*\{\s*padding-inline: 20px;/)
    // The old R27 numbers are gone.
    expect(text).not.toContain('1424px')
    expect(text).not.toContain('padding-inline: 44px')
  })

  it('folds at 720px: the menu button only below it, the nav panel only when open', () => {
    const text = css()
    // The menu button never shows above the fold; the nav sits beside the brand.
    expect(text).toMatch(/\.site-menu-btn\s*\{\s*display: none;/)
    expect(text).toMatch(/@media \(min-width: 720px\) \{\s*\.site-nav \{[^}]*display: flex/)
    const fold = text.slice(text.indexOf('@media (max-width: 719.98px)'))
    expect(fold).toMatch(/\.site-menu-btn\s*\{\s*display: inline-flex;/)
    expect(fold).toMatch(/\.site-nav\s*\{\s*display: none;/)
    // The open panel is a card under the 64px bar (R53).
    const panel = fold.slice(fold.indexOf('.site-header.nav-open .site-nav'))
    expect(panel).toContain('display: flex')
    expect(panel).toContain('position: absolute')
    expect(panel).toContain('top: 64px')
    expect(panel).toContain('left: 20px')
    expect(panel).toContain('right: 20px')
    expect(panel).toContain('background: var(--bg-subtle)')
    expect(panel).toContain('border: 1px solid var(--border-strong)')
    expect(panel).toContain('border-radius: 12px')
  })
})

describe('E19 no colour literals', () => {
  it('uses semantic tokens only, in every source and stylesheet file', () => {
    const files = sourceFiles(SRC, [...COMPONENT_EXTENSIONS, '.css'], ['.test.'])
    expect(files.length).toBeGreaterThan(10)
    const offenders: string[] = []
    for (const file of files) {
      // Token definitions are the one legitimate home of literals (R47).
      if (file === TOKEN_OVERRIDES) continue
      const text = readFileSync(file, 'utf8')
      if (/#[0-9a-fA-F]{3,8}\b/.test(text)) offenders.push(`${file}: hex colour`)
      if (/rgba?\(/.test(text)) offenders.push(`${file}: rgb() colour`)
      if (/oklch\(/.test(text)) offenders.push(`${file}: oklch() colour`)
    }
    expect(offenders).toEqual([])
  })

  it('confines the literals of tokens-override.css to custom-property declarations', () => {
    const text = readFileSync(TOKEN_OVERRIDES, 'utf8')
    const withoutDeclarations = text.replace(/--[\w-]+\s*:\s*[^;{}]+;/g, '')
    expect(withoutDeclarations).not.toMatch(/#[0-9a-fA-F]{3,8}\b/)
    expect(withoutDeclarations).not.toMatch(/rgba?\(|oklch\(/)
  })
})

describe('R47 warm neutral ramp', () => {
  const TOKENS = [
    '--bg',
    '--bg-subtle',
    '--bg-muted',
    '--bg-hover',
    '--border',
    '--border-strong',
    '--text',
    '--text-2',
    '--text-3',
    '--path',
    '--path-ink',
  ] as const

  function declarations(block: string): Map<string, string> {
    const out = new Map<string, string>()
    for (const declaration of block.split(';')) {
      const match = /^\s*(--[\w-]+)\s*:\s*([\s\S]+)$/.exec(declaration)
      if (match !== null) out.set(match[1], match[2].trim())
    }
    return out
  }

  function blockOf(text: string, selector: string): string {
    const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    const block = new RegExp(`${escaped}\\s*\\{([^{}]*)\\}`).exec(text)?.[1]
    expect(block, `block ${selector} in tokens-override.css`).toBeDefined()
    return (block ?? '').replace(/\/\*[\s\S]*?\*\//g, '')
  }

  function ramp(selector: string): { tokens: Map<string, string>; plainHex: (token: string) => string } {
    const tokens = declarations(blockOf(readFileSync(TOKEN_OVERRIDES, 'utf8'), selector))
    const plainHex = (token: string): string => {
      const value = tokens.get(token) ?? ''
      expect(value, `${token} ${selector}`).toMatch(/^#[0-9a-fA-F]{6}$/)
      return value
    }
    return { tokens, plainHex }
  }

  it('defines every R47 token for light and dark, and the two path tokens', () => {
    const light = ramp(':root')
    const dark = ramp('[data-theme="dark"]')
    for (const token of TOKENS) {
      expect(light.tokens.has(token), token).toBe(true)
      expect(dark.tokens.has(token), token).toBe(true)
    }
    // R47 leaves --accent as the ui tokens define it: the override declares
    // no accent of its own.
    expect(light.tokens.has('--accent')).toBe(false)
    expect(dark.tokens.has('--accent')).toBe(false)
  })

  it('keeps every text token at 4.5:1 on the surfaces it sits on', () => {
    const surfacesOf = ['--bg', '--bg-subtle', '--bg-muted'] as const
    for (const selector of [':root', '[data-theme="dark"]']) {
      const { plainHex } = ramp(selector)
      const surfaces = surfacesOf.map(plainHex)
      for (const token of ['--text', '--text-2', '--text-3'] as const) {
        const ink = plainHex(token)
        for (const surface of surfaces) {
          const ratio = contrast(ink, surface)
          expect(ratio, `${token} on ${surface} (${selector})`).toBeGreaterThanOrEqual(4.5)
        }
      }
    }
  })
})

/** WCAG relative luminance of a #rrggbb colour. */
function luminance(hex: string): number {
  const channel = (index: number): number => {
    const srgb = Number.parseInt(hex.slice(1 + index * 2, 3 + index * 2), 16) / 255
    return srgb <= 0.03928 ? srgb / 12.92 : ((srgb + 0.055) / 1.055) ** 2.4
  }
  return 0.2126 * channel(0) + 0.7152 * channel(1) + 0.0722 * channel(2)
}

/** WCAG contrast ratio of two #rrggbb colours. */
function contrast(a: string, b: string): number {
  const [light, dark] = luminance(a) >= luminance(b) ? [a, b] : [b, a]
  return (luminance(light) + 0.05) / (luminance(dark) + 0.05)
}

describe('E37 fonts are self-hosted (R46)', () => {
  const fontsCss = readFileSync(join(SRC, 'styles', 'fonts.css'), 'utf8')
  const siteCss = readFileSync(join(SRC, 'styles', 'site.css'), 'utf8')
  const FAMILIES = ['IBM Plex Sans', 'IBM Plex Mono', 'Noto Sans SC'] as const

  it('declares the three families with font-display: swap', () => {
    const blocks = fontsCss.match(/@font-face \{[^}]*\}/g) ?? []
    expect(blocks.length).toBeGreaterThan(0)
    for (const family of FAMILIES) {
      const declared = blocks.filter((block) => block.includes(`font-family: "${family}"`))
      expect(declared.length, `${family} declared`).toBeGreaterThan(0)
      for (const block of declared) expect(block).toContain('font-display: swap')
    }
    for (const weight of ['400', '500', '700']) {
      expect(fontsCss, `weight ${weight}`).toMatch(new RegExp(`font-weight: ${weight};`))
    }
  })

  it('resolves every declared font url to an existing file under public/fonts', () => {
    const urls = [...fontsCss.matchAll(/url\("([^"]+)"\)/g)].map((match) => match[1])
    expect(urls.length).toBeGreaterThan(100)
    for (const url of urls) {
      expect(url).toMatch(/^\/fonts\/[\w.-]+\.woff2$/)
      expect(existsSync(join(PUBLIC, url)), url).toBe(true)
    }
  })

  it('ships a licence text next to each family', () => {
    for (const licence of ['OFL-IBM-Plex.txt', 'OFL-NotoSansSC.txt']) {
      expect(existsSync(join(PUBLIC, 'fonts', licence)), licence).toBe(true)
    }
  })

  it('fronts the site stacks with the self-hosted families and keeps --font-mono wired', () => {
    expect(siteCss).toMatch(/--font:\s*"IBM Plex Sans", "Noto Sans SC",/)
    expect(siteCss).toMatch(/--mono:\s*"IBM Plex Mono",/)
    // Tailwind's font-mono utility resolves through --font-mono (site.css).
    expect(siteCss).toContain('--font-mono: var(--mono)')
    expect(siteCss).toMatch(/body\s*\{[^}]*font-family:\s*var\(--font\)/)
  })

  it('names no third-party font host in src or index.html', () => {
    const files = sourceFiles(SRC, ['.ts', '.tsx', '.css'], ['.test.'])
    files.push(join(SRC, '..', 'index.html'))
    for (const file of files) {
      const text = readFileSync(file, 'utf8')
      expect(text, file).not.toContain('fonts.googleapis.com')
      expect(text, file).not.toContain('fonts.gstatic.com')
    }
  })

  // jsdom neither downloads nor rasterises fonts, so E37's `document.fonts`
  // states and the computed font families stay a browser walkthrough; these
  // tests pin the declarations and the files those families load from.
})

describe('E6 user-facing text lives in the i18n tables', () => {
  const TEXT_ATTRIBUTES = new Set(['alt', 'aria-label', 'title', 'placeholder', 'label'])

  it('has no literal sentence in a component outside src/i18n', () => {
    const files = sourceFiles(SRC, COMPONENT_EXTENSIONS, ['i18n', '.test.'])
    const offenders: string[] = []
    for (const file of files) {
      const source = ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
      const visit = (node: ts.Node): void => {
        if (ts.isJsxText(node) && /[\p{L}\p{Script=Han}]/u.test(node.text)) {
          offenders.push(`${file}:${source.getLineAndCharacterOfPosition(node.pos).line + 1} text "${node.text.trim()}"`)
        }
        if (ts.isJsxAttribute(node) && !ts.isJsxNamespacedName(node.name) && TEXT_ATTRIBUTES.has(node.name.text)) {
          const value = node.initializer
          if (value !== undefined && ts.isStringLiteral(value) && value.text.trim() !== '') {
            offenders.push(`${file}:${source.getLineAndCharacterOfPosition(node.pos).line + 1} ${node.name.text}="${value.text}"`)
          }
        }
        ts.forEachChild(node, visit)
      }
      visit(source)
    }
    expect(offenders).toEqual([])
  })

  it('gives every language the same keys', async () => {
    const { en, zh } = await import('./i18n/index.js')
    expect(Object.keys(en).sort()).toEqual(Object.keys(zh).sort())
    for (const key of Object.keys(zh)) expect(typeof en[key as keyof typeof en]).toBe('string')
  })
})
