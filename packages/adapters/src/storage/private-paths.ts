/// <reference types="node" />

import { chmodSync, mkdirSync } from 'node:fs'
import { dirname } from 'node:path'

/**
 * The data directory and every database under it hold plaintext credentials
 * (provider keys, webhook secrets, account hashes), so they belong to the
 * owning OS account alone — the standard `credentials.ts`, `secret-box.ts`
 * and `signer.ts` already keep for their own files (specs/account R14).
 * 〔2026-12-29 补 · 安全审查〕 the stores used to be created with the
 * dependency's default mode (0644 under umask 022). Both helpers run on every
 * open, so files created by older versions are repaired too.
 */

/** Create `dir` when missing and make it `0o700`; idempotent. */
export function ensurePrivateDir(dir: string): void {
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  chmodSync(dir, 0o700)
}

/** Make an existing `file` `0o600` (its directory is private once `ensurePrivateDir` ran). */
export function ensurePrivateFile(file: string): void {
  chmodSync(file, 0o600)
}

/** `ensurePrivateDir(dirname(file))` — the directory a database is created in. */
export function privateDirOf(file: string): string {
  return dirname(file)
}
