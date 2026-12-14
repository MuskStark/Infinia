/**
 * Test-only helper for the write side (card R6.2b): run a successful
 * `runSplit` against the bytes-backed fake port and unzip every produced
 * file, so output-package tests can assert on part bytes and text.
 */

import { strFromU8, unzipSync } from 'fflate'

import { runSplit } from '../index.js'
import type { SplitOptions, SplitResult } from '../index.js'

import { FakeBytesFs } from './fake-fs.js'

export const ROOT = '/tmp/excel'

/** Everything one successful split produced, outputs unzipped. */
export interface SplitRun {
  fs: FakeBytesFs
  result: SplitResult
  /** Unzipped output package keyed by output file name. */
  zips: Map<string, Record<string, Uint8Array>>
}

/** The plan shape the write-side tests build (source plus mode). */
export interface SplitPlanInput {
  filePrefix?: string
  by: unknown
}

/** Seed `source` with `bytes`, run the plan, and unzip the outputs. */
export async function runSplitOutputs(
  source: string,
  bytes: Uint8Array,
  plan: SplitPlanInput,
  options?: SplitOptions,
): Promise<SplitRun> {
  const fs = new FakeBytesFs()
  fs.seedBytes(ROOT, source, bytes)
  const result = await runSplit(fs, ROOT, { source, filePrefix: plan.filePrefix, by: plan.by }, options)
  const zips = new Map<string, Record<string, Uint8Array>>()
  for (const name of result.files) {
    const read = await fs.readBytes(ROOT, `${result.outputDir}/${name}`)
    zips.set(name, unzipSync(read.bytes))
  }
  return { fs, result, zips }
}

/** UTF-8 text of one zip part; throws when the part is missing. */
export function partText(zip: Record<string, Uint8Array>, path: string): string {
  const bytes = zip[path]
  if (bytes === undefined) throw new Error(`missing zip part: ${path}`)
  return strFromU8(bytes)
}

/** The `r` numbers of every `<row>` element in a sheet XML, in order. */
export function rowNumbers(sheetXml: string): number[] {
  return [...sheetXml.matchAll(/<row r="(\d+)"/g)].map((match) => Number(match[1]))
}
