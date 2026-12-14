import type { ArchiveCodec, ArchiveEntry } from '@infinia/v2-agent'

/**
 * Store-method ZIP codec (specs/settings R41 archive format): a minimal,
 * dependency-free writer/reader for uncompressed (`method 0`) ZIP archives
 * with UTF-8 entry names — the data-directory backup format of the data
 * settings card. Pure computation over `Uint8Array`; no I/O. The reader
 * accepts only stored entries and rejects everything else (compressed or
 * multi-disk archives refuse to unpack rather than mis-read).
 */

// --- CRC-32 (IEEE 0xEDB88320, the ZIP polynomial) -----------------------------

const CRC_TABLE = (() => {
  const table = new Uint32Array(256)
  for (let n = 0; n < 256; n += 1) {
    let c = n
    for (let k = 0; k < 8; k += 1) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    }
    table[n] = c >>> 0
  }
  return table
})()

/** CRC-32 of the bytes, as an unsigned 32-bit number. */
export function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff
  for (let index = 0; index < bytes.byteLength; index += 1) {
    crc = CRC_TABLE[(crc ^ bytes[index]!) & 0xff]! ^ (crc >>> 8)
  }
  return (crc ^ 0xffffffff) >>> 0
}

// --- fixed-layout binary helpers ----------------------------------------------

const LITTLE = true

function u16(view: DataView, offset: number, value: number): void {
  view.setUint16(offset, value, LITTLE)
}
function u32(view: DataView, offset: number, value: number): void {
  view.setUint32(offset, value >>> 0, LITTLE)
}

const LOCAL_SIG = 0x04034b50
const CENTRAL_SIG = 0x02014b50
const EOCD_SIG = 0x06054b50
/** Version needed to extract stored entries. */
const VERSION_NEEDED = 20
/** General-purpose bit 11: the entry name is UTF-8. */
const UTF8_FLAG = 0x0800
/** Fixed 1980-01-01 00:00 DOS timestamp — archives stay byte-deterministic. */
const DOS_TIME = 0
const DOS_DATE = 0x0021

const LOCAL_HEADER_BYTES = 30
const CENTRAL_HEADER_BYTES = 46
const EOCD_BYTES = 22

/** The archive format marker every produced file starts with. */
export const ZIP_MAGIC = 'PK'

/**
 * Packs the entries into a store-method ZIP: one local header + data per
 * entry, the central directory, and the end-of-central-directory record.
 * Entry paths must be unique and free of backslashes (the caller's walk
 * produces `/`-separated relative paths).
 */
export function packZip(entries: readonly ArchiveEntry[]): Uint8Array {
  const encoder = new TextEncoder()
  const locals: Uint8Array[] = []
  const central: Uint8Array[] = []
  let offset = 0
  for (const entry of entries) {
    const name = encoder.encode(entry.path)
    const crc = crc32(entry.bytes)
    const size = entry.bytes.byteLength
    const local = new Uint8Array(LOCAL_HEADER_BYTES + name.byteLength + size)
    const localView = new DataView(local.buffer)
    u32(localView, 0, LOCAL_SIG)
    u16(localView, 4, VERSION_NEEDED)
    u16(localView, 6, UTF8_FLAG)
    u16(localView, 8, 0) // method: stored
    u16(localView, 10, DOS_TIME)
    u16(localView, 12, DOS_DATE)
    u32(localView, 14, crc)
    u32(localView, 18, size) // compressed
    u32(localView, 22, size) // uncompressed
    u16(localView, 26, name.byteLength)
    u16(localView, 28, 0) // extra
    local.set(name, LOCAL_HEADER_BYTES)
    local.set(entry.bytes, LOCAL_HEADER_BYTES + name.byteLength)
    locals.push(local)

    const centralEntry = new Uint8Array(CENTRAL_HEADER_BYTES + name.byteLength)
    const centralView = new DataView(centralEntry.buffer)
    u32(centralView, 0, CENTRAL_SIG)
    u16(centralView, 4, VERSION_NEEDED) // made by
    u16(centralView, 6, VERSION_NEEDED) // needed
    u16(centralView, 8, UTF8_FLAG)
    u16(centralView, 10, 0) // method
    u16(centralView, 12, DOS_TIME)
    u16(centralView, 14, DOS_DATE)
    u32(centralView, 16, crc)
    u32(centralView, 20, size)
    u32(centralView, 24, size)
    u16(centralView, 28, name.byteLength)
    u16(centralView, 30, 0) // extra
    u16(centralView, 32, 0) // comment
    u16(centralView, 34, 0) // disk start
    u16(centralView, 36, 0) // internal attrs
    u32(centralView, 38, 0) // external attrs
    u32(centralView, 42, offset)
    centralEntry.set(name, CENTRAL_HEADER_BYTES)
    central.push(centralEntry)

    offset += local.byteLength
  }
  const centralSize = central.reduce((sum, part) => sum + part.byteLength, 0)
  const eocd = new Uint8Array(EOCD_BYTES)
  const eocdView = new DataView(eocd.buffer)
  u32(eocdView, 0, EOCD_SIG)
  u16(eocdView, 4, 0) // this disk
  u16(eocdView, 6, 0) // cd disk
  u16(eocdView, 8, entries.length)
  u16(eocdView, 10, entries.length)
  u32(eocdView, 12, centralSize)
  u32(eocdView, 16, offset) // cd offset
  u16(eocdView, 20, 0) // comment
  const parts = [...locals, ...central, eocd]
  const archive = new Uint8Array(parts.reduce((sum, part) => sum + part.byteLength, 0))
  let cursor = 0
  for (const part of parts) {
    archive.set(part, cursor)
    cursor += part.byteLength
  }
  return archive
}

