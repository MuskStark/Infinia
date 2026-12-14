import { z } from 'zod'

import {
  SkillSchema,
  type FileReadResult,
  type FsPort,
  type Logger,
  type Skill,
  type SkillList,
  type SkillSource,
} from '@infinia/v2-protocol'

import { SKILL_FILE_MAX_BYTES, SKILL_ID_PATTERN, parseSkillManifest } from './frontmatter.js'
import { SkillError } from './errors.js'

/**
 * Skill registry service (spec S-08, card R2.6): discovers `SKILL.md` skills
 * in the three sources, keeps the per-skill enabled flag in the data
 * directory's `state.json`, renders the progressive-disclosure prompt lines
 * (id + one-line description only) and serves full bodies to the `skill`
 * tool. No I/O of its own — every read, write and delete goes through the
 * injected {@link FsPort}; the in-memory scan snapshot is replaced atomically
 * so the prompt and the tool registry can never disagree (S-08 R13).
 */

export { SkillError } from './errors.js'
export type { SkillErrorCode } from './errors.js'

/** Enabled-state file inside the data directory (S-08 R5). */
export const SKILL_STATE_PATH = 'skills/state.json'
/** The fixed header of the system-prompt block (S-08 R6). */
export const SKILLS_PROMPT_HEADER = '## Skills'
/** The fixed intro line of the system-prompt block (S-08 R6). */
export const SKILLS_PROMPT_INTRO =
  "The following skills are available. Before following a skill's guidance, call the `skill` tool with its id to load the full instructions."

/** S-15 R5 list defaults: `limit` 50, clamped into 1–200. */
const DEFAULT_LIMIT = 50
const MAX_LIMIT = 200

/** `state.json` shape; anything else reads as corrupt (empty table + warn). */
const StateFileSchema = z.strictObject({
  version: z.literal(1),
  skills: z.record(z.string(), z.boolean()),
})

type StateFile = z.infer<typeof StateFileSchema>

/** One scanned skill, the unit of the in-memory registry snapshot. */
export interface SkillRecord {
  id: string
  source: SkillSource
  name: string
  description: string
  /** Body after the frontmatter fence, verbatim (S-08 R7). */
  content: string
  enabled: boolean
  /** The winning copy's folder (R15/R16: open it, export it). */
  directory: string
}

/** `GET /skills` query after route-side parsing; all parts optional. */
export interface SkillListQuery {
  query?: string | undefined
  cursor?: string | undefined
  limit?: number | undefined
}

/** Outcome of {@link SkillService.loadSkill} — the `skill` tool's input. */
export type SkillLoadResult =
  | { ok: true; skill: { id: string; name: string; description: string; content: string } }
  | { ok: false; code: 'SKILL_NOT_FOUND' | 'SKILL_DISABLED'; message: string }

export interface SkillServiceOptions {
  fs: FsPort
  logger: Logger
  /** Data directory (same source as S-04 R1); hosts `skills/` (user source). */
  dataDir: string
  /**
   * Root the two shipped builtin skills sit under (the composition root
   * carries `packages/adapters/src/skills-builtin/` to the runtime location,
   * plan §9.4 todo 5). Null/absent → no builtin source.
   */
  builtinRoot?: string | null | undefined
  /** Bound workspace root; null/absent → the project source is empty (R1). */
  workspaceRoot?: string | null | undefined
  /**
   * Development plugin roots (card R4.1 `infinia dev`, spec specs/cli R10
   * note): each root is a plugin directory whose `skills/` subdirectory is
   * scanned like the user source. Empty by default; the composition root
   * sets them from `<dataDir>/packages/dev.json` (see setDevSkillRoots).
   */
  devSkillRoots?: readonly string[] | undefined
}

/** The `code` property of a port error, when it carries one. */
function portCodeOf(error: unknown): string | undefined {
  if (typeof error !== 'object' || error === null) return undefined
  const code = (error as { code?: unknown }).code
  return typeof code === 'string' ? code : undefined
}

function clampLimit(limit: number | undefined): number {
  if (limit === undefined || !Number.isFinite(limit)) return DEFAULT_LIMIT
  return Math.min(MAX_LIMIT, Math.max(1, Math.floor(limit)))
}

export class SkillService {
  private readonly fs: FsPort
  private readonly log: Logger
  private readonly dataDir: string
  private readonly builtinRoot: string | null
  private readonly workspaceRoot: string | null
  /**
   * Development plugin roots (R4.1); mutable only through the constructor or
   * {@link setDevSkillRoots} — the composition root's dev-registration seam.
   */
  private devSkillRoots: string[]
  /** The current scan snapshot; replaced atomically at the end of a scan. */
  private snapshot: SkillRecord[] = []
  /** In-flight scan, coalesced so concurrent callers share one pass. */
  private scanning: Promise<void> | null = null

