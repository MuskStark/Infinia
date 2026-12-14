import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import type { Stats } from 'node:fs'
import { join, resolve, sep } from 'node:path'

import { parseManifestObject } from './plugin-manifest.js'
import type { PluginManifest } from './plugin-manifest.js'
import { CliRuntimeError, CliUsageError, parseCommandArgs } from './serve.js'
import type { CliIo } from './serve.js'
import { buildNormalized } from './build.js'

/**
 * `infinia package <dir>` and the `.ipk` container (card R4.1, spec
 * specs/cli/SPEC.md R9, example E13): run build first, then zip the dist so
 * the package *root* holds `plugin.json` directly, entry paths use `/`
 * separators, nothing is encrypted and the artifact is
 * `<id>-<version>.ipk`.
 *
 * No zip dependency exists in the workspace (checked: no yazl/yauzl/
 * fflate/archiver/adm-zip/jszip hoisted; `unzipper` is a reader), and the
 * card forbids new dependencies, so this is a minimal store-only ZIP writer
 * (method 0, no compression) — about the smallest correct ZIP a plugin
 * package needs, readable by every standard unzip implementation and by the
 * R2.10 installer through {@link readIpk}. Output is byte-stable: a fixed
 * DOS timestamp and sorted entries.
 */

/** One container entry: a `/`-separated name and its raw bytes. */
export interface ZipEntry {
  name: string
  data: Buffer
}

/** CRC-32 (IEEE 802.3), table-driven — required in every ZIP entry header. */
export function crc32(data: Buffer): number {
  let crc = 0xffffffff
  for (const byte of data) {
    crc = (crc >>> 8) ^ (CRC_TABLE[(crc ^ byte) & 0xff] ?? 0)
  }
  return (crc ^ 0xffffffff) >>> 0
}

const CRC_TABLE = (() => {
  const table = new Uint32Array(256)
  for (let n = 0; n < 256; n++) {
    let c = n
    for (let k = 0; k < 8; k++) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    }
    table[n] = c >>> 0
  }
  return table
})()

const DOS_TIME = 0 // 00:00:00 …
const DOS_DATE = 0x21 // … of 1980-01-01, the DOS epoch (byte-stable output).

function writeU16(target: Buffer, offset: number, value: number): void {
  target.writeUInt16LE(value & 0xffff, offset)
}

function writeU32(target: Buffer, offset: number, value: number): void {
  target.writeUInt32LE(value >>> 0, offset)
}

/**
 * Serializes entries into a store-only ZIP container: local file headers +
 * data, then the central directory, then the end-of-central-directory
 * record. No compression (method 0), no encryption, UTF-8 name flag set.
 */
