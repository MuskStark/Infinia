import { useEffect, useId, useRef, useState, type ReactNode, type RefObject } from 'react'
import { ancestorsOf, dirName, listDirectory, parentOf, ROOT_DIR, searchWorkbooks, type PickerRow } from '../browse.js'
import { useExcelBridge } from '../bridge/react.js'
import { dictionary, errorMessage } from '../i18n.js'
import { Alert, ArrowUp, Check, ChevronRight, Folder, Info, Search, Sheet } from '../ui/Icons.js'
import { Popover } from '../ui/Popover.js'
import { useListboxKeys } from '../ui/useListboxKeys.js'
import { formatSize, workbooksCountText } from './view.js'
import type { BrowseApi } from './useBrowse.js'

interface FilePickerProps {
  anchorRef: RefObject<HTMLElement | null>
  currentPath: string
  browse: BrowseApi
  onPick(path: string, size: number | null): void
  onClose(): void
}

/** The file picker under the source field (specs/excel R30, E22): search, 上级, breadcrumb,
 * folders first with their workbook counts, then the direct files, a note line. */
export function FilePicker({ anchorRef, currentPath, browse, onPick, onClose }: FilePickerProps): ReactNode {
  const [dir, setDir] = useState(ROOT_DIR)
  const [query, setQuery] = useState('')
  const listId = useId()
  const activeInitialised = useRef(false)
  const bridge = useExcelBridge()
  const dict = dictionary(bridge.locale)
  const data = browse.data
  const searching = query.trim() !== ''
  const rows = data === null ? [] : searching ? searchWorkbooks(data, query) : listDirectory(data, dir)

  const keys = useListboxKeys({
    count: rows.length,
    onPick: index => {
      const row = rows[index]
      if (row === undefined) return
      if (row.kind === 'directory') setDir(row.path)
      else onPick(row.path, row.size)
    },
    onClose,
  })

  // Fresh data on mount and whenever the folder changes; a search never issues a request.
  // The closures read the cache through refs, so the stable deps keep failed fetches from
  // being retried on every render.
  useEffect(() => {
    browse.loadWorkbooks()
    if (!searching) browse.loadDir(dir)
  }, [dir, searching])

  // The picker opens with the current file highlighted, once the listing is there.
  useEffect(() => {
    if (activeInitialised.current) return
    const index = rows.findIndex(row => row.kind === 'file' && row.path === currentPath)
    if (index >= 0) {
      activeInitialised.current = true
      keys.setActive(index)
    }
  })

  const dirState = browse.dirs[dir]
  const listed = searching || dirState?.status === 'ready'
  // With no project behind it the listing cannot load. Where the host can pick
  // from the computer that is not an error: a grey note, not the red bar (E35).
  const failed = browse.error ?? (dirState?.status === 'error' ? dirState.code : null)
  const noProject = failed === 'WORKSPACE_UNAVAILABLE' && bridge.canPickPath
  const alertText = failed === null || noProject ? null : errorMessage(dict, failed)
  // 「加载中…」 until the listings are there; the cap note replaces the hint while browsing.
  const noteText = noProject
    ? null
    : browse.error !== null
      ? dict['searchNote']
      : data === null || !listed
        ? dict['loading']
        : !searching && data.capped
          ? dict['browseCapped']
          : dict['searchNote']

  const crumb: ReactNode[] = [<button key="root" type="button" onMouseDown={event => event.preventDefault()} onClick={() => setDir(ROOT_DIR)}>{dict['workspaceRoot']}</button>]
  const trail = ancestorsOf(dir)
  for (let index = 1; index < trail.length; index++) {
    const ancestor = trail[index]
    if (ancestor === undefined) break
    const label = dirName(ancestor)
    if (index === trail.length - 1) {
      crumb.push(<i key={`sep-${index}`}>›</i>)
      crumb.push(<span key={`cur-${index}`} className="xl-crumb-cur" aria-current="true">{label}</span>)
    } else {
      crumb.push(<i key={`sep-${index}`}>›</i>)
      crumb.push(<button key={`anc-${index}`} type="button" onMouseDown={event => event.preventDefault()} onClick={() => setDir(ancestor)}>{label}</button>)
    }
  }

  function renderRow(row: PickerRow, index: number): ReactNode {
    const current = row.kind === 'file' && row.path === currentPath
    const className = `xl-prow${current ? ' is-cur' : ''}${index === keys.active ? ' is-hl' : ''}`
    if (row.kind === 'directory') {
      return (
        <div
          key={row.key}
          role="option"
          id={`${listId}-${index}`}
          aria-selected={false}
          className={className}
          onMouseDown={event => event.preventDefault()}
          onClick={() => setDir(row.path)}
        >
          <Folder className="xl-prow-fico" />
          <span className="xl-prow-name">{row.name}</span>
          {row.count > 0 && <span className="xl-mut">{workbooksCountText(dict, row.count)}</span>}
          <ChevronRight />
        </div>
      )
    }
    return (
      <div
        key={row.key}
        role="option"
        id={`${listId}-${index}`}
        aria-selected={current}
        className={className}
        onMouseDown={event => event.preventDefault()}
        onClick={() => onPick(row.path, row.size)}
      >
        <span className="xl-xico"><Sheet /></span>
        <span className="xl-prow-name">{row.name}</span>
        {searching && row.dir !== null && <span className="xl-mut">{row.dir}</span>}
        {row.size !== null && <span className="xl-mut">{formatSize(row.size)}</span>}
        {current && <Check className="xl-prow-check" />}
      </div>
    )
  }

  return (
    <Popover anchorRef={anchorRef} className="xl-picker" label={dict['filePickerLabel']} onClose={onClose}>
      <div className="xl-pick-top">
        <div className="xl-search">
          <Search />
          <input
            role="combobox"
            aria-expanded="true"
            aria-controls={listId}
            aria-activedescendant={keys.activeId(listId)}
            aria-label={dict['searchLabel']}
            placeholder={dict['searchPlaceholder']}
            autoFocus
            value={query}
            onChange={event => setQuery(event.target.value)}
            onKeyDown={keys.onKeyDown}
          />
        </div>
        <button
          type="button"
          className="xl-upbtn"
          disabled={dir === ROOT_DIR}
          onMouseDown={event => event.preventDefault()}
          onClick={() => setDir(parentOf(dir) ?? ROOT_DIR)}
        >
          <ArrowUp />{dict['up']}
        </button>
        <nav className="xl-crumb" aria-label={dict['crumbLabel']}>{crumb}</nav>
      </div>
      {noProject ? (
        <p className="xl-alert xl-alert-info" role="status"><Info /><span>{dict['noWorkspaceCanPick']}</span></p>
      ) : alertText !== null ? (
        <p className="xl-alert" role="alert"><Alert /><span>{alertText}</span></p>
      ) : null}
      {rows.length === 0 && data !== null && listed ? (
        <div className="xl-pempty">
          <Search />
          <span>{searching ? dict['noSearchMatches'] : dict['noWorkbooks']}</span>
        </div>
      ) : (
        <div
          role="listbox"
          id={listId}
          aria-label={dict['filePickerLabel']}
          className={`xl-plist${rows.length === 0 ? ' xl-plist-bare' : ''}`}
        >
          {rows.map(renderRow)}
        </div>
      )}
      {noteText !== null && <p className="xl-pnote"><Search /> <span>{noteText}</span></p>}
    </Popover>
  )
}