  constructor(options: SkillServiceOptions) {
    this.fs = options.fs
    this.log = options.logger.child({ scope: 'skills' })
    this.dataDir = options.dataDir
    this.builtinRoot = options.builtinRoot ?? null
    this.workspaceRoot = options.workspaceRoot ?? null
    this.devSkillRoots = [...(options.devSkillRoots ?? [])]
  }

  /**
   * Replaces the development plugin roots (card R4.1: `serve` applies the
   * `infinia dev` registrations from `<dataDir>/packages/dev.json`). Takes
   * effect on the next {@link scan}; the caller owns that ordering.
   */
  setDevSkillRoots(roots: readonly string[]): void {
    this.devSkillRoots = [...roots]
  }

  // --- scan (S-08 R1: startup, GET /skills, before each prompt assembly) -----

  /**
   * Rescans every source and atomically replaces the snapshot. Missing source
   * directories are empty, invalid skills are skipped with one warn each
   * (R2/R3), and same-id copies resolve by shadowing `project > user >
   * builtin` (R4). Never writes.
   */
  async scan(): Promise<void> {
    this.snapshot = await this.scanToRecords()
  }

  private async scanToRecords(): Promise<SkillRecord[]> {
    const previous = this.scanning
    const run = previous === null ? this.performScan() : previous.then(() => this.performScan())
    this.scanning = run
    try {
      await run
    } finally {
      if (this.scanning === run) this.scanning = null
    }
    return this.snapshot
  }

  private async performScan(): Promise<void> {
    const state = await this.readState()
    const byId = new Map<string, SkillRecord>()
    // Ascending priority: a later source shadows an earlier one (R4).
    // Development plugin roots (R4.1 `infinia dev`) sit right after the
    // builtin source so a dev plugin can shadow what it is iterating on,
    // while user/project copies still win. The protocol SkillSource enum has
    // no `dev` value (R2.10 owns the dev lifecycle), so these are labeled
    // `builtin`: like builtin skills they refuse `DELETE /skills/:id`
    // (SKILL_BUILTIN_CONFLICT) — the registry is managed by `infinia dev`,
    // not by the skill API.
    const sources: Array<{ source: SkillSource; root: string | null; dir: string }> = [
      { source: 'builtin', root: this.builtinRoot, dir: '.' },
      ...this.devSkillRoots.map((root) => ({ source: 'builtin' as SkillSource, root, dir: 'skills' })),
      { source: 'user', root: this.dataDir, dir: 'skills' },
      { source: 'project', root: this.workspaceRoot, dir: '.infinia/skills' },
    ]
    for (const entry of sources) {
      if (entry.root === null || entry.root === '') continue
      let names: string[]
      try {
        const listings = await this.fs.listDir(entry.root, entry.dir)
        // Only directories are skill candidates; plain files next to the
        // skill folders (e.g. the user source's own `state.json`) are
        // ignored silently (S-08 R2).
        names = listings.filter((listing) => listing.kind === 'directory').map((listing) => listing.name)
      } catch (error) {
        if (portCodeOf(error) !== 'NOT_FOUND') {
          // A missing skills directory is the ordinary fresh-install case
          // (silent); any other read failure is one warn and an empty source.
          this.warnFor(entry.root, `${entry.dir}/`, error)
        }
        continue
      }
      for (const name of names) {
        const id = name
        if (!SKILL_ID_PATTERN.test(id)) {
          this.warnFor(entry.root, `${entry.dir}/${id}`, `directory name does not match the skill id grammar (${SKILL_ID_PATTERN})`)
          continue
        }
        const parsed = await this.readManifest(entry.root, entry.dir, id)
        if (parsed === null) continue
        byId.set(id, {
          id,
          source: entry.source,
          name: parsed.name,
          description: parsed.description,
          content: parsed.body,
          enabled: state.skills[id] ?? true,
          directory: `${entry.root}/${entry.dir === '.' ? '' : `${entry.dir}/`}${id}`,
        })
      }
    }
    this.snapshot = [...byId.values()].sort((a, b) => (a.id < b.id ? -1 : 1))
  }