export function createStoreZip(entries: readonly ZipEntry[]): Buffer {
  if (entries.length > 0xffff) throw new CliRuntimeError('too many package entries')
  const sorted = [...entries].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
  const nameBytes = sorted.map((entry) => Buffer.from(entry.name, 'utf8'))

  let localSize = 0
  for (let i = 0; i < sorted.length; i++) {
    localSize += 30 + (nameBytes[i]?.length ?? 0) + (sorted[i]?.data.length ?? 0)
  }
  let centralSize = 0
  for (const name of nameBytes) {
    centralSize += 46 + name.length
  }
  const zip = Buffer.alloc(localSize + centralSize + 22)

  // Local file headers + stored data.
  let offset = 0
  const localOffsets: number[] = []
  for (let i = 0; i < sorted.length; i++) {
    const entry = sorted[i]
    const name = nameBytes[i]
    if (entry === undefined || name === undefined) continue
    localOffsets.push(offset)
    writeU32(zip, offset, 0x04034b50) // local file header signature
    writeU16(zip, offset + 4, 20) // version needed (2.0)
    writeU16(zip, offset + 6, 0x0800) // flags: bit 11 = UTF-8 names
    writeU16(zip, offset + 8, 0) // method 0 = store
    writeU16(zip, offset + 10, DOS_TIME)
    writeU16(zip, offset + 12, DOS_DATE)
    writeU32(zip, offset + 14, crc32(entry.data))
    writeU32(zip, offset + 18, entry.data.length) // compressed (= stored)
    writeU32(zip, offset + 22, entry.data.length) // uncompressed
    writeU16(zip, offset + 26, name.length)
    writeU16(zip, offset + 28, 0) // extra field length
    name.copy(zip, offset + 30)
    offset += 30 + name.length
    entry.data.copy(zip, offset)
    offset += entry.data.length
  }

  // Central directory.
  const centralStart = offset
  for (let i = 0; i < sorted.length; i++) {
    const entry = sorted[i]
    const name = nameBytes[i]
    const localOffset = localOffsets[i]
    if (entry === undefined || name === undefined || localOffset === undefined) continue
    writeU32(zip, offset, 0x02014b50) // central directory signature
    writeU16(zip, offset + 4, 20) // version made by
    writeU16(zip, offset + 6, 20) // version needed
    writeU16(zip, offset + 8, 0x0800) // UTF-8 flag
    writeU16(zip, offset + 10, 0) // method store
    writeU16(zip, offset + 12, DOS_TIME)
    writeU16(zip, offset + 14, DOS_DATE)
    writeU32(zip, offset + 16, crc32(entry.data))
    writeU32(zip, offset + 20, entry.data.length)
    writeU32(zip, offset + 24, entry.data.length)
    writeU16(zip, offset + 28, name.length)
    writeU16(zip, offset + 30, 0) // extra
    writeU16(zip, offset + 32, 0) // comment
    writeU16(zip, offset + 34, 0) // disk number
    writeU16(zip, offset + 36, 0) // internal attrs
    writeU32(zip, offset + 38, 0) // external attrs
    writeU32(zip, offset + 42, localOffset)
    name.copy(zip, offset + 46)
    offset += 46 + name.length
  }
  const directorySize = offset - centralStart

  // End of central directory.
  writeU32(zip, offset, 0x06054b50)
  writeU16(zip, offset + 4, 0) // disk
  writeU16(zip, offset + 6, 0) // disk with directory
  writeU16(zip, offset + 8, sorted.length)
  writeU16(zip, offset + 10, sorted.length)
  writeU32(zip, offset + 12, directorySize)
  writeU32(zip, offset + 16, centralStart)
  writeU16(zip, offset + 20, 0) // comment length
  return zip
}

/** One parsed `.ipk` file: the manifest shape-check plus all entries. */
export interface IpkContents {
  /** The manifest parsed from the package-root `plugin.json`. */
  manifest: PluginManifest
  /** Entry names, `/`-separated, package-root-relative. */
  entryNames: string[]
  /** Entry bytes by name (store-only packages carry raw bytes). */
  files: Map<string, Buffer>
}

/**
 * Reads and validates a `.ipk` container — the minimal acceptance check the
 * R2.10 installer can reuse: PK container, package-root `plugin.json` with a
 * readable manifest, and every declared stdio entry present. Throws
 * CliRuntimeError with an English message on any violation.
 */
export function readIpk(path: string): IpkContents {
  let zip: Buffer
  try {
    zip = readFileSync(path)
  } catch (error) {
    throw new CliRuntimeError(`cannot read ${JSON.stringify(path)}: ${error instanceof Error ? error.message : String(error)}`)
  }
  if (zip.length < 22 || zip.readUInt32LE(0) !== 0x04034b50) {
    throw new CliRuntimeError(`${JSON.stringify(path)} is not a ZIP container (missing local header)`)
  }
  // Locate the end-of-central-directory record from the tail.
  let eocd = -1
  for (let i = zip.length - 22; i >= 0 && i > zip.length - 0x10000; i--) {
    if (zip.readUInt32LE(i) === 0x06054b50) {
      eocd = i
      break
    }
  }
  if (eocd < 0) throw new CliRuntimeError(`${JSON.stringify(path)} has no ZIP central directory`)
  const count = zip.readUInt16LE(eocd + 10) // total entries (EOCD +10)
  const centralStart = zip.readUInt32LE(eocd + 16)

  const entryNames: string[] = []
  const files = new Map<string, Buffer>()
  let offset = centralStart
  for (let i = 0; i < count; i++) {
    if (zip.readUInt32LE(offset) !== 0x02014b50) {
      throw new CliRuntimeError(`${JSON.stringify(path)} has a corrupt central directory`)
    }
    const nameLength = zip.readUInt16LE(offset + 28)
    const extraLength = zip.readUInt16LE(offset + 30)
    const commentLength = zip.readUInt16LE(offset + 32)
    const localOffset = zip.readUInt32LE(offset + 42)
    const name = zip.toString('utf8', offset + 46, offset + 46 + nameLength)
    // Read the entry bytes through its local header.
    const localNameLength = zip.readUInt16LE(localOffset + 26)
    const localExtraLength = zip.readUInt16LE(localOffset + 28)
    const size = zip.readUInt32LE(localOffset + 18)
    const method = zip.readUInt16LE(localOffset + 8)
    const dataStart = localOffset + 30 + localNameLength + localExtraLength
    if (method !== 0) {
      throw new CliRuntimeError(`entry ${JSON.stringify(name)} is compressed; only store packages are supported`)
    }
    entryNames.push(name)
    files.set(name, zip.subarray(dataStart, dataStart + size))
    offset += 46 + nameLength + extraLength + commentLength
  }

  const manifestRaw = files.get('plugin.json')
  if (manifestRaw === undefined) {
    throw new CliRuntimeError(`${JSON.stringify(path)} has no package-root plugin.json`)
  }
  const manifest = parseManifestObject(JSON.parse(manifestRaw.toString('utf8')))
  if (manifest === null) {
    throw new CliRuntimeError(`${JSON.stringify(path)} carries an invalid plugin.json manifest`)
  }
  // Every declared stdio entry file must be inside the container.
  for (const server of manifest.mcpServers ?? []) {
    if (server.transport === 'stdio' && server.command !== undefined && !files.has(server.command)) {
      throw new CliRuntimeError(`entry file ${JSON.stringify(server.command)} is missing from ${JSON.stringify(path)}`)
    }
  }
  return { manifest, entryNames, files }
}

