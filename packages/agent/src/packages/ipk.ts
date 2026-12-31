/**
 * Pure `.ipk` inspection (specs/packages「检视」, card R10.1): bytes in, a
 * validated `PackageInspection` out — no disk, and the only injected I/O is
 * the SHA-256 port. Every refusal throws
 * `PackageError('PACKAGE_INVALID', …, reason)` in the R1–R7/R11 judgement
 * order, and content is inflated only after the central-directory caps pass.
 * Both of its extractions (manifest, SKILL.md) are bound to the validated
 * central directory by name and, since 〔2026-12-30 补 · 安全审查〕, by byte
 * length and inflater-reported entry metadata as well.
 */
import { strFromU8, unzipSync } from 'fflate'
import {
  PluginManifestSchema,
  type PackageInspection,
  type PackageInspector,
  type PluginManifest,
  type Sha256,
} from '@infinia/v2-protocol'

import { SKILL_ID_PATTERN, parseSkillManifest } from '../skills/frontmatter.js'
import { PackageError } from './errors.js'
import { packageServerId, packageSkillId, permissionsOf } from './ids.js'
import { assertValidatedExtraction, captureInflater, readZipDirectory, type ZipDirectoryEntry } from './zip-directory.js'

/** R1 caps: package ≤ 20 MiB, ≤ 2000 entries, entry ≤ 10 MiB, total ≤ 50 MiB. */
const MAX_PACKAGE_BYTES = 20 * 1024 * 1024
const MAX_ENTRIES = 2000
const MAX_ENTRY_BYTES = 10 * 1024 * 1024
const MAX_TOTAL_BYTES = 50 * 1024 * 1024
const MANIFEST_ENTRY = 'plugin.json'
/** UNIX mode bits of the external attributes word (R2 symlink detection). */
const SYMLINK_MODE_MASK = 0o170000
const SYMLINK_MODE = 0o120000

function invalid(reason: string, message: string, path?: string): PackageError {
  return new PackageError('PACKAGE_INVALID', message, reason, path)
}

/** R2 name grammar: `/`-separated, no escape, drive, colon or control bytes. */
function nameProblem(name: string): boolean {
  if (name === '' || name.startsWith('/') || name.includes('\\') || name.includes(':')) return true
  if (name.split('/').some((segment) => segment === '..')) return true
  return [...name].some((char) => {
    const code = char.codePointAt(0) ?? 0
    return code < 0x20 || code === 0x7f
  })
}

/** `specVersion` when it is an integer, for the ≥ 2 SPEC_UNSUPPORTED check. */
function integerSpecVersion(raw: unknown): number | undefined {
  if (typeof raw !== 'object' || raw === null) return undefined
  const value = (raw as { specVersion?: unknown }).specVersion
  return typeof value === 'number' && Number.isInteger(value) ? value : undefined
}

/** Last `/`-separated segment of a manifest path (the skill directory name). */
function lastSegment(path: string): string {
  const segments = path.split('/').filter((segment) => segment !== '')
  return segments[segments.length - 1] ?? ''
}

/**
 * The MCP record layer's R18 `url` predicate (mcp/launch-defaults.ts), kept
 * identical so nothing inspection passes can fail mid-install 〔2026-12-29 补 ·
 * 安全审查〕. Local on purpose: packages/ takes no runtime import from mcp/.
 */
function isHttpUrl(value: string): boolean {
  try {
    const url = new URL(value)
    return url.protocol === 'http:' || url.protocol === 'https:'
  } catch {
    return false
  }
}

