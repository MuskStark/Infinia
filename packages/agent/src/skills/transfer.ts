import type { FsPort } from '@infinia/v2-protocol'
import type { DiscoveredSkill, Skill, SkillFolder, SkillList } from '@infinia/v2-protocol'

import { SKILL_FILE_MAX_BYTES, SKILL_ID_PATTERN, parseSkillManifest } from './frontmatter.js'
import { SkillError } from './errors.js'
import type { SkillListQuery } from './service.js'

/**
 * Moving skills in and out (specs/skills R14–R17): importing a skill folder
 * into the user source, finding the skills other agents keep under the home
 * directory, and exporting this app's enabled skills to a directory another
 * agent reads. Everything goes through the injected {@link FsPort}; the same
 * manifest rules as the scan (R2/R3) decide what counts as a skill.
 */

/**
 * Every call names its own `root` — the folder being read or written — so
 * no operation ever needs a path outside it: a source folder, the user
 * source's data directory, another agent's skills directory, the export
 * target. Two folders are never mixed under one root.
 */

/** Per-file cap of a copied skill folder; a bigger file makes the copy fail. */
export const SKILL_ASSET_MAX_BYTES = 64 * 1024 * 1024

/** Skill directories other agents keep, relative to the home directory. */
export const EXTERNAL_SKILL_DIRS: readonly { readonly agent: string; readonly path: string }[] = [
  { agent: 'Claude Code', path: '.claude/skills' },
  { agent: 'Codex', path: '.codex/skills' },
  { agent: 'Cursor', path: '.cursor/skills' },
  { agent: 'OpenCode', path: '.config/opencode/skills' },
  { agent: '.agents', path: '.agents/skills' },
]

/** The skill a `SKILL.md` holds; `null` when the scan would skip it. */
async function readManifest(fs: FsPort, root: string, path: string, id: string, directory: string): Promise<SkillFolder | null> {
  if (!SKILL_ID_PATTERN.test(id)) return null
  let file
  try {
    file = await fs.readFile(root, path, { maxBytes: SKILL_FILE_MAX_BYTES })
  } catch {
    return null
  }
  if (file.binary || file.truncated) return null
  const parsed = parseSkillManifest(file.content)
  if (!parsed.ok) return null
  return { id, name: parsed.manifest.name, description: parsed.manifest.description, directory }
}

/**
 * The skill a directory holds — `null` when it is not one: no readable
 * `SKILL.md`, a manifest the scan would skip, or an id (the folder's own
 * name) the grammar refuses.
 */
export function readSkillFolder(fs: FsPort, directory: string, id: string = lastSegmentOf(directory)): Promise<SkillFolder | null> {
  return readManifest(fs, directory, 'SKILL.md', id, directory)
}

/** Every direct child of `root` that is a skill folder; an unreadable root is empty. */
export async function listSkillFolders(fs: FsPort, root: string): Promise<SkillFolder[]> {
  let entries
  try {
    entries = await fs.listDir(root, '.')
  } catch {
    return []
  }
  const found: SkillFolder[] = []
  for (const entry of entries) {
    if (entry.kind !== 'directory') continue
    const folder = await readSkillFolder(fs, `${root}/${entry.name}`, entry.name)
    if (folder !== null) found.push(folder)
  }
  return found
}

function lastSegmentOf(path: string): string {
  const parts = path.split(/[\\/]/).filter((part) => part !== '')
  return parts[parts.length - 1] ?? ''
}

/**
 * Copies the folder `from` (read with itself as the root) into `toRel`
 * under `toRoot`, byte for byte; a file over the cap fails the copy.
 */
export async function copyTree(fs: FsPort, from: string, toRoot: string, toRel: string): Promise<number> {
  let copied = 0
  for (const entry of await fs.listDir(from, '.')) {
    const fromPath = entry.name
    const toPath = toRel === '' ? entry.name : `${toRel}/${entry.name}`
    // A symlink is followed: the copy carries what it points at, so the
    // destination stands on its own.
    const target = await fs.stat(from, fromPath)
    if (target === null) continue
    if (target.kind === 'directory') {
      copied += await copyTree(fs, `${from}/${entry.name}`, toRoot, toPath)
      continue
    }
    if (target.kind !== 'file') continue
    const file = await fs.readBytes(from, fromPath, { maxBytes: SKILL_ASSET_MAX_BYTES })
    if (file.truncated) {
      throw new SkillError('UNPROCESSABLE_SKILL_INVALID', `file exceeds the ${String(SKILL_ASSET_MAX_BYTES)} byte cap: ${fromPath}`)
    }
    await fs.writeBytes(toRoot, toPath, file.bytes)
    copied += 1
  }
  return copied
}

/**
 * Whether the user source already holds a valid skill with `id` — read the
 * way the scan reads it (the data directory as the root, R1).
 */
async function userSourceHas(fs: FsPort, dataDir: string, id: string): Promise<boolean> {
  return (await readManifest(fs, dataDir, `skills/${id}/SKILL.md`, id, `${dataDir}/skills/${id}`)) !== null
}