/** Collects every file under `root` as store entries with `/`-separated names. */
export function entriesFrom(root: string): ZipEntry[] {
  const entries: ZipEntry[] = []
  const walk = (relative: string): void => {
    const full = join(root, relative)
    if (statSync(full).isFile()) {
      entries.push({ name: relative, data: readFileSync(full) })
      return
    }
    for (const name of readdirSync(full)) {
      walk(relative === '' ? name : `${relative}/${name}`)
    }
  }
  walk('')
  return entries
}

/**
 * Whether `path` is `ancestor` itself or lies below it.
 */
function isInside(ancestor: string, path: string): boolean {
  const root = resolve(ancestor)
  const target = resolve(path)
  return target === root || target.startsWith(root.endsWith(sep) ? root : `${root}${sep}`)
}

/**
 * Guards the artifact path before it is overwritten
 * (〔2026-12-13 补 · 代码审查〕): `--out` may name an `.ipk` file anywhere
 * (its own former output included), but never the build directory, an
 * existing directory, or an existing file inside the plugin that is not an
 * `.ipk` — a mistyped path must not clobber a source file.
 */
export function assertWritableArtifact(dir: string, dist: string, out: string): void {
  const problem = (why: string): CliUsageError =>
    new CliUsageError(`--out ${why} (got ${JSON.stringify(resolve(out))})`)
  if (isInside(dist, out)) throw problem('must not be inside the build directory <dir>/dist')
  let stat: Stats | undefined
  try {
    stat = statSync(out)
  } catch {
    stat = undefined
  }
  if (stat !== undefined && !stat.isFile()) throw problem('must name a file, not an existing directory')
  const artifact = resolve(out).toLowerCase().endsWith('.ipk')
  if (isInside(dir, out) && !artifact) throw problem('must not overwrite a file inside the plugin directory')
}

/** The `infinia package <dir> [--out <file>]` command. Returns the exit code. */
export async function runPackage(argv: readonly string[], io: CliIo): Promise<number> {
  const parsed = parseCommandArgs(argv, { out: { type: 'string' } }, 'package')
  const dir = parsed.positionals[0]
  if (dir === undefined || dir === '') {
    throw new CliUsageError('package takes exactly one <dir> directory argument')
  }
  if (parsed.positionals.length > 1) {
    throw new CliUsageError('too many positional arguments')
  }
  // R9: package runs the same build first (same dist), quietly.
  const dist = join(dir, 'dist')
  const built = buildNormalized(dir, dist, false, io)
  if (!built.validated) return 1
  const out =
    typeof parsed.values['out'] === 'string' ? parsed.values['out'] : join(dir, `${built.id}-${built.version}.ipk`)
  assertWritableArtifact(dir, dist, out)
  try {
    writeFileSync(out, createStoreZip(entriesFrom(dist)))
  } catch (error) {
    throw new CliRuntimeError(`packaging failed: ${error instanceof Error ? error.message : String(error)}`)
  }
  io.out(resolve(out))
  return 0
}
