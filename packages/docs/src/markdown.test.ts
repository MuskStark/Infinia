import { describe, expect, it } from 'vitest'

import { headingSlug, renderMarkdown, visibleText } from './markdown.js'

describe('renderMarkdown', () => {
  it('renders headings with slugs and collects them', () => {
    const { html, headings } = renderMarkdown('# First steps\n\n## Risk of full access\n')
    expect(html).toContain('<h1 id="first-steps">First steps</h1>')
    expect(html).toContain('<h2 id="risk-of-full-access">Risk of full access</h2>')
    expect(headings).toEqual([
      { id: 'first-steps', text: 'First steps' },
      { id: 'risk-of-full-access', text: 'Risk of full access' },
    ])
  })

  it('keeps CJK heading text in slugs', () => {
    expect(headingSlug('退出码约定')).toBe('退出码约定')
    expect(headingSlug('常 见 问 题')).toBe('常-见-问-题')
  })

  it('renders paragraphs, joining wrapped lines', () => {
    const { html } = renderMarkdown('one line\ncontinued here\n')
    expect(html).toBe('<p>one line continued here</p>')
  })

  it('renders unordered and ordered lists including one nesting level', () => {
    const { html } = renderMarkdown('- top\n  - nested\n1. first\n2. second\n')
    expect(html).toContain('<ul><li>top<ul><li>nested</li></ul></li></ul>')
    expect(html).toContain('<ol><li>first</li><li>second</li></ol>')
  })

  it('renders fenced code blocks escaped and verbatim', () => {
    const { html } = renderMarkdown('```sh\ninfinia serve --web <&>\n```\n')
    expect(html).toContain('<pre><code>infinia serve --web &lt;&amp;&gt;</code></pre>')
  })

  it('renders links, bold and inline code; escapes plain HTML', () => {
    const { html } = renderMarkdown(
      'See [serve](../cli/serve) for `--port` and **bold**, plus `<script>` safety.\n',
    )
    expect(html).toContain('<a href="../cli/serve">serve</a>')
    expect(html).toContain('<code>--port</code>')
    expect(html).toContain('<strong>bold</strong>')
    expect(html).toContain('&lt;script&gt;')
    expect(html).not.toContain('<script>')
  })

  it('protects inline code from later inline rules', () => {
    const { html } = renderMarkdown('a `x ** y` b\n')
    expect(html).toContain('<code>x ** y</code>')
    expect(html).not.toContain('<strong>')
  })
})

describe('visibleText', () => {
  it('strips markup and fences to plain text', () => {
    const text = visibleText('---\ntitle: x\n---\n# Head\n\n- item\n\n```sh\ninfinia serve\n```\n\n[link](target) and **bold** `code`\n')
    expect(text).toContain('Head')
    expect(text).toContain('item')
    expect(text).toContain('link')
    expect(text).toContain('bold')
    expect(text).toContain('code')
    expect(text).not.toContain('infinia serve')
    expect(text).not.toContain('# Head')
  })
})
