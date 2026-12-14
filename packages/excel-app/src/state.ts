import type { EstimateInfo, SheetInfo, SplitOutcome } from './types.js'

/** Wizard steps (specs/excel 状态机「向导步骤」, R28–R35). */
export type WizardStep = 'source' | 'reading' | 'split' | 'preview' | 'running' | 'done'

/** What a checked sheet does (spec R31). */
export type SplitKind = 'whole' | 'column' | 'copyAll'

export interface SheetChoice {
  checked: boolean
  /** Kept while the sheet is unchecked, so re-checking restores it. */
  kind: SplitKind
  /** 0-based column index while `kind` is 'column', else null. */
  column: number | null
  /** Text of the 表头行 input: '1' by default; may be empty or invalid while the user types. */
  headerRow: string
}

export interface WizardState {
  step: WizardStep
  /** What the source field shows / what is being read. */
  sourcePath: string
  /** Bytes, from the picker entry; null when unknown. */
  sourceSize: number | null
  /** The path `sheets` describe; null before the first successful analyse. */
  analyzedSource: string | null
  sheets: SheetInfo[]
  /** Keyed by sheet name; every sheet of `sheets` has one. */
  choices: Record<string, SheetChoice>
  filePrefix: string
  outputDir: string
  estimate: EstimateInfo | null
  split: SplitOutcome | null
  /** Error code of the current step's alert. */
  error: string | null
}

export const initialWizardState: WizardState = {
  step: 'source',
  sourcePath: '',
  sourceSize: null,
  analyzedSource: null,
  sheets: [],
  choices: {},
  filePrefix: '',
  outputDir: '',
  estimate: null,
  split: null,
  error: null,
}

export type WizardAction =
  | { type: 'pick_source'; path: string; size: number | null }
  | { type: 'set_source_text'; path: string }
  | { type: 'analyze_ok'; path: string; sheets: SheetInfo[] }
  | { type: 'analyze_fail'; code: string }
  | { type: 'initial_analyze'; path: string; sheets: SheetInfo[] }
  | { type: 'initial_analyze_fail'; path: string; code: string }
  | { type: 'set_checked'; sheet: string; checked: boolean }
  | { type: 'check_all'; checked: boolean }
  | { type: 'set_kind'; sheet: string; kind: SplitKind; column?: number }
  | { type: 'set_header_row'; sheet: string; value: string }
  | { type: 'set_file_prefix'; value: string }
  | { type: 'split_invalid'; code: string }
  | { type: 'estimate_ok'; estimate: EstimateInfo }
  | { type: 'estimate_fail'; code: string }
  | { type: 'set_output_dir'; value: string }
  | { type: 'output_invalid'; code: string }
  | { type: 'split_start'; outputDir: string }
  | { type: 'split_ok'; split: SplitOutcome }
  | { type: 'split_fail'; code: string }
  | { type: 'go_to'; step: 'source' | 'split' }
  | { type: 'again' }
  | { type: 'clear_error' }

export function defaultChoice(): SheetChoice {
  return { checked: true, kind: 'whole', column: null, headerRow: '1' }
}

/**
 * Sheet names are attacker-adjacent keys (a workbook may name a sheet
 * `__proto__`); every choices record is therefore a null-prototype object,
 * so `choices['__proto__'] = …` writes a plain own property instead of
 * mutating Object.prototype 〔specs/excel R-fixes 2026-12-13 · 代码审查〕.
 */
export function makeChoices(): Record<string, SheetChoice> {
  return Object.create(null) as Record<string, SheetChoice>
}

export function defaultChoices(sheets: SheetInfo[]): Record<string, SheetChoice> {
  const choices = makeChoices()
  for (const sheet of sheets) choices[sheet.name] = defaultChoice()
  return choices
}

/** Default is <dir of source>/split/<source without extension>/; top level → split/<base>/.
 * The last separator may be `/` or `\\` so absolute paths keep their own kind (card R9.9). */
export function defaultOutputDir(source: string): string {
  const stem = source.replace(/\.xlsx$/i, '')
  const cut = Math.max(stem.lastIndexOf('/'), stem.lastIndexOf('\\'))
  if (cut === -1) return `split/${stem}/`
  const sep = stem[cut] === '\\' ? '\\' : '/'
  return `${stem.slice(0, cut + 1)}split${sep}${stem.slice(cut + 1)}${sep}`
}

