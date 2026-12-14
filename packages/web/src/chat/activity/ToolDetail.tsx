/*
 * Tool detail views (card F2.7): four kinds, discriminated on `detail.kind`.
 *  - file diff: add/remove highlighting, switchable to the whole file when
 *    the caller supplies `full`;
 *  - command output: monospace text, exit code, copy button (clipboard only,
 *    never a fallback navigation);
 *  - search results: path:line rows that call `onOpenFile(path, line)`;
 *  - web content: title, summary and links whose clicks go through
 *    `onOpenExternal(url)` — links render as buttons, never `<a href>`, so
 *    nothing navigates directly.
 *
 * Every kind applies a render cap; content beyond the cap collapses to a
 * single "truncated" marker (and a producer-side `truncated` flag is honoured
 * for output the backend already cut, per §3.5).
 */
import { useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import type {
  CommandOutputDetail,
  FileDiffDetail,
  SearchMatchesDetail,
  ToolDetailData,
  WebContentDetail,
} from './types.js'

export interface ToolDetailProps {
  detail: ToolDetailData
  /** Search-result rows call it with the match's path and 1-based line. */
  onOpenFile?: ((path: string, line: number) => void) | undefined
  /** Web links call it with the URL; links never navigate directly. */
  onOpenExternal?: ((url: string) => void) | undefined
}

/** Render caps per detail kind; beyond these the "truncated" marker shows. */
export const MAX_OUTPUT_CHARS = 4000
export const MAX_DIFF_LINES = 200
export const MAX_MATCHES = 50
export const MAX_LINKS = 20

const PRE_CLASS =
  'm-0 max-h-64 overflow-auto whitespace-pre-wrap rounded-[var(--r-sm)] border border-[color:var(--border)] bg-[color:var(--bg)] p-2 [font-family:var(--mono)] text-[length:var(--fs-12)] leading-relaxed text-[color:var(--text)]'

const BUTTON_CLASS =
  'cursor-pointer rounded-[6px] border border-[color:var(--border)] bg-[color:var(--bg)] px-2 py-[1px] text-[length:var(--fs-12)] text-[color:var(--text-2)] transition-colors hover:bg-[color:var(--bg-hover)] focus-visible:shadow-[var(--focus)] focus-visible:outline-none'

function TruncatedMarker({ label }: { readonly label: string }): ReactNode {
  return (
    <div data-part="truncated" className="mt-1 text-[length:var(--fs-12)] text-[color:var(--text-3)]">
      {label}
    </div>
  )
}

function segmentClass(active: boolean): string {
  const tone = active
    ? 'bg-[color:var(--bg-muted)] text-[color:var(--text)]'
    : 'bg-transparent text-[color:var(--text-2)]'
  return `${BUTTON_CLASS} border-0 ${tone}`
}

function DiffView({ detail, truncatedLabel }: {
  readonly detail: FileDiffDetail
  readonly truncatedLabel: string
}): ReactNode {
  const { t } = useTranslation()
  const [view, setView] = useState<'diff' | 'full'>('diff')
  const hasFull = detail.full !== undefined
  const showFull = view === 'full' && hasFull

  const lineClass = (kind: 'add' | 'remove' | 'context'): string => {
    if (kind === 'add') return 'bg-[color:var(--success-soft)] text-[color:var(--success)]'
    if (kind === 'remove') return 'bg-[color:var(--danger-soft)] text-[color:var(--danger)]'
    return 'text-[color:var(--text-2)]'
  }
  const prefix = (kind: 'add' | 'remove' | 'context'): string =>
    kind === 'add' ? '+' : kind === 'remove' ? '-' : ' '

  const overCap = !showFull && detail.lines.length > MAX_DIFF_LINES
  const fullOverCap =
    showFull && detail.full !== undefined && detail.full.length > MAX_OUTPUT_CHARS
  const lines = showFull ? [] : detail.lines.slice(0, MAX_DIFF_LINES)

  return (
    <div data-part="diff-view">
      <div className="mb-1 flex items-center gap-2">
        <span
          data-part="diff-path"
          title={detail.path}
          className="min-w-0 flex-1 truncate [font-family:var(--mono)] text-[length:var(--fs-12)] text-[color:var(--text)]"
        >
          {detail.path}
        </span>
        {hasFull ? (
          <span role="group" aria-label={t('app.chat.tool.diff.viewGroup')} className="flex flex-none">
            <button
              type="button"
              data-part="diff-toggle-diff"
              aria-pressed={!showFull}
              onClick={() => {
                setView('diff')
              }}
              className={segmentClass(!showFull)}
            >
              {t('app.chat.tool.diff.toggleDiff')}
            </button>
            <button
              type="button"
              data-part="diff-toggle-full"
              aria-pressed={showFull}
              onClick={() => {
                setView('full')
              }}
              className={segmentClass(showFull)}
            >
              {t('app.chat.tool.diff.toggleFull')}
            </button>
          </span>
        ) : null}
      </div>
      {showFull ? (
        <pre data-part="diff-full" className={PRE_CLASS}>
          <code>{fullOverCap ? detail.full.slice(0, MAX_OUTPUT_CHARS) : detail.full}</code>
        </pre>
      ) : (
        <div data-part="diff-body" className={`${PRE_CLASS} whitespace-pre`}>
          {lines.map((line, index) => (
            <div key={index} data-kind={line.kind} className={lineClass(line.kind)}>
              {`${prefix(line.kind)} ${line.text}`}
            </div>
          ))}
        </div>
      )}
      {overCap || fullOverCap || detail.truncated === true ? (
        <TruncatedMarker label={truncatedLabel} />
      ) : null}
    </div>
  )
}

function CommandOutputView({ detail, truncatedLabel }: {
  readonly detail: CommandOutputDetail
  readonly truncatedLabel: string
}): ReactNode {
  const { t } = useTranslation()
  const [copied, setCopied] = useState(false)
  const overCap = detail.output.length > MAX_OUTPUT_CHARS
  const shown = detail.truncated === true || overCap
  const text = overCap ? detail.output.slice(0, MAX_OUTPUT_CHARS) : detail.output

  const copy = (): void => {
    const clipboard = navigator.clipboard
    if (clipboard === undefined) return
    void clipboard.writeText(detail.output).then(
      () => {
        setCopied(true)
        window.setTimeout(() => {
          setCopied(false)
        }, 2000)
      },
      () => {
        setCopied(false)
      },
    )
  }

  return (
    <div data-part="command-output">
      <div className="mb-1 flex items-center gap-2">
        <span
          data-part="command-line"
          title={detail.command}
          className="min-w-0 flex-1 truncate [font-family:var(--mono)] text-[length:var(--fs-12)] text-[color:var(--text)]"
        >
          {detail.command}
        </span>
        <button type="button" data-part="copy-output" aria-label={t('app.chat.tool.copy.aria')} onClick={copy} className={BUTTON_CLASS}>
          {copied ? t('app.chat.tool.copied') : t('app.chat.tool.copy')}
        </button>
      </div>
      <div
        data-part="exit-code"
        className={
          detail.exitCode === 0
            ? 'text-[length:var(--fs-12)] text-[color:var(--success)]'
            : 'text-[length:var(--fs-12)] text-[color:var(--danger)]'
        }
      >
        {t('app.chat.tool.output.exitCode', { code: detail.exitCode })}
      </div>
      <pre data-part="output-text" className={PRE_CLASS}>
        <code>{text}</code>
      </pre>
      {shown ? <TruncatedMarker label={truncatedLabel} /> : null}
    </div>
  )
}

function SearchView({ detail, onOpenFile, truncatedLabel }: {
  readonly detail: SearchMatchesDetail
  readonly onOpenFile: ((path: string, line: number) => void) | undefined
  readonly truncatedLabel: string
}): ReactNode {
  const { t } = useTranslation()
  const overCap = detail.matches.length > MAX_MATCHES
  const shown = detail.matches.slice(0, MAX_MATCHES)
  return (
    <div data-part="search-view">
      <div data-part="search-query" className="mb-1 flex items-center gap-2">
        <span
          title={detail.query}
          className="min-w-0 flex-1 truncate [font-family:var(--mono)] text-[length:var(--fs-12)] text-[color:var(--text)]"
        >
          {detail.query}
        </span>
        <span className="whitespace-nowrap text-[length:var(--fs-12)] text-[color:var(--text-3)]">
          {t('app.chat.tool.search.count', { n: detail.matches.length })}
        </span>
      </div>
      <ul className="m-0 list-none p-0">
        {shown.map((match) => (
          <li key={`${match.path}:${match.line}`}>
            <button
              type="button"
              data-part="search-match"
              data-path={match.path}
              data-line={match.line}
              onClick={() => {
                onOpenFile?.(match.path, match.line)
              }}
              className="w-full cursor-pointer rounded-[var(--r-sm)] border-0 bg-transparent px-1 py-0.5 text-left transition-colors hover:bg-[color:var(--bg-hover)] focus-visible:shadow-[var(--focus)] focus-visible:outline-none"
            >
              <span className="[font-family:var(--mono)] text-[length:var(--fs-12)] text-[color:var(--text)]">
                {`${match.path}:${match.line}`}
              </span>
              {match.snippet !== undefined ? (
                <span className="mt-0.5 block truncate text-[length:var(--fs-12)] text-[color:var(--text-3)]">
                  {match.snippet}
                </span>
              ) : null}
            </button>
          </li>
        ))}
      </ul>
      {overCap ? <TruncatedMarker label={truncatedLabel} /> : null}
    </div>
  )
}

function WebView({ detail, onOpenExternal, truncatedLabel }: {
  readonly detail: WebContentDetail
  readonly onOpenExternal: ((url: string) => void) | undefined
  readonly truncatedLabel: string
}): ReactNode {
  const { t } = useTranslation()
  const overCap = detail.links.length > MAX_LINKS
  const shown = detail.links.slice(0, MAX_LINKS)
  return (
    <div data-part="web-view">
      <div data-part="web-title" className="font-medium text-[color:var(--text)]">
        {detail.title}
      </div>
      {detail.summary !== undefined ? (
        <p data-part="web-summary" className="mb-1 mt-1 text-[length:var(--fs-13)] leading-relaxed text-[color:var(--text-2)]">
          {detail.summary}
        </p>
      ) : null}
      <div data-part="web-links-label" className="mt-1 text-[length:var(--fs-12)] text-[color:var(--text-3)]">
        {t('app.chat.tool.web.links')}
      </div>
      <ul className="m-0 list-none p-0">
        {shown.map((link) => (
          <li key={link.url}>
            <button
              type="button"
              data-part="web-link"
              data-url={link.url}
              title={link.url}
              onClick={() => {
                onOpenExternal?.(link.url)
              }}
              className="w-full cursor-pointer truncate rounded-[var(--r-sm)] border-0 bg-transparent px-1 py-0.5 text-left text-[length:var(--fs-12)] text-[color:var(--info)] underline decoration-transparent underline-offset-2 transition-colors hover:decoration-current focus-visible:shadow-[var(--focus)] focus-visible:outline-none"
            >
              {link.title !== undefined && link.title !== '' ? link.title : link.url}
            </button>
          </li>
        ))}
      </ul>
      {overCap ? <TruncatedMarker label={truncatedLabel} /> : null}
    </div>
  )
}

/** The four F2.7 detail views, dispatched on `detail.kind`. */
export function ToolDetail({ detail, onOpenFile, onOpenExternal }: ToolDetailProps): ReactNode {
  const { t } = useTranslation()
  const truncatedLabel = t('app.chat.tool.truncated')
  return (
    <div data-part="tool-detail" data-kind={detail.kind}>
      {detail.kind === 'file-diff' ? <DiffView detail={detail} truncatedLabel={truncatedLabel} /> : null}
      {detail.kind === 'command-output' ? (
        <CommandOutputView detail={detail} truncatedLabel={truncatedLabel} />
      ) : null}
      {detail.kind === 'search' ? (
        <SearchView detail={detail} onOpenFile={onOpenFile} truncatedLabel={truncatedLabel} />
      ) : null}
      {detail.kind === 'web' ? (
        <WebView detail={detail} onOpenExternal={onOpenExternal} truncatedLabel={truncatedLabel} />
      ) : null}
      {detail.kind === 'none' ? (
        <div data-part="detail-none" className="text-[length:var(--fs-13)] text-[color:var(--text-3)]">
          {t('app.chat.activity.detail.none')}
        </div>
      ) : null}
    </div>
  )
}
