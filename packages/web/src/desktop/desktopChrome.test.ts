// Specs/web R26 → R122 (desktop titlebar corner insets, card R7.1) unit
// contract: the inset numbers come only from this module, so the pure
// decision is locked here — macOS leads with the MEASURED traffic-light area
// (the `env(titlebar-area-x, 80px)` CSS reserve on hosts without the overlay
// API, nothing while native fullscreen hides the lights, the measured width
// with the 80 px floor otherwise), Windows/Linux trails with the self-drawn
// WindowControls width, the browser gets neither. The drag style lives here
// too because jsdom cannot serialize `-webkit-app-region`, so the band DOM
// tests cannot see it (specs/desktop R23).
import { describe, expect, it } from 'vitest'

import {
  bandLeadingPadPx,
  leadingReserveOf,
  leadingReservePxOf,
  tabStripDragStyle,
  tabStripInsetsOf,
  titleBandDragStyle,
  titleBandNoDragStyle,
  TRAFFIC_LIGHT_RESERVE_PX,
  WINDOW_CONTROLS_WIDTH_PX,
  type ChromeFacts,
} from './desktopChrome.js'
import { RAIL_WIDTH_PX } from '../nav/avatar.js'
import type { MacControlsGeometry } from './macWindowControls.js'

const UNSUPPORTED: MacControlsGeometry = { kind: 'unsupported' }
const HIDDEN: MacControlsGeometry = { kind: 'hidden' }
const LEADING_88: MacControlsGeometry = { kind: 'leading', width: 88, height: 40 }
/** An older system with smaller lights: below the 80 px floor (E234). */
const LEADING_61: MacControlsGeometry = { kind: 'leading', width: 61, height: 32 }

describe('leadingReserveOf / leadingReservePxOf (R122 ①, E234)', () => {
  it('falls back to the env() reserve when the host has no overlay API', () => {
    const chrome: ChromeFacts = { desktop: true, macLike: true, macControls: UNSUPPORTED }
    expect(leadingReserveOf(chrome)).toBe(`env(titlebar-area-x, ${TRAFFIC_LIGHT_RESERVE_PX}px)`)
    expect(leadingReservePxOf(UNSUPPORTED)).toBe(TRAFFIC_LIGHT_RESERVE_PX)
  })

  it('drops the reserve while the overlay is hidden (native fullscreen)', () => {
    const chrome: ChromeFacts = { desktop: true, macLike: true, macControls: HIDDEN }
    expect(leadingReserveOf(chrome)).toBeNull()
    expect(leadingReservePxOf(HIDDEN)).toBeNull()
  })

  it('takes the measured width and floors it at the 80 px reserve', () => {
    const chrome88: ChromeFacts = { desktop: true, macLike: true, macControls: LEADING_88 }
    expect(leadingReserveOf(chrome88)).toBe('88px')
    expect(leadingReservePxOf(LEADING_88)).toBe(88)
    const chrome61: ChromeFacts = { desktop: true, macLike: true, macControls: LEADING_61 }
    expect(leadingReserveOf(chrome61)).toBe(`${TRAFFIC_LIGHT_RESERVE_PX}px`)
    expect(leadingReservePxOf(LEADING_61)).toBe(TRAFFIC_LIGHT_RESERVE_PX)
  })
})

describe('tabStripInsetsOf (R122 ①, E234 whole table)', () => {
  it('reserves nothing on a non-desktop host', () => {
    expect(tabStripInsetsOf({ desktop: false, macLike: false, macControls: UNSUPPORTED })).toEqual({
      leading: null,
      trailing: null,
    })
  })

  it('falls back to the env() leading inset on macOS without the overlay API', () => {
    expect(tabStripInsetsOf({ desktop: true, macLike: true, macControls: UNSUPPORTED })).toEqual({
      leading: `env(titlebar-area-x, ${TRAFFIC_LIGHT_RESERVE_PX}px)`,
      trailing: null,
    })
  })

  it('clears the leading inset while the macOS lights are hidden (native fullscreen)', () => {
    expect(tabStripInsetsOf({ desktop: true, macLike: true, macControls: HIDDEN })).toEqual({
      leading: null,
      trailing: null,
    })
  })

  it('clears the measured leading width on macOS', () => {
    expect(tabStripInsetsOf({ desktop: true, macLike: true, macControls: LEADING_88 })).toEqual({
      leading: '88px',
      trailing: null,
    })
  })

  it('floors a smaller measured width at the 80 px reserve', () => {
    expect(tabStripInsetsOf({ desktop: true, macLike: true, macControls: LEADING_61 })).toEqual({
      leading: `${TRAFFIC_LIGHT_RESERVE_PX}px`,
      trailing: null,
    })
  })

  it('reserves the window-controls trailing inset on a frameless desktop', () => {
    expect(tabStripInsetsOf({ desktop: true, macLike: false, macControls: UNSUPPORTED })).toEqual({
      leading: null,
      trailing: `${WINDOW_CONTROLS_WIDTH_PX}px`,
    })
  })
})

// Specs/web R126 ③ (card R9.2, E242): the title band starts right of the
// icon rail, so its leading pad is the traffic-light reserve minus what the
// rail already clears, with a 2px gap before the band's first content —
// floored at 0, and nothing when there is no reserve. The formula is pinned
// by E241 ②/E235-rev's explicit arithmetic (88 − 50 + 2 = 40 for an 88px
// reserve); E242's literal 52→2/50→0 entries omit that same +2 gap
// (52 − 50 + 2 = 4, 50 − 50 + 2 = 2), so those two follow the formula.
describe('bandLeadingPadPx (R126 ③, E242)', () => {
  it('pads past the rail with the 2px gap and floors at zero', () => {
    expect(bandLeadingPadPx(86, RAIL_WIDTH_PX)).toBe(38)
    expect(bandLeadingPadPx(88, RAIL_WIDTH_PX)).toBe(40)
    expect(bandLeadingPadPx(52, RAIL_WIDTH_PX)).toBe(4)
    expect(bandLeadingPadPx(50, RAIL_WIDTH_PX)).toBe(2)
    expect(bandLeadingPadPx(40, RAIL_WIDTH_PX)).toBe(0)
    expect(bandLeadingPadPx(null, RAIL_WIDTH_PX)).toBe(0)
  })
})

describe('tabStripDragStyle (R26)', () => {
  it('tracks the leading inset and marks the corner draggable', () => {
    expect(tabStripDragStyle('env(titlebar-area-x, 80px)')).toEqual({
      width: 'env(titlebar-area-x, 80px)',
      WebkitAppRegion: 'drag',
    })
  })
})

// Specs/web R107 (card U15): the whole title band is the window drag region
// on a desktop shell — the R26 corner block is no longer the only drag
// region — and the band's interactive children opt out so their clicks keep
// working. Both styles are built only here because jsdom cannot serialize
// `-webkit-app-region`.
describe('titleBand drag styles (R107, card U15)', () => {
  it('marks the whole band draggable', () => {
    expect(titleBandDragStyle()).toEqual({ WebkitAppRegion: 'drag' })
  })

  it('marks the interactive children non-draggable', () => {
    expect(titleBandNoDragStyle()).toEqual({ WebkitAppRegion: 'no-drag' })
  })
})
