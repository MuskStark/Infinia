import { describe, expect, it } from 'vitest'
import { dictionary, en, errorMessage, format, formatDuration, zh } from './i18n.js'

describe('i18n dictionaries', () => {
  it('zh and en have exactly the same keys', () => {
    const zhKeys = Object.keys(zh).sort()
    const enKeys = Object.keys(en).sort()
    expect(zhKeys).toEqual(enKeys)
  })

  it('every value is non-empty in both dictionaries', () => {
    for (const dict of [zh, en]) {
      for (const [key, value] of Object.entries(dict)) {
        expect(value.trim().length, `key ${key}`).toBeGreaterThan(0)
      }
    }
  })

  it('the camera source of the previous generation is gone (spec 差异节)', () => {
    for (const key of ['recv.camera', 'recv.cameraFailed', 'recv.cameraDenied', 'recv.cameraView', 'hist.camera']) {
      expect(Object.hasOwn(zh, key)).toBe(false)
      expect(Object.hasOwn(en, key)).toBe(false)
    }
  })

  it('the tab titles and the receiver strings are the digest verbatim', () => {
    expect(zh['nav.send']).toBe('二维码生成')
    expect(zh['nav.receive']).toBe('数据下载')
    expect(zh['recv.noMeta']).toBe('未收到元数据帧')
    expect(zh['recv.resumed']).toContain('已从本地恢复')
    expect(en['nav.send']).toBe('QR Generate')
    expect(en['recv.noMeta']).toBe('No metadata frame yet')
  })

  it('errorMessage prefers the code entry and falls back with the code', () => {
    const dict = dictionary('zh')
    expect(errorMessage(dict, 'SESSION_NOT_FOUND')).toBe(dict.SESSION_NOT_FOUND)
    const unknown = errorMessage(dict, 'TOTALLY_UNKNOWN')
    expect(unknown).toContain('TOTALLY_UNKNOWN')
    expect(unknown).toContain(dict.ERROR_GENERIC)
  })

  it('format substitutes {n} placeholders', () => {
    expect(format(zh['recv.chunks'], { received: 3, total: 10 })).toBe('3 / 10 块')
    expect(format(en['recv.rate'], { n: '1.5' })).toBe('1.5 blocks/s')
  })

  it('formatDuration climbs the unit ladder', () => {
    const dict = dictionary('zh')
    expect(formatDuration(dict, 42)).toBe('42 秒')
    expect(formatDuration(dict, 120)).toBe('2 分钟')
    expect(formatDuration(dict, 7200)).toBe('2 小时')
  })
})