interface CentralRecord {
  name: string
  size: number
  localOffset: number
}

/** Parses the central directory; anything but stored single-disk entries rejects. */
function readCentralDirectory(archive: Uint8Array): CentralRecord[] {
  const view = new DataView(archive.buffer, archive.byteOffset, archive.byteLength)
  // Locate the EOCD by scanning the tail (the comment, which we never write,
  // may still exist when another producer's archive is restored).
  let eocd = -1
  const scanStart = Math.max(0, archive.byteLength - 0xffff - EOCD_BYTES)
  for (let i = archive.byteLength - EOCD_BYTES; i >= scanStart; i -= 1) {
    if (view.getUint32(i, LITTLE) === EOCD_SIG) {
      eocd = i
      break
    }
  }
  if (eocd === -1) throw new Error('not a ZIP archive (no end-of-central-directory record)')
  const disk = view.getUint16(eocd + 4, LITTLE)
  const total = view.getUint16(eocd + 10, LITTLE)
  const cdSize = view.getUint32(eocd + 12, LITTLE)
  const cdOffset = view.getUint32(eocd + 16, LITTLE)
  if (disk !== 0 || view.getUint16(eocd + 6, LITTLE) !== 0) {
    throw new Error('multi-disk ZIP archives are not supported')
  }
  const records: CentralRecord[] = []
  const decoder = new TextDecoder()
  let cursor = cdOffset
  const cdEnd = cdOffset + cdSize
  while (cursor < cdEnd) {
    if (view.getUint32(cursor, LITTLE) !== CENTRAL_SIG) throw new Error('corrupt central directory')
    const flags = view.getUint16(cursor + 8, LITTLE)
    const method = view.getUint16(cursor + 10, LITTLE)
    const size = view.getUint32(cursor + 24, LITTLE)
    const nameLength = view.getUint16(cursor + 28, LITTLE)
    const extraLength = view.getUint16(cursor + 30, LITTLE)
    const commentLength = view.getUint16(cursor + 32, LITTLE)
    const localOffset = view.getUint32(cursor + 42, LITTLE)
    if (method !== 0) throw new Error(`compressed entries (method ${method}) are not supported`)
    if ((flags & 0x0001) !== 0) throw new Error('encrypted entries are not supported')
    const name = decoder.decode(archive.subarray(cursor + CENTRAL_HEADER_BYTES, cursor + CENTRAL_HEADER_BYTES + nameLength))
    records.push({ name, size, localOffset })
    cursor += CENTRAL_HEADER_BYTES + nameLength + extraLength + commentLength
  }
  if (records.length !== total) throw new Error('central directory entry count mismatch')
  return records
}

/** Extracts the stored entries; the local headers are re-validated on read. */
export function unpackZip(archive: Uint8Array): ArchiveEntry[] {
  const view = new DataView(archive.buffer, archive.byteOffset, archive.byteLength)
  const decoder = new TextDecoder()
  const entries: ArchiveEntry[] = []
  for (const record of readCentralDirectory(archive)) {
    const at = record.localOffset
    if (view.getUint32(at, LITTLE) !== LOCAL_SIG) throw new Error(`corrupt local header for '${record.name}'`)
    const method = view.getUint16(at + 8, LITTLE)
    const crcStored = view.getUint32(at + 14, LITTLE)
    const sizeLocal = view.getUint32(at + 22, LITTLE)
    const nameLength = view.getUint16(at + 26, LITTLE)
    const extraLength = view.getUint16(at + 28, LITTLE)
    if (method !== 0) throw new Error(`compressed entries (method ${method}) are not supported`)
    const dataStart = at + LOCAL_HEADER_BYTES + nameLength + extraLength
    const bytes = archive.slice(dataStart, dataStart + record.size)
    if (bytes.byteLength !== record.size || sizeLocal !== record.size) {
      throw new Error(`size mismatch for '${record.name}'`)
    }
    if (crc32(bytes) !== crcStored) throw new Error(`crc mismatch for '${record.name}'`)
    entries.push({ path: record.name, bytes })
  }
  return entries
}

/** The adapter's {@link ArchiveCodec} over the pure pack/unpack pair. */
export function createZipCodec(): ArchiveCodec {
  return {
    pack: (entries) => packZip(entries),
    unpack: (archive) => unpackZip(archive),
  }
}
