/*
 * Pure projections over ledger rows (card F2.6): the seven-state display
 * status, the row verb, the monospace target and the +/- line counts. No
 * React, no I/O — everything derives from an `ActivityCall` so tests can call
 * them directly and the card stays a thin renderer.
 *
 * Display states: the view model's `ActivityStep.status` is the base union
 * ('created' | 'running' | 'completed' | 'failed'); the approval record a
 * row may carry refines it into the seven card states the plan names —
 * awaiting-approval, running, succeeded, failed, denied, cancelled, timeout.
 */
import type { ActivityStep, Effect } from '@infinia/v2-client'

import type { ActivityCall } from './types.js'

/** The seven F2.6 display states of a ledger row. */
export type StepState =
  | 'awaiting-approval'
  | 'running'
  | 'succeeded'
  | 'failed'
  | 'denied'
  | 'cancelled'
  | 'timeout'

/** Maps the raw step status onto its display state. */
function fromStatus(status: ActivityStep['status']): StepState {
  switch (status) {
    case 'completed':
      return 'succeeded'
    case 'failed':
      return 'failed'
    case 'created':
    case 'running':
      return 'running'
  }
}

/**
 * Display state of a row. An unresolved approval wins (the call is parked).
 * A resolved approval explains the terminal outcome: fail-closed resolution
 * by timeout or turn cancel shows as such (the decision field is then the
 * automatic deny), and only an explicit user deny shows as `denied`. When
 * the approval allowed the call — or there never was one — the raw step
 * status decides.
 */
export function stepState(call: ActivityCall): StepState {
  const { approval, step } = call
  if (approval !== undefined) {
    const { resolution } = approval
    if (resolution === undefined) return 'awaiting-approval'
    if (resolution.by === 'timeout') return 'timeout'
    if (resolution.by === 'cancel') return 'cancelled'
    if (resolution.decision === 'deny') return 'denied'
  }
  return fromStatus(step.status)
}

/** i18n keys the row verb resolves to; the card translates them. */
export type VerbKey =
  | 'app.chat.activity.verb.read'
  | 'app.chat.activity.verb.write'
  | 'app.chat.activity.verb.edit'
  | 'app.chat.activity.verb.search'
  | 'app.chat.activity.verb.run'
  | 'app.chat.activity.verb.web'
  | 'app.chat.activity.verb.execute'
  | 'app.chat.activity.verb.network'
  | 'app.chat.activity.verb.plan'
  | 'app.chat.activity.verb.askUser'

/**
 * Exact verb per built-in tool name (§9.4 walkthrough fix 5), checked before
 * the pattern heuristics so a name like `ask-user` never falls through to the
 * effect verb (it used to read as 读取 user). Keyed by lowercase tool name.
 */
const EXACT_TOOL_VERBS: Readonly<Record<string, VerbKey>> = {
  'read-file': 'app.chat.activity.verb.read',
  'write-file': 'app.chat.activity.verb.write',
  'edit-file': 'app.chat.activity.verb.edit',
  'list-dir': 'app.chat.activity.verb.read',
  search: 'app.chat.activity.verb.search',
  'run-command': 'app.chat.activity.verb.run',
  todo: 'app.chat.activity.verb.plan',
  fetch: 'app.chat.activity.verb.web',
  'search-web': 'app.chat.activity.verb.web',
  'ask-user': 'app.chat.activity.verb.askUser',
}

/**
 * Tool-name patterns mapped to a verb, first match wins. Web tools are
 * checked before search so a `web-search` tool reads as "look up" rather
 * than "search". Names are heuristics for tools outside the exact table
 * (MCP tools and friends); unknown names fall back to the effect verb.
 */
const TOOL_VERBS: readonly { readonly pattern: RegExp; readonly verb: VerbKey }[] = [
  { pattern: /web|fetch|http|url|browse|download/, verb: 'app.chat.activity.verb.web' },
  { pattern: /read|view|list|open/, verb: 'app.chat.activity.verb.read' },
  { pattern: /search|grep|find/, verb: 'app.chat.activity.verb.search' },
  { pattern: /edit|patch/, verb: 'app.chat.activity.verb.edit' },
  {
    pattern: /write|create|save|mkdir|move|rename|remove|delete/,
    verb: 'app.chat.activity.verb.write',
  },
  { pattern: /run|exec|bash|shell|command|test|build|install/, verb: 'app.chat.activity.verb.run' },
]

