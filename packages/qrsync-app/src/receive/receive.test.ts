import { describe, expect, it } from 'vitest'
import { RateMeter } from './rate.js'
import { clearRegion, loadRegion, pixelRectOf, regionFromPoints, regionUsable, saveRegion } from './region.js'

describe('RateMeter (R14: 块/秒 over a 5 s window)', () => {
  it('counts hits inside the window, drops the aged-out ones, one decimal', () => {
    const meter = new RateMeter()
    for (let index = 0; index < 5; index += 1) meter.hit(1000 + index * 100)
    expect(meter.value(5500)).toBe(1)
    // Ten hits inside one second read as 2 blocks/s over the 5 s window.
    for (let index = 0; index < 10; index += 1) meter.hit(6000 + index * 100)
    expect(meter.value(6950)).toBe(2)
    // Everything ages out.
    expect(meter.value(15000)).toBe(0)
  })
})

describe('region math (R14)', () => {
  it('a region is usable only above 2% in both dimensions', () => {
    expect(regionUsable({ x: 0.1, y: 0.1, w: 0.5, h: 0.5 })).toBe(true)
    expect(regionUsable({ x: 0.1, y: 0.1, w: 0.01, h: 0.5 })).toBe(false)
    expect(regionUsable({ x: 0.1, y: 0.1, w: 0.5, h: 0.02 })).toBe(false)
    expect(regionUsable(null)).toBe(false)
  })

  it('a drag from any corner clamps into [0,1] and orders the points', () => {
    const dragged = regionFromPoints(0.8, 0.9, 0.2, 0.4)
    expect(dragged.x).toBeCloseTo(0.2)
    expect(dragged.y).toBeCloseTo(0.4)
    expect(dragged.w).toBeCloseTo(0.6)
    expect(dragged.h).toBeCloseTo(0.5)
    expect(regionFromPoints(-0.2, 1.2, 0.5, 0.6)).toEqual({ x: 0, y: 0.6, w: 0.5, h: 0.4 })
  })

  it('persists in localStorage under `infinia.qrsync.region` and clears', () => {
    const backing = new Map<string, string>()
    const storage = {
      getItem: (key: string) => backing.get(key) ?? null,
      setItem: (key: string, value: string) => {
        backing.set(key, value)
      },
      removeItem: (key: string) => {
        backing.delete(key)
      },
    } as Storage
    expect(loadRegion(storage)).toBeNull()
    saveRegion({ x: 0.1, y: 0.2, w: 0.3, h: 0.4 }, storage)
    expect(loadRegion(storage)).toEqual({ x: 0.1, y: 0.2, w: 0.3, h: 0.4 })
    clearRegion(storage)
    expect(loadRegion(storage)).toBeNull()
    // A corrupt or unusable persisted region reads as absent.
    backing.set('infinia.qrsync.region', 'not json')
    expect(loadRegion(storage)).toBeNull()
    backing.set('infinia.qrsync.region', '{"x":0,"y":0,"w":0.001,"h":0.5}')
    expect(loadRegion(storage)).toBeNull()
  })

  it('pixelRectOf maps the normalized region onto the frame; none selects the whole frame', () => {
    expect(pixelRectOf({ x: 0.25, y: 0.5, w: 0.5, h: 0.25 }, 1280, 720)).toEqual({ x: 320, y: 360, w: 640, h: 180 })
    expect(pixelRectOf(null, 1280, 720)).toEqual({ x: 0, y: 0, w: 1280, h: 720 })
  })
})
