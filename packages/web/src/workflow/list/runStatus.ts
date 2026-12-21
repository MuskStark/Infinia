// Shared presentation logic for the workflow screens (cards F3.1/F3.2;
// specs/ui-workflow R1/R4/R6 and the S-10 Run resource). Colors come only
// from theme tokens, labels only from i18n keys — same rules as
// settings/mcp/status.ts. Pure functions only, so both pages and the tests
// can drive them without React.

import type { TFunction } from 'i18next'
import type { Run, RunStatus, RunStep, RunStepStatus } from '@infinia/v2-protocol'
import { RunStatuses } from '@infinia/v2-protocol'

/**
 * The list-bar dot states (ui-workflow R1): the five run statuses plus the
 * never-ran hollow dot. `failed` is the one state the shared StatusDot
 * primitive cannot express (no danger tone), so the workflow screens carry
 * their own dot (RunStatusDot) covering all six.
 */
export type RunDotTone = RunStatus | 'never'

/** The i18n keys for the five run statuses + the never-ran placeholder. */
export type RunStatusLabelKey =
  | 'app.workflow.runStatus.running'
  | 'app.workflow.runStatus.awaiting-approval'
  | 'app.workflow.runStatus.completed'
  | 'app.workflow.runStatus.failed'
  | 'app.workflow.runStatus.cancelled'
  | 'app.workflow.runStatus.never'

export function runDotTone(status: RunStatus | undefined): RunDotTone {
  return status ?? 'never'
}

export function runStatusLabelKey(status: RunStatus | undefined): RunStatusLabelKey {
  switch (status) {
    case 'running':
      return 'app.workflow.runStatus.running'
    case 'awaiting-approval':
      return 'app.workflow.runStatus.awaiting-approval'
    case 'completed':
      return 'app.workflow.runStatus.completed'
    case 'failed':
      return 'app.workflow.runStatus.failed'
    case 'cancelled':
      return 'app.workflow.runStatus.cancelled'
    default:
      return 'app.workflow.runStatus.never'
  }
}

/** Dot fill class per tone (design .status-dot + the five-state color rule). */
export const RUN_DOT_CLASS: Record<RunDotTone, string> = {
  running: 'bg-[color:var(--info)]',
  // R154 (card V-H): awaiting-approval is the warning colour everywhere —
  // the brand accent stays with running's pulse and the brand moments.
  'awaiting-approval': 'bg-[color:var(--warning)]',
  completed: 'bg-[color:var(--success)]',
  failed: 'bg-[color:var(--danger)]',
  cancelled: 'bg-[color:var(--text-3)]',
  // Never ran: the hollow dot from R1.
  never: 'border border-[color:var(--border-strong)] bg-transparent',
}

/** i18n key per step status (S-10 步骤级状态五值). */
export type StepStatusLabelKey =
  | 'app.workflow.stepStatus.pending'
  | 'app.workflow.stepStatus.running'
  | 'app.workflow.stepStatus.completed'
  | 'app.workflow.stepStatus.failed'
  | 'app.workflow.stepStatus.skipped'

export function stepStatusLabelKey(status: RunStepStatus): StepStatusLabelKey {
  switch (status) {
    case 'pending':
      return 'app.workflow.stepStatus.pending'
    case 'running':
      return 'app.workflow.stepStatus.running'
    case 'completed':
      return 'app.workflow.stepStatus.completed'
    case 'failed':
      return 'app.workflow.stepStatus.failed'
    default:
      return 'app.workflow.stepStatus.skipped'
  }
}

/** Pill classes per step status (design .badge ok/run/wait + danger/skip). */
export const STEP_BADGE_CLASS: Record<RunStepStatus, string> = {
  pending: 'bg-[color:var(--bg-muted)] text-[color:var(--text-2)]',
  running: 'bg-[color:var(--info-soft)] text-[color:var(--info)]',
  completed: 'bg-[color:var(--success-soft)] text-[color:var(--success)]',
  failed: 'bg-[color:var(--danger-soft)] text-[color:var(--danger)]',
  skipped: 'bg-[color:var(--bg-muted)] text-[color:var(--text-3)]',
}

