import { describe, expect, it } from 'vitest'

import { extractLinks, extractSummary, extractTitle } from './html.js'

/**
 * builtin.md fetch (〔2026-12-29 补 · 安全审查〕): the region passes cut or
 * capture with linear `indexOf` scans — a body of unmatched openers is one
 * region cut once, never a lazy-regex backtrack across the whole body. The
 * audit found `<a>` runs freezing the serve process past the tool deadline
 * with zero event-loop ticks; the fixtures pin the linear shape and the
 * matched-region output the former regex produced.
 */

/** Wall time of `run` in ms, best of 3 — the minimum keeps GC noise out. */
function timeOf(run: () => void): number {
  let best = Number.POSITIVE_INFINITY
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const start = performance.now()
    run()
    const ms = performance.now() - start
    if (ms < best) best = ms
  }
  return best
}

describe('fetch HTML extraction stays linear (〔2026-12-29 补 · 安全审查〕)', () => {
  it('a body of unmatched anchors cuts once: 256 KiB in < 300 ms, doubling ratio < 3', () => {
    const half = '<a>'.repeat(43_690) // ≈128 KiB, no closer anywhere
    const full = '<a>'.repeat(87_381) // ≈256 KiB
    // Five extractions per measurement keep the ratio above timer resolution.
    const halfMs = timeOf(() => {
      for (let i = 0; i < 5; i += 1) extractSummary(half, 32_768)
    })
    const fullMs = timeOf(() => {
      for (let i = 0; i < 5; i += 1) extractSummary(full, 32_768)
    })
    expect(fullMs).toBeLessThan(300)
    expect(fullMs / halfMs).toBeLessThan(3)
    // The unmatched opener made the rest one region: nothing survives.
    expect(extractSummary(full, 32_768)).toEqual({ summary: '', truncated: false })
  })

  it('unmatched link anchors skip in constant time once no closer exists', () => {
    const half = '<a href=x>'.repeat(3_276)
    const full = '<a href=x>'.repeat(6_553)
    const halfMs = timeOf(() => {
      for (let i = 0; i < 5; i += 1) extractLinks(half, 'https://e.com/', 50)
    })
    const fullMs = timeOf(() => {
      for (let i = 0; i < 5; i += 1) extractLinks(full, 'https://e.com/', 50)
    })
    expect(fullMs).toBeLessThan(300)
    expect(fullMs / halfMs).toBeLessThan(3)
    expect(extractLinks(full, 'https://e.com/', 50)).toEqual([])
  })

  it('unmatched title tags answer the title in linear time', () => {
    const half = '<title>'.repeat(585)
    const full = '<title>'.repeat(1_170)
    const halfMs = timeOf(() => {
      for (let i = 0; i < 5; i += 1) extractTitle(half)
    })
    const fullMs = timeOf(() => {
      for (let i = 0; i < 5; i += 1) extractTitle(full)
    })
    expect(fullMs).toBeLessThan(300)
    expect(fullMs / halfMs).toBeLessThan(3)
    expect(extractTitle(full)).toBe('')
  })

  it('benign pages keep their title, summary and links identical to the former regexes', () => {
    const page =
      '<html><head><title>Example</title></head><body><p>Hello world</p><a href="/b">next</a>' +
      '<!-- c --><script>bad()</script><style>p{color:red}</style>' +
      "<a href='//e.com/q'>q</a><pre>const x = 1;</pre></body></html>"
    expect(extractTitle(page)).toBe('Example')
    expect(extractSummary(page, 8_000)).toEqual({
      summary: 'Hello world\n\n```\nconst x = 1;\n```',
      truncated: false,
    })
    expect(extractLinks(page, 'https://example.com/a', 50)).toEqual([
      { url: 'https://example.com/b', title: 'next' },
      { url: 'https://e.com/q', title: 'q' },
    ])
  })

  it('matched regions across cases, quoting styles and closers still extract as before', () => {
    // Loose closers, bare href values, protocol-relative links, mixed case.
    const page = '<head ><title x >T</title ></head ><body><a href=/bare >b</a><PRE>c</PRE ></body>'
    expect(extractTitle(page)).toBe('T')
    expect(extractSummary(page, 8_000).summary).toBe('```\nc\n```')
    expect(extractLinks(page, 'https://example.com/a', 50)).toEqual([
      { url: 'https://example.com/bare', title: 'b' },
    ])
    // An unclosed <pre> keeps its text (no region), as the former regex did.
    expect(extractSummary('<body><pre>cut off no closer<p>after', 8_000).summary).toBe(
      'cut off no closer after',
    )
    // An unclosed <title> is skipped; a later closed one still wins.
    expect(extractTitle('<html><title>half<title>done</title><p>x</p>')).toBe('half done')
  })
})
