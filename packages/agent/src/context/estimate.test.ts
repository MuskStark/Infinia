import { describe, expect, it } from 'vitest'

import { estimateContext, estimateTokens } from './estimate.js'
import type { ChatMessage } from '@infinia/v2-protocol'

/** E1/E2/E3 plus the R1 CJK range table, driven as one table. */
const CASES: readonly { name: string; text: string; tokens: number }[] = [
  { name: 'E1 english', text: 'Hello, world!', tokens: 4 },
  // E2 erratum: the spec's Then claims 6 code points → 12, but its own literal
  // `你好，世界` has 5 CJK code points (U+4F60 U+597D U+FF0C U+4E16 U+754C),
  // so R1 gives 5 × 2 = 10. The R1 formula is normative (E1/E3 agree with it).
  { name: 'E2 chinese', text: '你好，世界', tokens: 10 },
  { name: 'E3 mixed', text: '重启 dev server 后再验证', tokens: 15 },
  { name: 'empty', text: '', tokens: 0 },
  { name: 'single ascii', text: 'a', tokens: 1 },
  { name: 'astral cjk U+20000', text: '\u{20000}', tokens: 2 },
  { name: 'astral non-cjk', text: '\u{1D400}', tokens: 1 },
  { name: 'below U+2E80', text: '\u{2E7F}', tokens: 1 },
  { name: 'first U+2E80', text: '\u{2E80}', tokens: 2 },
  { name: 'last U+9FFF', text: '\u{9FFF}', tokens: 2 },
  { name: 'above U+9FFF', text: '\u{A000}', tokens: 1 },
  { name: 'first U+F900', text: '\u{F900}', tokens: 2 },
  { name: 'first U+FF00', text: '\u{FF00}', tokens: 2 },
  { name: 'last U+FFEF', text: '\u{FFEF}', tokens: 2 },
  { name: 'above U+FFEF', text: '\u{FFF0}', tokens: 1 },
  { name: 'last U+2A6DF', text: '\u{2A6DF}', tokens: 2 },
  { name: 'first U+2A700', text: '\u{2A700}', tokens: 2 },
  { name: 'last U+2EBEF', text: '\u{2EBEF}', tokens: 2 },
  { name: 'above U+2EBEF', text: '\u{2EC00}', tokens: 1 },
  { name: 'alternating segments', text: 'a你b', tokens: 4 },
]

describe('estimateTokens', () => {
  it.each(CASES)('$name → $tokens', ({ text, tokens }) => {
    expect(estimateTokens(text)).toBe(tokens)
  })

  it('is pure: same input, same output (R2)', () => {
    const text = '重启 dev server 后再验证 Hello'
    expect(estimateTokens(text)).toBe(estimateTokens(text))
  })
})

describe('estimateContext', () => {
  it('estimates the concatenated system prompt + messages (R5)', () => {
    expect(estimateContext({ messages: [user('Hello, world!')] })).toBe(4)
    // 10 (你好，世界 per the E2 erratum) + the '\n' join (1 non-CJK code point).
    expect(estimateContext({ systemPrompt: '你好，世界', messages: [] })).toBe(11)
  })

  it('estimates the joined text, not the sum of parts (R5 concatenation)', () => {
    // 'a\na' is 3 non-CJK code points → ceil(3/4) = 1, while 1 + 1 = 2.
    expect(estimateContext({ messages: [user('a'), user('a')] })).toBe(1)
  })
})

function user(text: string): ChatMessage {
  return { role: 'user', content: [{ type: 'text', text }] }
}
