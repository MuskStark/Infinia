import { cleanup, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'

import { ProviderIcon } from './provider-icon.js'

/**
 * The provider icon bridge (card C0): a preset id resolves to the vendored
 * brand icon (`@cherrystudio/ui/icons`, MIT); an unknown id falls back to a
 * letter avatar. The icon loads asynchronously — the fallback covers the
 * loading window, the svg(s) replace it once loaded. A CompoundIcon renders
 * one svg per color-scheme variant (light/dark), so assertions count the
 * `[data-provider-icon]` elements instead of expecting a single node.
 */

describe('ProviderIcon', () => {
  afterEach(() => {
    cleanup()
  })

  it('renders the vendored brand icon for a known preset id', async () => {
    render(<ProviderIcon presetId="anthropic" name="Anthropic" />)
    // The fallback may flash first (async icon load); wait for the svg(s).
    await waitForSvg('anthropic')
    const icons = document.querySelectorAll('img[data-provider-icon], svg[data-provider-icon]')
    expect(icons.length).toBeGreaterThan(0)
    for (const icon of icons) {
      expect(icon.tagName.toLowerCase()).toBe('svg')
    }
    // No letter avatar remains after the load.
    expect(document.querySelector('span[data-provider-icon-fallback]')).toBeNull()
    expect(screen.getAllByRole('img', { name: 'Anthropic' }).length).toBeGreaterThan(0)
  })

  it('renders the letter avatar fallback for an unknown preset id', () => {
    render(<ProviderIcon presetId="no-such-preset" name="网关" />)
    const fallback = screen.getByRole('img', { name: '网关' })
    expect(fallback.getAttribute('data-provider-icon')).toBe('no-such-preset')
    expect(fallback.getAttribute('data-provider-icon-fallback')).toBe('true')
    expect(fallback.textContent).toBe('网')
    // No svg ever appears for an unknown id.
    expect(document.querySelector('svg[data-provider-icon]')).toBeNull()
  })

  it('falls back to the preset id initial when no name is given', () => {
    render(<ProviderIcon presetId="mystery" />)
    const fallback = screen.getByRole('img', { name: 'mystery' })
    expect(fallback.textContent).toBe('M')
  })
})

/** Waits until at least one brand svg for `presetId` is on the document. */
async function waitForSvg(presetId: string): Promise<void> {
  await waitFor(() => {
    expect(document.querySelector(`svg[data-provider-icon="${presetId}"]`)).not.toBeNull()
  })
}