  /** Reads and parses one `<dir>/<id>/SKILL.md`; null = skipped (warned). */
  private async readManifest(root: string, dir: string, id: string): Promise<{ name: string; description: string; body: string } | null> {
    const path = `${dir}/${id}/SKILL.md`
    let file: FileReadResult
    try {
      file = await this.fs.readFile(root, path, { maxBytes: SKILL_FILE_MAX_BYTES })
    } catch (error) {
      this.warnFor(root, path, error)
      return null
    }
    if (file.binary) {
      this.warnFor(root, path, 'SKILL.md is not valid UTF-8 text')
      return null
    }
    if (file.truncated) {
      this.warnFor(root, path, `SKILL.md exceeds the ${String(SKILL_FILE_MAX_BYTES)} byte read cap`)
      return null
    }
    const parsed = parseSkillManifest(file.content)
    if (!parsed.ok) {
      this.warnFor(root, path, parsed.reason)
      return null
    }
    return parsed.manifest
  }

  /** One structured warn with the `skills` scope and the offending path (R2). */
  private warnFor(root: string, path: string, detail: unknown): void {
    const reason =
      detail instanceof Error && detail.message !== ''
        ? detail.message
        : typeof detail === 'string'
          ? detail
          : String(detail)
    this.log.warn(`skipping skill candidate: ${reason}`, { path: `${root}/${path}`, reason })
  }

  // --- list / views (S-08 R11) ----------------------------------------------

  /**
   * `GET /skills` semantics: rescan (R1), filter `query` as a
   * case-insensitive substring over id/name/description, sort by id ascending
   * and paginate with the S-15 R5 cursor/limit (cursor = last returned id).
   */
  async list(query: SkillListQuery = {}): Promise<SkillList> {
    await this.scanToRecords()
    const needle = (query.query ?? '').toLowerCase()
    const filtered = this.snapshot.filter((record) => {
      if (needle === '') return true
      return (
        record.id.toLowerCase().includes(needle) ||
        record.name.toLowerCase().includes(needle) ||
        record.description.toLowerCase().includes(needle)
      )
    })
    const limit = clampLimit(query.limit)
    let start = 0
    if (query.cursor !== undefined && query.cursor !== '') {
      const index = filtered.findIndex((record) => record.id === query.cursor)
      if (index >= 0) start = index + 1
    }
    const page = filtered.slice(start, start + limit)
    const last = page[page.length - 1]
    const more = start + limit < filtered.length
    return {
      items: page.map((record) => SkillService.toView(record)),
      nextCursor: more && last !== undefined ? last.id : null,
    }
  }

  /** The five-field HTTP `Skill` resource (S-15/S-08 接口). */
  private static toView(record: SkillRecord): Skill {
    return SkillSchema.parse({
      id: record.id,
      name: record.name,
      description: record.description,
      enabled: record.enabled,
      source: record.source,
      directory: record.directory,
    })
  }

  // --- enablement (S-08 R5/R12) ----------------------------------------------

  /**
   * `PATCH /skills/:id {enabled}` semantics: persists the flag into
   * `state.json` (atomic write) and updates the live snapshot, so the next
   * prompt assembly and the `skill` tool see it immediately (R12). Unknown id
   * → `SKILL_NOT_FOUND`.
   */
  async setEnabled(id: string, enabled: boolean): Promise<Skill> {
    const records = await this.scanToRecords()
    const record = records.find((candidate) => candidate.id === id)
    if (record === undefined) {
      throw new SkillError('SKILL_NOT_FOUND', `skill '${id}' does not exist`)
    }
    const state = await this.readState()
    state.skills[id] = enabled
    await this.writeState(state)
    this.snapshot = records.map((candidate) =>
      candidate.id === id ? { ...candidate, enabled } : candidate,
    )
    return SkillService.toView({ ...record, enabled })
  }

  // --- uninstall (S-08 R9) ---------------------------------------------------

  /**
   * `DELETE /skills/:id` semantics: deletes the winning copy's directory
   * (`user` → `<dataDir>/skills/<id>/`, `project` →
   * `<workspaceRoot>/.infinia/skills/<id>/`), clears the state entry and
   * rescans. A builtin id is refused with `SKILL_BUILTIN_CONFLICT`; unknown
   * (or invalid-manifest) ids get `SKILL_NOT_FOUND`. Filesystem errors
   * propagate uncoded, so the server answers 500 and the files stay (R9).
   */
  async uninstall(id: string): Promise<void> {
    const records = await this.scanToRecords()
    const record = records.find((candidate) => candidate.id === id)
    if (record === undefined) {
      throw new SkillError('SKILL_NOT_FOUND', `skill '${id}' does not exist`)
    }
    if (record.source === 'builtin') {
      throw new SkillError('SKILL_BUILTIN_CONFLICT', `skill '${id}' ships with the application and cannot be uninstalled`)
    }
    if (record.source === 'user') {
      await this.removeIgnoringMissing(this.dataDir, `skills/${id}`)
    } else {
      if (this.workspaceRoot === null) {
        throw new Error(`skill '${id}' is a project skill but no workspace root is bound`)
      }
      await this.removeIgnoringMissing(this.workspaceRoot, `.infinia/skills/${id}`)
    }
    const state = await this.readState()
    if (Object.prototype.hasOwnProperty.call(state.skills, id)) {
      delete state.skills[id]
      await this.writeState(state)
    }
    await this.scanToRecords()
  }

