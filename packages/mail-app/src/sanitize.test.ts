import { describe, expect, it } from 'vitest'
import { htmlToText, sanitizeHtml, sanitizeNodes } from './sanitize.js'

/** The §10.15 / E19 Word-HTML case pinned by the digest. */
const WORD_HTML = [
  '<div>',
  '<p class="MsoNormal" style="margin: 0cm 0cm 10pt; line-height: 200%;"><b><span style=\'font-size: 12pt; font-family: "Times New Roman"\', "serif";\'>Quarterly</span></b> report</p>',
  '<script>window.alert(1)</script>',
  '<table class="MsoTableGrid" style="border-collapse: collapse"><tr><td style="color: red; background-color: yellow">East</td><td style="position: absolute">West</td></tr></table>',
  '<a href="javascript:alert(1)">bad</a><a href="https://example.com" target="_blank" onclick="alert(2)">good</a>',
  '<img src="javascript:alert(3)" onerror="alert(4)" alt="x">',
  '<!-- comment --><font size="2">legacy</font>',
].join('')

describe('sanitizeHtml (specs/mail R33, E19)', () => {
  it('the Word-HTML case: classes/scripts/javascript: dropped, table and <b> kept, only safe style properties remain', () => {
    const out = sanitizeHtml(WORD_HTML)
    expect(out).not.toContain('MsoNormal')
    expect(out).not.toContain('MsoTableGrid')
    expect(out).not.toContain('<script')
    expect(out).not.toContain('window.alert')
    expect(out).not.toContain('javascript:')
    expect(out).not.toContain('onerror')
    expect(out).not.toContain('onclick')
    expect(out).not.toContain('target=')
    expect(out).toContain('<b>')
    expect(out).toContain('<table>')
    expect(out).toContain('<td>')
    expect(out).toContain('https://example.com')
    // Only the allowlisted style properties survive; `line-height`, `position`,
    // `font-family` are gone, `color` / `background-color` stay.
    expect(out).toContain('color: red')
    expect(out).not.toContain('line-height')
    expect(out).not.toContain('position')
    expect(out).not.toContain('font-family')
    expect(out).not.toContain('<img')
    expect(out).not.toContain('<!--')
    expect(out).toContain('legacy')
    // The unknown <font> tag unwraps to its text; the safe <b> inside <p> is kept.
    expect(out).toContain('<p>')
  })

  it('plain text is derivable from the sanitised HTML', () => {
    const text = htmlToText(sanitizeHtml(WORD_HTML))
    expect(text).toContain('Quarterly')
    expect(text).toContain('East')
    expect(text).toContain('good')
    expect(text).not.toContain('alert')
  })

  it('drops script/style/iframe/form entirely with their content', () => {
    const out = sanitizeHtml('<p>a</p><style>p{color:red}</style><iframe src="https://x"></iframe><form><input value="y"><p>hidden</p></form><p>b</p>')
    expect(out).toBe('<p>a</p><p>b</p>')
  })

  it('keeps only http/https/mailto hrefs, stripping control characters inside the URL', () => {
    expect(sanitizeHtml('<a href="javascript:alert(1)">x</a>')).toBe('<a>x</a>')
    expect(sanitizeHtml('<a href="java\nscript:alert(1)">x</a>')).toBe('<a>x</a>')
    expect(sanitizeHtml('<a href="mailto:a@x.com">x</a>')).toBe('<a href="mailto:a@x.com">x</a>')
    expect(sanitizeHtml('<a href="HTTPS://X.COM/a">x</a>')).toBe('<a href="HTTPS://X.COM/a">x</a>')
    expect(sanitizeHtml('<a href="/relative">x</a>')).toBe('<a>x</a>')
  })

  it('drops a style attribute when any declaration is not allowlisted, over-length, or unsafe', () => {
    expect(sanitizeHtml('<p style="color: red; line-height: 2">x</p>')).toBe('<p>x</p>')
    expect(sanitizeHtml('<p style="color: url(evil)">x</p>')).toBe('<p>x</p>')
    expect(sanitizeHtml('<p style="text-align: expression(alert(1))">x</p>')).toBe('<p>x</p>')
    const long = 'a'.repeat(81)
    expect(sanitizeHtml(`<p style="color: ${long}">x</p>`)).toBe('<p>x</p>')
    expect(sanitizeHtml('<p style="font-size: 14px; font-weight: bold">x</p>')).toBe('<p style="font-size: 14px; font-weight: bold">x</p>')
    expect(sanitizeHtml('<p style="TEXT-ALIGN: center">x</p>')).toBe('<p style="text-align: center">x</p>')
  })

  it('keeps h1–h3, lists, blockquote, pre and code', () => {
    const out = sanitizeHtml('<h1>A</h1><h2>B</h2><h3>C</h3><ul><li>i</li></ul><ol><li>n</li></ol><blockquote><pre><code>c</code></pre></blockquote>')
    expect(out).toContain('<h1>')
    expect(out).toContain('<h2>')
    expect(out).toContain('<h3>')
    expect(out).toContain('<ul><li>')
    expect(out).toContain('<ol><li>')
    expect(out).toContain('<blockquote>')
    expect(out).toContain('<pre><code>')
  })

  it('sanitizeNodes returns adoptable nodes for the preview mount', () => {
    const container = document.createElement('div')
    container.append(...sanitizeNodes('<p style="color: red">hi<script>bad()</script></p>'))
    expect(container.innerHTML).toBe('<p style="color: red">hi</p>')
  })
})

describe('htmlToText (R17 纯文本抽取)', () => {
  it('blocks end lines, br breaks, inline markup stays inline', () => {
    expect(htmlToText('<p>Hello</p><p>World</p>')).toBe('Hello\nWorld')
    expect(htmlToText('a<br>b')).toBe('a\nb')
    expect(htmlToText('<div><b>bold</b> tail</div>')).toBe('bold tail')
    expect(htmlToText('<ul><li>one</li><li>two</li></ul>')).toBe('one\ntwo')
    expect(htmlToText('<table><tr><td>a</td><td>b</td></tr></table>')).toBe('a\tb')
  })

  it('collapses whitespace and trims', () => {
    expect(htmlToText('<p>  many   spaces  </p>')).toBe('many spaces')
    expect(htmlToText('<div></div><div>x</div>')).toBe('x')
  })
})
