/**
 * Split execution (specs/excel/SPEC.md R3/R18, examples E11/E12, card
 * R6.2b): plan the split, build every output package completely in memory,
 * then write the files — pre-existing paths remembered, any failure or
 * cancellation undone (replaced files restored, new files removed, new
 * directories pruned when empty) before `SPLIT_FAILED`/`SPLIT_CANCELLED`.
 */

import type { FileStat, FsPort } from '@infinia/v2-protocol'

import { ExcelError, mapPortError } from './error.js'
import { defaultOutputDir } from './names.js'
import { buildOutputZip } from './package.js'
import { planSplit } from './split.js'
import { openWorkbook } from './workbook.js'

/** Output files one split writes at most; every one of them is built in memory. */
const MAX_OUTPUT_FILES = 5000
/** Total bytes of those files at most, before the first one is written. */
const MAX_OUTPUT_BYTES = 512 * 1024 * 1024

/** Options of `runSplit` (card R6.2b). */
export interface SplitOptions {
  /**
   * Output directory relative to `root` — or to `outputRoot` when that is
   * given; defaults to R3's `split/<base>/`.
   */
  outputDir?: string
  /**
   * Card R9.9 (specs/excel R1 修订): the root an EXPLICIT `outputDir` is
   * relative to when it does not live under `root` — an absolute output
   * directory on another filesystem root. Absent → `root`. It plays no part
   * for the default directory of R3, which always sits beside the source
   * under `root`.
   */
  outputRoot?: string
  /** Cancels the write phase; everything already written is undone. */
  signal?: AbortSignal
}

/** Success result: the output directory relative to `outputRoot` (default `root`), plus sorted base names (R18). */
export interface SplitResult {
  outputDir: string
  fileCount: number
  files: string[]
}

