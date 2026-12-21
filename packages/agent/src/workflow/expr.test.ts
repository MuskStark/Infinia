import { describe, expect, it } from 'vitest'

import { evaluateCondition } from './expr.js'

// S-10 §条件真值表 (card R2.8b): left/right arrive already template-resolved
// (the engine renders them); this module is the pure truth table.

describe('evaluateCondition — eq/ne', () => {
  it('compares numerically when both sides convert to finite numbers (E5: "7" gt 5)', () => {
    expect(evaluateCondition({ left: '7', op: 'eq', right: '7' })).toBe(true)
    expect(evaluateCondition({ left: 5, op: 'eq', right: '5' })).toBe(true)
    expect(evaluateCondition({ left: '5.0', op: 'eq', right: 5 })).toBe(true)
    expect(evaluateCondition({ left: 7, op: 'eq', right: 5 })).toBe(false)
  })

  it('falls back to JSON deep equality when numbers are not available', () => {
    expect(evaluateCondition({ left: 'a', op: 'eq', right: 'a' })).toBe(true)
    expect(evaluateCondition({ left: 'a', op: 'eq', right: 'b' })).toBe(false)
    expect(evaluateCondition({ left: [1, 2], op: 'eq', right: [1, 2] })).toBe(true)
    expect(evaluateCondition({ left: [1, 2], op: 'eq', right: [2, 1] })).toBe(false)
    expect(evaluateCondition({ left: { k: 1 }, op: 'eq', right: { k: 1 } })).toBe(true)
    // "7 " (trailing space) does not convert, so deep equality decides.
    expect(evaluateCondition({ left: '7 ', op: 'eq', right: 7 })).toBe(false)
    expect(evaluateCondition({ left: null, op: 'eq', right: null })).toBe(true)
  })

  it('ne is the negation of eq', () => {
    expect(evaluateCondition({ left: 1, op: 'ne', right: 2 })).toBe(true)
    expect(evaluateCondition({ left: 1, op: 'ne', right: '1' })).toBe(false)
    expect(evaluateCondition({ left: 'x', op: 'ne', right: 'y' })).toBe(true)
  })
})

describe('evaluateCondition — gt/ge/lt/le', () => {
  it('compares numerically when both sides convert (E5: content "7" gt "5")', () => {
    expect(evaluateCondition({ left: '7', op: 'gt', right: '5' })).toBe(true)
    expect(evaluateCondition({ left: 5, op: 'gt', right: 5 })).toBe(false)
    expect(evaluateCondition({ left: 5, op: 'ge', right: 5 })).toBe(true)
    expect(evaluateCondition({ left: '3', op: 'lt', right: '4' })).toBe(true)
    expect(evaluateCondition({ left: 4, op: 'le', right: 4 })).toBe(true)
    expect(evaluateCondition({ left: 10, op: 'le', right: 4 })).toBe(false)
    expect(evaluateCondition({ left: -1, op: 'gt', right: -2 })).toBe(true)
  })

  it('compares strings by code point when both are non-numeric strings', () => {
    expect(evaluateCondition({ left: 'b', op: 'gt', right: 'a' })).toBe(true)
    expect(evaluateCondition({ left: 'b', op: 'lt', right: 'a' })).toBe(false)
    expect(evaluateCondition({ left: 'abc', op: 'le', right: 'abd' })).toBe(true)
    expect(evaluateCondition({ left: 'B', op: 'lt', right: 'a' })).toBe(true)
    expect(evaluateCondition({ left: 'same', op: 'ge', right: 'same' })).toBe(true)
  })

  it('is false when the operands are not mutually comparable', () => {
    expect(evaluateCondition({ left: 'abc', op: 'gt', right: 5 })).toBe(false)
    expect(evaluateCondition({ left: [1], op: 'lt', right: [2] })).toBe(false)
    expect(evaluateCondition({ left: 'abc', op: 'ge', right: null })).toBe(false)
  })

  it('does not convert non-numeric strings to NaN comparisons', () => {
    // NaN would make every comparison false anyway, but the string branch
    // must win: both are strings, so code-point order decides.
    expect(evaluateCondition({ left: 'x9', op: 'gt', right: 'x10' })).toBe(true)
  })
})