/** Structural R1/R2 half: central directory caps and per-entry refusals. */
function validateEntries(bytes: Uint8Array): ZipDirectoryEntry[] {
  if (bytes.byteLength > MAX_PACKAGE_BYTES) {
    throw invalid('TOO_LARGE', `package exceeds the ${String(MAX_PACKAGE_BYTES)}-byte cap`)
  }
  const entries = readZipDirectory(bytes)
  if (entries.length > MAX_ENTRIES) throw invalid('TOO_LARGE', `package has more than ${String(MAX_ENTRIES)} entries`)
  let total = 0
  for (const entry of entries) {
    if (entry.size > MAX_ENTRY_BYTES) throw invalid('TOO_LARGE', `entry '${entry.name}' exceeds the ${String(MAX_ENTRY_BYTES)}-byte cap`)
    total += entry.size
  }
  if (total > MAX_TOTAL_BYTES) throw invalid('TOO_LARGE', `package inflates beyond the ${String(MAX_TOTAL_BYTES)}-byte cap`)
  const seen = new Set<string>()
  for (const entry of entries) {
    if ((entry.flags & 1) !== 0) throw invalid('ENTRY_ENCRYPTED', `entry '${entry.name}' is encrypted`, entry.name)
    if (entry.method !== 0 && entry.method !== 8) throw invalid('ENTRY_METHOD', `entry '${entry.name}' uses compression method ${String(entry.method)}`, entry.name)
    if (nameProblem(entry.name)) throw invalid('PATH_ESCAPE', `entry name '${entry.name}' escapes the package root`, entry.name)
    if (((entry.externalAttributes >>> 16) & SYMLINK_MODE_MASK) === SYMLINK_MODE) {
      throw invalid('ENTRY_SYMLINK', `entry '${entry.name}' is a symbolic link`, entry.name)
    }
    if (seen.has(entry.name)) throw invalid('ARCHIVE', `entry '${entry.name}' appears twice`, entry.name)
    seen.add(entry.name)
  }
  return entries
}

/** Reads and validates `plugin.json` (R3): SPEC_UNSUPPORTED before the schema. */
function parseManifest(bytes: Uint8Array, validated: ReadonlyMap<string, ZipDirectoryEntry>): PluginManifest {
  const wanted = (name: string): boolean => name === MANIFEST_ENTRY
  const bound = captureInflater(validated, wanted)
  let parts: Record<string, Uint8Array>
  try {
    parts = unzipSync(bytes, { filter: bound.filter })
  } catch (error) {
    // The extraction binding's refusal is specific already; anything else is
    // a plain inflation failure.
    if (error instanceof PackageError) throw error
    throw invalid('ARCHIVE', 'plugin.json cannot be inflated')
  }
  // The inflater must not see a second central directory the validator never
  // read (R2, 〔2026-12-29 补 · 安全审查〕) — and, since 〔2026-12-30 补 · 安全
  // 审查〕, not hand out same-name entries with other bytes either.
  assertValidatedExtraction(parts, validated, wanted, bound.infos)
  let text: string
  try {
    text = strFromU8(parts[MANIFEST_ENTRY] ?? new Uint8Array())
  } catch {
    throw invalid('ARCHIVE', 'plugin.json cannot be inflated')
  }
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch {
    throw invalid('MANIFEST', 'plugin.json is not JSON', MANIFEST_ENTRY)
  }
  if ((integerSpecVersion(raw) ?? 0) >= 2) {
    throw invalid('SPEC_UNSUPPORTED', 'plugin.json declares a specVersion this host does not know')
  }
  const parsed = PluginManifestSchema.safeParse(raw)
  if (!parsed.success) {
    // Zod's unrecognized-keys issue carries no path: the card wants the
    // unknown key's name as the `path` (R3, E5).
    const issue = parsed.error.issues[0]
    let path = MANIFEST_ENTRY
    if (issue !== undefined) {
      if (issue.code === 'unrecognized_keys') path = issue.keys[0] ?? MANIFEST_ENTRY
      else if (issue.path.length > 0) path = issue.path.map((part) => String(part)).join('.')
    }
    throw invalid('MANIFEST', `plugin.json is not a valid manifest: ${issue?.message ?? 'schema mismatch'}`, path)
  }
  return parsed.data
}

/** Inspection plus the validated central directory every extraction must match. */
export interface ValidatedIpk {
  inspection: PackageInspection
  /** The file entries of the validated central directory, by name (R2). */
  entries: ReadonlyMap<string, ZipDirectoryEntry>
}

