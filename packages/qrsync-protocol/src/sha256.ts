/**
 * Byte-input SHA-256 over `Uint8Array` (FIPS 180-4), specs/qrsync 依赖: the
 * protocol package must stay pure computation (no I/O, no Node built-ins) and
 * must also run inside a browser bundle, so the hash lives here. Same
 * algorithm as the agent's string-only `tools/internal/sha256.ts`, but it
 * takes the raw message bytes the wire protocol hashes. Pinned to the FIPS
 * test vectors in `sha256.test.ts`.
 */

/** Middle 32 bits of the square roots of the first 8 primes (FIPS 180-4 §5.3.3). */
const H0 = [
  0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
] as const

/** First 32 bits of the fractional parts of the cube roots of the first 64 primes. */
const K = [
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
] as const

/** Rotate right within 32 bits. */
function rotr(word: number, bits: number): number {
  return ((word >>> bits) | (word << (32 - bits))) >>> 0
}

/** One 512-bit block: message schedule + compression over the eight working words. */
function compress(hash: Uint32Array, block: Uint8Array, offset: number): void {
  const w = new Uint32Array(64)
  for (let i = 0; i < 16; i += 1) {
    w[i] =
      ((block[offset + i * 4] ?? 0) << 24) |
      ((block[offset + i * 4 + 1] ?? 0) << 16) |
      ((block[offset + i * 4 + 2] ?? 0) << 8) |
      (block[offset + i * 4 + 3] ?? 0)
  }
  for (let i = 16; i < 64; i += 1) {
    const s0 = rotr(w[i - 15] ?? 0, 7) ^ rotr(w[i - 15] ?? 0, 18) ^ ((w[i - 15] ?? 0) >>> 3)
    const s1 = rotr(w[i - 2] ?? 0, 17) ^ rotr(w[i - 2] ?? 0, 19) ^ ((w[i - 2] ?? 0) >>> 10)
    w[i] = ((w[i - 16] ?? 0) + s0 + (w[i - 7] ?? 0) + s1) >>> 0
  }
  let a = hash[0] ?? 0
  let b = hash[1] ?? 0
  let c = hash[2] ?? 0
  let d = hash[3] ?? 0
  let e = hash[4] ?? 0
  let f = hash[5] ?? 0
  let g = hash[6] ?? 0
  let h = hash[7] ?? 0
  for (let i = 0; i < 64; i += 1) {
    const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25)
    const ch = (e & f) ^ (~e & g)
    const temp1 = (h + S1 + ch + (K[i] ?? 0) + (w[i] ?? 0)) >>> 0
    const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22)
    const maj = (a & b) ^ (a & c) ^ (b & c)
    const temp2 = (S0 + maj) >>> 0
    h = g
    g = f
    f = e
    e = (d + temp1) >>> 0
    d = c
    c = b
    b = a
    a = (temp1 + temp2) >>> 0
  }
  hash[0] = ((hash[0] ?? 0) + a) >>> 0
  hash[1] = ((hash[1] ?? 0) + b) >>> 0
  hash[2] = ((hash[2] ?? 0) + c) >>> 0
  hash[3] = ((hash[3] ?? 0) + d) >>> 0
  hash[4] = ((hash[4] ?? 0) + e) >>> 0
  hash[5] = ((hash[5] ?? 0) + f) >>> 0
  hash[6] = ((hash[6] ?? 0) + g) >>> 0
  hash[7] = ((hash[7] ?? 0) + h) >>> 0
}

/** Lowercase-hex SHA-256 of the message bytes. */
export function sha256Hex(message: Uint8Array): string {
  const bitLength = message.byteLength * 8
  // Padding: the message, 0x80, zeros to 56 mod 64, then the 8-byte bit length.
  const paddedLength = Math.ceil((message.byteLength + 9) / 64) * 64
  const padded = new Uint8Array(paddedLength)
  padded.set(message)
  padded[message.byteLength] = 0x80
  const view = new DataView(padded.buffer)
  view.setUint32(paddedLength - 8, Math.floor(bitLength / 2 ** 32))
  view.setUint32(paddedLength - 4, bitLength >>> 0)

  const hash = new Uint32Array(H0)
  for (let offset = 0; offset < paddedLength; offset += 64) compress(hash, padded, offset)

  let hex = ''
  for (let i = 0; i < 8; i += 1) hex += (hash[i] ?? 0).toString(16).padStart(8, '0')
  return hex
}
