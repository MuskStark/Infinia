/**
 * The single point where the App touches the FYQ3 protocol library
 * (specs/qrsync 线协议): everything below is a re-export of
 * `@infinia/v2-qrsync-protocol`, the pure package the built-in server shares.
 * The App never imports the protocol from anywhere else, so tests can reason
 * about the wire format through one module.
 */
export {
  base64ToBytes,
  blockIndexOf,
  bytesToBase64,
  clampChunkSize,
  createAssembler,
  fileNameOf,
  frameAt,
  parseFrame,
  positionOf,
  preparePayload,
  utf8Decode,
  utf8Encode,
  type AssemblerOutcome,
  type AssemblerSnapshot,
  type AssemblerStats,
  type DataFrame,
  type MetaFrame,
  type Prepared,
  type QrsyncAssembler,
} from '@infinia/v2-qrsync-protocol'
