import { afterEach, describe, expect, it } from 'vitest'

import {
  clearRegion,
  loadRegion,
  REGION_STORAGE_KEY,
  regionInCrop,
  saveRegion,
  resetRegionStorageForTests,
} from './region.js'

function memoryStorage(): Storage {
  const entries = new Map<string, string>()
  return {
    length: 0,
    key: () => null,
    getItem: (key) => entries.get(key) ?? null,
    setItem: (key, value) => {
      entries.set(key, String(value))
    },
    removeItem: (key) => {
      entries.delete(key)
    },
    clear: () => {
      entries.clear()
    },
  }
}

afterEach(() => {
  delete (window as { localStorage?: unknown }).localStorage
  resetRegionStorageForTests()
})

describe('the capture region store (specs/qrsync R14)', () => {
  it('round-trips a usable region through a given storage and clears it', () => {
    const storage = memoryStorage()
    const region = { x: 0.1, y: 0.2, w: 0.3, h: 0.4 }
    saveRegion(region, storage)
    expect(JSON.parse(storage.getItem(REGION_STORAGE_KEY) ?? '')).toEqual(region)
    expect(loadRegion(storage)).toEqual(region)
    clearRegion(storage)
    expect(loadRegion(storage)).toBeNull()
  })

  it('drops a stored region without area or with garbage', () => {
    const storage = memoryStorage()
    storage.setItem(REGION_STORAGE_KEY, JSON.stringify({ x: 0, y: 0, w: 0.01, h: 0.5 }))
    expect(loadRegion(storage)).toBeNull()
    storage.setItem(REGION_STORAGE_KEY, '{not json')
    expect(loadRegion(storage)).toBeNull()
  })

  it('falls back to memory when the sandboxed origin refuses localStorage (real-host regression)', () => {
    const refusing = {
      get() {
        throw new DOMException('The document is sandboxed and lacks the allow-same-origin flag.', 'SecurityError')
      },
    } as unknown as Storage
    Object.defineProperty(window, 'localStorage', { configurable: true, get: () => refusing })
    expect(() => saveRegion({ x: 0.2, y: 0.2, w: 0.5, h: 0.5 })).not.toThrow()
    expect(loadRegion()).toEqual({ x: 0.2, y: 0.2, w: 0.5, h: 0.5 })
    expect(() => clearRegion()).not.toThrow()
    expect(loadRegion()).toBeNull()
  })

  it('regionInCrop composes a drag on the cropped preview into screen coordinates (R11 revision)', () => {
    // R11 revision: the host answers the already-cropped frame, so the preview
    // shows the region; a re-drag there is relative to the crop.
    const crop = { x: 0.2, y: 0.1, w: 0.5, h: 0.5 }
    expect(regionInCrop({ x: 0, y: 0, w: 1, h: 1 }, crop)).toEqual(crop)
    const composed = regionInCrop({ x: 0.2, y: 0.2, w: 0.2, h: 0.2 }, crop)
    expect(composed.x).toBeCloseTo(0.3)
    expect(composed.y).toBeCloseTo(0.2)
    expect(composed.w).toBeCloseTo(0.1)
    expect(composed.h).toBeCloseTo(0.1)
  })
})
