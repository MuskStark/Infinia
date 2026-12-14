// E20 macOS main-window options (S-20 R26, card R7.1): darwin keeps the
// system traffic lights at an explicit position and turns the window-controls
// overlay on (height = the title band) so the renderer can measure their real
// geometry (specs/web R122); win32/linux stay frameless with none of the
// three keys; every platform carries the security baseline plus the preload
// and the given zoom factor.
import { describe, expect, it } from 'vitest'

import { mainWindowOptions, TITLE_BAND_HEIGHT_PX } from './window-options.js'

const PRELOAD = '/app/dist/preload-cjs/preload/index.js'

describe('mainWindowOptions (E20, R26)', () => {
  it('keeps the traffic lights at an explicit position behind an overlay on darwin', () => {
    const options = mainWindowOptions({ preloadPath: PRELOAD, platform: 'darwin' })
    expect(options.titleBarStyle).toBe('hidden')
    // E20 revised (specs/desktop R26 revision, card R9.2): the first row is
    // 44px tall (--tabbar-h) and the lights ride its centre — {x:13,y:16},
    // Cherry's own main-window light position.
    expect(options.trafficLightPosition).toEqual({ x: 13, y: 16 })
    expect(options.titleBarOverlay).toEqual({ height: 44 })
    expect(options.titleBarOverlay).toEqual({ height: TITLE_BAND_HEIGHT_PX })
    expect(options.frame).toBeUndefined()
  })

  it.each(['win32', 'linux'] as const)('frames nothing and sets no title-bar keys on %s', (platform) => {
    const options = mainWindowOptions({ preloadPath: PRELOAD, platform })
    expect(options.frame).toBe(false)
    expect(options.titleBarStyle).toBeUndefined()
    expect(options.trafficLightPosition).toBeUndefined()
    expect(options.titleBarOverlay).toBeUndefined()
  })

  it.each(['darwin', 'win32', 'linux'] as const)('carries the security baseline with the preload on %s', (platform) => {
    const options = mainWindowOptions({ preloadPath: PRELOAD, platform })
    expect(options.webPreferences).toEqual({
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      preload: PRELOAD,
    })
  })

  it.each(['darwin', 'win32', 'linux'] as const)('passes the persisted zoom factor into webPreferences on %s', (platform) => {
    const options = mainWindowOptions({ preloadPath: PRELOAD, platform, zoomFactor: 1.25 })
    expect(options.webPreferences).toEqual({
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      preload: PRELOAD,
      zoomFactor: 1.25,
    })
  })
})
