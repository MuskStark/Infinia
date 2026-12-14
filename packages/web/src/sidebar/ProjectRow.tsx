/*
 * One project group of the list bar (specs/web R111/R112, card P3): the
 * project row (name + collapse chevron + hover「⋯」menu with 新建对话 /
 * 复制目录路径 / 重命名 / 删除), the always-visible「＋ 新对话」row beneath
 * it, and the project's sessions rendered by the parent (SessionRow, R82
 * anatomy unchanged). `project: null` renders the R112 未归属对话 group —
 * collapsible like a project, but without the project menu (there is no
 * project to copy/rename/delete) and its 新对话 row resolves the session
 * default (R114).
 *
 * Behaviour reference: ZCode's project sidebar (behaviour taken from the
 * card description; no ZCode renderer was read). Row styling follows the
 * Cherry-derived column (AGPL-3.0 ported baseline, SessionRow).
 */
import { useTranslation } from 'react-i18next'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@infinia/v2-ui'
import type { Project } from '@infinia/v2-protocol'

import { ChevronRightIcon, MoreIcon, NewSessionIcon } from './icons.js'

export interface ProjectRowProps {
  /** The project; `null` renders the R112 未归属对话 group row. */
  project: Project | null
  expanded: boolean
  onToggle: () => void
  /** R114: create-or-reuse an empty session (project id, or null = default resolution). */
  onNewSession: () => void
  onCopyPath: () => void
  onRename: () => void
  onDelete: () => void
}

/**
 * Group header row (card U-A, Cherry `ResourceListGroups.tsx` /
 * `resourceListLayout.ts`): 32px tall, 13px normal-weight title in `--text`
 * — was 28px / 12px medium `--text-2`.
 */
const ROW_CLASS =
  'flex h-8 w-full items-center gap-1 rounded-[var(--r-sm)] border-0 bg-transparent px-1.5 text-left ' +
  'text-[length:var(--fs-13)] font-normal text-[color:var(--text)] transition-colors ' +
  'focus-visible:shadow-[var(--focus)] focus-visible:outline-none'

const NEW_ROW_CLASS =
  'flex h-7 w-full items-center gap-1.5 rounded-[var(--r-sm)] border-0 bg-transparent px-1.5 py-0 text-left ' +
  'text-[length:var(--fs-12)] text-[color:var(--text-3)] transition-colors hover:bg-[color:var(--bg-hover)] hover:text-[color:var(--text)] ' +
  'cursor-pointer focus-visible:shadow-[var(--focus)] focus-visible:outline-none [&_svg]:h-3.5 [&_svg]:w-3.5'

const MENU_BUTTON_CLASS =
  'flex h-[22px] w-[22px] cursor-pointer items-center justify-center rounded-[var(--r-sm)] border-0 bg-transparent ' +
  'p-0 text-[color:var(--text-3)] opacity-0 transition-opacity hover:bg-[color:var(--bg-hover)] hover:text-[color:var(--text)] ' +
  'focus-visible:opacity-100 focus-visible:shadow-[var(--focus)] focus-visible:outline-none group-hover/project:opacity-100 [&_svg]:h-3.5 [&_svg]:w-3.5'

const DELETE_ITEM_CLASS =
  'text-[color:var(--danger)] data-[highlighted]:text-[color:var(--danger)] focus:text-[color:var(--danger)]'

export function ProjectRow({
  project,
  expanded,
  onToggle,
  onNewSession,
  onCopyPath,
  onRename,
  onDelete,
}: ProjectRowProps) {
  const { t } = useTranslation()
  const name = project === null ? t('app.sidebar.project.unassigned') : project.name

  return (
    <>
      <div data-part="project-row-line" className="group/project relative flex items-center">
        <button
          type="button"
          data-part="project-row"
          aria-expanded={expanded}
          onClick={onToggle}
          title={project === null ? undefined : project.directory}
          className={`${ROW_CLASS} min-w-0 flex-1 cursor-pointer hover:bg-[color:var(--bg-hover)]`}
        >
          {/* Card U-A (Cherry `ResourceListGroups.tsx` chevron): one 14px
              glyph, hidden until the row is hovered or focused, rotated 90°
              while expanded (assert the classes; jsdom has no hover). */}
          <span
            aria-hidden="true"
            data-part="project-chevron"
            className={
              'flex-none text-[color:var(--text-3)] [&_svg]:h-3.5 [&_svg]:w-3.5 transition-transform duration-150 ' +
              'opacity-0 group-hover/project:opacity-100 group-focus-within/project:opacity-100 ' +
              (expanded ? 'rotate-90' : '')
            }
          >
            <ChevronRightIcon />
          </span>
          <span className="min-w-0 flex-1 truncate">{name}</span>
        </button>
        {project !== null ? (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <button
                type="button"
                data-part="project-menu"
                aria-label={t('app.sidebar.project.more')}
                title={t('app.sidebar.project.more')}
                onClick={(event) => event.stopPropagation()}
                className={`${MENU_BUTTON_CLASS} absolute right-1`}
              >
                <MoreIcon />
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start">
              <DropdownMenuItem data-part="project-menu-new-session" onSelect={onNewSession}>
                {t('app.sidebar.project.menu.newSession')}
              </DropdownMenuItem>
              <DropdownMenuItem data-part="project-menu-copy-path" onSelect={onCopyPath}>
                {t('app.sidebar.project.menu.copyPath')}
              </DropdownMenuItem>
              <DropdownMenuItem data-part="project-menu-rename" onSelect={onRename}>
                {t('app.sidebar.project.menu.rename')}
              </DropdownMenuItem>
              <DropdownMenuItem className={DELETE_ITEM_CLASS} data-part="project-menu-delete" onSelect={onDelete}>
                {t('app.sidebar.project.menu.delete')}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        ) : null}
      </div>
      {expanded ? (
        <button
          type="button"
          data-part="project-new-session"
          data-testid="project-new-session"
          onClick={onNewSession}
          className={NEW_ROW_CLASS}
        >
          <span aria-hidden="true">
            <NewSessionIcon />
          </span>
          <span className="truncate">{t('app.sidebar.project.newSession')}</span>
        </button>
      ) : null}
    </>
  )
}
