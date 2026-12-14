/**
 * Excel engine (specs/excel/SPEC.md, cards R6.2a/R6.2b): pure computation
 * over bytes supplied through the injected `FsPort` — open the package, walk
 * sheets and cells, resolve columns, build the split plan, estimate its size,
 * list workspace workbooks, and (R6.2b) write the split out as `.xlsx`
 * packages with undo-on-failure. Paths are project-relative or absolute
 * (R1 修订, card R9.9): `paths.ts` spells both forms and names the per-call
 * rule that tells whether a call reaches outside the workspace.
 */

export { ExcelError } from './error.js'
export type { ExcelErrorCode } from './error.js'

export { analyzeWorkbook } from './analyze.js'
export type { AnalyzeResult } from './analyze.js'

export { browseWorkspace } from './browse.js'
export type { BrowseResult, BrowseOptions } from './browse.js'

export { estimateFromPlan, planSplit } from './split.js'
export type { EstimateResult, OutputFile, OutputSheet, SheetInfo, SplitPlan } from './split.js'

export { validatePlan } from './validate.js'
export type { SplitBy, ValidatedPlan } from './validate.js'

export { defaultOutputDir } from './names.js'

export { runSplit } from './write.js'
export type { SplitOptions, SplitResult } from './write.js'

export { absoluteRoot, addressPath, callReachesOutside, displayPath, isAbsolutePath, lexicalPath, pathArgumentsOf } from './paths.js'
export type { AddressedPath } from './paths.js'
