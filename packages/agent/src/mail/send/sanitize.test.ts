import { describe, expect, it } from 'vitest'

import { htmlToText, sanitizeHtml } from './sanitize.js'

/**
 * HTML sanitising and text extraction (specs/mail R19, E19): Word HTML with
 * `MsoNormal` classes, inline styles, scripts and `javascript:` images loses
 * the dangerous parts and keeps tables, `<b>` and the whitelisted style
 * properties; plain text stays derivable.
 */

const WORD_HTML = [
  '<html><head><title>Quarterly</title><style>p{color:red}</style></head><body>',
  '<p class="MsoNormal" style="font-size:14px;color:#333333;mso-spacing:wide">Hello <b>World</b></p>',
  '<script>alert("x")</script>',
  '<table class="MsoTableGrid"><tr><td style="text-align:center;border:1px solid black">Cell <i>A</i></td>',
  '<td style="background-color:url(evil)">B</td></tr></table>',
  '<img src="javascript:alert(1)" alt="badge">',
  '<a href="javascript:alert(2)" class="Link">a link</a>',
  '<a href="https://example.com" class="Link">a real link</a>',
  '<span style="text-decoration:underline">underlined</span>',
  '<p style="color:expression(alert(3));margin-left:20px">styled</p>',
  '</body></html>',
].join('')

describe('sanitizeHtml (E19)', () => {
  it('drops classes, scripts and javascript URLs while keeping tables and <b>', () => {
    const clean = sanitizeHtml(WORD_HTML)
    expect(clean).not.toContain('MsoNormal')
    expect(clean).not.toContain('<script')
    expect(clean).not.toContain('alert')
    expect(clean).not.toContain('javascript:')
    expect(clean).toContain('<table>')
    expect(clean).toContain('<b>World</b>')
    expect(clean).toContain('<td')
    expect(clean).toContain('<i>A</i>')
    // The javascript: anchor keeps no href; the https one survives.
    expect(clean).not.toContain('href="javascript:')
    expect(clean).toContain('href="https://example.com"')
    expect(clean).toContain('<a>a link</a>')
  })

  it('keeps only the twelve safe style properties with short inert values', () => {
    const clean = sanitizeHtml(WORD_HTML)
    expect(clean).toContain('font-size:14px;')
    expect(clean).toContain('text-align:center;')
    expect(clean).toContain('text-decoration:underline')
    expect(clean).toContain('margin-left:20px')
    // url(), expression() and overlong values drop with the whole declaration.
    expect(clean).not.toContain('url(')
    expect(clean).not.toContain('expression')
    expect(clean).not.toContain('mso-spacing')
    expect(clean).not.toContain('background-color')
    // `border` is one of the twelve safe properties and survives.
    expect(clean).toContain('border:1px solid black')
  })

  it('rejects a safe property whose value is over 80 characters or carries url(', () => {
    const long = sanitizeHtml('<p style="color:' + 'a'.repeat(81) + '">x</p>')
    expect(long).toBe('<p>x</p>')
    const withUrl = sanitizeHtml('<p style="text-align:url(http://x)">x</p>')
    expect(withUrl).toBe('<p>x</p>')
  })

  it('drops the head style block and title entirely', () => {
    const clean = sanitizeHtml(WORD_HTML)
    expect(clean).not.toContain('Quarterly')
    expect(clean).not.toContain('<style')
    expect(clean).not.toContain('color:red')
  })

  it('keeps an http image and its alt text', () => {
    const clean = sanitizeHtml('<img src="http://x/badge.png" alt="badge" class="x">')
    expect(clean).toContain('src="http://x/badge.png"')
    expect(clean).toContain('alt="badge"')
    expect(clean).not.toContain('class')
  })

  it('keeps mailto links next to http and https', () => {
    const clean = sanitizeHtml('<a href="mailto:a@x.com">mail</a>')
    expect(clean).toContain('href="mailto:a@x.com"')
  })
})

describe('htmlToText', () => {
  it('extracts block-aware text with entities decoded and whitespace normalised', () => {
    const text = htmlToText(
      '<p>Hello <b>World</b></p><div>Line&amp;1</div><table><tr><td>A</td><td>B</td></tr></table>' +
        '<p> spaced&nbsp;&nbsp; out </p><br><p>tail</p>',
    )
    expect(text).toBe(['Hello World', 'Line&1', 'A B', 'spaced out', 'tail'].join('\n'))
  })

  it('derives plain text from the sanitized Word HTML (E19)', () => {
    const text = htmlToText(sanitizeHtml(WORD_HTML))
    expect(text).toContain('Hello World')
    expect(text).toContain('Cell A B')
    expect(text).toContain('a link')
    expect(text).toContain('a real link')
    expect(text).toContain('underlined')
    expect(text).toContain('styled')
    expect(text).not.toContain('alert')
    expect(text).not.toContain('<')
    expect(text).not.toContain('&amp;')
  })

  it('decodes numeric entities and keeps unknown ones', () => {
    expect(htmlToText('<p>&#72;&#x69; &weird; ok</p>')).toBe('Hi &weird; ok')
  })

  it('returns the empty string for empty input', () => {
    expect(htmlToText('')).toBe('')
  })
})
