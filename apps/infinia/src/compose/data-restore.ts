import { existsSync, mkdirSync, readdirSync, renameSync, rmSync, statSync } from 'node:fs'
import { dirname, join } from 'node:path'

import { RESTORE_STAGING_DIR } from '@infinia/v2-agent'

/**
 * Boot-time staged restore (specs/settings R41, 数据设置接线卡): a restore
 * never touches the live database — `POST /api/v1/data/restore` parks the
 * archive's entries under `<dataDir>/restore-staged/`, and this runs BEFORE
 * the SQLite store opens, replacing each staged file over its target path
 * and removing the staging directory. Synchronous on purpose: the store
 * cannot open before this decides. Returns the number of applied files
 * (`0` = nothing pending).
 */

function applyTree(dataDir: string, stagingDir: string, relative: string): number {
  const source = relative === '' ? stagingDir : join(stagingDir, relative)
  let applied = 0
  for (const name of readdirSync(source)) {
    const from = join(source, name)
    const rel = relative === '' ? name : `${relative}/${name}`
    if (statSync(from).isDirectory()) {
      applied += applyTree(dataDir, stagingDir, rel)
      continue
    }
    const to = join(dataDir, rel)
    mkdirSync(dirname(to), { recursive: true })
    renameSync(from, to)
    applied += 1
  }
  return applied
}

/** Applies (and clears) a pending staged restore; `0` = nothing pending. */
export function applyPendingRestore(dataDir: string): number {
  const stagingDir = join(dataDir, RESTORE_STAGING_DIR)
  if (!existsSync(stagingDir) || !statSync(stagingDir).isDirectory()) return 0
  const applied = applyTree(dataDir, stagingDir, '')
  rmSync(stagingDir, { recursive: true, force: true })
  return applied
}
