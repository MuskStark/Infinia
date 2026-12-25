/**
 * ZIP central-directory reader for `.ipk` containers (specs/packages R1/R2).
 * Only the end record and the central directory are parsed — never any entry
 * content — so the size caps are decidable before a single entry is inflated.
 * ZIP64 markers are refused as `ARCHIVE`: the 20 MiB package cap keeps 32-bit
 * offsets sufficient.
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