/**
 * `POST /skills/import`: copies the skill folder `directory` into the user
 * source as `<dataDir>/skills/<id>` — staged beside it first, then renamed
 * into place, so a scan never sees a half-written skill. The id is the folder's
 * own name; an existing user skill of that id is a conflict (the user
 * uninstalls first). A builtin or project skill of the same id is simply
 * shadowed (R4).
 */
export async function importSkillFolder(fs: FsPort, dataDir: string, directory: string): Promise<SkillFolder> {
  const source = await readSkillFolder(fs, directory)
  if (source === null) {
    throw new SkillError('UNPROCESSABLE_SKILL_INVALID', `not a skill folder (no valid SKILL.md): ${directory}`)
  }
  if (await userSourceHas(fs, dataDir, source.id)) {
    throw new SkillError('SKILL_CONFLICT', `a user skill named '${source.id}' is already installed`)
  }
  // Staged beside the skills directory (never inside it), then renamed in.
  const staging = `skills-staging/${source.id}`
  await fs.remove(dataDir, staging).catch(() => undefined)
  await copyTree(fs, directory, dataDir, staging)
  // A leftover folder of that name that the scan skips (an invalid earlier
  // import) goes first: rename(2) cannot replace an existing directory.
  await fs.remove(dataDir, `skills/${source.id}`).catch(() => undefined)
  await fs.rename(dataDir, staging, `skills/${source.id}`)
  await fs.remove(dataDir, 'skills-staging').catch(() => undefined)
  return { ...source, directory: `${dataDir}/skills/${source.id}` }
}

/**
 * `GET /skills/discover`: the skills in the other agents' directories that
 * this app does not list under the same id yet. A missing directory is the
 * ordinary case; a directory that cannot be read is skipped.
 */
export async function discoverExternalSkills(fs: FsPort, homeDir: string, installedIds: ReadonlySet<string>): Promise<DiscoveredSkill[]> {
  const found = new Map<string, DiscoveredSkill>()
  for (const target of EXTERNAL_SKILL_DIRS) {
    const root = `${homeDir}/${target.path}`
    for (const folder of await listSkillFolders(fs, root)) {
      if (installedIds.has(folder.id) || found.has(folder.id)) continue
      found.set(folder.id, { ...folder, agent: target.agent })
    }
  }
  return [...found.values()].sort((a, b) => (a.id < b.id ? -1 : 1))
}

/**
 * `POST /skills/export`: copies each skill folder into `<target>/<id>`
 * (an existing folder of that name is replaced wholesale), so another agent
 * reading `target` sees the skills as its own. Returns the ids exported.
 */
export async function exportSkillFolders(fs: FsPort, target: string, folders: readonly SkillFolder[]): Promise<string[]> {
  // Creates the target when missing (writes create their parent directories).
  await fs.writeFile(target, '.infinia-keep', '')
  const exported: string[] = []
  for (const folder of folders) {
    const staging = `.infinia-export-${folder.id}`
    await fs.remove(target, staging).catch(() => undefined)
    await copyTree(fs, folder.directory, target, staging)
    // rename(2) cannot land on an existing directory: the previous export of
    // this skill is removed just before, so the folder is replaced whole.
    await fs.remove(target, folder.id).catch(() => undefined)
    await fs.rename(target, staging, folder.id)
    exported.push(folder.id)
  }
  await fs.remove(target, '.infinia-keep').catch(() => undefined)
  return exported
}

/**
 * The three transfer operations of the skill settings page, over the scan's
 * view of what is installed: the service stays the single owner of the
 * registry snapshot, this class only moves folders and asks for a rescan.
 */
export class SkillTransferService {
  constructor(
    private readonly options: {
      fs: FsPort
      skills: { scan(): Promise<void>; list(query?: SkillListQuery): Promise<SkillList> }
      /** Hosts `skills/` (the user source) and the import staging folder. */
      dataDir: string
      /** Where other agents keep their skills; null = discovery answers nothing. */
      homeDir: string | null
    },
  ) {}

  /** `POST /skills/import` (R14). */
  async importDirectory(directory: string): Promise<Skill> {
    const imported = await importSkillFolder(this.options.fs, this.options.dataDir, directory)
    await this.options.skills.scan()
    const skill = (await this.options.skills.list({ limit: 200 })).items.find((candidate) => candidate.id === imported.id)
    if (skill === undefined) throw new SkillError('SKILL_NOT_FOUND', `the imported skill '${imported.id}' did not register`)
    return skill
  }

  /** `GET /skills/discover` (R15). */
  async discoverExternal(): Promise<DiscoveredSkill[]> {
    const { fs, homeDir } = this.options
    if (homeDir === null || homeDir === '') return []
    const installed = new Set((await this.options.skills.list({ limit: 200 })).items.map((skill) => skill.id))
    return discoverExternalSkills(fs, homeDir, installed)
  }

  /** `POST /skills/export` (R16): every enabled skill, all sources. */
  async exportEnabled(directory: string): Promise<string[]> {
    const enabled = (await this.options.skills.list({ limit: 200 })).items.filter((skill) => skill.enabled)
    const exported = await exportSkillFolders(
      this.options.fs,
      directory,
      enabled.map((skill) => ({ id: skill.id, name: skill.name, description: skill.description, directory: skill.directory })),
    )
    return [...exported].sort()
  }
}
