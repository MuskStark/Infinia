// deploy-secrets.mjs — the secret-file hygiene of the deployment kit
// (deploy/README.md 〔2026-12-29 补 · 安全审查〕): the env files carry mail
// credentials and the tunnel token, and a backup tarball carries account
// rows, so nothing they land in may be group- or world-readable. The local
// temp env files are also removed once a deploy turns healthy — secrets do
// not linger in the OS temp directory. Node built-ins only.

import { chmodSync, mkdirSync, unlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'

/**
 * Writes `content` to `path` with mode `0600`, and chmods afterwards so a
 * file an older kit created with the default mode is tightened too (Node's
 * `mode` only applies at creation).
 */
export function writeSecretFile(path, content) {
  writeFileSync(path, content, { mode: 0o600 })
  chmodSync(path, 0o600)
}

/**
 * Creates `dir` (recursively) with mode `0700`, and chmods it afterwards so
 * a directory an older kit created is tightened too.
 */
export function ensurePrivateDir(dir) {
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  chmodSync(dir, 0o700)
}

/** Deletes one temp secret file; a file that is already gone stays gone. */
export function removeSecretFile(path) {
  try {
    unlinkSync(path)
  } catch (error) {
    if (error?.code !== 'ENOENT') throw error
  }
}

/** The local-mode temp env file of `options` (os temp dir, per project). */
export function localEnvPath(options) {
  return join(tmpdir(), `infinia-deploy-${options.project}.env`)
}

/** The local-mode rollback copy of that env file. */
export function localPreviousEnvPath(options) {
  return join(tmpdir(), `infinia-deploy-${options.project}.previous.env`)
}

/**
 * Removes the two temp env files of a finished local deploy (deploy/README.md:
 * they carry the mail credentials and the tunnel token). A rollback that
 * still needs them keeps them — the caller removes only after a healthy wait.
 */
export function removeLocalEnvFiles(options) {
  removeSecretFile(localEnvPath(options))
  removeSecretFile(localPreviousEnvPath(options))
}
