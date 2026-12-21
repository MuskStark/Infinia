/**
 * The GF(2) Gaussian-elimination fallback of the FYQ3 assembler (specs/qrsync
 * 线协议 接收端): when at most 64 chunks are still unknown and pending
 * fountain blocks remain, a bounded batch of pending rows becomes a GF(2)
 * system over the union of their unknown members; after full Gauss-Jordan
 * reduction the rows of weight one reveal their column directly and the
 * caller's peeling cascade takes over. Pure computation over `bigint` bit
 * masks (at most 64 columns, values exact).
 */

/** One equation row: `mask` bit i = the i-th unknown column participates; `rhs` = XOR of the known part. */
export interface GaussianRow {
  mask: bigint
  rhs: Uint8Array
}

/** Popcount of a bigint mask. */
function weightOf(mask: bigint): number {
  let weight = 0
  let rest = mask
  while (rest !== 0n) {
    rest &= rest - 1n
    weight += 1
  }
  return weight
}

/** Index of the lowest set bit (mask ≠ 0). */
function lowestBit(mask: bigint): number {
  let column = 0
  let rest = mask
  while ((rest & 1n) === 0n) {
    rest >>= 1n
    column += 1
  }
  return column
}

/** `target ^= source` bytewise. */
export function xorInto(target: Uint8Array, source: Uint8Array): void {
  for (let i = 0; i < target.length; i += 1) target[i] = (target[i] ?? 0) ^ (source[i] ?? 0)
}

/**
 * Full Gauss-Jordan reduction over GF(2): every row is reduced against the
 * accumulated pivots and each new pivot clears its column from every earlier
 * one. Determined chunks are exactly the rows that end with weight one —
 * their `rhs` bytes are the chunk bytes for their `column`.
 */
export function solveGaussian(rows: GaussianRow[], columns: number): Array<{ column: number; rhs: Uint8Array }> {
  if (columns <= 0) return []
  interface Pivot {
    mask: bigint
    rhs: Uint8Array
    column: number
  }
  const pivots: Pivot[] = []
  for (const row of rows) {
    if (row.mask === 0n) continue
    const current: Pivot = { mask: row.mask, rhs: row.rhs.slice(), column: 0 }
    // Clear every pivot's column from the row.
    for (const pivot of pivots) {
      const bit = 1n << BigInt(pivot.column)
      if ((current.mask & bit) !== 0n) {
        current.mask ^= pivot.mask
        xorInto(current.rhs, pivot.rhs)
      }
    }
    if (current.mask === 0n) continue
    current.column = lowestBit(current.mask)
    // Clear this row's column from every earlier pivot (Jordan step).
    const bit = 1n << BigInt(current.column)
    for (const pivot of pivots) {
      if ((pivot.mask & bit) !== 0n) {
        pivot.mask ^= current.mask
        xorInto(pivot.rhs, current.rhs)
      }
    }
    pivots.push(current)
  }
  const solved: Array<{ column: number; rhs: Uint8Array }> = []
  for (const pivot of pivots) {
    if (weightOf(pivot.mask) === 1) solved.push({ column: lowestBit(pivot.mask), rhs: pivot.rhs })
  }
  return solved
}
