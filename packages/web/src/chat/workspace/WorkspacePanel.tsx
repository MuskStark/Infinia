/*
 * Workspace details card (card F2.15; card U4 restyled it into the Cherry
 * right-panel card, specs/web R84): the right-hand column of the chat page
 * is a floating rounded card with a「会话详情」header row and a workspace
 * row (folder icon + bound name, or 不使用工作目录 when unbound), above the
 * two tabs —
 *   - 文件: the lazy tree (FileTree); clicking a file opens the in-panel
 *     preview (FilePreview) and reports `onOpenFile`,
 *   - 变更: the change list with per-file / revert-all (ChangesList).
 * An unbound workspace (`workspace === null` or `rootPath === null`) keeps
 * the card chrome but renders only the unbound note — the data hooks then
 * never mount, so no request is fired.
 *
 * Card chrome reference: Cherry Studio AgentSessionDetails (AGPL-3.0,
 * read-only structure reference; the upstream session-details sections are
 * not ported — this repo's card body stays the real files/changes data).
 */
import { useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { Workspace } from '@infinia/v2-protocol'

import { ChangesList } from './ChangesList.js'
import { FilePreview } from './FilePreview.js'
import { FileTree } from './FileTree.js'
import { useWorkspaceFileQuery } from './queries.js'
import { useWorkspacePanelWidth } from './width.js'
import { WorkspaceSessionContext } from './sessionScope.js'

export type WorkspacePanelTab = 'files' | 'changes'

export interface WorkspacePanelProps {
  /** The current app-level binding (R16); `null` rootPath = unbound. */
  workspace: Workspace | null
  /**
   * Current session id (third walkthrough item 1): keys the change rows'
   * per-file diff queries so two sessions never share a cached diff.
   * Optional; bare previews omit it.
   */
  sessionId?: string | null | undefined
  /** Called when the user opens a file row; the panel previews it regardless. */
  onOpenFile?: ((path: string) => void) | undefined
  /**
   * External preview request (F2.7 search-result route): when defined the
   * selection is host-controlled — the preview shows exactly this path
   * (`null` = back to the tree) and file rows only report through
   * `onOpenFile`, so the page can open the panel around the preview.
   * Undefined keeps the selection inside the panel (previous behaviour).
   */
  previewPath?: string | null | undefined
  /** Called on the back button in controlled mode; `null` closes the preview. */
  onPreviewPathChange?: ((path: string | null) => void) | undefined
}

const TAB_BUTTON_CLASS =
  'cursor-pointer rounded-[8px] px-3 py-[5px] text-[length:var(--fs-13)] transition-colors ' +
  'focus-visible:shadow-[var(--focus)] focus-visible:outline-none'

const CARD_BUTTON_CLASS =
  'flex h-[26px] w-[26px] cursor-default items-center justify-center rounded-[var(--r-sm)] border-0 bg-transparent ' +
  'p-0 text-[color:var(--text-3)] opacity-50 [&_svg]:h-4 [&_svg]:w-4'

/** The preview area for the selected file, with the query's load states. */
function PreviewArea({ path, onClose }: { readonly path: string; readonly onClose: () => void }): ReactNode {
  const { t } = useTranslation()
  const file = useWorkspaceFileQuery(path)
  return (
    <div data-part="preview-area" className="flex min-h-0 flex-1 flex-col">
      <div
        data-part="preview-head"
        className="flex flex-none items-center gap-2 border-b border-[color:var(--border)] px-2.5 py-1.5"
      >
        <button
          type="button"
          data-part="preview-back"
          aria-label={t('app.chat.workspace.preview.back')}
          className="cursor-pointer rounded-[6px] border-0 bg-transparent px-1.5 py-[2px] text-[length:var(--fs-12)] text-[color:var(--text-3)] transition-colors hover:bg-[color:var(--bg-hover)] hover:text-[color:var(--text)] focus-visible:shadow-[var(--focus)] focus-visible:outline-none"
          onClick={onClose}
        >
          ‹
        </button>
        <span
          data-part="preview-path"
          title={path}
          className="min-w-0 flex-1 truncate [font-family:var(--mono)] text-[length:var(--fs-12)] text-[color:var(--text-2)]"
        >
          {path}
        </span>
      </div>
      <div data-part="preview-body" className="min-h-0 flex-1 overflow-auto">
        {file.isPending ? (
          <div data-part="preview-loading" role="status" className="px-3 py-2 text-[length:var(--fs-13)] text-[color:var(--text-3)]">
            {t('app.chat.workspace.preview.loading')}
          </div>
        ) : file.isError ? (
          <div data-part="preview-error" role="alert" className="px-3 py-2 text-[length:var(--fs-13)] text-[color:var(--danger)]">
            {t('app.chat.workspace.preview.loadFailed')}
          </div>
        ) : (
          <FilePreview file={file.data} />
        )}
      </div>
    </div>
  )
}

/**
 * The workspace details card. Presentational width/tab/selection state
 * lives here; data comes from the injected Api through the workspace
 * queries. It does not wire itself into the shell — the page mounts it.
 */
export function WorkspacePanel({ workspace, sessionId, onOpenFile, previewPath, onPreviewPathChange }: WorkspacePanelProps): ReactNode {
  const { t } = useTranslation()
  const { width, startResize } = useWorkspacePanelWidth()
  const [tab, setTab] = useState<WorkspacePanelTab>('files')
  const [internalPath, setInternalPath] = useState<string | null>(null)
  const controlled = previewPath !== undefined
  const selectedPath = controlled ? (previewPath ?? null) : internalPath

  const bound = workspace !== null && workspace.rootPath !== null

  const openFile = (path: string): void => {
    // Controlled mode: the host owns the selection and feeds `previewPath`
    // back (it may also open the panel around it — the F2.7 search route).
    if (!controlled) setInternalPath(path)
    setTab('files')
    onOpenFile?.(path)
  }

  const closePreview = (): void => {
    if (controlled) onPreviewPathChange?.(null)
    else setInternalPath(null)
  }

  return (
    <WorkspaceSessionContext value={sessionId ?? undefined}>
    <section
      data-part="workspace-panel"
      data-unbound={bound ? 'false' : 'true'}
      data-tab={tab}
      aria-label={t('app.chat.workspace.aria')}
      style={{ width: `${width}px` }}
      className="relative flex h-full min-h-0 flex-none flex-col p-3"
    >
      <button
        type="button"
        data-part="workspace-resize"
        aria-label={t('app.chat.workspace.resize.aria')}
        onPointerDown={startResize}
        className="absolute top-0 bottom-0 left-0 z-10 w-1.5 cursor-col-resize bg-transparent transition-colors hover:bg-[color:var(--border-strong)] focus-visible:shadow-[var(--focus)] focus-visible:outline-none"
      />
      {/* R84: the Cherry details-card chrome — rounded bordered card with a
          会话详情 header and the workspace row above the real body. */}
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-xl border border-[color:var(--border)] bg-[color:var(--bg)]">
        <div className="flex flex-none items-center gap-1 px-2.5 pb-1 pt-2.5">
          <span data-part="details-title" className="min-w-0 flex-1 truncate text-[length:var(--fs-12)] text-[color:var(--text-2)]">
            {t('app.chat.details.title')}
          </span>
          <button
            type="button"
            data-part="details-more"
            aria-label={t('app.chat.details.more')}
            title={t('app.chat.details.more')}
            disabled
            className={CARD_BUTTON_CLASS}
          >
            <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="currentColor" stroke="none" aria-hidden="true" focusable="false">
              <circle cx="12" cy="5.5" r="1.6" />
              <circle cx="12" cy="12" r="1.6" />
              <circle cx="12" cy="18.5" r="1.6" />
            </svg>
          </button>
        </div>
        <div
          data-part="details-workdir"
          title={bound ? (workspace?.name ?? '') : t('app.chat.workspace.none')}
          className="mx-2 mb-1 flex h-8 flex-none items-center gap-1.5 rounded-[var(--r-sm)] border border-[color:var(--border)] px-2 text-[length:var(--fs-12)] text-[color:var(--text-2)]"
        >
          <span aria-hidden="true" className="[&_svg]:h-3.5 [&_svg]:w-3.5 text-[color:var(--text-3)]">
            {bound ? <FolderGlyph /> : <CircleSlashGlyph />}
          </span>
          <span className="min-w-0 flex-1 truncate">
            {bound ? (workspace?.name ?? t('app.chat.workspace.entry')) : t('app.chat.workspace.none')}
          </span>
          <span aria-hidden="true" className="[&_svg]:h-3 [&_svg]:w-3 text-[color:var(--text-3)]">
            <ChevronDownGlyph />
          </span>
        </div>
        {bound ? (
          <>
            <div
              data-part="workspace-tabs"
              role="tablist"
              aria-label={t('app.chat.workspace.aria')}
              className="flex flex-none gap-0.5 px-2.5"
            >
              <button
                type="button"
                role="tab"
                aria-selected={tab === 'files'}
                data-part="workspace-tab"
                data-tab="files"
                className={`${TAB_BUTTON_CLASS}${tab === 'files' ? ' bg-[color:var(--bg-muted)] font-semibold text-[color:var(--text)]' : ' text-[color:var(--text-2)] hover:bg-[color:var(--bg-hover)]'}`}
                onClick={() => setTab('files')}
              >
                {t('app.chat.workspace.tab.files')}
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={tab === 'changes'}
                data-part="workspace-tab"
                data-tab="changes"
                className={`${TAB_BUTTON_CLASS}${tab === 'changes' ? ' bg-[color:var(--bg-muted)] font-semibold text-[color:var(--text)]' : ' text-[color:var(--text-2)] hover:bg-[color:var(--bg-hover)]'}`}
                onClick={() => setTab('changes')}
              >
                {t('app.chat.workspace.tab.changes')}
              </button>
            </div>
            <div data-part="workspace-body" className="min-h-0 flex-1 overflow-auto p-2.5">
              {tab === 'files' ? (
                selectedPath === null ? (
                  <FileTree selectedPath={selectedPath} onOpenFile={openFile} />
                ) : (
                  <PreviewArea path={selectedPath} onClose={closePreview} />
                )
              ) : (
                <ChangesList sessionId={sessionId} />
              )}
            </div>
          </>
        ) : (
          <div data-part="workspace-body" className="min-h-0 flex-1 overflow-auto p-2.5">
            <span data-part="workspace-unbound">{t('app.chat.workspace.unbound')}</span>
          </div>
        )}
      </div>
    </section>
    </WorkspaceSessionContext>
  )
}

/** Local glyphs (same geometry as chat/layout/icons.tsx). */
function FolderGlyph(): ReactNode {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.75} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
      <path d="M3.5 7.5c0-1.1.9-2 2-2h4l2 2.5h7c1.1 0 2 .9 2 2v8c0 1.1-.9 2-2 2h-13c-1.1 0-2-.9-2-2v-10.5Z" />
    </svg>
  )
}

function CircleSlashGlyph(): ReactNode {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.75} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
      <circle cx="12" cy="12" r="8.25" />
      <path d="M6.3 6.3l11.4 11.4" />
    </svg>
  )
}

function ChevronDownGlyph(): ReactNode {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.5} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
      <path d="m7 10 5 5 5-5" />
    </svg>
  )
}
