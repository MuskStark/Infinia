import { describe, expect, it } from 'vitest'

import { overlayPageHtml, overlayPageUrl } from './region-picker-overlay.js'

// The overlay page (specs/qrsync R11, E16f): the grabbed frame letterboxed, a
// crosshair, a dashed drag rectangle with the rest dimmed, Esc to cancel, and
// the raw drag reported through `window.infiniaRegionPicker`.

const FRAME = 'data:image/jpeg;base64,QUJD'

describe('overlayPageHtml', () => {
  it('embeds the grabbed frame as the image source', () => {
    const html = overlayPageHtml(FRAME)
    expect(html).toContain(`<img id="frame" alt="" draggable="false" src="${FRAME}">`)
  })

  it('letterboxes the frame with its aspect ratio preserved', () => {
    const html = overlayPageHtml(FRAME)
    expect(html).toContain('max-width: 100%')
    expect(html).toContain('max-height: 100%')
    expect(html).toContain('align-items: center')
    expect(html).toContain('justify-content: center')
  })

  it('keeps the crosshair cursor and the dashed selection with the rest dimmed', () => {
    const html = overlayPageHtml(FRAME)
    expect(html).toContain('cursor: crosshair')
    expect(html).toContain('dashed')
    expect(html).toContain('box-shadow: 0 0 0 200000px')
  })

  it('reports the finished drag with the frame box and both corners', () => {
    const html = overlayPageHtml(FRAME)
    expect(html).toContain('window.infiniaRegionPicker.report(report)')
    expect(html).toContain('boxOf(frame)')
    expect(html).toContain("'mousedown'")
    expect(html).toContain("'mousemove'")
    expect(html).toContain("'mouseup'")
  })

  it('cancels on Escape and on a plain click without drag', () => {
    const html = overlayPageHtml(FRAME)
    expect(html).toContain("'Escape'")
    expect(html).toContain('window.infiniaRegionPicker.cancel()')
    // A zero-length drag (a click) still reports — the main process applies
    // the usable threshold (E16f: below 2% = cancel).
    expect(html).toContain('start = null')
  })
})

describe('overlayPageUrl', () => {
  it('is a self-contained data: page that decodes back to the HTML', () => {
    const url = overlayPageUrl(FRAME)
    const prefix = 'data:text/html;charset=utf-8,'
    expect(url.startsWith(prefix)).toBe(true)
    expect(decodeURIComponent(url.slice(prefix.length))).toBe(overlayPageHtml(FRAME))
  })

  it('carries the frame data URL inside the page', () => {
    expect(overlayPageUrl(FRAME)).toContain(encodeURIComponent(FRAME))
  })
})
