/*
 * The start-only guide (card E2, the original's empty state): on a
 * start-only graph a compact banner pinned under the canvas's action bar —
 * the icon tile, "Build your first workflow" with its lead-in, and the two
 * buttons, "Add node" (opens the palette) and "Open templates" (the list
 * page's template shelf). It sits in the top band on purpose: a centred
 * card used to cover the start node, which left the one node on the canvas
 * unclickable (and so its run inputs unconfigurable) while the guide showed
 * (found on the real app, 2026-12-21). Without a start node at all (cannot
 * normally happen) it shows the palette hint and a primary "Add the Start
 * node".
 */
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

/** Below the action bar (`top 12px` + its 36px height). */
const HOST_CLASS = 'pointer-events-none absolute inset-x-0 top-[60px] z-10 flex justify-center px-4'

const BANNER_CLASS =
  'pointer-events-auto flex max-w-full flex-wrap items-center gap-x-3 gap-y-2 rounded-[var(--r-lg)] ' +
  'border border-[color:var(--border)] bg-[color:var(--bg)] px-4 py-2.5 shadow-[var(--shadow-sm)]'

const BUTTON_CLASS =
  'inline-flex h-8 cursor-pointer items-center rounded-[var(--r-md)] border border-[color:var(--border-strong)] bg-[color:var(--bg)] px-3 text-[length:var(--fs-13)] text-[color:var(--text)] hover:bg-[color:var(--bg-hover)] focus-visible:shadow-[var(--focus)] focus-visible:outline-none'

const PRIMARY_BUTTON_CLASS =
  'inline-flex h-8 cursor-pointer items-center rounded-[var(--r-md)] border border-[color:var(--accent)] bg-[color:var(--accent)] px-3 text-[length:var(--fs-13)] font-semibold text-[color:var(--text-on-accent)] hover:brightness-95 focus-visible:shadow-[var(--focus)] focus-visible:outline-none'

export interface EmptyStateProps {
  /** False only for the (normally impossible) no-start graph. */
  hasStart: boolean
  onAddNode(): void
  onAddStart(): void
  onOpenTemplates(): void
}

export function EmptyState({ hasStart, onAddNode, onAddStart, onOpenTemplates }: EmptyStateProps): ReactNode {
  const { t } = useTranslation()
  return (
    <div className={HOST_CLASS} data-part="builder-empty">
      <div className={BANNER_CLASS}>
        <span
          aria-hidden
          className="grid h-8 w-8 shrink-0 place-items-center rounded-[var(--r-sm)] bg-[color:var(--accent-soft)] text-[color:var(--accent)]"
        >
          <svg viewBox="0 0 16 16" width="18" height="18">
            <path d="M8 2.5v11M2.5 8h11" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
          </svg>
        </span>
        <div className="min-w-0 flex-1 basis-48">
          <h2 className="truncate text-[length:var(--fs-14)] font-semibold text-[color:var(--text)]">
            {t('app.workflow.builder.empty.title')}
          </h2>
          <p className="truncate text-[length:var(--fs-12)] text-[color:var(--text-2)]">
            {hasStart
              ? t('app.workflow.builder.empty.body')
              : t('app.workflow.builder.palette.hint')}
          </p>
        </div>
        {hasStart ? (
          <div className="flex shrink-0 items-center gap-2">
            <button type="button" data-part="builder-empty-add" onClick={onAddNode} className={BUTTON_CLASS}>
              {t('app.workflow.builder.addNode')}
            </button>
            <button type="button" data-part="builder-empty-templates" onClick={onOpenTemplates} className={BUTTON_CLASS}>
              {t('app.workflow.builder.empty.templates')}
            </button>
          </div>
        ) : (
          <div className="shrink-0">
            <button type="button" data-part="builder-empty-start" onClick={onAddStart} className={PRIMARY_BUTTON_CLASS}>
              {t('app.workflow.builder.palette.addStart')}
            </button>
          </div>
        )}
      </div>
    </div>
  )
}
