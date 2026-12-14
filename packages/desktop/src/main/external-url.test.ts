import { describe, expect, it } from 'vitest'

import { windowOpenDecision } from './external-url.js'

/**
 * One external-URL policy for both exits (〔2026-12-13 补 · 代码审查〕,
 * spec S-20 R8 + R10): the IPC `openExternal` channel and the window-open
 * handler judge a URL with the same `assertHttpUrl`.
 */
describe('windowOpenDecision (R8 / R10)', () => {
  it.each([
    'https://example.com/docs',
    'http://example.com/',
    'HTTPS://EXAMPLE.COM/UPPER',
    'http://127.0.0.1:8080/x?y=1#z',
    // WHATWG parsing normalizes these to plain http(s) URLs, as the IPC guard does.
    ' https://example.com',
    'https:/example.com',
  ])('hands %s to the system browser and still denies the window', (url) => {
    expect(windowOpenDecision(url)).toEqual({ action: 'deny', openExternally: url })
  })

  it.each([
    'file:///etc/hosts',
    'javascript:alert(1)',
    'mailto:someone@example.com',
    'data:text/html,<script>alert(1)</script>',
    'ftp://example.com/',
    'file://https://example.com',
    '',
    'not a url',
  ])('denies %j without opening anything', (url) => {
    expect(windowOpenDecision(url)).toEqual({ action: 'deny', openExternally: null })
  })

  it('agrees with the IPC channel guard on the same table', async () => {
    const { assertHttpUrl } = await import('../ipc-contracts.js')
    const urls = [
      'https://example.com',
      'http://example.com',
      'file:///etc/hosts',
      'javascript:alert(1)',
      'mailto:a@b.c',
      'nonsense',
    ]
    for (const url of urls) {
      let accepted = true
      try {
        assertHttpUrl(url)
      } catch {
        accepted = false
      }
      expect(windowOpenDecision(url).openExternally !== null).toBe(accepted)
    }
  })
})
