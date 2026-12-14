/**
 * Zip reading for `.xlsx` packages (specs/excel/SPEC.md R26: fflate only,
 * no XML parser). The read side never writes a workbook (card R6.2a).
 */

import { strFromU8, Unzip, UnzipInflate } from 'fflate'

import { ExcelError } from './error.js'

/** An unzipped `.xlsx` package: part path → bytes. */
export type ZipParts = Record<string, Uint8Array>

/**
 * Unzip guard rails (R2〔2026-12-13 补 · 代码审查〕). The 200 MiB source cap
 * bounds the compressed bytes only: a zip bomb inflates far past it, so the
 * inflate itself is bounded — by the number of entries and by the ACTUAL
 * inflated byte count (never the archive's own size fields, which a forged
 * archive understates).
 */
export interface UnzipLimits {
  maxEntries: number
  maxTotalBytes: number
}

export const UNZIP_LIMITS: UnzipLimits = { maxEntries: 10_000, maxTotalBytes: 1024 * 1024 * 1024 }

function limitError(detail: string): ExcelError {
  return new ExcelError('NOT_A_WORKBOOK', `archive exceeds the unzip limits (${detail})`)
}

/**
 * Inflate every entry through the streaming decoder, counting the bytes as
 * they come out; the first chunk past a cap aborts the whole inflate (the
 * error propagates out of `push`, nothing further is decompressed).
 */
function inflateBounded(bytes: Uint8Array, limits: UnzipLimits): ZipParts {
  const parts: ZipParts = {}
  let entries = 0
  let total = 0
  const unzip = new Unzip((file) => {
    entries += 1
    if (entries > limits.maxEntries) throw limitError(`too many entries: more than ${String(limits.maxEntries)}`)
    const chunks: Uint8Array[] = []
    file.ondata = (failure, chunk, final) => {
      // flate reports a broken deflate stream as the error argument.
      if (failure !== null) throw failure
      if (chunk !== null) {
        total += chunk.length
        if (total > limits.maxTotalBytes) {
          throw limitError(`content expands beyond ${String(limits.maxTotalBytes)} bytes`)
        }
        chunks.push(chunk)
      }
      if (final) parts[file.name] = concat(chunks)
    }
    file.start()
  })
  unzip.register(UnzipInflate)
  unzip.push(bytes, true)
  return parts
}

function concat(chunks: readonly Uint8Array[]): Uint8Array {
  if (chunks.length === 1) return chunks[0] as Uint8Array
  const out = new Uint8Array(chunks.reduce((sum, chunk) => sum + chunk.length, 0))
  let offset = 0
  for (const chunk of chunks) {
    out.set(chunk, offset)
    offset += chunk.length
  }
  return out
}

/**
 * Inflate an `.xlsx` package (R2): a file that is not a zip, a zip without
 * `xl/workbook.xml`, or one that outruns the unzip limits is
 * `NOT_A_WORKBOOK`. A zip that instead carries an `EncryptionInfo` stream is
 * an encrypted package — the same code with a more specific message (needs a
 * decryption password).
 */
export function unzipWorkbook(bytes: Uint8Array, limits: UnzipLimits = UNZIP_LIMITS): ZipParts {
  let parts: ZipParts
  try {
    parts = inflateBounded(bytes, limits)
  } catch (error) {
    if (error instanceof ExcelError) throw error
    const message = error instanceof Error ? error.message : String(error)
    throw new ExcelError('NOT_A_WORKBOOK', `file is not a zip archive (${message})`)
  }
  if (parts['xl/workbook.xml'] === undefined) {
    if (parts['EncryptionInfo'] !== undefined) {
      throw new ExcelError('NOT_A_WORKBOOK', 'encrypted workbooks are not supported')
    }
    throw new ExcelError('NOT_A_WORKBOOK', 'file has no xl/workbook.xml part')
  }
  return parts
}

/** UTF-8 text of a zip part; undefined when the part is missing. */
export function partText(parts: ZipParts, path: string): string | undefined {
  const bytes = parts[path]
  return bytes === undefined ? undefined : strFromU8(bytes)
}