/** One planned output write with the bytes the path carried beforehand. */
interface PlannedWrite {
  path: string
  bytes: Uint8Array
  original: Uint8Array | null
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/** SPLIT_FAILED / SPLIT_CANCELLED with `cause` and swallowed undo errors. */
function splitError(
  code: 'SPLIT_FAILED' | 'SPLIT_CANCELLED',
  message: string,
  cause: string | null,
  undo: string[],
): ExcelError {
  const details: Record<string, unknown> = {}
  if (cause !== null) details.cause = cause
  if (undo.length > 0) details.undo = undo
  return Object.keys(details).length === 0
    ? new ExcelError(code, message)
    : new ExcelError(code, message, details)
}

async function statOrNull(fs: FsPort, root: string, path: string): Promise<FileStat | null> {
  try {
    return await fs.stat(root, path)
  } catch (error) {
    mapPortError(error)
  }
}

async function normaliseOutputDir(fs: FsPort, root: string, source: string): Promise<string> {
  try {
    return await fs.normalize(root, defaultOutputDir(source))
  } catch (error) {
    mapPortError(error)
  }
}

/**
 * Run a split to disk (R3/R18): all analysis errors surface before anything
 * is written; every output package is built in memory first; a write-phase
 * failure or cancellation is undone (best effort) before the error surfaces.
 */
export async function runSplit(
  fs: FsPort,
  root: string,
  plan: unknown,
  options?: SplitOptions,
): Promise<SplitResult> {
  if (root === '') {
    throw new ExcelError('WORKSPACE_UNAVAILABLE', 'the session has no workspace to split in')
  }
  // Card R9.9: the source lives under `root`; an explicit `outputDir` under
  // `outputRoot` (another filesystem root), the R3 default beside the source.
  let outputRoot = root
  let outputDir: string | undefined
  if (options?.outputDir !== undefined) {
    outputRoot = options.outputRoot ?? root
    try {
      outputDir = await fs.normalize(outputRoot, options.outputDir)
    } catch (error) {
      mapPortError(error)
    }
    if (outputDir === '' || outputDir === '.') {
      throw new ExcelError('INVALID_PLAN', 'outputDir must name a directory, not a workspace or filesystem root', {
        path: 'outputDir',
      })
    }
  }
  const planned = await planSplit(fs, root, plan)
  if (outputDir === undefined) outputDir = await normaliseOutputDir(fs, root, planned.source)
  const dir = outputDir

  // Snapshot phase (R18): remember missing directories and pre-existing bytes.
  const newDirs: string[] = []
  const segments = dir.split('/')
  for (let depth = 1; depth <= segments.length; depth += 1) {
    const ancestor = segments.slice(0, depth).join('/')
    if ((await statOrNull(fs, outputRoot, ancestor)) === null) newDirs.push(ancestor)
  }
  const originals = new Map<string, Uint8Array>()
  for (const file of planned.files) {
    const path = `${dir}/${file.name}`
    if ((await statOrNull(fs, outputRoot, path)) !== null) {
      try {
        originals.set(path, (await fs.readBytes(outputRoot, path)).bytes)
      } catch (error) {
        mapPortError(error)
      }
    }
  }

  // Build phase: every zip exists in memory before the first byte is written.
  let built: PlannedWrite[]
  try {
    const workbook = await openWorkbook(fs, root, planned.source)
    if (planned.files.length > MAX_OUTPUT_FILES) {
      throw new ExcelError('SPLIT_FAILED', `the split would write ${String(planned.files.length)} files; at most ${String(MAX_OUTPUT_FILES)} are written in one run`)
    }
    let totalBytes = 0
    built = planned.files.map((file) => {
      const path = `${dir}/${file.name}`
      const bytes = buildOutputZip(workbook, file)
      totalBytes += bytes.byteLength
      if (totalBytes > MAX_OUTPUT_BYTES) {
        throw new ExcelError('SPLIT_FAILED', 'the split would produce more than 512 MiB of output files; use fewer or larger groups')
      }
      return {
        path,
        bytes,
        original: originals.get(path) ?? null,
      }
    })
  } catch (error) {
    throw new ExcelError('SPLIT_FAILED', `building the output files failed: ${messageOf(error)}`, {
      cause: messageOf(error),
    })
  }

  // Write phase (R18): check the signal before and after every write.
  const signal = options?.signal
  if (signal?.aborted) {
    throw splitError('SPLIT_CANCELLED', 'the split was cancelled before any write', null, [])
  }
  const written: string[] = []
  try {
    for (const output of built) {
      if (signal?.aborted) break
      await fs.writeBytes(outputRoot, output.path, output.bytes)
      written.push(output.path)
      if (signal?.aborted) break
    }
  } catch (error) {
    const undo = await undoWrites(fs, outputRoot, built, written, newDirs)
    throw splitError('SPLIT_FAILED', `writing the output files failed: ${messageOf(error)}`, messageOf(error), undo)
  }
  if (signal?.aborted) {
    const undo = await undoWrites(fs, outputRoot, built, written, newDirs)
    throw splitError(
      'SPLIT_CANCELLED',
      'the split was cancelled mid-write; written files were undone',
      null,
      undo,
    )
  }
  return {
    outputDir: dir,
    fileCount: built.length,
    files: built.map((output) => output.path.slice(output.path.lastIndexOf('/') + 1)),
  }
}

/**
 * Undo a failed write phase (R18): pre-existing files get their old bytes
 * back, new files that reached the disk are removed, and remembered new
 * directories are pruned deepest-first when `listDir` comes back empty. All
 * errors are swallowed and reported.
 */
async function undoWrites(
  fs: FsPort,
  root: string,
  built: PlannedWrite[],
  written: string[],
  newDirs: string[],
): Promise<string[]> {
  const errors: string[] = []
  for (const output of built) {
    if (output.original === null) continue
    try {
      await fs.writeBytes(root, output.path, output.original)
    } catch (error) {
      errors.push(messageOf(error))
    }
  }
  const created = new Set(written)
  for (const output of built) {
    if (!created.has(output.path) || output.original !== null) continue
    try {
      await fs.remove(root, output.path)
    } catch (error) {
      errors.push(messageOf(error))
    }
  }
  for (let index = newDirs.length - 1; index >= 0; index -= 1) {
    const dir = newDirs[index] ?? ''
    try {
      if ((await fs.stat(root, dir)) === null) continue
      if ((await fs.listDir(root, dir)).length === 0) await fs.remove(root, dir)
    } catch (error) {
      errors.push(messageOf(error))
    }
  }
  return errors
}