  /** A delete racing a concurrent removal is a no-op, not an error (R9). */
  private async removeIgnoringMissing(root: string, path: string): Promise<void> {
    try {
      await this.fs.remove(root, path)
    } catch (error) {
      if (portCodeOf(error) !== 'NOT_FOUND') throw error
    }
  }

  // --- state.json (S-08 R5) --------------------------------------------------

  /** Reads `state.json`; missing or corrupt files behave as an empty table. */
  private async readState(): Promise<StateFile> {
    let file: FileReadResult
    try {
      file = await this.fs.readFile(this.dataDir, SKILL_STATE_PATH)
    } catch (error) {
      if (portCodeOf(error) !== 'NOT_FOUND') {
        this.log.warn('state file could not be read; treating as empty', {
          path: SKILL_STATE_PATH,
          reason: error instanceof Error ? error.message : String(error),
        })
      }
      return { version: 1, skills: {} }
    }
    if (file.binary) {
      this.warnStateCorrupt('state file is not valid UTF-8')
      return { version: 1, skills: {} }
    }
    let parsedJson: unknown
    try {
      parsedJson = JSON.parse(file.content) as unknown
    } catch {
      this.warnStateCorrupt('state file is not valid JSON')
      return { version: 1, skills: {} }
    }
    const parsed = StateFileSchema.safeParse(parsedJson)
    if (!parsed.success) {
      this.warnStateCorrupt('state file does not match the expected shape')
      return { version: 1, skills: {} }
    }
    return parsed.data
  }

  private warnStateCorrupt(reason: string): void {
    this.log.warn('ignoring corrupt skills state file', { path: SKILL_STATE_PATH, reason })
  }

  /** Atomic write: temporary file first, then rename over the target (R5). */
  private async writeState(state: StateFile): Promise<void> {
    const temporary = `${SKILL_STATE_PATH}.tmp`
    const serialized = `${JSON.stringify({ version: 1, skills: state.skills }, null, 2)}\n`
    await this.fs.writeFile(this.dataDir, temporary, serialized)
    await this.fs.rename(this.dataDir, temporary, SKILL_STATE_PATH)
  }

  // --- progressive disclosure (S-08 R6/R7) ------------------------------------

  /**
   * The prompt lines of every enabled skill, id ascending, exactly
   * `- <id>: <description>` — no bodies, no display names, no sources (R6).
   * Reads the current snapshot; call {@link scan} first when assembling a
   * turn (R1).
   */
  skillsPromptLines(): string[] {
    return this.snapshot
      .filter((record) => record.enabled)
      .map((record) => `- ${record.id}: ${record.description}`)
  }

  /**
   * The whole fixed prompt block (header, intro, lines) or `null` when no
   * skill is enabled — the caller appends it at the end of the system prompt.
   */
  skillsPromptSection(): string | null {
    const lines = this.skillsPromptLines()
    if (lines.length === 0) return null
    return [SKILLS_PROMPT_HEADER, '', SKILLS_PROMPT_INTRO, '', ...lines].join('\n')
  }

  /**
   * The `skill` tool's lookup over the in-memory snapshot (S-08 工具契约):
   * unknown or shadowed-rejected id → `SKILL_NOT_FOUND`; disabled →
   * `SKILL_DISABLED`; otherwise the full record with the verbatim body.
   */
  loadSkill(id: string): SkillLoadResult {
    const record = this.snapshot.find((candidate) => candidate.id === id)
    if (record === undefined) {
      return { ok: false, code: 'SKILL_NOT_FOUND', message: `no skill with id '${id}' is available` }
    }
    if (!record.enabled) {
      return { ok: false, code: 'SKILL_DISABLED', message: `skill '${id}' is disabled` }
    }
    return {
      ok: true,
      skill: { id: record.id, name: record.name, description: record.description, content: record.content },
    }
  }
}
