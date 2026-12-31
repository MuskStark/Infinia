/**
 * ZIP central-directory reader for `.ipk` containers (specs/packages R1/R2).
 * Only the end record and the central directory are parsed — never any entry
 * content — so the size caps are decidable before a single entry is inflated.
 * ZIP64 markers are refused as `ARCHIVE`: the 20 MiB package cap keeps 32-bit
 * offsets sufficient. {@link captureInflater} and
 * {@link assertValidatedExtraction} bind every extraction to exactly this
 * directory — names and, since 〔2026-12-30 补 · 安全审查〕, the inflated byte
 * lengths and the inflater-reported entry metadata as well.
 */
import { PackageError } from './errors.js'

/** One file entry of the central directory; directory entries are skipped. */
export interface ZipDirectoryEntry {
  name: string
  method: number
  flags: number
  compressedSize: number
  /** Uncompressed size as recorded by the central directory. */
  size: number
  localOffset: number
  externalAttributes: number
}

const EOCD_SIGNATURE = 0x06054b50
const CENTRAL_SIGNATURE = 0x02014b50
/** Fixed end-record size; a comment can add up to 65535 bytes. */
const EOCD_FIXED = 22
const EOCD_WINDOW = 65557
const CENTRAL_FIXED = 46
/** The 16-bit ZIP64 marker in the end record's entry count. */
const ZIP64_COUNT = 0xffff
/** The 32-bit ZIP64 marker in the offset/size fields. */
const ZIP64_OFFSET = 0xffffffff
const UTF8 = new TextDecoder()

/**
 * What the inflater reports about one entry of its central directory — the
 * subset of fflate's `UnzipFileInfo` (R2, 〔2026-12-30 补 · 安全审查〕) that
 * this domain's own reader records as well. fflate exposes no local-header
 * offset, so the offset cannot be compared; these four fields plus the
 * inflated byte length are the strongest binding the two parsers share.
 */
export interface InflaterEntryInfo {
  name: string
  /** Compressed size as the inflater's central directory records it. */
  size: number
  /** Uncompressed size as the inflater's central directory records it. */
  originalSize: number
  /** Compression method as the inflater's central directory records it. */
  compression: number
  /** The external-attributes word (fflate's `UnzipFileInfo.attrs`). */
  attrs: number
}

/** The bound filter {@link captureInflater} hands to `unzipSync`. */
export interface BoundInflater {
  /** Every entry the inflater's central directory offered, by name. */
  readonly infos: Map<string, InflaterEntryInfo>
  /**
   * The filter for `unzipSync`. For a wanted name this directory also
   * validates, a mismatching report is refused in-flight — before fflate
   * allocates the claimed size or produces any byte of that entry.
   */
  filter(file: InflaterEntryInfo): boolean
}

/**
 * Builds an fflate filter that captures the inflater's view of every entry it
 * is offered (for {@link assertValidatedExtraction}) and refuses a wanted
 * entry whose reported fields disagree with the validated central directory
 * before that entry is inflated (R2, 〔2026-12-30 补 · 安全审查〕).
 */
export function captureInflater(
  validated: ReadonlyMap<string, ZipDirectoryEntry>,
  wanted: (name: string) => boolean,
): BoundInflater {
  const infos = new Map<string, InflaterEntryInfo>()
  return {
    infos,
    filter: (file) => {
      infos.set(file.name, file)
      const entry = validated.get(file.name)
      if (entry !== undefined && wanted(file.name)) {
        const diverges =
          file.originalSize !== entry.size ||
          file.size !== entry.compressedSize ||
          file.compression !== entry.method ||
          file.attrs !== entry.externalAttributes
        if (diverges) {
          throw archive(
            `the inflater's view of '${file.name}' diverges from the validated central directory: originalSize ${String(file.originalSize)}/${String(entry.size)}, compressed ${String(file.size)}/${String(entry.compressedSize)}, method ${String(file.compression)}/${String(entry.method)}, attributes ${String(file.attrs)}/${String(entry.externalAttributes)}`,
          )
        }
      }
      return wanted(file.name)
    },
  }
}

function archive(message: string): PackageError {
  return new PackageError('PACKAGE_INVALID', message, 'ARCHIVE')
}

/** Finds the end record, scanning backwards so a trailing comment validates. */
function endRecordOffset(view: DataView, byteLength: number): number {
  const lowest = Math.max(0, byteLength - EOCD_WINDOW)
  for (let pos = byteLength - EOCD_FIXED; pos >= lowest; pos -= 1) {
    if (view.getUint32(pos, true) !== EOCD_SIGNATURE) continue
    if (pos + EOCD_FIXED + view.getUint16(pos + 20, true) === byteLength) return pos
  }
  throw archive('no zip end-of-central-directory record')
}

/**
 * Reads the file entries of the ZIP central directory. Structural defects —
 * a missing end record, ZIP64 markers, a directory outside the bytes, or a
 * directory that disagrees with the end record — throw
 * `PACKAGE_INVALID`/`ARCHIVE`. Entry names ending in `/` are directory
 * entries: not counted and not returned — unless one declares content, which is refused.
 */