/** Same source analysed again: keep the choices, add a default one for sheets without any. */
function ensureChoices(choices: Record<string, SheetChoice>, sheets: SheetInfo[]): Record<string, SheetChoice> {
  // Rebuild on a null prototype: a spread would produce a plain object whose
  // `__proto__` assignment is the prototype setter, not a key write.
  const next = makeChoices()
  for (const [name, choice] of Object.entries(choices)) next[name] = choice
  for (const sheet of sheets) {
    if (next[sheet.name] === undefined) next[sheet.name] = defaultChoice()
  }
  return next
}

export function reducer(state: WizardState, action: WizardAction): WizardState {
  switch (action.type) {
    case 'pick_source':
      return { ...state, step: 'reading', sourcePath: action.path, sourceSize: action.size, error: null }
    case 'set_source_text':
      return {
        ...state,
        sourcePath: action.path,
        sourceSize: action.path === state.sourcePath ? state.sourceSize : null,
        error: null,
      }
    case 'analyze_ok': {
      const sameSource = action.path === state.analyzedSource
      return {
        ...state,
        step: 'split',
        sourcePath: action.path,
        analyzedSource: action.path,
        sheets: action.sheets,
        choices: sameSource ? ensureChoices(state.choices, action.sheets) : defaultChoices(action.sheets),
        filePrefix: sameSource ? state.filePrefix : '',
        outputDir: sameSource ? state.outputDir : '',
        estimate: sameSource ? state.estimate : null,
        split: sameSource ? state.split : null,
        error: null,
      }
    }
    case 'analyze_fail':
      return { ...state, step: 'source', error: action.code }
    case 'initial_analyze':
      return {
        ...initialWizardState,
        step: 'split',
        sourcePath: action.path,
        analyzedSource: action.path,
        sheets: action.sheets,
        choices: defaultChoices(action.sheets),
      }
    case 'initial_analyze_fail':
      return { ...initialWizardState, step: 'source', sourcePath: action.path, error: action.code }
    case 'set_checked': {
      const choice = state.choices[action.sheet]
      if (choice === undefined) return state
      return {
        ...state,
        choices: { ...state.choices, [action.sheet]: { ...choice, checked: action.checked } },
        error: null,
      }
    }
    case 'check_all': {
      // Null prototype: the `name` assignment must stay a key write even for
      // a sheet named `__proto__` (see makeChoices).
      const choices = makeChoices()
      for (const [name, choice] of Object.entries(state.choices)) {
        choices[name] = { ...choice, checked: action.checked }
      }
      return { ...state, choices, error: null }
    }
    case 'set_kind': {
      const choice = state.choices[action.sheet]
      if (choice === undefined) return state
      const column = action.kind === 'column' ? action.column ?? choice.column ?? 0 : null
      return {
        ...state,
        choices: { ...state.choices, [action.sheet]: { ...choice, kind: action.kind, column } },
        error: null,
      }
    }
    case 'set_header_row': {
      const choice = state.choices[action.sheet]
      if (choice === undefined) return state
      return {
        ...state,
        choices: { ...state.choices, [action.sheet]: { ...choice, headerRow: action.value } },
        error: null,
      }
    }
    case 'set_file_prefix':
      return { ...state, filePrefix: action.value, error: null }
    case 'split_invalid':
      return { ...state, error: action.code }
    case 'estimate_ok':
      return {
        ...state,
        step: 'preview',
        estimate: action.estimate,
        outputDir: state.outputDir === '' ? defaultOutputDir(state.sourcePath) : state.outputDir,
        error: null,
      }
    case 'estimate_fail':
      return { ...state, error: action.code }
    case 'set_output_dir':
      return { ...state, outputDir: action.value, error: null }
    case 'output_invalid':
      return { ...state, error: action.code }
    case 'split_start':
      return { ...state, step: 'running', outputDir: action.outputDir, split: null, error: null }
    case 'split_ok':
      return { ...state, step: 'done', split: action.split, error: null }
    case 'split_fail':
      return { ...state, step: 'preview', error: action.code }
    case 'go_to': {
      const allowed =
        (action.step === 'source' && (state.step === 'split' || state.step === 'preview')) ||
        (action.step === 'split' &&
          (state.step === 'preview' ||
            (state.step === 'source' && state.analyzedSource !== null && state.analyzedSource === state.sourcePath)))
      if (!allowed) return state
      return { ...state, step: action.step, error: null }
    }
    case 'again':
      if (state.step !== 'done') return state
      return { ...state, step: 'split', estimate: null, split: null, error: null }
    case 'clear_error':
      return { ...state, error: null }
  }
}
