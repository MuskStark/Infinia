/**
 * Test fixtures for the package domain (cards R10.1/R10.2): a WebCrypto
 * SHA-256, `.ipk` bytes built with fflate and the E1 manifest/package
 * builders. Imported directly by the tests; kept out of the domain index.
 */
import { strToU8, zipSync } from 'fflate'

import type { Sha256 } from '@infinia/v2-protocol'

/** Lowercase-hex SHA-256 over WebCrypto (the core itself never hashes). */
export const webSha256: Sha256 = async (bytes) => {
  // A copy into a buffer-backed view: WebCrypto does not take a view that
  // may be backed by a `SharedArrayBuffer`.
  const digest = await crypto.subtle.digest('SHA-256', new Uint8Array(bytes))
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('')
}

/** Builds `.ipk` bytes; `level: 0` stores every entry, `level: 6` deflates. */
export function buildIpk(files: Record<string, string | Uint8Array>, options?: { level?: 0 | 6 }): Uint8Array {
  const parts: Record<string, Uint8Array> = {}
  for (const [name, content] of Object.entries(files)) {
    parts[name] = typeof content === 'string' ? strToU8(content) : content
  }
  return zipSync(parts, { level: options?.level ?? 6 })
}

/** `n` zero bytes — E8's over-limit payload feeds these directly. */
export function zeros(n: number): Uint8Array {
  return new Uint8Array(n)
}

// --- the dual-view ZIP of E19 〔2026-12-29 补 · 安全审查〕 --------------------
// Hand-assembled: every entry is stored (method 0), no CRC is written (the
// sync inflater of fflate never checks one).

const LOCAL_SIGNATURE = 0x04034b50
const CENTRAL_SIGNATURE = 0x02014b50
const EOCD_SIGNATURE = 0x06054b50
const EOCD_FIXED = 22
const CENTRAL_FIXED = 46
const LOCAL_FIXED = 30
/** The fake record inside the real EOCD's comment: its self-check must fail. */
const FAKE_COMMENT_LENGTH = 999

interface LocalEntry {
  name: string
  content: Uint8Array
  /** Offset of the local header within the archive. */
  offset: number
}

function concatParts(parts: Uint8Array[]): Uint8Array {
  const total = parts.reduce((sum, part) => sum + part.length, 0)
  const bytes = new Uint8Array(total)
  let offset = 0
  for (const part of parts) {
    bytes.set(part, offset)
    offset += part.length
  }
  return bytes
}

function toBytes(value: string | Uint8Array): Uint8Array {
  return typeof value === 'string' ? strToU8(value) : value
}

function localHeader(entry: LocalEntry): Uint8Array {
  const name = new TextEncoder().encode(entry.name)
  const part = new Uint8Array(LOCAL_FIXED + name.length)
  const view = new DataView(part.buffer)
  view.setUint32(0, LOCAL_SIGNATURE, true)
  view.setUint16(4, 20, true)
  view.setUint32(18, entry.content.length, true)
  view.setUint32(22, entry.content.length, true)
  view.setUint16(26, name.length, true)
  part.set(name, LOCAL_FIXED)
  return part
}

function centralHeader(entry: LocalEntry): Uint8Array {
  const name = new TextEncoder().encode(entry.name)
  const part = new Uint8Array(CENTRAL_FIXED + name.length)
  const view = new DataView(part.buffer)
  view.setUint32(0, CENTRAL_SIGNATURE, true)
  view.setUint16(4, 20, true)
  view.setUint16(6, 20, true)
  view.setUint32(20, entry.content.length, true)
  view.setUint32(24, entry.content.length, true)
  view.setUint16(28, name.length, true)
  view.setUint32(42, entry.offset, true)
  part.set(name, CENTRAL_FIXED)
  return part
}

function eocdRecord(count: number, directorySize: number, directoryOffset: number, commentLength: number): Uint8Array {
  const part = new Uint8Array(EOCD_FIXED)
  const view = new DataView(part.buffer)
  view.setUint32(0, EOCD_SIGNATURE, true)
  view.setUint16(8, count, true)
  view.setUint16(10, count, true)
  view.setUint32(12, directorySize, true)
  view.setUint32(16, directoryOffset, true)
  view.setUint16(20, commentLength, true)
  return part
}

/**
 * Assembles a two-view ZIP: `locals` in order, then central directory A
 * (what the validator sees through the real EOCD, listing `viewA`) and
 * directory B (what fflate sees through the fake EOCD inside A's comment,
 * listing `viewB`). Assigns the local offsets as a side effect before the
 * directories are built.
 */
