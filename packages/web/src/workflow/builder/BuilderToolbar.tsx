/*
 * The builder toolbar (card E2, the original's 66px band): left = the 34×34
 * accent-tinted icon tile, the bold workflow name, the small subtitle
 * "N nodes · Unsaved changes / Saved" (notes excluded from N) with the
 * orange dot when unsaved; the back arrow leads the row; right = Runs (pressed while
 * the runs panel is open), Workflow settings, Save workflow (disabled while
 * saving or clean) and the primary Test run — which reads Cancel while a run
 * streams and cancels it, and is disabled when the graph has no executable
 * node. Buttons stay text buttons; user-facing copy lives in i18n.
 *
 * The immersive builder (ui-workflow R41) renders no app shell, so this row
 * is the window's first row: on macOS the traffic lights own its left end (the
 * leading inset is measured by `useDesktopChrome`, specs/web R122), Windows /
 * Linux keep the self-drawn controls' strip free on the right, and the whole
 * row drags the frameless window except its two interactive groups.
 */
import type { CSSProperties, ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import { titleBandDragStyle, titleBandNoDragStyle, useDesktopChrome } from '../../desktop/desktopChrome.js'
import { BuilderShell } from './BuilderShell.js'
import type { BuilderPanel } from './contracts.js'

export interface BuilderToolbarProps {
  name: string
  /** Non-note node count. */
  nodeCount: number
  dirty: boolean
  saving: boolean
  panel: BuilderPanel
  /** A watched run is streaming: the primary button cancels it. */
  runActive: boolean
  /** False when the graph has no executable node (tool/llm). */
  canTestRun: boolean
  onBack(): void
  onToggleRuns(): void
  onOpenSettings(): void
  onSave(): void
  onTestRun(): void
  onCancelRun(): void
}

const TOOLBAR_CLASS =
  'flex h-[66px] shrink-0 items-center gap-2 border-b-[0.5px] border-[color:var(--border)] bg-[color:var(--bg)] px-4'

const TILE_CLASS =
  'grid h-[34px] w-[34px] shrink-0 place-items-center rounded-[var(--r-sm)] bg-[color:var(--accent-soft)] text-[color:var(--accent)]'

const TEXT_BUTTON_CLASS =
  'inline-flex h-8 cursor-pointer items-center rounded-[var(--r-md)] border-0 bg-transparent px-2.5 text-[length:var(--fs-13)] text-[color:var(--text)] transition-colors hover:bg-[color:var(--bg-hover)] focus-visible:shadow-[var(--focus)] focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-50'

const PRIMARY_BUTTON_CLASS =
  'inline-flex h-8 cursor-pointer items-center rounded-[var(--r-md)] border border-[color:var(--accent)] bg-[color:var(--accent)] px-3 text-[length:var(--fs-13)] font-semibold text-[color:var(--text-on-accent)] hover:brightness-95 focus-visible:shadow-[var(--focus)] focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-50'

const TOOLBAR_GROUP_GAP_PX = 12

/** The first row's corner insets: the lights' reserve (plus a gap) leads, the self-drawn controls' strip trails. */
function useFirstRowStyle(): CSSProperties {
  const { desktop, tabStripInsets } = useDesktopChrome()
  return {
    ...titleBandDragStyle(),
    paddingLeft: desktop && tabStripInsets.leading !== null ? `calc(${tabStripInsets.leading} + ${String(TOOLBAR_GROUP_GAP_PX)}px)` : undefined,
    paddingRight: desktop && tabStripInsets.trailing !== null ? `calc(${tabStripInsets.trailing} + ${String(TOOLBAR_GROUP_GAP_PX)}px)` : undefined,
  }
}

/**
 * The loading and failed states' first row (R41): with no rail behind it, the
 * page must still offer the way back, under the same corner insets.
 */
export function BuilderBackRow({ onBack }: { onBack(): void }): ReactNode {
  const { t } = useTranslation()
  return (
    <header data-part="builder-toolbar" className={TOOLBAR_CLASS} style={useFirstRowStyle()}>
      <span style={titleBandNoDragStyle()}>
        <button
          type="button"
          data-part="builder-back"
          aria-label={t('app.workflow.builder.back')}
          title={t('app.workflow.builder.back')}
          onClick={onBack}
          className={TEXT_BUTTON_CLASS}
        >
          <svg aria-hidden viewBox="0 0 16 16" className="h-4 w-4">
            <path d="M10 3 5 8l5 5" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </button>
      </span>
    </header>
  )
}

/**
 * The builder's loading and failed states (R41): the first row with the way
 * back — with no rail behind it, the page must still offer it — over a
 * centred line. A failed read offers the retry.
 */
export function BuilderLoadState({
  workflowId,
  onBack,
  message,
  onRetry,
}: {
  workflowId: string
  onBack(): void
  /** The state's line; an error when `onRetry` is given. */
  message: string
  onRetry?(): void
}): ReactNode {
  const { t } = useTranslation()
  const body =
    onRetry === undefined ? (
      <p data-part="builder-loading" className="text-[length:var(--fs-13)] text-[color:var(--text-3)]">
        {message}
      </p>
    ) : (
      <div
        data-part="builder-error"
        className="rounded-[var(--r-md)] border border-[color:var(--danger)] bg-[color:var(--danger-soft)] px-3 py-2 text-[length:var(--fs-13)] text-[color:var(--danger)]"
      >
        {message}
        <button
          type="button"
          data-part="builder-retry"
          onClick={onRetry}
          className="ml-2 h-6 cursor-pointer rounded-[var(--r-sm)] border border-[color:var(--border-strong)] bg-[color:var(--bg)] px-2 text-[length:var(--fs-12)] text-[color:var(--text)]"
        >
          {t('app.workflow.list.retry')}
        </button>
      </div>
    )
  return (
    <BuilderShell workflowId={workflowId} toolbar={<BuilderBackRow onBack={onBack} />}>
      <div className="flex h-full items-center justify-center p-6">{body}</div>
    </BuilderShell>
  )
}

export function BuilderToolbar(props: BuilderToolbarProps): ReactNode {
  const { t } = useTranslation()
  return (
    <header className={TOOLBAR_CLASS} data-part="builder-toolbar" style={useFirstRowStyle()}>
      {/* The back arrow leads the row, as in the original builder. */}
      <span className="flex min-w-0 items-center gap-2" style={titleBandNoDragStyle()}>
      <button
        type="button"
        data-part="builder-back"
        aria-label={t('app.workflow.builder.back')}
        title={t('app.workflow.builder.back')}
        onClick={props.onBack}
        className={TEXT_BUTTON_CLASS}
      >
        <svg aria-hidden viewBox="0 0 16 16" className="h-4 w-4">
          <path d="M10 3 5 8l5 5" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </button>
      <span className={TILE_CLASS} aria-hidden>
        <svg viewBox="0 0 16 16" width="18" height="18">
          <path d="M8 2.5v11M2.5 8h11" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
        </svg>
      </span>
      <span className="min-w-0">
        <span data-part="builder-title" className="block truncate text-[length:var(--fs-15)] font-semibold leading-tight text-[color:var(--text)]">
          {props.name}
        </span>
        <span className="flex items-center gap-1.5 text-[length:var(--fs-12)] leading-tight text-[color:var(--text-3)]">
          <span data-part="builder-subtitle">
            {props.dirty
              ? t('app.workflow.builder.subtitle.unsaved', { n: props.nodeCount })
              : t('app.workflow.builder.subtitle.saved', { n: props.nodeCount })}
          </span>
          {props.dirty ? (
            <span data-part="builder-dirty-dot" role="img" aria-label={t('app.workflow.builder.subtitle.unsaved', { n: props.nodeCount })} className="h-2 w-2 rounded-full bg-[color:var(--accent)]" />
          ) : null}
        </span>
      </span>
      </span>
      <span className="ml-auto flex shrink-0 items-center gap-1" style={titleBandNoDragStyle()}>
        <button
          type="button"
          data-part="builder-runs"
          aria-pressed={props.panel === 'runs'}
          onClick={props.onToggleRuns}
          className={TEXT_BUTTON_CLASS + (props.panel === 'runs' ? ' bg-[color:var(--accent-soft)] font-medium text-[color:var(--accent)]' : '')}
        >
          {t('app.workflow.builder.runs')}
        </button>
        <button type="button" data-part="builder-settings" onClick={props.onOpenSettings} className={TEXT_BUTTON_CLASS}>
          {t('app.workflow.builder.settings')}
        </button>
        <button
          type="button"
          data-part="builder-save"
          disabled={props.saving || !props.dirty}
          onClick={props.onSave}
          className={TEXT_BUTTON_CLASS}
        >
          {props.saving ? t('app.workflow.builder.saving') : t('app.workflow.builder.save')}
        </button>
        {props.runActive ? (
          <button type="button" data-part="builder-cancel-run" onClick={props.onCancelRun} className={PRIMARY_BUTTON_CLASS}>
            {t('app.workflow.builder.cancelRun')}
          </button>
        ) : (
          <button
            type="button"
            data-part="builder-test-run"
            disabled={!props.canTestRun}
            onClick={props.onTestRun}
            className={PRIMARY_BUTTON_CLASS}
          >
            {t('app.workflow.builder.testRun')}
          </button>
        )}
      </span>
    </header>
  )
}
