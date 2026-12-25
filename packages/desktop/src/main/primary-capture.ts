import { desktopCapturer, screen } from 'electron'

import type { CaptureFrameRegion, CaptureFrameResponse } from '../ipc-contracts.js'

import { capturePrimaryFrame, type LogicalRect } from './capture-frame.js'

// One on-demand grab of the primary display (specs/qrsync R11, 2026-12-22
// revision): the Electron adapter — `desktopCapturer` and `screen` — is the
// only Electron-touching piece; the plan, the native crop, the resize and the
// occlusion verdict stay pure in capture-frame.ts. Both the
// `platform:captureFrame` handler and the region picker's own grab go through
// here, so the resolution rules (E16a) hold everywhere.

/**
 * Grabs the primary display — cropped to the normalized `region` first when
 * one is given — and answers `{ jpeg, width, height, occluded }`. The
 * occlusion verdict (E16e) compares the main window's global logical bounds
 * (null when there is no live window) against the region on the primary
 * display; pass `windowBounds: null` when the answer is not for the App (the
 * region picker's own frame).
 */
export function capturePrimaryDisplayFrame(input: {
  region?: CaptureFrameRegion | undefined
  windowBounds: LogicalRect | null
}): Promise<CaptureFrameResponse> {
  const display = screen.getPrimaryDisplay()
  const scale = display.scaleFactor > 0 ? display.scaleFactor : 1
  return capturePrimaryFrame({
    capturer: {
      getSources: async (options) =>
        (await desktopCapturer.getSources(options)).map((source) => ({
          displayId: source.display_id,
          thumbnail: source.thumbnail,
        })),
    },
    primaryDisplayId: () => String(display.id),
    physicalDisplaySize: () => ({
      width: Math.max(1, Math.round(display.size.width * scale)),
      height: Math.max(1, Math.round(display.size.height * scale)),
    }),
    ...(input.region === undefined ? {} : { region: input.region }),
    occlusion: { windowBounds: input.windowBounds, displayBounds: display.bounds },
  })
}