/** Effect fallback verbs (读取 / 写入 / 执行 / 联网). */
const EFFECT_VERBS: Record<Effect, VerbKey> = {
  read: 'app.chat.activity.verb.read',
  write: 'app.chat.activity.verb.write',
  execute: 'app.chat.activity.verb.execute',
  network: 'app.chat.activity.verb.network',
}

/** The verb for a row: exact tool name first, then patterns, effect last. */
export function verbOf(call: ActivityCall): VerbKey {
  const tool = call.step.tool.toLowerCase()
  const exact = EXACT_TOOL_VERBS[tool]
  if (exact !== undefined) return exact
  for (const { pattern, verb } of TOOL_VERBS) {
    if (pattern.test(tool)) return verb
  }
  return EFFECT_VERBS[call.step.effect]
}

/** Input keys a target may be derived from when the event carried none. */
const TARGET_INPUT_KEYS = ['path', 'file', 'command', 'url', 'query', 'pattern', 'dir'] as const

/**
 * Question preview length of an ask-user row (second walkthrough fix 3): the
 * backend target is the bare `user`, which read as noise; the question's own
 * first characters are readable instead.
 */
const ASK_USER_TARGET_CHARS = 30

/** First 30 characters of the question, or '' when the input carries none. */
function askUserTarget(input: unknown): string {
  if (typeof input === 'object' && input !== null && !Array.isArray(input)) {
    const question = (input as Record<string, unknown>).question
    if (typeof question === 'string' && question !== '') {
      return Array.from(question).slice(0, ASK_USER_TARGET_CHARS).join('')
    }
  }
  return ''
}

/**
 * The monospace row target. For `ask-user` the event target is the bare
 * `user`, so the question preview wins (empty when there is none — a row
 * that reads well beats a row that reads noise). For every other tool the
 * `tool.call.*` events already carry a `target`; only when it is empty is
 * it derived from the call's input parameters (path / command / URL and
 * friends), and the tool name is the last resort so a row never renders
 * blank.
 */
export function callTarget(call: ActivityCall): string {
  if (call.step.tool.toLowerCase() === 'ask-user') return askUserTarget(call.step.input)
  const { target } = call.step
  if (target !== '') return target
  const { input } = call.step
  if (typeof input === 'object' && input !== null && !Array.isArray(input)) {
    const record = input as Record<string, unknown>
    for (const key of TARGET_INPUT_KEYS) {
      const value = record[key]
      if (typeof value === 'string' && value !== '') return value
    }
  }
  return call.step.tool
}

/** Added/removed line counts shown on a row when the result carries them. */
export interface DiffCounts {
  readonly additions: number
  readonly deletions: number
}

function pickCount(record: Record<string, unknown>, keys: readonly string[]): number | null {
  for (const key of keys) {
    const value = record[key]
    if (typeof value === 'number' && Number.isFinite(value) && value >= 0) return value
  }
  return null
}

/**
 * Reads the +/- line counts out of a completed call's `output` when it is an
 * object carrying numeric `addedLines`/`removedLines` (aliases
 * `additions`/`deletions` accepted). Null when absent — the card then hides
 * the counts. The exact output convention is still a backend supplement.
 */
export function diffCounts(call: ActivityCall): DiffCounts | null {
  const output = call.step.output
  if (typeof output !== 'object' || output === null || Array.isArray(output)) return null
  const record = output as Record<string, unknown>
  const additions = pickCount(record, ['addedLines', 'additions'])
  const deletions = pickCount(record, ['removedLines', 'deletions'])
  if (additions === null || deletions === null) return null
  return { additions, deletions }
}

/**
 * The background task id a call's output carries (specs/web R23, card W3):
 * `run-command`'s background start answers `{taskId, status, outputPath}` and
 * the row then annotates itself with the 后台运行中 summary. Null when the
 * output is not that shape — every other row stays untouched.
 */
export function backgroundTaskId(call: ActivityCall): string | null {
  const output = call.step.output
  if (typeof output !== 'object' || output === null || Array.isArray(output)) return null
  const taskId = (output as Record<string, unknown>).taskId
  return typeof taskId === 'string' && taskId !== '' ? taskId : null
}
