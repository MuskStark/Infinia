import { describe, expect, it } from 'vitest'
import { HOST_MAX_HEIGHT_PX, placePopover, POPOVER_GAP_PX, POPOVER_MARGIN_PX } from './place.js'

describe('placePopover (spec R35)', () => {
  it('places the popover below the anchor and grows the frame when the host limit is near', () => {
    const placement = placePopover(
      { left: 20, top: 20, width: 200, height: 34 },
      { left: 0, top: 0, width: 300, height: 280 },
      { width: 600, height: 300 },
    )
    const needed = 20 + 34 + POPOVER_GAP_PX + 280 + POPOVER_MARGIN_PX
    expect(needed).toBeLessThanOrEqual(HOST_MAX_HEIGHT_PX)
    expect(placement).toEqual({ left: 20, top: 20 + 34 + POPOVER_GAP_PX, flipped: false, minHeight: needed })
  })

  it('keeps minHeight null while the frame is already tall enough', () => {
    const placement = placePopover(
      { left: 20, top: 20, width: 200, height: 34 },
      { left: 0, top: 0, width: 300, height: 280 },
      { width: 600, height: 500 },
    )
    expect(placement).toEqual({ left: 20, top: 58, flipped: false, minHeight: null })
  })

  it('flips above the anchor when the host limit is exceeded and there is room above', () => {
    const placement = placePopover(
      { left: 40, top: 500, width: 200, height: 30 },
      { left: 0, top: 0, width: 300, height: 200 },
      { width: 600, height: 520 },
    )
    expect(placement).toEqual({ left: 40, top: 500 - POPOVER_GAP_PX - 200, flipped: true, minHeight: null })
  })

  it('stays below with a grown frame when flipping does not fit', () => {
    const placement = placePopover(
      { left: 0, top: 100, width: 200, height: 30 },
      { left: 0, top: 0, width: 300, height: 560 },
      { width: 600, height: 400 },
    )
    const needed = 100 + 30 + POPOVER_GAP_PX + 560 + POPOVER_MARGIN_PX
    expect(needed).toBeGreaterThan(HOST_MAX_HEIGHT_PX)
    expect(placement).toEqual({ left: 0, top: 134, flipped: false, minHeight: needed })
  })

  it('clamps the left edge into the frame and never below zero', () => {
    const clamped = placePopover(
      { left: 500, top: 0, width: 200, height: 30 },
      { left: 0, top: 0, width: 300, height: 100 },
      { width: 600, height: 400 },
    )
    expect(clamped.left).toBe(300)
    const negative = placePopover(
      { left: -20, top: 0, width: 200, height: 30 },
      { left: 0, top: 0, width: 300, height: 100 },
      { width: 600, height: 400 },
    )
    expect(negative.left).toBe(0)
  })
})