export function readZipDirectory(bytes: Uint8Array): ZipDirectoryEntry[] {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const end = endRecordOffset(view, bytes.byteLength)
  const count = view.getUint16(end + 10, true)
  const directorySize = view.getUint32(end + 12, true)
  const directoryOffset = view.getUint32(end + 16, true)
  if (count === ZIP64_COUNT || directoryOffset === ZIP64_OFFSET || directorySize === ZIP64_OFFSET) {
    throw archive('zip64 archives are not supported')
  }
  if (directoryOffset + directorySize > bytes.byteLength) {
    throw archive('central directory reaches past the end of the file')
  }
  const entries: ZipDirectoryEntry[] = []
  const directoryEnd = directoryOffset + directorySize
  let pos = directoryOffset
  while (pos < directoryEnd) {
    if (pos + CENTRAL_FIXED > directoryEnd || view.getUint32(pos, true) !== CENTRAL_SIGNATURE) {
      throw archive('central directory does not match the end record')
    }
    const nameLength = view.getUint16(pos + 28, true)
    const entryEnd = pos + CENTRAL_FIXED + nameLength + view.getUint16(pos + 30, true) + view.getUint16(pos + 32, true)
    if (entryEnd > directoryEnd) throw archive('central directory entry is truncated')
    const entry: ZipDirectoryEntry = {
      name: UTF8.decode(bytes.subarray(pos + CENTRAL_FIXED, pos + CENTRAL_FIXED + nameLength)),
      method: view.getUint16(pos + 10, true),
      flags: view.getUint16(pos + 8, true),
      compressedSize: view.getUint32(pos + 20, true),
      size: view.getUint32(pos + 24, true),
      localOffset: view.getUint32(pos + 42, true),
      externalAttributes: view.getUint32(pos + 38, true),
    }
    pos = entryEnd
    if (entry.name.endsWith('/')) {
      // A directory entry declares no uncompressed size. One that does would still be
      // handed to the inflater by name-based filters, which allocate that size
      // before inflating, past every cap in specs/packages R2 — so it is refused.
      if (entry.size > 0) {
        throw archive(`directory entry '${entry.name}' declares content`)
      }
      continue
    }
    entries.push(entry)
  }
  return entries
}

/**
 * Binds one inflation to the validated central directory (specs/packages R2,
 * 〔2026-12-29 补 · 安全审查〕). fflate's `unzipSync` accepts the first EOCD
 * signature found scanning backwards — no comment-length self-check — and
 * follows ZIP64 locators, so a crafted container can hand the validator the
 * real directory and the inflater a second, malicious one. Every extraction
 * in the package domain must prove that the names it inflated are exactly the
 * validated entries under the same filter; any divergence refuses as
 * `PACKAGE_INVALID`/`ARCHIVE` before a byte is used.
 */
export function assertValidatedExtraction(
  extracted: Readonly<Record<string, Uint8Array>>,
  validated: ReadonlyMap<string, ZipDirectoryEntry>,
  wanted: (name: string) => boolean,
  inflater?: ReadonlyMap<string, InflaterEntryInfo>,
): void {
  const expected = [...validated.keys()].filter(wanted).sort()
  const actual = Object.keys(extracted).sort()
  if (expected.length !== actual.length || !expected.every((name, index) => name === actual[index])) {
    const extra = actual.find((name) => !validated.has(name) || !wanted(name))
    const missing = expected.find((name) => !(name in extracted))
    const detail =
      extra !== undefined && missing !== undefined
        ? `unexpected entry '${extra}' and missing entry '${missing}'`
        : extra !== undefined
          ? `unexpected entry '${extra}'`
          : `missing entry '${missing ?? ''}'`
    throw archive(`inflation diverges from the validated central directory: ${detail}`)
  }
  // The names agree; now the bytes must too (R2, 〔2026-12-30 补 · 安全审查〕):
  // a second central directory can keep every name and still hand out other
  // bytes, so the inflated length and — where fflate reported them — the
  // inflater's per-entry fields must equal the validated entry.
  for (const [name, content] of Object.entries(extracted)) {
    const entry = validated.get(name)
    if (entry === undefined || content.byteLength !== entry.size) {
      throw archive(
        `inflated bytes of '${name}' diverge from the validated central directory: got ${String(content.byteLength)} bytes, the validated directory records ${String(entry?.size ?? -1)}`,
      )
    }
    const info = inflater?.get(name)
    if (info === undefined) continue
    const diverges =
      info.originalSize !== entry.size ||
      info.size !== entry.compressedSize ||
      info.compression !== entry.method ||
      info.attrs !== entry.externalAttributes
    if (diverges) {
      throw archive(
        `the inflater's view of '${name}' diverges from the validated central directory: originalSize ${String(info.originalSize)}/${String(entry.size)}, compressed ${String(info.size)}/${String(entry.compressedSize)}, method ${String(info.compression)}/${String(entry.method)}, attributes ${String(info.attrs)}/${String(entry.externalAttributes)}`,
      )
    }
  }
}
