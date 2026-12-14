/*
 * Lazy file tree (card F2.15, 设计 screens.css `.tree`). The root listing is
 * one request with no `path`; an expanded directory mounts a TreeLevel that
 * requests exactly that directory, so children are only fetched on expand.
 * A level whose page carries a `nextCursor` shows the truncated hint — the
 * panel does not page through silently.
 */
import { useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { TreeNode } from '@infinia/v2-protocol'

import { useWorkspaceTreeQuery } from './queries.js'

export interface FileTreeProps {
  /** Currently opened file path, highlighted with `aria-current`. */
  selectedPath: string | null
  /** Fired on a file row click; the panel owns the preview. */
  onOpenFile(path: string): void
}

interface LevelProps {
  /** `null` requests the root listing (no `path` query param). */
  dirPath: string | null
  depth: number
  selectedPath: string | null
  onOpenFile(path: string): void
}

const ROW_CLASS =
  'flex w-full cursor-pointer items-center gap-1.5 rounded-[6px] py-[3px] pr-1.5 text-left ' +
  'text-[length:var(--fs-13)] text-[color:var(--text)] transition-colors ' +
  'hover:bg-[color:var(--bg-hover)] focus-visible:shadow-[var(--focus)] focus-visible:outline-none'

function ChevronIcon({ open }: { open: boolean }): ReactNode {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 16 16"
      className={`h-3.5 w-3.5 flex-none text-[color:var(--text-3)] transition-transform${open ? ' rotate-90' : ''}`}
    >
      <path d="M6 4l4 4-4 4" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  )
}

function FileIcon(): ReactNode {
  return (
    <svg aria-hidden="true" viewBox="0 0 16 16" className="h-3.5 w-3.5 flex-none text-[color:var(--text-3)]">
      <path
        d="M4.5 2.5h4.2L12 5.8v7.7h-7.5z M8.7 2.5v3.3H12"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.2"
        strokeLinejoin="round"
      />
    </svg>
  )
}

interface RowProps {
  node: TreeNode
  depth: number
  selectedPath: string | null
  onOpenFile(path: string): void
}

function TreeRow({ depth, node, onOpenFile, selectedPath }: RowProps): ReactNode {
  const [expanded, setExpanded] = useState(false)
  const rowStyle = { paddingLeft: `${8 + depth * 14}px` }

  if (node.kind === 'dir') {
    return (
      <>
        <button
          type="button"
          data-part="tree-row"
          data-kind="dir"
          data-path={node.path}
          aria-expanded={expanded}
          className={ROW_CLASS}
          onClick={() => setExpanded((value) => !value)}
          style={rowStyle}
        >
          <ChevronIcon open={expanded} />
          <span data-part="tree-name">{node.name}</span>
          <span className="ml-auto text-[length:var(--fs-12)] text-[color:var(--text-3)]">{node.childCount}</span>
        </button>
        {expanded ? (
          <div data-part="tree-children">
            <TreeLevel depth={depth + 1} dirPath={node.path} onOpenFile={onOpenFile} selectedPath={selectedPath} />
          </div>
        ) : null}
      </>
    )
  }

  const selected = selectedPath === node.path
  return (
    <button
      type="button"
      data-part="tree-row"
      data-kind="file"
      data-path={node.path}
      aria-current={selected ? 'true' : undefined}
      className={`${ROW_CLASS}${selected ? ' bg-[color:var(--accent-soft)]' : ''}`}
      onClick={() => onOpenFile(node.path)}
      style={rowStyle}
    >
      <FileIcon />
      <span data-part="tree-name" className="truncate">
        {node.name}
      </span>
    </button>
  )
}

function TreeLevel({ dirPath, depth, selectedPath, onOpenFile }: LevelProps): ReactNode {
  const { t } = useTranslation()
  const listing = useWorkspaceTreeQuery(dirPath)

  if (listing.isPending) {
    return (
      <div data-part="tree-loading" role="status" className="px-2 py-1 text-[length:var(--fs-13)] text-[color:var(--text-3)]">
        {t('app.chat.workspace.tree.loading')}
      </div>
    )
  }
  if (listing.isError) {
    return (
      <div data-part="tree-error" role="alert" className="px-2 py-1 text-[length:var(--fs-13)] text-[color:var(--danger)]">
        {t('app.chat.workspace.tree.loadFailed')}
      </div>
    )
  }

  const { items, nextCursor } = listing.data
  return (
    <>
      {items.length === 0 ? (
        <div data-part="tree-empty" className="px-2 py-1 text-[length:var(--fs-13)] text-[color:var(--text-3)]">
          {t('app.chat.workspace.tree.empty')}
        </div>
      ) : (
        items.map((node) => (
          <TreeRow
            depth={depth}
            key={node.path}
            node={node}
            onOpenFile={onOpenFile}
            selectedPath={selectedPath}
          />
        ))
      )}
      {nextCursor !== null ? (
        <div
          data-part="tree-truncated"
          className="px-2 py-1 text-[length:var(--fs-12)] text-[color:var(--text-3)]"
        >
          {t('app.chat.workspace.tree.truncated')}
        </div>
      ) : null}
    </>
  )
}

/** The 文件 tab body: the workspace tree, fetched level by level. */
export function FileTree({ selectedPath, onOpenFile }: FileTreeProps): ReactNode {
  return (
    <div data-part="file-tree" className="text-[length:var(--fs-13)]">
      <TreeLevel depth={0} dirPath={null} onOpenFile={onOpenFile} selectedPath={selectedPath} />
    </div>
  )
}