function assembleTwoViewZip(locals: LocalEntry[], viewA: LocalEntry[], viewB: LocalEntry[]): Uint8Array {
  const parts: Uint8Array[] = []
  let offset = 0
  for (const entry of locals) {
    const header = localHeader(entry)
    entry.offset = offset
    offset += header.length + entry.content.length
    parts.push(header, entry.content)
  }
  const centralOf = (view: LocalEntry[]): Uint8Array => concatParts(view.map((entry) => centralHeader(entry)))
  const directoryA = centralOf(viewA)
  const directoryB = centralOf(viewB)
  const offsetA = offset
  const offsetB = offsetA + directoryA.length
  const realEocd = eocdRecord(viewA.length, directoryA.length, offsetA, EOCD_FIXED)
  // The comment: a complete EOCD pointing at directory B, with a comment
  // length that fails the validator's self-check (E19).
  const fakeEocd = eocdRecord(viewB.length, directoryB.length, offsetB, FAKE_COMMENT_LENGTH)
  parts.push(directoryA, directoryB, realEocd, fakeEocd)
  return concatParts(parts)
}

/**
 * A dual-view ZIP (E19): `readZipDirectory` follows the real EOCD — whose
 * comment is exactly one fake EOCD record with a self-inconsistent comment
 * length — and validates only `visible`. fflate's `unzipSync` scans backwards
 * without that check, accepts the fake record and inflates
 * `visible ∪ hidden` from the second central directory instead.
 */
export function dualViewIpk(visible: Record<string, string | Uint8Array>, hidden: Record<string, string | Uint8Array>): Uint8Array {
  const byName = new Map<string, LocalEntry>()
  const push = (name: string, value: string | Uint8Array): void => {
    byName.set(name, { name, content: toBytes(value), offset: 0 })
  }
  for (const [name, value] of Object.entries(visible)) push(name, value)
  for (const [name, value] of Object.entries(hidden)) push(name, value)
  const locals = [...byName.values()]
  const viewA: LocalEntry[] = []
  for (const name of Object.keys(visible)) {
    const entry = byName.get(name)
    if (entry === undefined) throw new Error(`dual-view fixture lost its own entry '${name}'`)
    viewA.push(entry)
  }
  return assembleTwoViewZip(locals, viewA, locals)
}

/**
 * A same-name dual-view ZIP (E21 〔2026-12-30 补 · 安全审查〕): both central
 * directories list exactly the names of `benign`, so a name-only binding
 * passes — but for every name also in `shadowed`, directory B points at a
 * separate local entry with different bytes (a different length by
 * construction). The validator reads the benign view, the inflater hands out
 * the shadow bytes under the same names.
 */
export function splitViewIpk(benign: Record<string, string | Uint8Array>, shadowed: Record<string, string | Uint8Array>): Uint8Array {
  const benignEntries = new Map<string, LocalEntry>()
  const shadowEntries = new Map<string, LocalEntry>()
  const locals: LocalEntry[] = []
  const push = (name: string, value: string | Uint8Array, into: Map<string, LocalEntry>): void => {
    const entry: LocalEntry = { name, content: toBytes(value), offset: 0 }
    locals.push(entry)
    into.set(name, entry)
  }
  for (const [name, value] of Object.entries(benign)) push(name, value, benignEntries)
  for (const name of Object.keys(shadowed)) {
    if (!benignEntries.has(name)) throw new Error(`shadowed entry '${name}' has no benign twin`)
  }
  for (const [name, value] of Object.entries(shadowed)) push(name, value, shadowEntries)
  const names = Object.keys(benign)
  const benignOf = (name: string): LocalEntry => {
    const entry = benignEntries.get(name)
    if (entry === undefined) throw new Error(`split-view fixture lost its own entry '${name}'`)
    return entry
  }
  const viewA = names.map(benignOf)
  // Directory B: the shadow bytes where shadowed, the benign entry elsewhere.
  const viewB = names.map((name) => shadowEntries.get(name) ?? benignOf(name))
  return assembleTwoViewZip(locals, viewA, viewB)
}

/** The E1 manifest, verbatim from specs/packages E1. */
export function e1ManifestJson(): string {
  return JSON.stringify({
    kind: 'infinia-plugin',
    specVersion: 1,
    id: 'app.infinia.doc-tools',
    name: 'Doc Tools',
    description: 'Docs.',
    version: '1.2.0',
    mcpServers: [
      { name: 'writer', transport: 'stdio', command: 'mcp/writer.mjs', args: ['--quiet'] },
      { name: 'remote', transport: 'http', url: 'https://api.example.com/mcp' },
    ],
    skills: [{ path: 'skills/doc-writer' }],
  })
}

const WRITER_MJS = 'export const hello = "writer"\n'
const DOC_WRITER_SKILL = '---\nname: Doc Writer\ndescription: Writes documents.\n---\nBody.\n'

/** The full E1 package: manifest, stdio entry and one valid SKILL.md. */
export function e1Package(options?: { level?: 0 | 6 }): Uint8Array {
  return buildIpk(
    { 'plugin.json': e1ManifestJson(), 'mcp/writer.mjs': WRITER_MJS, 'skills/doc-writer/SKILL.md': DOC_WRITER_SKILL },
    options,
  )
}
