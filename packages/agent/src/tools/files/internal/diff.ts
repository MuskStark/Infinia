/**
 * Line diff for the file-writing tools (card R1.9, builtin.md output shape):
 * a pure LCS over lines producing unified-format text plus the
 * `addedLines`/`removedLines` counts the frontend `file-diff` card consumes
 * (S-02 输出约定). No dependencies, no I/O.
 */

/** One diff line: its marker (`' '`, `'-'`, `'+'`) and its text. */
export interface DiffOp {
  op: 'context' | 'remove' | 'add'
  text: string
}

/** Unified diff text plus the counts derived from it (builtin.md). */
export interface DiffResult {
  text: string
  addedLines: number
  removedLines: number
}

/**
 * Split content into lines: a trailing newline does not create a trailing
 * empty line, and empty content is zero lines.
 */
export function splitLines(content: string): string[] {
  if (content === '') return []
  const lines = content.split('\n')
  if (lines[lines.length - 1] === '') lines.pop()
  return lines
}

function at(lines: string[], index: number): string {
  return lines[index] ?? ''
}

/** LCS cell access that tolerates `noUncheckedIndexedAccess` at the edges. */
function cell(row: Uint32Array, index: number): number {
  return row[index] ?? 0
}

const MAX_LCS_CELLS = 4_000_000
const CONTEXT_LINES = 3

/** LCS edit script between the trimmed middles of two line arrays. */
function lcsOps(a: string[], b: string[]): DiffOp[] {
  const rows = a.length + 1
  const cols = b.length + 1
  const dp: Uint32Array[] = []
  for (let i = 0; i < rows; i += 1) dp.push(new Uint32Array(cols))
  for (let i = a.length - 1; i >= 0; i -= 1) {
    const row = dp[i + 1] ?? new Uint32Array(cols)
    const current = dp[i] ?? new Uint32Array(cols)
    for (let j = b.length - 1; j >= 0; j -= 1) {
      current[j] =
        at(a, i) === at(b, j)
          ? cell(row, j + 1) + 1
          : Math.max(cell(row, j), cell(current, j + 1))
    }
  }
  const ops: DiffOp[] = []
  let i = 0
  let j = 0
  while (i < a.length && j < b.length) {
    const row = dp[i + 1] ?? new Uint32Array(cols)
    const current = dp[i] ?? new Uint32Array(cols)
    if (at(a, i) === at(b, j)) {
      ops.push({ op: 'context', text: at(a, i) })
      i += 1
      j += 1
    } else if (cell(row, j) >= cell(current, j + 1)) {
      ops.push({ op: 'remove', text: at(a, i) })
      i += 1
    } else {
      ops.push({ op: 'add', text: at(b, j) })
      j += 1
    }
  }
  while (i < a.length) {
    ops.push({ op: 'remove', text: at(a, i) })
    i += 1
  }
  while (j < b.length) {
    ops.push({ op: 'add', text: at(b, j) })
    j += 1
  }
  return ops
}

/** Full edit script, with common prefix/suffix hoisted out of the LCS. */
function opsFor(oldLines: string[], newLines: string[]): DiffOp[] {
  let start = 0
  while (start < oldLines.length && start < newLines.length && at(oldLines, start) === at(newLines, start)) {
    start += 1
  }
  let endOld = oldLines.length
  let endNew = newLines.length
  while (endOld > start && endNew > start && at(oldLines, endOld - 1) === at(newLines, endNew - 1)) {
    endOld -= 1
    endNew -= 1
  }
  const ops: DiffOp[] = []
  for (let i = 0; i < start; i += 1) ops.push({ op: 'context', text: at(oldLines, i) })
  const middleOld = oldLines.slice(start, endOld)
  const middleNew = newLines.slice(start, endNew)
  if (middleOld.length * middleNew.length <= MAX_LCS_CELLS) {
    ops.push(...lcsOps(middleOld, middleNew))
  } else {
    // Pathologically large rewrite: emit one whole-block replace hunk.
    for (const text of middleOld) ops.push({ op: 'remove', text })
    for (const text of middleNew) ops.push({ op: 'add', text })
  }
  for (let i = endOld; i < oldLines.length; i += 1) ops.push({ op: 'context', text: at(oldLines, i) })
  return ops
}

/** `count === 1` is written bare per unified convention; empty ranges use the preceding line. */
function hunkRange(start: number, count: number): string {
  const shown = count === 0 ? start - 1 : start
  return count === 1 ? `${shown}` : `${shown},${count}`
}

/**
 * Unified diff between `oldLines` and `newLines` with three context lines.
 * `oldLabel` is `'/dev/null'` for created files, `a/<path>` otherwise; the
 * new header is always `b/<newPath>`. No textual change yields empty text.
 */
export function buildUnifiedDiff(
  oldLabel: string,
  newPath: string,
  oldLines: string[],
  newLines: string[],
): DiffResult {
  const ops = opsFor(oldLines, newLines)
  let addedLines = 0
  let removedLines = 0
  for (const op of ops) {
    if (op.op === 'add') addedLines += 1
    if (op.op === 'remove') removedLines += 1
  }
  if (addedLines === 0 && removedLines === 0) {
    return { text: '', addedLines: 0, removedLines: 0 }
  }

  // Old/new file line number of each op position (1-based, prefix sums).
  const oldLineAt: number[] = [1]
  const newLineAt: number[] = [1]
  for (let i = 0; i < ops.length; i += 1) {
    const op = ops[i] ?? { op: 'context', text: '' }
    oldLineAt.push((oldLineAt[i] ?? 1) + (op.op === 'add' ? 0 : 1))
    newLineAt.push((newLineAt[i] ?? 1) + (op.op === 'remove' ? 0 : 1))
  }

  // Mark ops inside CONTEXT_LINES of a change; maximal marked runs are hunks.
  const nearChange: boolean[] = ops.map(() => false)
  let nextChange = -1
  for (let i = ops.length - 1; i >= 0; i -= 1) {
    const op = ops[i] ?? { op: 'context', text: '' }
    if (op.op !== 'context') nextChange = i
    nearChange[i] = nextChange !== -1 && nextChange - i <= CONTEXT_LINES
  }
  let prevChange = -1
  for (let i = 0; i < ops.length; i += 1) {
    const op = ops[i] ?? { op: 'context', text: '' }
    if (op.op !== 'context') prevChange = i
    if (!nearChange[i] && prevChange !== -1 && i - prevChange <= CONTEXT_LINES) nearChange[i] = true
  }

  const text: string[] = [`--- ${oldLabel}`, `+++ b/${newPath}`]
  let index = 0
  while (index < ops.length) {
    if (!nearChange[index]) {
      index += 1
      continue
    }
    let from = index
    while (from < ops.length && nearChange[from]) from += 1
    let oldCount = 0
    let newCount = 0
    for (let i = index; i < from; i += 1) {
      const op = ops[i] ?? { op: 'context', text: '' }
      if (op.op !== 'add') oldCount += 1
      if (op.op !== 'remove') newCount += 1
    }
    text.push(
      `@@ -${hunkRange(oldLineAt[index] ?? 1, oldCount)} +${hunkRange(newLineAt[index] ?? 1, newCount)} @@`,
    )
    for (let i = index; i < from; i += 1) {
      const op = ops[i] ?? { op: 'context', text: '' }
      text.push(`${op.op === 'context' ? ' ' : op.op === 'remove' ? '-' : '+'}${op.text}`)
    }
    index = from
  }
  return { text: text.join('\n'), addedLines, removedLines }
}
