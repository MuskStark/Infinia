import { execFileSync } from 'node:child_process'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

/*
 * File- and source-contract tests of the home redesign (specs/website E24,
 * E30, E32, R44): the shots directory ships exactly the twenty webp files and
 * no jpg, every 1x file is 1440x900, every 2x file is 2880x1800 (pixel sizes
 * read with `sips`, skipped where `sips` is unavailable); no source file
 * creates an IntersectionObserver (the page has no scroll-driven behaviour);
 * the stylesheet keeps no scene rules and switches every animation off under
 * reduced motion. Like `src/structure.test.ts`, this file reads the
 * repository from disk, so it is excluded from the package typecheck (no
 * Node types in the DOM tsconfig) and runs under Vitest only.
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

describe('R44 the only motion is the one-time hero entrance', () => {
  it('switches every animation and transition off under reduced motion', () => {
    const css = readFileSync(join(import.meta.dirname, '..', '..', 'styles', 'site.css'), 'utf8')
    const reduce = css.slice(css.lastIndexOf('@media (prefers-reduced-motion: reduce)'))
    expect(reduce).toContain('animation: none')
    expect(reduce).toContain('transition: none')
  })
})
