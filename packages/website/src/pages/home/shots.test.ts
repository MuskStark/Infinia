import { execFileSync } from 'node:child_process'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

/*
 * File- and source-contract tests of the home redesign (specs/website E24,
 * E30, E32, R48, R49, R54 and E36's hero half): the shots directory ships
 * exactly the twenty webp files and no jpg, every 1x file is 1440x900, every
 * 2x file is 2880x1800 (pixel sizes read with `sips`, skipped where `sips`
 * is unavailable); no source file creates an IntersectionObserver (the page
 * has no scroll-driven behaviour); the stylesheet keeps no scene rules,
 * stages the one 480ms entrance and switches every animation off under
 * reduced motion; the hero carries no `--accent`. Like
 * `src/structure.test.ts`, this file reads the repository from disk, so it
 * is excluded from the package typecheck (no Node types in the DOM tsconfig)
 * and runs under Vitest only.
 */

const SHOTS_DIR = join(import.meta.dirname, '..', '..', '..', 'public', 'shots')
const SRC_DIR = join(import.meta.dirname, '..')
const SCENE_ORDER = ['workflows', 'chat', 'mail', 'transfer', 'store'] as const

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

describe('E24 the shots on disk', () => {
  it('ships exactly the twenty webp shots and no jpg', () => {
    const names = readdirSync(SHOTS_DIR)
    expect(names.filter((name) => name.endsWith('.jpg'))).toEqual([])
    const expected = SCENE_ORDER.flatMap((scene) =>
      ['light', 'dark'].flatMap((variant) => ['1x', '2x'].map((density) => `${scene}-${variant}-${density}.webp`)),
    ).sort()
    expect(names.filter((name) => name.endsWith('.webp')).sort()).toEqual(expected)
  })

  it('reads 1440x900 off every 1x file and 2880x1800 off every 2x file (sips required)', () => {
    const names = readdirSync(SHOTS_DIR).filter((name) => name.endsWith('.webp'))
    if (names.length === 0) return // The shots have not landed; the file-set test above reports that.
    try {
      execFileSync('sips', ['-g', 'pixelWidth', join(SHOTS_DIR, names[0] ?? '')], { stdio: 'pipe' })
    } catch {
      return // No `sips` on this machine: the pixel assertions are skipped (E24).
    }
    for (const name of names) {
      const out = execFileSync('sips', ['-g', 'pixelWidth', '-g', 'pixelHeight', join(SHOTS_DIR, name)], {
        encoding: 'utf8',
      })
      const width = Number(/pixelWidth: (\d+)/.exec(out)?.[1])
      const height = Number(/pixelHeight: (\d+)/.exec(out)?.[1])
      const want = name.includes('-2x.') ? [2880, 1800] : [1440, 900]
      expect([width, height], name).toEqual(want)
    }
  })
})

describe('E30 no scroll-driven behaviour in the source', () => {
  it('mentions no IntersectionObserver anywhere in src', () => {
    const files = sourceFiles(SRC_DIR, ['.ts', '.tsx'], ['.test.'])
    expect(files.length).toBeGreaterThan(10)
    const offenders = files.filter((file) => readFileSync(file, 'utf8').includes('IntersectionObserver'))
    expect(offenders).toEqual([])
  })
})

describe('E32 the stylesheet has no scene rules', () => {
  it('keeps no .scene-shot or .scene-block rules in site.css', () => {
    const css = readFileSync(join(import.meta.dirname, '..', '..', 'styles', 'site.css'), 'utf8')
    expect(css).not.toContain('.scene-shot')
    expect(css).not.toContain('.scene-block')
  })
})

describe('R54 the only motion is the one-time hero entrance', () => {
  it('enters once at 480ms with the 10px rise, the single curve and the 60ms steps', () => {
    const css = readFileSync(join(import.meta.dirname, '..', '..', 'styles', 'hero.css'), 'utf8')
    expect(css).toContain('animation: hero-rise 480ms cubic-bezier(0.22, 1, 0.36, 1)')
    expect(css).toContain('transform: translateY(10px)')
    expect(css).toMatch(/\.hero-rise-1\s*\{[^}]*animation-delay: 60ms/)
    expect(css).toMatch(/\.hero-rise-2\s*\{[^}]*animation-delay: 120ms/)
  })

  it('switches every animation and transition off under reduced motion', () => {
    const css = readFileSync(join(import.meta.dirname, '..', '..', 'styles', 'site.css'), 'utf8')
    const reduce = css.slice(css.lastIndexOf('@media (prefers-reduced-motion: reduce)'))
    expect(reduce).toContain('animation: none')
    expect(reduce).toContain('transition: none')
  })
})