describe('evaluateCondition — contains', () => {
  it('checks substring inclusion for string pairs (E6)', () => {
    expect(evaluateCondition({ left: 'hello world', op: 'contains', right: 'world' })).toBe(true)
    expect(evaluateCondition({ left: 'weekly report', op: 'contains', right: 'urgent' })).toBe(false)
    expect(evaluateCondition({ left: '', op: 'contains', right: '' })).toBe(true)
  })

  it('checks deep element membership for arrays', () => {
    expect(evaluateCondition({ left: [1, 2, 3], op: 'contains', right: 2 })).toBe(true)
    expect(evaluateCondition({ left: [1, 2, 3], op: 'contains', right: 9 })).toBe(false)
    expect(evaluateCondition({ left: [{ a: 1 }], op: 'contains', right: { a: 1 } })).toBe(true)
  })

  it('is false for any other operand shape', () => {
    expect(evaluateCondition({ left: 12, op: 'contains', right: '1' })).toBe(false)
    expect(evaluateCondition({ left: 'abc', op: 'contains', right: 97 })).toBe(false)
    expect(evaluateCondition({ left: null, op: 'contains', right: null })).toBe(false)
  })
})

describe('evaluateCondition — exists', () => {
  it('is true for any resolved non-null value; right is ignored', () => {
    expect(evaluateCondition({ left: 0, op: 'exists', right: 'ignored' })).toBe(true)
    expect(evaluateCondition({ left: false, op: 'exists' })).toBe(true)
    expect(evaluateCondition({ left: '', op: 'exists' })).toBe(true)
    expect(evaluateCondition({ left: [], op: 'exists' })).toBe(true)
    expect(evaluateCondition({ left: null, op: 'exists' })).toBe(false)
  })
})

describe('evaluateCondition — not_contains / starts_with / ends_with / not_exists (R27)', () => {
  it('not_contains is the negation of contains on strings and arrays', () => {
    expect(evaluateCondition({ left: 'weekly report', op: 'not_contains', right: 'urgent' })).toBe(true)
    expect(evaluateCondition({ left: 'urgent fix', op: 'not_contains', right: 'urgent' })).toBe(false)
    expect(evaluateCondition({ left: [1, 2, 3], op: 'not_contains', right: 9 })).toBe(true)
    expect(evaluateCondition({ left: [1, 2, 3], op: 'not_contains', right: 2 })).toBe(false)
    // Non-comparable shapes: contains answers false, so not_contains is true.
    expect(evaluateCondition({ left: 12, op: 'not_contains', right: '1' })).toBe(true)
  })

  it('starts_with decides on string pairs and is false otherwise', () => {
    expect(evaluateCondition({ left: 'urgent: server down', op: 'starts_with', right: 'urgent' })).toBe(true)
    expect(evaluateCondition({ left: 'weekly report', op: 'starts_with', right: 'urgent' })).toBe(false)
    expect(evaluateCondition({ left: 'same', op: 'starts_with', right: 'same' })).toBe(true)
    expect(evaluateCondition({ left: '', op: 'starts_with', right: '' })).toBe(true)
    expect(evaluateCondition({ left: 7, op: 'starts_with', right: '7' })).toBe(false)
    expect(evaluateCondition({ left: '7', op: 'starts_with', right: 7 })).toBe(false)
  })

  it('ends_with decides on string pairs and is false otherwise', () => {
    expect(evaluateCondition({ left: 'report.md', op: 'ends_with', right: '.md' })).toBe(true)
    expect(evaluateCondition({ left: 'report.txt', op: 'ends_with', right: '.md' })).toBe(false)
    expect(evaluateCondition({ left: 'same', op: 'ends_with', right: 'same' })).toBe(true)
    expect(evaluateCondition({ left: [1], op: 'ends_with', right: '.md' })).toBe(false)
  })

  it('not_exists is the negation of exists; right is ignored', () => {
    expect(evaluateCondition({ left: null, op: 'not_exists' })).toBe(true)
    expect(evaluateCondition({ left: null, op: 'not_exists', right: 'ignored' })).toBe(true)
    expect(evaluateCondition({ left: 0, op: 'not_exists' })).toBe(false)
    expect(evaluateCondition({ left: '', op: 'not_exists' })).toBe(false)
    expect(evaluateCondition({ left: [], op: 'not_exists' })).toBe(false)
  })

  it('the other string ops answer false when right is missing (defensive)', () => {
    expect(evaluateCondition({ left: 'x', op: 'not_contains' })).toBe(false)
    expect(evaluateCondition({ left: 'x', op: 'starts_with' })).toBe(false)
    expect(evaluateCondition({ left: 'x', op: 'ends_with' })).toBe(false)
  })
})
