/// <reference types="node" />

import { existsSync, readFileSync } from 'node:fs'

import { CliRuntimeError } from '../cli/serve.js'
import type { CliIo } from '../cli/serve.js'

import { CloudUsageError, parseCloudArgs, stringOption, withEnvDefault } from './args.js'
import { cloudPaths } from './context.js'

/**
 * `infinia cloud keys show` (card R10.20, spec specs/cli/SPEC.md R14): the
 * store's signing key as one JSON line — the same `{keyId, publicKey}` shape
 * the serve startup prints. The key file itself is the source (specs/store
 * R17); an uninitialized data directory is a runtime error, never a key
 * generation: reading a trust root must not mint a new one.
 */

/** The two public fields of the stored key file (R17). */
export interface StoreKeyPublic {
  keyId: string
  publicKey: string
}

/** Reads and shape-checks the key file's public fields. */
export function readStoreKeyPublic(keyFile: string): StoreKeyPublic {
  let raw: string
  try {
    raw = readFileSync(keyFile, 'utf8')
  } catch (error) {
    throw new CliRuntimeError(
      `cannot read the signing key ${keyFile}: ${error instanceof Error ? error.message : String(error)}`,
    )
  }
  let parsed: unknown
  try {
    parsed = JSON.parse(raw) as unknown
  } catch {
    throw new CliRuntimeError(`the signing key file ${keyFile} is not valid JSON`)
  }
  if (typeof parsed !== 'object' || parsed === null) {
    throw new CliRuntimeError(`the signing key file ${keyFile} is not a JSON object`)
  }
  const record = parsed as Record<string, unknown>
  if (typeof record.keyId !== 'string' || typeof record.publicKey !== 'string') {
    throw new CliRuntimeError(`the signing key file ${keyFile} lacks keyId or publicKey`)
  }
  return { keyId: record.keyId, publicKey: record.publicKey }
}

/** The `infinia cloud keys show` runner. */
export async function runKeysShow(argv: readonly string[], env: NodeJS.ProcessEnv, io: CliIo): Promise<void> {
  const parsed = parseCloudArgs(argv, { 'data-dir': { type: 'string' } }, 'keys')
  if (parsed.positionals[0] !== 'show' || parsed.positionals.length > 1) {
    throw new CloudUsageError('keys takes exactly one action: show')
  }
  const dataDir = withEnvDefault(
    stringOption(parsed.values['data-dir'], 'data-dir'),
    'data-dir',
    env.INFINIA_CLOUD_DATA_DIR,
  )
  if (dataDir === undefined) throw new CloudUsageError('missing required --data-dir <dir>')
  const keyFile = cloudPaths(dataDir).keyFile
  if (!existsSync(keyFile)) {
    throw new CliRuntimeError(`the cloud data directory is not initialized (no signing key at ${keyFile})`)
  }
  io.out(JSON.stringify(readStoreKeyPublic(keyFile)))
}