describe('R48/R49 the hero sheet and canvas stylesheet', () => {
  const css = (): string => readFileSync(join(import.meta.dirname, '..', '..', 'styles', 'hero.css'), 'utf8')

  it('fills the viewport with the dot grid and fades the bottom 96px', () => {
    const text = css()
    expect(text).toContain('min-height: max(calc(100vh - var(--header-h)), 836px)')
    expect(text).toContain('background-size: 24px 24px')
    expect(text).toMatch(/@media \(max-width: 1179\.98px\) \{[\s\S]*?background-size: 20px 20px/)
    expect(text).toMatch(/\.hero-sheet::after \{[^}]*height: 96px/)
  })

  it('scales the compact canvas by 0.88 and keeps every node text at 11px or more', () => {
    const text = css()
    expect(text).toContain('transform: scale(0.88)')
    // 12.5px x 0.88 = 11px: the status line never renders smaller (R49).
    expect(text).toMatch(/\.hero-compact \.canvas-node-status\s*\{\s*font-size: 12\.5px/)
    expect(text).toMatch(/\.hero-compact \.canvas-edge-label\s*\{\s*font-size: 12\.5px/)
  })

  it('honey stays on the run track: no --accent in the hero components (E36)', () => {
    const websiteSrc = join(import.meta.dirname, '..', '..')
    const heroDir = join(websiteSrc, 'components', 'hero')
    const files = [...sourceFiles(heroDir, ['.ts', '.tsx']), join(websiteSrc, 'components', 'Hero.tsx')]
    expect(files.length).toBeGreaterThanOrEqual(3)
    const offenders = files.filter((file) => readFileSync(file, 'utf8').includes('--accent'))
    expect(offenders).toEqual([])
  })
})

describe('E36 second half: the accent policy of the home sections', () => {
  const websiteSrc = join(import.meta.dirname, '..', '..')

  function homeSources(): string[] {
    return sourceFiles(join(websiteSrc, 'pages', 'home'), ['.tsx'], ['.test.'])
  }

  it('uses --accent nowhere in pages/home: buttons, headings and borders take the ramp', () => {
    const files = homeSources()
    expect(files.length).toBeGreaterThanOrEqual(7)
    const offenders = files.filter((file) => readFileSync(file, 'utf8').includes('--accent'))
    expect(offenders).toEqual([])
  })

  it('paints nothing with --path outside the run-path classes (E36)', () => {
    for (const file of homeSources()) {
      const withoutComments = readFileSync(file, 'utf8')
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .replace(/^\s*\/\/.*$/gm, '')
      // The one home-sections usage of the honey outside the stylesheets is
      // the FAQ open row's inset line; branch and ledger paint through their
      // stylesheet classes only.
      expect(withoutComments.replace(/group-open:shadow-\[inset_2px_0_0_var\(--path\)\]/g, ''), file).not.toContain(
        '--path',
      )
    }
  })
})

describe('R51 the flows band stylesheet', () => {
  const websiteSrc = join(import.meta.dirname, '..', '..')
  const css = (): string => readFileSync(join(import.meta.dirname, '..', '..', 'styles', 'flows.css'), 'utf8')

  it('draws the branch 360px tall on the dot grid with 224px nodes', () => {
    const text = css()
    expect(text).toMatch(/\.flow-branch \{[^}]*height: 360px/)
    expect(text).toMatch(/\.flow-branch \{[^}]*border-radius: 14px/)
    expect(text).toMatch(/\.flow-branch \{[^}]*border: 1px solid var\(--border\)/)
    expect(text).toMatch(/\.flow-branch \{[^}]*--nw: 224px/)
    expect(text).toMatch(/\.flow-branch \{[^}]*background-size: 20px 20px/)
  })

  it('folds the branch at 520px: 176px nodes, the right column pulled to 47%, names wrap', () => {
    const text = css()
    const fold = text.slice(text.indexOf('@media (max-width: 519.98px)'))
    expect(fold).toContain('--nw: 176px')
    expect(fold).toMatch(/\.flow-branch \.canvas-node-branch-right \{\s*left: 47%;/)
    expect(fold).toMatch(/\.flow-branch \.canvas-node-title \{\s*white-space: normal;/)
  })

  it('rules the ledger in mono: 40px rows, four columns, the detail hidden below 520px', () => {
    const text = css()
    // The ledger's own surface: 14px radius on the hairline (R51).
    expect(text).toMatch(/\.run-ledger \{[^}]*border-radius: 14px/)
    expect(text).toMatch(/\.run-ledger \{[^}]*border: 1px solid var\(--border\)/)
    expect(text).toMatch(/\.ledger-row \{[^}]*grid-template-columns: 24px minmax\(0, 6fr\) minmax\(0, 5fr\) auto/)
    expect(text).toMatch(/\.ledger-row \{[^}]*min-height: 40px/)
    expect(text).toMatch(/\.ledger-row \{[^}]*font-size: 12\.5px/)
    expect(text).toMatch(/\.ledger-meta \{[^}]*font-size: 12px/)
    const fold = text.slice(text.indexOf('@media (max-width: 519.98px)'))
    expect(fold).toMatch(/\.ledger-row \{\s*grid-template-columns: 24px minmax\(0, 1fr\) auto;/)
    expect(fold).toMatch(/\.ledger-detail \{\s*display: none;/)
  })

  it('paints only the paused row with the honey of the run track', () => {
    const text = css()
    expect(text).toMatch(/\.ledger-row-paused \{[^}]*background: color-mix\(in srgb, var\(--path\) 14%, transparent\)/)
    expect(text).toMatch(/\.ledger-row-paused \{[^}]*box-shadow: inset 2px 0 0 var\(--path\)/)
    expect(text).toMatch(/\.ledger-row-paused \.ledger-state \{[^}]*color: var\(--path-ink\)/)
    expect(text).toMatch(/\.ledger-row-paused \.ledger-state \{[^}]*font-weight: 500/)
    expect(text).toMatch(/\.ledger-pause-dot \{[^}]*width: 6px/)
    expect(text).toMatch(/\.ledger-pause-dot \{[^}]*background: var\(--path\)/)
  })

  it('is the only stylesheet beside the hero and token sheets that speaks --path', () => {
    const stylesDir = join(websiteSrc, 'styles')
    expect(sourceFiles(stylesDir, ['.css']).length).toBeGreaterThanOrEqual(4)
    for (const name of ['site.css', 'fonts.css']) {
      expect(readFileSync(join(stylesDir, name), 'utf8')).not.toContain('--path')
    }
    expect(readFileSync(join(stylesDir, 'flows.css'), 'utf8')).toContain('var(--path)')
    // site.css wires the new sheet in beside the hero's.
    expect(readFileSync(join(stylesDir, 'site.css'), 'utf8')).toContain('@import "./flows.css"')
  })
})