export function runBadgeClass(status: RunStatus): string {
  switch (status) {
    case 'running':
      return 'bg-[color:var(--info-soft)] text-[color:var(--info)]'
    // R154 (card V-H): the awaiting-approval badge leaves the accent pair
    // for the warning soft pair, like every other awaiting surface.
    case 'awaiting-approval':
      return 'bg-[color:var(--warning-soft)] text-[color:var(--warning)]'
    case 'completed':
      return 'bg-[color:var(--success-soft)] text-[color:var(--success)]'
    case 'failed':
      return 'bg-[color:var(--danger-soft)] text-[color:var(--danger)]'
    default:
      return 'bg-[color:var(--bg-muted)] text-[color:var(--text-2)]'
  }
}

/** True while the run can still be cancelled (ui-workflow R5). */
export function isRunActive(status: RunStatus | undefined): boolean {
  return status === 'running' || status === 'awaiting-approval'
}

/** Formats milliseconds as `n 秒` / `m 分 s 秒` (rounded to whole seconds). */
export function formatDuration(t: TFunction, ms: number | null): string {
  if (ms === null) return '—'
  const totalSeconds = Math.max(0, Math.round(ms / 1000))
  const minutes = Math.floor(totalSeconds / 60)
  const seconds = totalSeconds % 60
  return minutes > 0
    ? t('app.workflow.duration.minutes', { minutes, seconds })
    : t('app.workflow.duration.seconds', { seconds })
}

const MINUTE_MS = 60_000

/**
 * The local short time of a run start (design: `今天 14:02` / `昨天 18:10`;
 * older starts degrade to `MM-DD HH:mm`). Locale-independent digits so the
 * tests can pin the shape.
 */
export function formatRunStartTime(t: TFunction, iso: string, now: Date = new Date()): string {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return iso
  const pad = (value: number): string => String(value).padStart(2, '0')
  const hhmm = `${pad(date.getHours())}:${pad(date.getMinutes())}`
  const sameDay = (a: Date, b: Date): boolean =>
    a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate()
  if (sameDay(date, now)) return `${t('app.workflow.time.today')} ${hhmm}`
  if (sameDay(date, new Date(now.getTime() - MINUTE_MS * 60 * 24))) {
    return `${t('app.workflow.time.yesterday')} ${hhmm}`
  }
  return `${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${hhmm}`
}

/**
 * One-line output summary for a step card (ui-workflow event mapping:
 * 首行、≤80 字符、截断加省略号). Objects/arrays render as single-line JSON.
 */
export function summarizeStepOutput(output: unknown): string {
  if (output === undefined || output === null) return ''
  const text = typeof output === 'string' ? output : JSON.stringify(output) ?? ''
  const firstLine = text.split('\n', 1)[0] ?? ''
  if (firstLine.length <= 80) return firstLine
  return firstLine.slice(0, 80) + '…'
}

/** The total wall time of a finished run; running runs measure live. */
export function runTotalMs(run: Pick<Run, 'startedAt' | 'finishedAt'>): number | null {
  if (run.finishedAt === undefined) return null
  const started = Date.parse(run.startedAt)
  const finished = Date.parse(run.finishedAt)
  if (Number.isNaN(started) || Number.isNaN(finished)) return null
  return Math.max(0, finished - started)
}

/**
 * One terminal step's wall time from its snapshot (ui-workflow R27, S-10
 * R24): `finishedAt − startedAt` when the step carries both timestamps; any
 * missing field (old records, `skipped`, never-started) yields null so the
 * UI hides the duration instead of guessing.
 */
export function stepWallMs(step: Pick<RunStep, 'startedAt' | 'finishedAt'>): number | null {
  if (step.startedAt === undefined || step.finishedAt === undefined) return null
  const started = Date.parse(step.startedAt)
  const finished = Date.parse(step.finishedAt)
  if (Number.isNaN(started) || Number.isNaN(finished)) return null
  return Math.max(0, finished - started)
}

