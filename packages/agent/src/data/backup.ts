import { DataExportSchema, type ByteSource, type Clock, type FsPort, type JsonValue, type StorePort } from '@infinia/v2-protocol'

import { USAGE_CACHE_KEY } from '../usage/service.js'
import type { SessionState } from '../session/state.js'
import { exportMarkdown } from '../session/export.js'
import { DataError } from './errors.js'
import type { ArchiveCodec, ArchiveEntry } from './ports.js'
import { SECRET_KEY_PREFIXES, exportedValueOf, prepareImportKeys } from './transfer.js'

/**
 * The data-maintenance service (specs/settings R41, specs/http 路由表
 * 「数据」rows): local backup/restore over the injected archive codec and
 * `FsPort`, KV export/import over the injected `StorePort` (the per-record
 * export projection and import gate live in `./transfer.js`, RULES R53
 * 〔2026-12-29 补 · 安全审查〕), cache clearing, the factory reset, and the
 * session markdown exports. No I/O here — the adapters provide the fs, the
 * store and the zip codec. Restore never replaces a live database: archives
 * are staged under `<dataDir>/restore-staged/` and applied at the next boot,
 * before the store opens (specs/settings R41).
 */

/** The staging directory a restore parks the archive's entries in. */
export const RESTORE_STAGING_DIR = 'restore-staged'

/** Fixed cloud-object name of a target backup (overwritten on each backup). */
export const TARGET_BACKUP_FILE = 'infinia-backup.zip'

/** Regenerable subtrees the lean backup (精简备份) skips (specs/settings R41). */
const LEAN_SKIP_DIRS = ['logs', 'snapshots'] as const

/** Filename stamp: ISO without characters filesystems/URLs dislike. */
function stampOf(now: number): string {
  return new Date(now).toISOString().replace(/[:.]/g, '-')
}

