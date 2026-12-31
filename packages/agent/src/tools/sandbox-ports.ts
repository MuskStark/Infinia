import type { FsPort } from '@infinia/v2-protocol'

import { RULES_FILE_PATH, RULES_FILE_TEMP } from '../permission/rules.js'
import type { Sandbox } from '../permission/index.js'
import type { ToolContext } from './types.js'

/**
 * Sandbox pruning of the tool ports (plan §3.5: "工具拿到的 FsPort 已按沙箱
 * 级别裁剪"; card 核心补全 item 1). The permission decision (§3.4) gates every
 * call before execution; this layer is the second fence that holds even when
 * a user rule has allowed a call the sandbox must not run: under `read-only`
 * the ports simply have no write/rename/run method left that succeeds.
 *
 * Trimming table (per tool call, from the session's current sandbox level):
 *
 * | port  | read-only                      | workspace-write | full-access |
 * |-------|--------------------------------|-----------------|-------------|
 * | fs    | reads only; writes → denied    | full            | full        |
 * | exec  | denied                         | full            | full        |
 * | http  | full (network is `ask`, §3.4)  | full            | full        |
 * | store | full                           | full            | full        |
 *
 * Denied methods throw an `Error` with `code: 'PERMISSION_DENIED'` — the same
 * code the runner uses for a denied call (S-02 E5) — so file tools surface it
 * through their port-failure mapping instead of crashing.
 */

/** Every pruned method rejects with the runner's permission-denied code. */
function denied(operation: string): Error {
  return Object.assign(
    new Error(`the read-only sandbox does not permit ${operation} through the tool ports`),
    { code: 'PERMISSION_DENIED' },
  )
}

/** `FsPort` view with the write/rename/remove methods welded shut (read-only). */
function readOnlyFs(fs: ToolContext['ports']['fs']): ToolContext['ports']['fs'] {
  return {
    readFile: (root, path, options) => fs.readFile(root, path, options),
    readBytes: (root, path, options) => fs.readBytes(root, path, options),
    listDir: (root, path) => fs.listDir(root, path),
    stat: (root, path) => fs.stat(root, path),
    normalize: (root, path) => fs.normalize(root, path),
    writeFile: () => Promise.reject(denied('writing files')),
    writeBytes: () => Promise.reject(denied('writing files')),
    rename: () => Promise.reject(denied('renaming paths')),
    link: () => Promise.reject(denied('publishing links')),
    remove: () => Promise.reject(denied('removing paths')),
  }
}

/**
 * Whether `path` names the project rules file under `root`, in any spelling
 * the port normalises to it. A path the port refuses to normalise is not
 * ours to judge — the underlying port reports it. The compare folds case:
 * a case-insensitive volume resolves `.INFINIA/PERMISSIONS.JSON` to the same
 * entry the loader reads, so every spelling of it is the rules file.
 */
async function isRulesFile(fs: FsPort, root: string, path: string): Promise<boolean> {
  let normalized: string
  try {
    normalized = (await fs.normalize(root, path)).replaceAll('\\', '/').toLowerCase()
  } catch {
    return false
  }
  return (
    normalized === RULES_FILE_PATH.toLowerCase() ||
    normalized === RULES_FILE_TEMP.toLowerCase() ||
    normalized.endsWith(`/${RULES_FILE_PATH.toLowerCase()}`) ||
    normalized.endsWith(`/${RULES_FILE_TEMP.toLowerCase()}`)
  )
}

function rulesFileDenied(): Error {
  return Object.assign(
    new Error(
      'the project permission rules file changes only through the user\'s own allow-always decision; it is not writable through the tool ports',
    ),
    { code: 'PERMISSION_DENIED' },
  )
}

/**
 * The rules-file fence, on in every sandbox (S-03 R7/R12): the file holds the
 * rules the next decision reads, so a model that could write it would grant
 * itself its own approvals — including for sessions running a tighter
 * sandbox than its own. Reads stay open.
 */
function rulesFileGuardedFs(fs: FsPort): FsPort {
  // Spelled out method by method: a port may be a class instance, and
  // spreading one drops everything on its prototype.
  return {
    readFile: (root, path, options) => fs.readFile(root, path, options),
    readBytes: (root, path, options) => fs.readBytes(root, path, options),
    listDir: (root, path) => fs.listDir(root, path),
    stat: (root, path) => fs.stat(root, path),
    normalize: (root, path) => fs.normalize(root, path),
    writeFile: async (root, path, content) => {
      if (await isRulesFile(fs, root, path)) throw rulesFileDenied()
      return fs.writeFile(root, path, content)
    },
    writeBytes: async (root, path, bytes) => {
      if (await isRulesFile(fs, root, path)) throw rulesFileDenied()
      return fs.writeBytes(root, path, bytes)
    },
    rename: async (root, from, to) => {
      if ((await isRulesFile(fs, root, from)) || (await isRulesFile(fs, root, to))) throw rulesFileDenied()
      await fs.rename(root, from, to)
    },
    link: async (root, from, to) => {
      // A hard link never replaces an existing file, so the rules file cannot
      // be swapped through it — but neither endpoint may be it.
      if ((await isRulesFile(fs, root, from)) || (await isRulesFile(fs, root, to))) throw rulesFileDenied()
      await fs.link(root, from, to)
    },
    remove: async (root, path) => {
      if (await isRulesFile(fs, root, path)) throw rulesFileDenied()
      await fs.remove(root, path)
    },
  }
}

/** `ExecPort` view where `run` always rejects (read-only). */
function deniedExec(exec: ToolContext['ports']['exec']): ToolContext['ports']['exec'] {
  return {
    run: () => Promise.reject(denied('running commands')),
  }
}

/**
 * Prune the port set for `sandbox`. `workspace-write` and `full-access` keep
 * every port as-is (their additional gating is the permission decision);
 * `read-only` gets the read-only `FsPort` and a rejecting `ExecPort`.
 */
export function trimPortsFor(ports: ToolContext['ports'], sandbox: Sandbox): ToolContext['ports'] {
  if (sandbox === 'read-only') {
    return { ...ports, fs: readOnlyFs(ports.fs), exec: deniedExec(ports.exec) }
  }
  return { ...ports, fs: rulesFileGuardedFs(ports.fs) }
}
