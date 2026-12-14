// Card R6.7 §2 acceptance (specs/mcp R26, E26/E27): the sandbox CSP built
// from the resource `_meta.ui.csp`, the origin validation (https only, no
// wildcard/IP/local hosts, no path components), and the `<head>`-first CSP
// meta injection with the no-head wrap.
import { describe, expect, it } from 'vitest'

import { AppResourceError, buildCsp, validateOrigins } from './csp.js'
import { injectCsp } from './html.js'

const META_WITH_CSP = {
  ui: { csp: { resourceDomains: ['https://unpkg.com'], connectDomains: ['https://api.example.com'] } },
}

describe('buildCsp (E26/E27)', () => {
  it('no csp meta → all locked down, connect-src none', () => {
    const { csp, origins } = buildCsp({})
    expect(csp).toBe(
      "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; " +
        "img-src data:; font-src 'none'; media-src 'none'; connect-src 'none'; " +
        "frame-src 'none'; object-src 'none'; form-action 'none'; base-uri 'none'",
    )
    expect(origins).toEqual([])
  })

  it('resourceDomains + connectDomains produce the R26 directive list', () => {
    const { csp, origins } = buildCsp(META_WITH_CSP)
    expect(csp).toBe(
      "default-src 'none'; script-src 'unsafe-inline' https://unpkg.com; " +
        "style-src 'unsafe-inline' https://unpkg.com; img-src data: https://unpkg.com; " +
        'font-src https://unpkg.com; media-src https://unpkg.com; ' +
        "connect-src https://api.example.com; frame-src 'none'; object-src 'none'; " +
        "form-action 'none'; base-uri 'none'",
    )
    expect(origins).toEqual(['https://unpkg.com', 'https://api.example.com'])
  })

  it('connectDomains only still keeps asset directives empty', () => {
    const { csp, origins } = buildCsp({ ui: { csp: { connectDomains: ['https://api.example.com'] } } })
    expect(csp).toContain("script-src 'unsafe-inline';")
    expect(csp).toContain('connect-src https://api.example.com;')
    expect(origins).toEqual(['https://api.example.com'])
  })
})

describe('validateOrigins (E26/E27)', () => {
  it('accepts plain https origins and de-duplicates', () => {
    expect(validateOrigins(['https://unpkg.com', 'https://unpkg.com/'])).toEqual(['https://unpkg.com'])
  })

  it('rejects an IP literal', () => {
    expect(() => validateOrigins(['https://127.0.0.1'])).toThrow(AppResourceError)
    expect(() => validateOrigins(['https://127.0.0.1'])).toThrow('INVALID_ORIGIN')
  })

  it('rejects non-https schemes', () => {
    expect(() => validateOrigins(['http://cdn.example.com'])).toThrow('INVALID_ORIGIN')
  })

  it('rejects .local and .localhost hosts', () => {
    expect(() => validateOrigins(['https://cdn.local'])).toThrow('INVALID_ORIGIN')
    expect(() => validateOrigins(['https://cdn.localhost'])).toThrow('INVALID_ORIGIN')
  })

  it('rejects path components, query, hash, wildcard and dot endings', () => {
    expect(() => validateOrigins(['https://cdn.example.com/lib/'])).toThrow('INVALID_ORIGIN')
    expect(() => validateOrigins(['https://cdn.example.com/?x=1'])).toThrow('INVALID_ORIGIN')
    expect(() => validateOrigins(['https://cdn.example.com/#f'])).toThrow('INVALID_ORIGIN')
    expect(() => validateOrigins(['https://*.example.com'])).toThrow('INVALID_ORIGIN')
    expect(() => validateOrigins(['https://cdn.example.com.'])).toThrow('INVALID_ORIGIN')
  })

  it('rejects credentials, dotted-host-less names and non-strings', () => {
    expect(() => validateOrigins(['https://user:pw@cdn.example.com'])).toThrow('INVALID_ORIGIN')
    expect(() => validateOrigins(['https://localhost'])).toThrow('INVALID_ORIGIN')
    expect(() => validateOrigins([42])).toThrow('INVALID_ORIGIN')
    expect(() => validateOrigins('https://unpkg.com')).toThrow('INVALID_ORIGIN')
  })
})

describe('injectCsp (R26)', () => {
  const CSP = "default-src 'none'; script-src 'unsafe-inline'"

  it('inserts the meta as the first child of <head>, escaping quotes', () => {
    const html = '<html><head><title>t</title></head><body></body></html>'
    const out = injectCsp(html, CSP)
    expect(out).toBe(
      '<html><head><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; script-src \'unsafe-inline\'"><title>t</title></head><body></body></html>',
    )
  })

  it('matches a <head> tag case-insensitively and with attributes', () => {
    const out = injectCsp('<html><HEAD lang="en"><title>t</title></HEAD></html>', CSP)
    expect(out.startsWith('<html><HEAD lang="en"><meta http-equiv="Content-Security-Policy"')).toBe(true)
  })

  it('wraps the document in a fresh head when none exists', () => {
    const out = injectCsp('<html><body>hi</body></html>', CSP)
    expect(out.startsWith('<head><meta http-equiv="Content-Security-Policy"')).toBe(true)
    expect(out.endsWith('</head><html><body>hi</body></html>')).toBe(true)
  })

  it('still injects ours first when the document already carries a CSP meta', () => {
    const html =
      '<html><head><meta http-equiv="Content-Security-Policy" content="default-src *"><title>t</title></head></html>'
    const out = injectCsp(html, CSP)
    const metas = out.match(/<meta http-equiv="Content-Security-Policy"/g) ?? []
    expect(metas).toHaveLength(2)
    expect(out.indexOf("content=\"default-src 'none'")).toBeLessThan(out.indexOf('content="default-src *'))
  })
})
