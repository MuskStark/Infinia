/*
 * `tool.call.completed.output` → ToolDetailData (third walkthrough item 3).
 * The backend convention lives in specs/tools/builtin.md: every tool's
 * success output lands in the terminal frame's `output`, and the four F2.7
 * detail views are filled from it —
 *   - write-file / edit-file: `{path, addedLines, removedLines, diff}` →
 *     the file-diff view (the unified diff parsed into highlighted rows);
 *   - run-command: `{command, stdout, stderr, exitCode, truncated}` → the
 *     command-output view (stdout+stderr concatenated, the spec's 合计);
 *   - search: `{query, matches, truncated}` → the search view;
 *   - fetch: `{url, title, summary, links, truncated}` → the web view;
 *   - search-web: `{query, results, truncated}` → `results` mapped to
 *     WebLink[] (the spec's known difference: the per-hit snippet has no
 *     place in the view).
 * Everything else — non-completed steps, unknown shapes — reports "no
 * detail yet" through the `none` member, as before. `output` is `unknown`
 * on the wire, so every field is narrowed without `any`.
 */
import type { ActivityStep } from '@infinia/v2-client'

import { parseDiffLines } from './diffLines.js'
import type {
  CommandOutputDetail,
  FileDiffDetail,
  SearchMatch,
  SearchMatchesDetail,
  ToolDetailData,
  WebContentDetail,
  WebLink,
} from './types.js'

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function asString(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined
}

function asNumber(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined
}

/** Narrows spec-shaped `{path, line, snippet?}` entries, keeping valid ones. */
function asMatches(value: unknown): SearchMatch[] | undefined {
  if (!Array.isArray(value)) return undefined
  const matches: SearchMatch[] = []
  for (const entry of value) {
    if (!isRecord(entry)) continue
    const path = asString(entry.path)
    const line = asNumber(entry.line)
    if (path === undefined || line === undefined) continue
    const snippet = asString(entry.snippet)
    matches.push(snippet === undefined ? { path, line } : { path, line, snippet })
  }
  return matches
}

/** Narrows spec-shaped `{url, title?}` link entries, keeping valid ones. */
function asLinks(value: unknown): WebLink[] | undefined {
  if (!Array.isArray(value)) return undefined
  const links: WebLink[] = []
  for (const entry of value) {
    if (!isRecord(entry)) continue
    const url = asString(entry.url)
    if (url === undefined) continue
    const title = asString(entry.title)
    links.push(title === undefined ? { url } : { url, title })
  }
  return links
}

/** Derives the detail view data from one completed step's output. */
export function detailFromOutput(output: unknown): ToolDetailData {
  if (!isRecord(output)) return { kind: 'none' }

  // write-file / edit-file: `{path, addedLines, removedLines, diff}`.
  const path = asString(output.path)
  const diff = asString(output.diff)
  if (path !== undefined && diff !== undefined) {
    const detail: FileDiffDetail = { kind: 'file-diff', path, lines: parseDiffLines(diff) }
    return detail
  }

  // run-command: `{command, stdout, stderr, exitCode, truncated}`.
  const command = asString(output.command)
  if (command !== undefined && (output.stdout !== undefined || output.stderr !== undefined)) {
    const stdout = asString(output.stdout) ?? ''
    const stderr = asString(output.stderr) ?? ''
    const detail: CommandOutputDetail = {
      kind: 'command-output',
      command,
      exitCode: asNumber(output.exitCode) ?? 0,
      output: `${stdout}${stderr}`,
      ...(output.truncated === true ? { truncated: true } : {}),
    }
    return detail
  }

  // search: `{query, matches, truncated}` (the list itself is view-capped).
  const query = asString(output.query)
  const matches = asMatches(output.matches)
  if (query !== undefined && matches !== undefined) {
    const detail: SearchMatchesDetail = { kind: 'search', query, matches }
    return detail
  }

  // fetch: `{url, title, summary, links, truncated}` → the web view.
  const title = asString(output.title)
  const summary = asString(output.summary)
  const links = asLinks(output.links)
  if (title !== undefined && summary !== undefined && links !== undefined) {
    const detail: WebContentDetail = { kind: 'web', title, summary, links }
    return detail
  }

  // search-web: `{query, results, truncated}` — `results` map to WebLink[]
  // (builtin.md: the per-hit snippet is a known, unrendered difference).
  const webQuery = asString(output.query)
  const results = asLinks(output.results)
  if (webQuery !== undefined && results !== undefined) {
    const detail: WebContentDetail = { kind: 'web', title: webQuery, links: results }
    return detail
  }

  return { kind: 'none' }
}

/** Derives the detail view data for an activity step; only completed steps. */
export function detailOfStep(step: Pick<ActivityStep, 'status' | 'output'>): ToolDetailData {
  if (step.status !== 'completed') return { kind: 'none' }
  return detailFromOutput(step.output)
}
