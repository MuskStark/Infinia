/// <reference types="node" />

import { randomBytes } from 'node:crypto'

import type { ByteSource } from '@infinia/v2-protocol'

/**
 * The `ByteSource` port over `node:crypto.randomBytes` (card R10.8): the
 * cryptographically random bytes behind tokens and salts. Injected so the
 * cloud services can be tested with scripted values.
 */
export function nodeByteSource(): ByteSource {
  return {
    bytes: (count: number) => new Uint8Array(randomBytes(count)),
  }
}
