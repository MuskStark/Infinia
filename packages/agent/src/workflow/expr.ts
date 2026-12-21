import type { JsonValue, WorkflowGraphConditionOp } from '@infinia/v2-protocol'

import { isPlainObject } from './model.js'

/**
 * Condition truth table (S-10 §条件真值表, card R2.8b; R27〔2026-12-15 补〕
 * adds `not_contains`/`starts_with`/`ends_with`/`not_exists`). Operands arrive
 * already template-resolved; this module only decides. Conversion rules:
 * "convertible to a finite number" covers finite numbers, booleans and
 * numeric strings without surrounding whitespace (so `"7 "` never equals 5
 * numerically); arrays, objects and null never convert. Otherwise `eq` falls
 * back to deep JSON equality and the ordering operators compare string pairs
 * by code points, answering false for anything else. The string ops
 * (`contains`/`not_contains`/`starts_with`/`ends_with`) decide on string
 * pairs — `contains`/`not_contains` also accept an array left (deep element
 * membership) — and answer false for any other operand shape; the existence
 * ops are `left !== null` / its negation.
 */

/** One condition with both sides already resolved from templates. */
export interface ResolvedCondition {
  left: JsonValue
  op: WorkflowGraphConditionOp
  right?: JsonValue | undefined
}

/** Finite-number view of an operand, or null when it cannot convert. */
function toFiniteNumber(value: JsonValue): number | null {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null
  if (typeof value === 'boolean') return value ? 1 : 0
  if (typeof value === 'string' && value.trim() === value && value !== '') {
    const parsed = Number(value)
    return Number.isFinite(parsed) ? parsed : null
  }
  return null
}

/** Recursive JSON equality (S-10: "JSON 深相等"). */
function deepEqual(a: JsonValue, b: JsonValue): boolean {
  if (a === b) return true
  if (Array.isArray(a) && Array.isArray(b)) {
    return a.length === b.length && a.every((item, i) => deepEqual(item, b[i] as JsonValue))
  }
  if (isPlainObject(a) && isPlainObject(b)) {
    const aKeys = Object.keys(a)
    const bKeys = Object.keys(b)
    return (
      aKeys.length === bKeys.length &&
      aKeys.every((key) => key in b && deepEqual(a[key] as JsonValue, b[key] as JsonValue))
    )
  }
  return false
}

/** Both sides convert to finite numbers (numeric branch of the table). */
function numericPair(left: JsonValue, right: JsonValue): [number, number] | null {
  const a = toFiniteNumber(left)
  const b = toFiniteNumber(right)
  return a !== null && b !== null ? [a, b] : null
}

function compareOrdering(left: JsonValue, op: 'gt' | 'ge' | 'lt' | 'le', right: JsonValue): boolean {
  const numbers = numericPair(left, right)
  let outcome: number
  if (numbers !== null) {
    outcome = Math.sign(numbers[0] - numbers[1])
  } else if (typeof left === 'string' && typeof right === 'string') {
    outcome = left < right ? -1 : left > right ? 1 : 0
  } else {
    return false
  }
  return op === 'gt' ? outcome > 0 : op === 'ge' ? outcome >= 0 : op === 'lt' ? outcome < 0 : outcome <= 0
}

/** The `contains` half of the string ops: substring or deep array membership. */
function containsMatch(left: JsonValue, right: JsonValue): boolean {
  if (typeof left === 'string' && typeof right === 'string') return left.includes(right)
  if (Array.isArray(left)) {
    return left.some((item) => deepEqual(item as JsonValue, right))
  }
  return false
}

/** The truth-table entry point: `true` walks `then`, `false` walks `else`. */
export function evaluateCondition(condition: ResolvedCondition): boolean {
  const { left, op } = condition
  const right = condition.right
  // Only `exists` / `not_exists` may omit `right` (BAD_EXPR keeps the rest
  // out at compile time); a missing operand on the other ops answers false
  // defensively.
  if (op === 'exists') return left !== null
  if (op === 'not_exists') return left === null
  if (right === undefined) return false
  switch (op) {
    case 'eq': {
      const numbers = numericPair(left, right)
      return numbers !== null ? numbers[0] === numbers[1] : deepEqual(left, right)
    }
    case 'ne': {
      const numbers = numericPair(left, right)
      return numbers !== null ? numbers[0] !== numbers[1] : !deepEqual(left, right)
    }
    case 'gt':
    case 'ge':
    case 'lt':
    case 'le':
      return compareOrdering(left, op, right)
    case 'contains':
      return containsMatch(left, right)
    case 'not_contains':
      return !containsMatch(left, right)
    case 'starts_with':
      return typeof left === 'string' && typeof right === 'string' && left.startsWith(right)
    case 'ends_with':
      return typeof left === 'string' && typeof right === 'string' && left.endsWith(right)
  }
}