/**
 * Inspects one package's bytes (E1–E9): caps, entry grammar, manifest
 * grammar, env, http/sse url, skill ids, referenced entries, SKILL.md
 * manifests — then the derived permissions, server ids and the whole-bytes
 * hash. Throws `PackageError` on any refusal; never touches the disk.
 */
export async function inspectIpkValidated(bytes: Uint8Array, deps: { sha256: Sha256 }): Promise<ValidatedIpk> {
  const entries = validateEntries(bytes)
  const validated = new Map(entries.map((entry) => [entry.name, entry]))
  const manifest = parseManifest(bytes, validated)
  for (const server of manifest.mcpServers ?? []) {
    if (server.env !== undefined && Object.keys(server.env).length > 0) {
      throw invalid('ENV_UNSUPPORTED', `server '${server.name}' declares env, which this host does not install`)
    }
    // S-21 V9's url half, judged exactly as the MCP record layer will (R3,
    // 〔2026-12-29 补 · 安全审查〕): refusing here keeps the install from
    // failing halfway through its mutations.
    if (server.transport !== 'stdio' && (server.url === undefined || !isHttpUrl(server.url))) {
      throw invalid('MANIFEST', `server '${server.name}' must declare an http(s) url`, `mcpServers.${server.name}.url`)
    }
  }
  const skills: string[] = []
  const skillPaths: string[] = []
  for (const skill of manifest.skills ?? []) {
    const id = packageSkillId(manifest.id, lastSegment(skill.path))
    if (!SKILL_ID_PATTERN.test(id) || skills.includes(id)) {
      throw invalid('SKILL_ID_INVALID', `skill id '${id}' is invalid or duplicated in the package`, skill.path)
    }
    skills.push(id)
    skillPaths.push(skill.path)
    if (!validated.has(`${skill.path}/SKILL.md`)) {
      throw invalid('ENTRY_MISSING', `skill '${skill.path}' has no SKILL.md in the package`, skill.path)
    }
  }
  for (const server of manifest.mcpServers ?? []) {
    if (server.transport === 'stdio' && !validated.has(server.command ?? '')) {
      throw invalid('ENTRY_MISSING', `server '${server.name}' entry '${String(server.command)}' is not in the package`, server.command)
    }
  }
  const wantedSkill = (name: string): boolean => skillPaths.some((path) => name === `${path}/SKILL.md`)
  const boundSkill = captureInflater(validated, wantedSkill)
  const skillBytes = unzipSync(bytes, { filter: boundSkill.filter })
  assertValidatedExtraction(skillBytes, validated, wantedSkill, boundSkill.infos)
  for (const path of skillPaths) {
    const text = strFromU8(skillBytes[`${path}/SKILL.md`] ?? new Uint8Array())
    if (!parseSkillManifest(text).ok) {
      throw invalid('SKILL_INVALID', `SKILL.md of skill '${path}' does not parse (S-08 R3)`, path)
    }
  }
  const servers = []
  for (const server of manifest.mcpServers ?? []) {
    servers.push({ id: await packageServerId(manifest.id, server.name, deps.sha256), name: server.name, transport: server.transport })
  }
  const inspection: PackageInspection = {
    manifest,
    sha256: await deps.sha256(bytes),
    size: bytes.byteLength,
    permissions: permissionsOf(manifest),
    servers,
    skills,
  }
  return { inspection, entries: validated }
}

/**
 * The plain inspection of specs/packages: callers that do not extract bytes
 * themselves get the `PackageInspection` only 〔2026-12-29 补 · 安全审查〕.
 */
export async function inspectIpk(bytes: Uint8Array, deps: { sha256: Sha256 }): Promise<PackageInspection> {
  return (await inspectIpkValidated(bytes, deps)).inspection
}

/** The protocol `PackageInspector` bound to one SHA-256 port. */
export function createPackageInspector(deps: { sha256: Sha256 }): PackageInspector {
  return (bytes: Uint8Array) => inspectIpk(bytes, deps)
}
