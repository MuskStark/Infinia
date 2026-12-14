/*
 * First-run title bar (specs/web/SPEC.md R137; AGENTS.md「macOS window
 * controls」): the wizard is a window's first screen, so its first row
 * belongs to the same rules as every other window — the top-left corner is
 * the system traffic lights' on macOS (nothing drawn under it, the leading
 * inset taken from `useDesktopChrome()`), and the frameless Windows/Linux
 * shell needs its window keys or the window cannot be closed or dragged.
 */
import { cleanup, render } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'

import { PlatformProvider } from '../platform/PlatformProvider.js'
import { createFakePlatform } from '../test/fakePlatform.js'
import { SetupTitleBar } from './SetupTitleBar.js'

const REAL_UA = window.navigator.userAgent
const MAC_UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Safari/605.1.15'
const WINDOWS_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130 Safari/537.36'

function setUA(ua: string): void {
  Object.defineProperty(window.navigator, 'userAgent', { value: ua, configurable: true })
}

function renderBar(desktop: boolean): void {
  render(
    <PlatformProvider platform={desktop ? createFakePlatform({ desktop: true }) : undefined}>
      <SetupTitleBar />
    </PlatformProvider>,
  )
}

afterEach(() => {
  cleanup()
  setUA(REAL_UA)
})

describe('SetupTitleBar (R137)', () => {
  it('is one 44px first row whose leading inset comes from the desktop chrome on macOS', () => {
    setUA(MAC_UA)
    renderBar(true)
    const bar = document.querySelector<HTMLElement>('[data-part="setup-titlebar"]')
    expect(bar).not.toBeNull()
    expect(bar?.className).toContain('h-[var(--tabbar-h)]')
    // The same env() inset as the main band and the settings title bar —
    // never a hand-written left inset.
    expect(bar?.style.paddingLeft).toBe('env(titlebar-area-x, 80px)')
    const drag = document.querySelector<HTMLElement>('[data-part="setup-titlebar-drag-region"]')
    expect(drag).not.toBeNull()
    expect(drag?.style.width).toBe('env(titlebar-area-x, 80px)')
    // macOS draws its own traffic lights: no self-drawn keys.
    expect(document.querySelector('[data-part="window-controls"]')).toBeNull()
  })

  it('renders the window keys on the frameless Windows/Linux desktop', () => {
    setUA(WINDOWS_UA)
    renderBar(true)
    expect(document.querySelector('[data-part="setup-titlebar"]')).not.toBeNull()
    expect(document.querySelector('[data-part="window-minimize"]')).not.toBeNull()
    expect(document.querySelector('[data-part="window-maximize"]')).not.toBeNull()
    expect(document.querySelector('[data-part="window-close"]')).not.toBeNull()
  })

  it('renders nothing but an empty row in the browser', () => {
    renderBar(false)
    const bar = document.querySelector<HTMLElement>('[data-part="setup-titlebar"]')
    expect(bar).not.toBeNull()
    expect(bar?.style.paddingLeft).toBe('')
    expect(document.querySelector('[data-part="setup-titlebar-drag-region"]')).toBeNull()
    expect(document.querySelector('[data-part="window-controls"]')).toBeNull()
  })
})
