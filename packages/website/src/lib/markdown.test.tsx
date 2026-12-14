import { render } from '@testing-library/react'
import { describe, expect, it } from 'vitest'

import { Markdown } from './markdown.js'

describe('Markdown (S-25 R17)', () => {
  it('E13 renders headings, emphasis, lists, fenced code and raw HTML as text', () => {
    const { container } = render(
      <Markdown markdown={'# Doc Tools\n\nReads **docs**.\n\n- a\n- b\n\n```sh\ninfinia validate .\n```\n\n<script>alert(1)</script>'} />,
    )
    expect(container.querySelectorAll('h2')).toHaveLength(1)
    expect(container.querySelector('h2')?.textContent).toBe('Doc Tools')
    expect(container.querySelector('strong')?.textContent).toBe('docs')
    expect(container.querySelectorAll('li')).toHaveLength(2)
    expect(container.querySelector('pre code')?.textContent).toBe('infinia validate .')
    expect(container.querySelector('script')).toBeNull()
    expect(container.textContent).toContain('<script>alert(1)</script>')
  })

  it('demotes every heading below the page h1 and keeps both list kinds', () => {
    const { container } = render(<Markdown markdown={'### Small\n\n1. first\n2. second\n\n*italics* and `code`'} />)
    expect(container.querySelector('h4')?.textContent).toBe('Small')
    expect(container.querySelector('ol')?.children).toHaveLength(2)
    expect(container.querySelector('em')?.textContent).toBe('italics')
    expect(container.querySelector('code')?.textContent).toBe('code')
  })

  it('E14 links only http(s) targets, in a new tab', () => {
    const { container } = render(
      <Markdown markdown={'[x](https://a.example)\n\n[y](javascript:alert(1))\n\n[z](http://b.example)'} />,
    )
    const links = [...container.querySelectorAll('a')]
    expect(links.map((link) => link.textContent)).toEqual(['x', 'z'])
    for (const link of links) {
      expect(link.getAttribute('target')).toBe('_blank')
      expect(link.getAttribute('rel')).toBe('noopener noreferrer')
    }
    expect(container.textContent).toContain('[y](javascript:alert(1))')
  })
})
