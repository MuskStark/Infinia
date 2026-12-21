/**
 * The systematic LT fountain code of FYQ3 (specs/qrsync 线协议 喷泉码): block
 * `blockIndex < totalChunks` IS the original chunk; any later block is the
 * bitwise XOR of `d` distinct chunks derived deterministically from
 * `(blockIndex, totalChunks)`. Only 32-bit integer arithmetic (`Math.imul`,
 * `>>>`) so JVM and V8 agree bit for bit; the `parity-v2.json` fixture pins
 * all 290 Java-sampled membership tables.
 */

/** Degree weights for degrees 1..16; sum 96. */
const DEGREE_WEIGHTS = [10, 15, 12, 9, 7, 6, 5, 4, 3, 3, 2, 2, 2, 2, 2, 2] as const

/** xorshift32 (13, 17, 5) over the 32-bit pattern; returns the unsigned value. */
function xorshift32(state: number): number {
  let s = state | 0
  s ^= s << 13
  s ^= s >>> 17
  s ^= s << 5
  return s >>> 0
}

/**
 * `Math.floorMod` semantics on the 32-bit SIGNED pattern — the pinning
 * interop convention of the parity fixture (an unsigned `%` reproduces a
 * different, wrong membership table).
 */
function floorMod32(state: number, modulus: number): number {
  const signed = state | 0
  return ((signed % modulus) + modulus) % modulus
}

/** The seed derived from the publicly visible `(blockIndex, totalChunks)` pair. */
function seedOf(blockIndex: number, totalChunks: number): number {
  return (Math.imul(blockIndex, 0x9e3779b1) ^ Math.imul(totalChunks, 40503)) >>> 0
}

/**
 * The ascending member chunk indexes of `blockIndex` for a `totalChunks`-chunk
 * transfer. Systematic phase: exactly `[blockIndex]`, no PRNG involvement.
 * Random phase: rejection-sampled distinct indexes, sorted ascending.
 */
export function sampleMembers(blockIndex: number, totalChunks: number): number[] {
  if (!Number.isSafeInteger(blockIndex) || blockIndex < 0) return []
  if (!Number.isSafeInteger(totalChunks) || totalChunks < 1) return []
  if (blockIndex < totalChunks) return [blockIndex]

  const maxDegree = Math.min(totalChunks, 16)
  let weightSum = 0
  for (let i = 0; i < maxDegree; i += 1) weightSum += DEGREE_WEIGHTS[i] ?? 0

  let s = xorshift32(seedOf(blockIndex, totalChunks))
  s = xorshift32(s)
  const pick = floorMod32(s, weightSum)
  let cumulative = 0
  let degree = maxDegree
  for (let i = 0; i < maxDegree; i += 1) {
    cumulative += DEGREE_WEIGHTS[i] ?? 0
    if (pick < cumulative) {
      degree = i + 1
      break
    }
  }

  const members = new Set<number>()
  while (members.size < degree) {
    s = xorshift32(s)
    members.add(floorMod32(s, totalChunks))
  }
  return [...members].sort((a, b) => a - b)
}

/**
 * The encoded block bytes: the original chunk itself in the systematic phase,
 * otherwise the XOR of the sampled member chunks. All members are the fixed
 * `chunkSize` length, so the XOR is well-defined; the result is exactly
 * `chunkSize` long (padding included).
 */
export function encodeBlock(blockIndex: number, chunks: Uint8Array[], chunkSize: number): Uint8Array {
  const members = sampleMembers(blockIndex, chunks.length)
  const out = new Uint8Array(chunkSize)
  for (const member of members) {
    const bytes = chunks[member]
    if (bytes === undefined) continue
    for (let i = 0; i < chunkSize; i += 1) out[i] = (out[i] ?? 0) ^ (bytes[i] ?? 0)
  }
  return out
}

/** `null` at a metadata position (`pos % 101 === 0`); the D block ordinal otherwise. */
export function blockIndexOf(position: number): number | null {
  if (!Number.isSafeInteger(position) || position < 0) return null
  if (position % 101 === 0) return null
  return position - Math.floor(position / 101) - 1
}

/**
 * The playback position that carries `blockIndex`, never an M position
 * (±1 correction around the formula's M-slot boundary, per the wire spec).
 */
export function positionOf(blockIndex: number): number {
  const position = blockIndex + Math.floor(blockIndex / 100) + 1
  if (blockIndexOf(position) === blockIndex) return position
  if (blockIndexOf(position - 1) === blockIndex) return position - 1
  if (blockIndexOf(position + 1) === blockIndex) return position + 1
  return position
}
