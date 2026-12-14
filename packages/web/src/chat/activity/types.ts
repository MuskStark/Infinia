/*
 * View contracts for the operation ledger (cards F2.6/F2.7). These are
 * frontend projections, not protocol events: `ActivityCall` pairs a
 * SessionView activity step with the approval raised for it, and
 * `ToolDetailData` is the narrow shape the detail loader (F2.7) must return
 * for the four detail kinds.
 *
 * Data sources, per the card: everything here is built from fields that
 * already exist in `@infinia/v2-client` (`ActivityStep.output/summary`,
 * `PendingApproval`). The four detail payload shapes themselves are a new
 * view contract — the tool `output` convention that fills them still needs a
 * backend/view supplement (noted per member in the report).
 */
import type { ActivityStep, PendingApproval } from '@infinia/v2-client'

/** One ledger row: a tool call plus the approval requested for it, if any. */
export interface ActivityCall {
  readonly step: ActivityStep
  /**
   * The approval matching `step.callId` (from `SessionView.approvals`). The
   * display state of a row is derived from this plus `step.status`.
   */
  readonly approval?: PendingApproval | undefined
}

// — F2.7 detail payloads —

/** One highlighted line of a file diff. */
export interface DiffLine {
  readonly kind: 'add' | 'remove' | 'context'
  readonly text: string
}

/**
 * File diff detail. `lines` carry the diff hunks; `full` is the whole file
 * content when the caller can provide it, enabling the "full file" toggle.
 * `truncated` is set by a producer whose source diff was already cut short
 * (e.g. the workspace diff endpoint's `truncated` flag) — the view then
 * shows the truncated marker even under the render cap.
 */
export interface FileDiffDetail {
  readonly kind: 'file-diff'
  readonly path: string
  readonly lines: readonly DiffLine[]
  readonly full?: string | undefined
  readonly truncated?: boolean | undefined
}

/** Command output detail: the command, its exit code and raw output text. */
export interface CommandOutputDetail {
  readonly kind: 'command-output'
  readonly command: string
  readonly exitCode: number
  /** Raw output; `truncated` is set by the producer that already cut it. */
  readonly output: string
  readonly truncated?: boolean | undefined
}

/** One search hit: file, 1-based line, optional matching snippet. */
export interface SearchMatch {
  readonly path: string
  readonly line: number
  readonly snippet?: string | undefined
}

/** Search detail: the query plus its hits as a path:line list. */
export interface SearchMatchesDetail {
  readonly kind: 'search'
  readonly query: string
  readonly matches: readonly SearchMatch[]
}

/** One link extracted from fetched web content. */
export interface WebLink {
  readonly url: string
  readonly title?: string | undefined
}

/** Web content detail: page title, extract and outbound links. */
export interface WebContentDetail {
  readonly kind: 'web'
  readonly title: string
  readonly summary?: string | undefined
  readonly links: readonly WebLink[]
}

/**
 * Placeholder detail: the backend `tool.call.completed.output` convention
 * that would fill the four real views is still pending, so a detail loader
 * with nothing to derive reports "no detail yet" through this member.
 */
export interface NoDetailDetail {
  readonly kind: 'none'
}

/** The four F2.7 detail kinds plus the `none` placeholder, on `kind`. */
export type ToolDetailData =
  | FileDiffDetail
  | CommandOutputDetail
  | SearchMatchesDetail
  | WebContentDetail
  | NoDetailDetail
