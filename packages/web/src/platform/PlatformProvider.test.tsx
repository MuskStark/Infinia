// Platform seam: inside the provider, usePlatform() resolves the injected
// platform, falling back to the client registry's browser implementation;
// outside it, the hook refuses.
import { render, screen, cleanup } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { PlatformProvider, usePlatform } from './PlatformProvider.js'

afterEach(cleanup)

function Probe() {
  const platform = usePlatform()
  return <p data-testid="caps">{platform.capabilities().desktop ? 'desktop' : 'browser'}</p>
}

describe('PlatformProvider', () => {
  it('falls back to the browser platform', () => {
    render(
      <PlatformProvider platform={undefined}>
        <Probe />
      </PlatformProvider>,
    )
    expect(screen.getByTestId('caps').textContent).toBe('browser')
  })

  it('exposes an injected platform', () => {
    render(
      <PlatformProvider
        platform={{
          pickFiles: async () => [],
          pickDirectory: async () => null,
          pickFilePath: async () => null,
          openExternal: async () => {},
          revealInFolder: async () => false,
          copyText: async () => {},
          copyImageToClipboard: async () => {},
          notify: async () => {},
          windowControls: () => ({ minimize: async () => {}, maximize: async () => {}, close: async () => {} }),
          restartBackend: async () => {},
          checkForUpdate: async () => ({ available: false }),
          capabilities: () => ({ desktop: true, systemNotifications: true, updates: true }),
        }}
      >
        <Probe />
      </PlatformProvider>,
    )
    expect(screen.getByTestId('caps').textContent).toBe('desktop')
  })
})