/**
 * Parses a defensive `RunStatus` out of a `run.updated` payload (the protocol
 * leaves the field a plain string). Unknown values are ignored upstream.
 */
export function parseRunStatus(value: string): RunStatus | null {
  return (RunStatuses as readonly string[]).includes(value) ? (value as RunStatus) : null
}

// ——— .ipk import judgment (ui-workflow R4) ———

/** The document envelope a valid `.ipk` file must carry (S-10 文档格式). */
export interface ImportDocument {
  kind: string
  specVersion: number
  name: string
  graph: unknown
  exportedAt?: string
}

export type ImportJudgment =
  | { outcome: 'valid'; document: ImportDocument }
  | { outcome: 'not-json' }
  | { outcome: 'bad-version'; detected: string }

function isPlainJsonObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/**
 * The client-side two gates of the import flow, in order (R4): a file that
 * fails `JSON.parse` is "not JSON" (no request); a parsed value that is not
 * an object, carries a foreign `kind` or a `specVersion` other than the
 * number 1 is "version mismatch" (no request). Everything else goes to
 * `POST /workflows/import`, where the server's compile gate answers the
 * third error class (missing tools).
 */
export function judgeImportDocument(text: string): ImportJudgment {
  let parsed: unknown
  try {
    parsed = JSON.parse(text) as unknown
  } catch {
    return { outcome: 'not-json' }
  }
  const object = isPlainJsonObject(parsed) ? parsed : null
  const kind = typeof object?.kind === 'string' ? object.kind : ''
  const kindOk = kind === 'infinia-workflow'
  const version = object?.specVersion
  const versionOk = typeof version === 'number' && version === 1
  if (object === null || !kindOk || !versionOk) {
    // E4: the mismatch notice quotes the detected specVersion; a missing one
    // degrades to the em-dash placeholder (same rule as R1 descriptions).
    const detected = version === undefined ? '—' : String(version)
    return { outcome: 'bad-version', detected }
  }
  return {
    outcome: 'valid',
    document: {
      kind,
      specVersion: version,
      name: typeof object.name === 'string' ? object.name : '',
      graph: object.graph,
      ...(typeof object.exportedAt === 'string' ? { exportedAt: object.exportedAt } : {}),
    },
  }
}

/** One entry of a 422 `UNPROCESSABLE_WORKFLOW_INVALID` diagnostics list. */
export interface WorkflowDiagnostic {
  code: string
  message: string
}

/**
 * Narrows the unknown `details` of an ApiError into the diagnostics list the
 * workflow routes attach to 422 (`details.errors[]`, S-10 编译). Non-conforming
 * shapes degrade to a single entry built from the raw JSON.
 */
export function workflowDiagnostics(details: unknown): WorkflowDiagnostic[] {
  if (!isPlainJsonObject(details) || !Array.isArray(details.errors)) return []
  const items: WorkflowDiagnostic[] = []
  for (const raw of details.errors) {
    if (!isPlainJsonObject(raw) || typeof raw.code !== 'string') continue
    items.push({
      code: raw.code,
      message: typeof raw.message === 'string' ? raw.message : '',
    })
  }
  return items
}

/** The `UNKNOWN_TOOL` entries of a diagnostics list, with their nodes. */
export interface UnknownToolDiagnostic {
  tool: string
  node: string
}

export function unknownToolDiagnostics(details: unknown): UnknownToolDiagnostic[] {
  if (!isPlainJsonObject(details) || !Array.isArray(details.errors)) return []
  const items: UnknownToolDiagnostic[] = []
  for (const raw of details.errors) {
    if (!isPlainJsonObject(raw) || raw.code !== 'UNKNOWN_TOOL') continue
    items.push({
      tool: typeof raw.tool === 'string' ? raw.tool : '',
      node: typeof raw.node === 'string' ? raw.node : '',
    })
  }
  return items
}
