import type { Region } from '../types.js'

/** The capture region (specs/qrsync R14): normalized 0..1 coordinates against
 *  the preview, persisted in this App's localStorage, cleared by the button. */

export const REGION_STORAGE_KEY = 'infinia.qrsync.region'

/** A region is usable only when it has area: w and h above 2% (digest §7). */
export function regionUsable(region: Region | null): region is Region {
  return region !== null && region.w > 0.02 && region.h > 0.02
}

/** Clamps point pairs from a drag into a region of at least those fractions. */
export function regionFromPoints(ax: number, ay: number, bx: number, by: number): Region {
  const x1 = Math.min(Math.max(ax, 0), 1)
  const x2 = Math.min(Math.max(bx, 0), 1)
  const y1 = Math.min(Math.max(ay, 0), 1)
  const y2 = Math.min(Math.max(by, 0), 1)
  return { x: Math.min(x1, x2), y: Math.min(y1, y2), w: Math.abs(x2 - x1), h: Math.abs(y2 - y1) }
}

/**
 * The App's storage: the sandboxed App iframe runs on an opaque origin, where
 * touching `window.localStorage` THROWS a SecurityError (found on the real
 * host — the App went blank switching tabs). So every access is attempted
 * lazily and an in-memory stand-in is used whenever the real one refuses.
 */
let memoryStandIn: Storage | null = null

/** Test seam: forgets the in-memory stand-in so the real storage is probed again. */
export function resetRegionStorageForTests(): void {
  memoryStandIn = null
}

function safeStorage(): Storage {
  if (memoryStandIn !== null) return memoryStandIn
  try {
    const probe = `${REGION_STORAGE_KEY}.probe`
    window.localStorage.setItem(probe, '1')
    window.localStorage.removeItem(probe)
    return window.localStorage
  } catch {
    const entries = new Map<string, string>()
    const memory = {
      get length() {
        return entries.size
      },
      key: (index: number) => [...entries.keys()][index] ?? null,
      getItem: (key: string) => entries.get(key) ?? null,
      setItem: (key: string, value: string) => {
        entries.set(key, String(value))
      },
      removeItem: (key: string) => {
        entries.delete(key)
      },
      clear: () => {
        entries.clear()
      },
    }
    memoryStandIn = memory as unknown as Storage
    return memoryStandIn
  }
}

export function loadRegion(storage: Storage = safeStorage()): Region | null {
  const raw = storage.getItem(REGION_STORAGE_KEY)
  if (raw === null) return null
  try {
    const parsed: unknown = JSON.parse(raw)
    if (typeof parsed !== 'object' || parsed === null) return null
    const candidate = parsed as Record<string, unknown>
    const { x, y, w, h } = candidate
    if (![x, y, w, h].every((value) => typeof value === 'number' && Number.isFinite(value))) return null
    const region: Region = { x: x as number, y: y as number, w: w as number, h: h as number }
    return regionUsable(region) ? region : null
  } catch {
    return null
  }
}

export function saveRegion(region: Region, storage: Storage = safeStorage()): void {
  storage.setItem(REGION_STORAGE_KEY, JSON.stringify(region))
}

export function clearRegion(storage: Storage = safeStorage()): void {
  storage.removeItem(REGION_STORAGE_KEY)
}

/** The pixel rectangle a normalized region selects inside a W×H frame. */
export function pixelRectOf(region: Region | null, width: number, height: number): { x: number; y: number; w: number; h: number } {
  if (!regionUsable(region)) return { x: 0, y: 0, w: width, h: height }
  return {
    x: Math.round(region.x * width),
    y: Math.round(region.y * height),
    w: Math.max(1, Math.round(region.w * width)),
    h: Math.max(1, Math.round(region.h * height)),
  }
}

/** Composes a drag made over the CROPPED preview back into full-screen
 *  coordinates (R11, revision 2026-12-22): when a region is set, the host
 *  answers that crop, so a re-drag on the preview is relative to it. The
 *  crop is a subset of [0,1]² and the drag is clamped to [0,1]², so the
 *  composition stays inside the screen. */
export function regionInCrop(drag: Region, crop: Region): Region {
  return {
    x: crop.x + drag.x * crop.w,
    y: crop.y + drag.y * crop.h,
    w: drag.w * crop.w,
    h: drag.h * crop.h,
  }
}
