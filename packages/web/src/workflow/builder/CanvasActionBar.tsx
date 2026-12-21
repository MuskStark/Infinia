/*
 * The builder's top-left action bar (card E2): Add node, Undo, Redo, Add
 * sticky note, Fit view, then the warning chips — "{n} node(s) need input"
 * (orange, when any node misses required inputs) and "{n} unconnected
 * starting nodes will run in parallel" (neutral, when more than one
 * non-start node has no incoming edge).
 */
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

const BAR_CLASS =
  'absolute left-3 top-3 z-10 flex items-center gap-1 rounded-[var(--r-md)] border border-[color:var(--border)] bg-[color:var(--bg)] p-1 shadow-[var(--shadow-sm)]'

const BUTTON_CLASS =
  'inline-flex h-7 cursor-pointer items-center gap-1 rounded-[var(--r-sm)] border-0 bg-transparent px-2 text-[length:var(--fs-13)] text-[color:var(--text)] transition-colors hover:bg-[color:var(--bg-hover)] focus-visible:shadow-[var(--focus)] focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-50'

const CHIP_NEED_CLASS =
  'ml-1 inline-flex h-6 items-center rounded-full bg-[color:var(--accent-soft)] px-2 text-[length:var(--fs-12)] text-[color:var(--accent)]'

const CHIP_PARALLEL_CLASS =
  'ml-1 inline-flex h-6 items-center rounded-full bg-[color:var(--bg-muted)] px-2 text-[length:var(--fs-12)] text-[color:var(--text-2)]'

export interface CanvasActionBarProps {
  canUndo: boolean
  canRedo: boolean
  needInput: number
  /** Non-start nodes without an incoming edge; the chip shows above 1. */
  parallelRoots: number
  onAddNode(): void
  onUndo(): void
  onRedo(): void
  onAddNote(): void
  onFitView(): void
}

export function CanvasActionBar(props: CanvasActionBarProps): ReactNode {
  const { t } = useTranslation()
  return (
    <div className={BAR_CLASS} data-part="builder-action-bar">
      <button type="button" data-part="builder-add" onClick={props.onAddNode} className={BUTTON_CLASS}>
        {t('app.workflow.builder.addNode')}
      </button>
      <button
        type="button"
        data-part="builder-undo"
        aria-label={t('app.workflow.builder.undo')}
        title={t('app.workflow.builder.undo')}
        disabled={!props.canUndo}
        onClick={props.onUndo}
        className={BUTTON_CLASS}
      >
        <svg aria-hidden viewBox="0 0 16 16" className="h-4 w-4">
          <path d="M6.5 3.5 3 7l3.5 3.5M3 7h6a4 4 0 0 1 0 8H7" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </button>
      <button
        type="button"
        data-part="builder-redo"
        aria-label={t('app.workflow.builder.redo')}
        title={t('app.workflow.builder.redo')}
        disabled={!props.canRedo}
        onClick={props.onRedo}
        className={BUTTON_CLASS}
      >
        <svg aria-hidden viewBox="0 0 16 16" className="h-4 w-4">
          <path d="M9.5 3.5 13 7l-3.5 3.5M13 7H7a4 4 0 0 0 0 8h2" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </button>
      <button
        type="button"
        data-part="builder-add-note"
        aria-label={t('app.workflow.builder.addNote')}
        title={t('app.workflow.builder.addNote')}
        onClick={props.onAddNote}
        className={BUTTON_CLASS}
      >
        <svg aria-hidden viewBox="0 0 16 16" className="h-4 w-4">
          <path d="M3 3h10v7l-3 3H3V3Z" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinejoin="round" />
        </svg>
      </button>
      <button
        type="button"
        data-part="builder-fit-view"
        aria-label={t('app.workflow.builder.fitView')}
        title={t('app.workflow.builder.fitView')}
        onClick={props.onFitView}
        className={BUTTON_CLASS}
      >
        <svg aria-hidden viewBox="0 0 16 16" className="h-4 w-4">
          <path d="M2 6V2h4M10 2h4v4M14 10v4h-4M6 14H2v-4" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
        </svg>
      </button>
      {props.needInput > 0 ? (
        <span data-part="builder-chip-need-input" data-count={props.needInput} className={CHIP_NEED_CLASS}>
          {t('app.workflow.builder.chip.needInput', { n: props.needInput })}
        </span>
      ) : null}
      {props.parallelRoots > 1 ? (
        <span data-part="builder-chip-parallel" data-count={props.parallelRoots} className={CHIP_PARALLEL_CLASS}>
          {t('app.workflow.builder.chip.parallel', { n: props.parallelRoots })}
        </span>
      ) : null}
    </div>
  )
}