/** Sanitizes a session title into a filesystem-safe name base. */
export function sanitizeFileBase(title: string): string {
  const cleaned = title
    .replace(/[\\/:*?"<>|]/g, ' ')
    .replace(/\p{C}/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[. ]+$/g, '')
    .slice(0, 80)
  return cleaned === '' ? 'untitled' : cleaned
}

/** Markdown file name of one session export: `<title>-<id>.md`. */
export function markdownFileName(state: SessionState): string {
  return `${sanitizeFileBase(state.title)}-${state.id}.md`
}

export interface DataBackupServiceOptions {
  store: StorePort
  fs: FsPort
  /** The data directory the service packs (also the restore staging root). */
  dataDir: string
  codec: ArchiveCodec
  clock: Clock
  /** Sessions for the reset teardown and the markdown exports. */
  sessions: { list(): SessionState[]; remove(sessionId: string): Promise<void> }
  /**
   * Random bytes for the signing secret an import mints per webhook trigger
   * (RULES R53〔2026-12-29 补 · 安全审查〕); injected — the core does no I/O.
   */
  random: ByteSource
}

export class DataBackupService {
  private readonly store: StorePort
  private readonly fs: FsPort
  private readonly dataDir: string
  private readonly codec: ArchiveCodec
  private readonly clock: Clock
  private readonly sessions: DataBackupServiceOptions['sessions']
  private readonly random: ByteSource

  constructor(options: DataBackupServiceOptions) {
    this.store = options.store
    this.fs = options.fs
    this.dataDir = options.dataDir
    this.codec = options.codec
    this.clock = options.clock
    this.sessions = options.sessions
    this.random = options.random
  }

  // --- local backup / restore -------------------------------------------------

  /**
   * Packs the data directory into an archive: every file under `dataDir`
   * except the restore staging, and — with `lean` — except the regenerable
   * `logs/` and `snapshots/` trees (specs/settings R41).
   */
  async packDataDir(lean: boolean): Promise<{ file: string; bytes: Uint8Array }> {
    const entries = await this.collectEntries('.', lean)
    const file = `infinia-backup-${stampOf(this.clock.now())}.zip`
    return { file, bytes: this.codec.pack(entries) }
  }

  /** Backup into a user-chosen directory (desktop flow, specs/web R92). */
  async backupToDirectory(directory: string, lean: boolean): Promise<{ file: string; bytes: number }> {
    const packed = await this.packDataDir(lean)
    try {
      await this.fs.writeBytes(directory, packed.file, packed.bytes)
    } catch {
      throw new DataError('UNPROCESSABLE_BACKUP_DIRECTORY', `cannot write the backup into '${directory}'`)
    }
    return { file: packed.file, bytes: packed.bytes.byteLength }
  }

  /** Restores from a file path (desktop flow): reads, validates, stages. */
  async restoreFromFile(file: string): Promise<void> {
    const cut = Math.max(file.lastIndexOf('/'), file.lastIndexOf('\\'))
    const root = cut === -1 ? '.' : file.slice(0, cut)
    const name = cut === -1 ? file : file.slice(cut + 1)
    let bytes: Uint8Array
    try {
      const read = await this.fs.readBytes(root, name)
      bytes = read.bytes
    } catch {
      throw new DataError('UNPROCESSABLE_BACKUP_INVALID', `cannot read the backup file '${file}'`)
    }
    await this.stageArchive(bytes)
  }

  /**
   * Stages an archive for the boot-time apply: the entries land under
   * `<dataDir>/restore-staged/` and replace their paths when the process
   * restarts (before the store opens). A corrupt archive stages nothing.
   */
  async stageArchive(bytes: Uint8Array): Promise<void> {
    let entries: ArchiveEntry[]
    try {
      entries = this.codec.unpack(bytes)
    } catch {
      throw new DataError('UNPROCESSABLE_BACKUP_INVALID', 'the backup archive cannot be unpacked')
    }
    if (entries.length === 0) {
      throw new DataError('UNPROCESSABLE_BACKUP_INVALID', 'the backup archive holds no entries')
    }
    for (const entry of entries) {
      await this.fs.writeBytes(this.dataDir, `${RESTORE_STAGING_DIR}/${entry.path}`, entry.bytes)
    }
  }

  /**
   * Boot-time apply (specs/settings R41): when a staged restore exists, every
   * staged file replaces its target path and the staging goes away. Returns
   * the number of files applied — `0` when nothing was staged.
   */
  async applyStagedRestore(): Promise<number> {
    return applyStagedRestore(this.fs, this.dataDir)
  }

  // --- app-data export / import ------------------------------------------------

  /**
   * The KV configuration export (specs/http DataExport): every store key
   * except the secret-prefixed ones (RULES R23 policy), with the write-only
   * record values projected off (RULES R53〔2026-12-29 补 · 安全审查〕— the
   * webhook signing secret, provider/MCP-server `headers` values).
   */
  async exportDocument(): Promise<{ format: 'infinia-data-export'; version: 1; exportedAt: string; keys: Record<string, JsonValue> }> {
    const keys: Record<string, JsonValue> = {}
    for (const key of await this.store.list('')) {
      if (SECRET_KEY_PREFIXES.some((prefix) => key.startsWith(prefix))) continue
      const value = await this.store.get(key)
      if (value === null) continue
      const projected = exportedValueOf(key, value)
      if (projected !== null) keys[key] = projected
    }
    return { format: 'infinia-data-export', version: 1, exportedAt: new Date(this.clock.now()).toISOString(), keys }
  }

  /**
   * Imports an export document (specs/http): `merge` sets every key;
   * `replace` first deletes every existing key (a full swap, including the
   * settings document). Secret-prefixed keys are refused, every key is
   * validated against its domain's stored shape and the authority-bearing
   * namespaces move only on the explicit opt-in — all checked before the
   * first write, so one bad record leaves the store untouched (RULES R53
   * 〔2026-12-29 补 · 安全审查〕).
   */
  async importDocument(data: unknown, mode: 'merge' | 'replace', allowAuthorityChanges = false): Promise<{ imported: number }> {
    const parsed = DataExportSchema.safeParse(data)
    if (!parsed.success) {
      throw new DataError('INVALID_BODY', 'the import payload is not a data export document')
    }
    const prepared = prepareImportKeys(parsed.data.keys, allowAuthorityChanges, this.random)
    // Replace writes the imported keys first and deletes only afterwards, so
    // a failure on the way leaves the new data beside the old — never a
    // store that was wiped and only partly refilled.
    const importedKeys = new Set<string>()
    let imported = 0
    for (const { key, value } of prepared) {
      await this.store.set(key, value)
      importedKeys.add(key)
      imported += 1
    }
    if (mode === 'replace') {
      for (const key of await this.store.list('')) {
        if (!importedKeys.has(key)) await this.store.delete(key)
      }
    }
    return { imported }
  }

  // --- maintenance ---------------------------------------------------------------

  /** Clears the regenerable usage-fold cache (specs/web R92 清除缓存). */
  async clearCache(): Promise<void> {
    await this.store.delete(USAGE_CACHE_KEY)
  }

  /**
   * Factory reset (specs/web R92 重置数据): every session is removed (which
   * closes its live runtime), then every KV key is deleted. The log files on
   * disk stay (S-14 R22); the store re-seeds its defaults on the next read.
   */
  async reset(): Promise<void> {
    for (const state of this.sessions.list()) await this.sessions.remove(state.id)
    for (const key of await this.store.list('')) await this.store.delete(key)
  }

  // --- markdown exports ------------------------------------------------------------

  /**
   * Writes every session's export document into `directory` as
   * `<title>-<id>.md` (specs/web R92 Markdown 导出; the Obsidian panel calls
   * it with `<vault>/Infinia` so the notes land in one vault folder).
   * Returns the file names.
   */
  async exportMarkdownToDirectory(directory: string): Promise<{ files: string[] }> {
    const generatedAt = new Date(this.clock.now()).toISOString()
    const files: string[] = []
    for (const state of this.sessions.list()) {
      const name = markdownFileName(state)
      const markdown = exportMarkdown(state, { title: state.title, sessionId: state.id, generatedAt })
      await this.fs.writeFile(directory, name, markdown)
      files.push(name)
    }
    return { files }
  }

  /** Every session in one combined document (the browser download branch). */
  combinedMarkdown(): string {
    const generatedAt = new Date(this.clock.now()).toISOString()
    const documents = this.sessions.list().map((state) =>
      exportMarkdown(state, { title: state.title, sessionId: state.id, generatedAt }),
    )
    return documents.join('\n\n---\n\n')
  }

  /** Depth-first walk of the data directory into flat archive entries. */
  private async collectEntries(dir: string, lean: boolean): Promise<ArchiveEntry[]> {
    const entries: ArchiveEntry[] = []
    let children
    try {
      children = await this.fs.listDir(this.dataDir, dir)
    } catch {
      return entries
    }
    for (const child of children) {
      const path = dir === '.' ? child.name : `${dir}/${child.name}`
      if (path === RESTORE_STAGING_DIR) continue
      if (lean && dir === '.' && (LEAN_SKIP_DIRS as readonly string[]).includes(child.name)) continue
      if (child.kind === 'directory') {
        entries.push(...(await this.collectEntries(path, lean)))
        continue
      }
      if (child.kind !== 'file') continue
      const read = await this.fs.readBytes(this.dataDir, path)
      entries.push({ path, bytes: read.bytes })
    }
    return entries
  }
}

/**
 * Module-level boot apply (compose runs it before the store opens, when no
 * service exists yet): applies and clears the staging directory. `0` = the
 * data directory carries no pending restore.
 */
export async function applyStagedRestore(fs: FsPort, dataDir: string): Promise<number> {
  const staged = await fs.stat(dataDir, RESTORE_STAGING_DIR)
  if (staged === null || staged.kind !== 'directory') return 0
  let applied = 0
  const files = await collectStagedFiles(fs, dataDir, '')
  for (const path of files) {
    await fs.rename(dataDir, `${RESTORE_STAGING_DIR}/${path}`, path)
    applied += 1
  }
  await fs.remove(dataDir, RESTORE_STAGING_DIR)
  return applied
}

/** Lists every file below the staging directory, relative to it. */
async function collectStagedFiles(fs: FsPort, dataDir: string, dir: string): Promise<string[]> {
  const files: string[] = []
  const children = await fs.listDir(dataDir, dir === '' ? RESTORE_STAGING_DIR : `${RESTORE_STAGING_DIR}/${dir}`)
  for (const child of children) {
    const path = dir === '' ? child.name : `${dir}/${child.name}`
    if (child.kind === 'directory') files.push(...(await collectStagedFiles(fs, dataDir, path)))
    else files.push(path)
  }
  return files
}
