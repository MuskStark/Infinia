/*
 * The builder's floating panels, run dialog and save alert (card E2): which
 * panel is open follows `BuilderPanel` — at most one (the original's one-rail
 * rule). The panels render E3's inspectors / E4's run parts through the
 * contracts' props; the shell owns only the chrome (FloatingPanel) and the
 * wiring.
 */
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import type { JsonValue, Run, Workflow } from '@infinia/v2-protocol'
import type { EditorDocumentData } from '../canvas/document.js'
import type { NodePatch } from '../canvas/operations.js'
import type { RunLiveState } from '../run/useRunLive.js'
import type { BuilderContext, BuilderIssue, BuilderPanel, PaletteItem } from './contracts.js'
import { FloatingPanel } from './FloatingPanel.js'
import NodeInspector from './inspector/NodeInspector.js'
import SettingsDrawer from './inspector/SettingsDrawer.js'
import StartInspector from './inspector/StartInspector.js'
import { Palette } from './Palette.js'
import RunDialog from './run/RunDialog.js'
import RunsPanel from './run/RunsPanel.js'

export interface BuilderPanelsProps {
  panel: BuilderPanel
  /** The width of the open AI 协作 column (0 when closed): right-hand panels move into it. */
  closePanel(): void
  openPalette(): void
  paletteFocus: number
  paletteItems: readonly PaletteItem[]
  startExists: boolean
  onAddItem(item: PaletteItem): void
  onAddStart(): void

  ctx: BuilderContext
  doc: EditorDocumentData
  workflow: Workflow
  selectedId: string | null
  dirty: boolean
  saving: boolean

  patchNode(id: string, patch: NodePatch): void
  replaceNode(id: string, next: JsonValue): void
  deleteNode(id: string): void
  focusNode(id: string): void
  applyDoc(next: EditorDocumentData): void
  onSave(): void
  onDeleteWorkflow(): void
  onEditJson(): void

  /** The watched live run; null before the first run of this session. */
  live: RunLiveState | null
  liveRunId: string | null
  canCancel: boolean
  history: readonly Run[]
  historyLoading: boolean
  hasMoreHistory: boolean
  onStartRun(): void
  onCancelRun(runId: string): void
  onResume(runId: string): void
  onWatch(runId: string): void
  onLoadMoreHistory(): void
  onOpenTriggers(): void

  runDialogOpen: boolean
  onStarted(runId: string): void
  closeRunDialog(): void

  saveIssues: readonly BuilderIssue[]
  onDismissSaveIssues(): void
}

export function BuilderPanels(props: BuilderPanelsProps): ReactNode {
  const { t } = useTranslation()
  const close = props.closePanel
  return (
    <>
      {props.panel === 'palette' ? (
        <FloatingPanel side="left" part="builder-palette" title={t('app.workflow.builder.palette.title')} onClose={close}>
          <Palette
            items={props.paletteItems}
            startExists={props.startExists}
            focusRequest={props.paletteFocus}
            onAdd={props.onAddItem}
            onAddStart={props.onAddStart}
            onClose={close}
          />
        </FloatingPanel>
      ) : null}
      {props.panel === 'node' && props.selectedId !== null ? (
        <FloatingPanel side="right" part="builder-panel-node" title={t('app.workflow.builder.panel.node')} onClose={close}>
          <NodeInspector
            ctx={props.ctx}
            doc={props.doc}
            nodeId={props.selectedId}
            runState={props.ctx.runStates.get(props.selectedId)}
            onPatch={props.patchNode}
            onReplaceNode={props.replaceNode}
            onDelete={props.deleteNode}
            onFocusNode={props.focusNode}
            onClose={close}
          />
        </FloatingPanel>
      ) : null}
      {props.panel === 'start' ? (
        <FloatingPanel side="right" part="builder-panel-start" title={t('app.workflow.builder.panel.start')} onClose={close}>
          <StartInspector ctx={props.ctx} doc={props.doc} onApplyDoc={props.applyDoc} onClose={close} />
        </FloatingPanel>
      ) : null}
      {props.panel === 'settings' ? (
        <FloatingPanel side="right" part="builder-panel-settings" title={t('app.workflow.builder.panel.settings')} onClose={close}>
          <SettingsDrawer
            workflow={props.workflow}
            doc={props.doc}
            dirty={props.dirty}
            saving={props.saving}
            onApplyDoc={props.applyDoc}
            onSave={props.onSave}
            onDeleteWorkflow={props.onDeleteWorkflow}
            onEditJson={props.onEditJson}
            onClose={close}
          />
        </FloatingPanel>
      ) : null}
      {props.panel === 'runs' ? (
        <FloatingPanel side="right" part="builder-panel-runs" title={t('app.workflow.builder.panel.runs')} onClose={close}>
          <RunsPanel
            ctx={props.ctx}
            workflow={props.workflow}
            live={props.live}
            liveRunId={props.liveRunId}
            history={props.history}
            historyLoading={props.historyLoading}
            hasMoreHistory={props.hasMoreHistory}
            canCancel={props.canCancel}
            onStartRun={props.onStartRun}
            onCancelRun={props.onCancelRun}
            onResume={props.onResume}
            onWatch={props.onWatch}
            onLoadMoreHistory={props.onLoadMoreHistory}
            onOpenTriggers={props.onOpenTriggers}
            onClose={close}
          />
        </FloatingPanel>
      ) : null}
      {props.runDialogOpen ? (
        <RunDialog
          ctx={props.ctx}
          workflow={props.workflow}
          doc={props.doc}
          onStarted={props.onStarted}
          onClose={props.closeRunDialog}
        />
      ) : null}
      {props.saveIssues.length > 0 ? <SaveAlert issues={props.saveIssues} onDismiss={props.onDismissSaveIssues} /> : null}
    </>
  )
}

/** The red top-centre overlay listing the save's 422 diagnostics (closable). */
function SaveAlert({ issues, onDismiss }: { issues: readonly BuilderIssue[]; onDismiss(): void }): ReactNode {
  const { t } = useTranslation()
  return (
    <div
      data-part="builder-save-alert"
      role="alert"
      className="absolute left-1/2 top-3 z-30 w-[420px] -translate-x-1/2 rounded-[var(--r-md)] border border-[color:var(--danger)] bg-[color:var(--danger-soft)] px-3 py-2 text-[length:var(--fs-13)] text-[color:var(--danger)] shadow-[var(--shadow-md)]"
    >
      <div className="flex items-center gap-2">
        <span className="min-w-0 flex-1 font-semibold">{t('app.workflow.builder.save.errors', { n: issues.length })}</span>
        <button
          type="button"
          data-part="builder-save-alert-close"
          aria-label={t('app.common.close')}
          onClick={onDismiss}
          className="cursor-pointer border-0 bg-transparent text-[color:var(--danger)]"
        >
          <svg aria-hidden viewBox="0 0 16 16" className="h-3.5 w-3.5">
            <path d="m4 4 8 8M12 4l-8 8" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
          </svg>
        </button>
      </div>
      <ul className="mt-1 list-disc pl-4">
        {issues.map((issue, at) => (
          <li key={`${issue.code}:${String(at)}`}>
            {issue.code} {issue.message}
          </li>
        ))}
      </ul>
    </div>
  )
}
