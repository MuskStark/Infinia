/**
 * CRC32 of the FYQ3 wire protocol (specs/qrsync 线协议 数据帧): the reflected
 * 0xEDB88320 polynomial (init 0xFFFFFFFF, final XOR — the same value
 * `java.util.zip.CRC32` produces) over the decoded fixed-length block bytes,
 * padding included, rendered as 8 lowercase hex characters.
 */

/** Table[n] = CRC of the byte pattern n under the reflected polynomial. */
const TABLE = new Uint32Array(256)
for (let n = 0; n < 256; n += 1) {
  let c = n
  for (let bit = 0; bit < 8; bit += 1) c = (c & 1) === 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
  TABLE[n] = c >>> 0
}

/** The unsigned 32-bit CRC-32 of the bytes. */
export function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff
  for (let i = 0; i < bytes.length; i += 1) c = (TABLE[(c ^ (bytes[i] ?? 0)) & 0xff] ?? 0) ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}

/** The CRC-32 as 8 lowercase hex characters (the frame's `crc32` field). */
export function crc32Hex(bytes: Uint8Array): string {
  return crc32(bytes).toString(16).padStart(8, '0')
}
