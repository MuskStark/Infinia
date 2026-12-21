/** Pure placement of a popover under (or above) its anchor inside the App frame:
 * coordinates are relative to `.ml-inner`, the popovers' containing block. */

/** The host clamps an App card to 80–640 px (specs/mcp R26); every screen must stay usable at 640 px. */
export const HOST_MAX_HEIGHT_PX = 640
export const POPOVER_GAP_PX = 4
export const POPOVER_MARGIN_PX = 12

export interface Rect {
  left: number
  top: number
  width: number
  height: number
}

export interface Placement {
  left: number
  top: number
  flipped: boolean
  minHeight: number | null
}

/**
 * Places `popover` next to `anchor` inside `frame`. Below the anchor unless it would push the
 * content past the host's height limit and it fits above — then it flips. When staying below
 * would make the frame taller than it is, `minHeight` grows the frame so the reported height
 * includes the popover.
 */
export function placePopover(anchor: Rect, popover: Rect, frame: { width: number; height: number }): Placement {
  const maxLeft = Math.max(0, frame.width - popover.width)
  const left = Math.min(Math.max(0, anchor.left), maxLeft)
  const below = anchor.top + anchor.height + POPOVER_GAP_PX + popover.height
  const needed = below + POPOVER_MARGIN_PX
  if (needed > HOST_MAX_HEIGHT_PX && anchor.top - POPOVER_GAP_PX >= popover.height) {
    return { left, top: anchor.top - POPOVER_GAP_PX - popover.height, flipped: true, minHeight: null }
  }
  return { left, top: anchor.top + anchor.height + POPOVER_GAP_PX, flipped: false, minHeight: needed > frame.height ? needed : null }
}
