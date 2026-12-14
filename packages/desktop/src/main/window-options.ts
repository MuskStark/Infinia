/**
 * BrowserWindow constructor options of the main window (spec S-20 R6–R9, R22,
 * R26). Pure module — no `electron` import at runtime — so the option matrix
 * is unit-testable (E20).
 *
 * Ported from Cherry Studio `src/main/core/window/windowRegistry.ts`
 * (e76eae5161eeea64fb54c5387798d34631b74a25, AGPL-3.0): the main-window
 * platform overrides — macOS `titleBarStyle: 'hidden'`, an explicit
 * `trafficLightPosition`, a `titleBarOverlay` height — structure only.
 * Modified by Infinia, 2026: the position {x:13,y:16} and the overlay height
 * 44 follow this repo's title band height (specs/desktop R26).
 *
 * R26 (card R7.1, revised from R22/R23's `hiddenInset` without an overlay;
 * revised by card R9.2 / specs/web R126: the first row is the 44px
 * `--tabbar-h` band and the lights ride its centre — Cherry's own
 * main-window light position {x:13,y:16}): macOS keeps the system traffic
 * lights at an explicit position and enables the window-controls overlay so
 * the renderer measures their real geometry
 * (`navigator.windowControlsOverlay`, specs/web R122) — the overlay draws
 * nothing on macOS. Windows/Linux keep a frameless window whose three
 * buttons come through `windowControl`.
 */

export interface MainWindowOptionsInput {
  /** The compiled sandboxed preload script. */
  preloadPath: string
  /** The persisted window zoom factor (R25); absent = the default factor. */
  zoomFactor?: number | undefined
  /** `process.platform`; injectable for tests. */
  platform?: NodeJS.Platform
}

/** Title band height the renderer reserves a corner for (specs/web `--tabbar-h`). */
export const TITLE_BAND_HEIGHT_PX = 44

export function mainWindowOptions(input: MainWindowOptionsInput): Electron.BrowserWindowConstructorOptions {
  const platform = input.platform ?? process.platform
  return {
    width: 1280,
    height: 800,
    minWidth: 960,
    minHeight: 640,
    show: false,
    // R26: macOS keeps the system traffic lights at an explicit position and
    // enables the window-controls overlay so the renderer measures their real
    // geometry (specs/web R122); Windows/Linux get a frameless window whose
    // three buttons come through `windowControl`.
    ...(platform === 'darwin'
      ? {
          titleBarStyle: 'hidden' as const,
          // R26 (card R9.2 revision): lights ride the 44px first row's
          // centre — Cherry's main-window position (windowRegistry.ts).
          trafficLightPosition: { x: 13, y: 16 },
          titleBarOverlay: { height: TITLE_BAND_HEIGHT_PX },
        }
      : { frame: false }),
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      preload: input.preloadPath,
      // R25 (card U19): the first paint already carries the user's scale.
      ...(input.zoomFactor === undefined ? {} : { zoomFactor: input.zoomFactor }),
    },
  }
}
