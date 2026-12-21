/**
 * Pure FYQ3 protocol library (specs/qrsync/SPEC.md 线协议): base91, CRC32,
 * SHA-256, the systematic LT fountain sampler, the frame codec, the send
 * pipeline and the receive-side assembler. No I/O, no Node built-ins — runs
 * in Node and in a browser bundle alike; the only dependency is `fflate`.
 */

export { QRSYNC_PROTOCOL_VERSION } from './version.js'
export { sha256Hex } from './sha256.js'
export { BASE91_ALPHABET, base91Decode, base91Encode, byteLengthOf } from './base91.js'
export { crc32, crc32Hex } from './crc32.js'
export { base64ToBytes, bytesToBase64, utf8Decode, utf8Encode } from './bytes.js'
export { blockIndexOf, encodeBlock, positionOf, sampleMembers } from './sampler.js'
export {
  encodeDataFrame,
  encodeMetaFrame,
  isBase91Text,
  parseFrame,
  type DataFrame,
  type Frame,
  type MetaFrame,
} from './codec.js'
export { clampChunkSize, frameAt, preparePayload, type Prepared } from './send.js'
export {
  createAssembler,
  fileNameOf,
  type AssemblerOutcome,
  type AssemblerSnapshot,
  type AssemblerStats,
  type QrsyncAssembler,
} from './assembler.js'
export { solveGaussian, xorInto, type GaussianRow } from './gaussian.js'
