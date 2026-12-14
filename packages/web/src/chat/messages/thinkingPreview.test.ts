// Behaviour ported from Cherry Studio's thinkingPreview (see the module
// header): ASCII endings need following whitespace, CJK endings do not,
// consecutive CJK endings stay together, line breaks complete a segment,
// the scan continues incrementally and restarts after a rewrite, and
// whitespace runs normalize to single spaces.
import { describe, expect, it } from 'vitest'

import {
  normalizeThinkingPreview,
  scanThinkingPreview,
  settledThinkingPreview,
} from './thinkingPreview.js'

describe('normalizeThinkingPreview', () => {
  it('collapses whitespace runs to single spaces and trims the ends', () => {
    expect(normalizeThinkingPreview('  第一  行\t第二\n\n行  ')).toBe('第一 行 第二 行')
    expect(normalizeThinkingPreview('already clean')).toBe('already clean')
  })

  it('returns empty for empty text', () => {
    expect(normalizeThinkingPreview('')).toBe('')
  })
})

describe('scanThinkingPreview', () => {
  it('an ASCII sentence ending completes a segment only when whitespace follows', () => {
    expect(scanThinkingPreview('Trying a. b').preview).toBe('Trying a.')
    expect(scanThinkingPreview('Trying a.b').preview).toBe('')
    // The last character is never a boundary, so a trailing `.!?` waits for
    // the next chunk (exactly like Cherry's scanner).
    expect(scanThinkingPreview('Trying a.').preview).toBe('')
  })

  it('a CJK sentence ending completes a segment without trailing whitespace', () => {
    expect(scanThinkingPreview('想好了。接下来改样式').preview).toBe('想好了。')
    expect(scanThinkingPreview('想好了').preview).toBe('')
  })

  it('consecutive CJK endings stay in one segment', () => {
    expect(scanThinkingPreview('好！！').preview).toBe('好！！')
    expect(scanThinkingPreview('好！！接着想').preview).toBe('好！！')
  })

  it('a line break completes a segment, including a trailing one', () => {
    expect(scanThinkingPreview('第一行\n第二行').preview).toBe('第一行')
    expect(scanThinkingPreview('第一行\n').preview).toBe('第一行')
    expect(scanThinkingPreview('第一行\r\n第二行').preview).toBe('第一行')
  })

  it('normalizes whitespace inside completed segments', () => {
    expect(scanThinkingPreview('第一  行\n\n第二\t行').preview).toBe('第一 行')
  })

  it('keeps only the latest completed segment as the preview', () => {
    expect(scanThinkingPreview('一句。又一句。第三句还没写完').preview).toBe('又一句。')
  })

  it('returns empty until anything completed', () => {
    expect(scanThinkingPreview('').preview).toBe('')
    expect(scanThinkingPreview('还在写一半').preview).toBe('')
  })

  it('continues scanning from the previous state as the text grows', () => {
    const first = scanThinkingPreview('第一句话。')
    expect(first.preview).toBe('第一句话。')
    const second = scanThinkingPreview('第一句话。第二句', first.state)
    expect(second.preview).toBe('第一句话。')
    const third = scanThinkingPreview('第一句话。第二句写完了。', second.state)
    expect(third.preview).toBe('第二句写完了。')
  })

  it('restarts from scratch when the prefix was rewritten', () => {
    const original = scanThinkingPreview('First sentence. ')
    expect(original.preview).toBe('First sentence.')
    const shortened = scanThinkingPreview('重写', original.state)
    expect(shortened.preview).toBe('')
    const rewritten = scanThinkingPreview('完全不同的开头。接着写', original.state)
    expect(rewritten.preview).toBe('完全不同的开头。')
  })
})

describe('settledThinkingPreview', () => {
  it('returns the first completed sentence, not the whole text', () => {
    expect(settledThinkingPreview('第一句。第二句。第三句。')).toBe('第一句。')
  })

  it('returns the first line when line breaks separate segments', () => {
    expect(settledThinkingPreview('先检查登录逻辑\n再补一轮暗色主题的测试')).toBe('先检查登录逻辑')
    expect(settledThinkingPreview('\n\n开头有空白。后面还有')).toBe('开头有空白。')
  })

  it('falls back to the whole normalized text when nothing completed', () => {
    expect(settledThinkingPreview('还在写 一半')).toBe('还在写 一半')
    expect(settledThinkingPreview('好！！')).toBe('好！！')
    expect(settledThinkingPreview('')).toBe('')
  })
})
