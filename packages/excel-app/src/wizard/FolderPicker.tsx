import { Fragment, useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode, type RefObject } from 'react'
import { ancestorsOf, dirName, joinDir, listFolders, parentOf, ROOT_DIR } from '../browse.js'
import { useExcelBridge } from '../bridge/react.js'
import { dictionary, errorMessage } from '../i18n.js'
import { Alert, ArrowUp, ChevronRight, Folder, Info, Plus } from '../ui/Icons.js'
import { Popover } from '../ui/Popover.js'
import { useListboxKeys } from '../ui/useListboxKeys.js'
import { workbooksCountText } from './view.js'
import type { BrowseApi } from './useBrowse.js'

interface FolderPickerProps {
  anchorRef: RefObject<HTMLElement | null>
  browse: BrowseApi
  onChoose(path: string): void
  onClose(): void
}

/** The output-directory picker under the 输出目录 box (specs/excel R33, E25): 上级, breadcrumb,
 * the subfolder list with its workbook counts, the inline 新建子文件夹 row, the footer. */
export function FolderPicker({ anchorRef, browse, onChoose, onClose }: FolderPickerProps): ReactNode {
  const [dir, setDir] = useState(ROOT_DIR)
  const [virtualRoot, setVirtualRoot] = useState<string | null>(null)
  const [creating, setCreating] = useState(false)
  const [draft, setDraft] = useState('')
  const [nameError, setNameError] = useState(false)
  const listRef = useRef<HTMLDivElement | null>(null)
  const listId = useId()
  const bridge = useExcelBridge()
  const dict = dictionary(bridge.locale)

  const folders = browse.data === null ? [] : listFolders(browse.data, dir)
  const dirState = browse.dirs[dir]
  // With no project behind it the listing cannot load. Where the host can pick
  // from the computer that is not an error: a grey note, not the red bar (E35).
  // Nor is there a project to create a subfolder in.
  const listingError = dirState?.status === 'error' ? dirState.code : null
  const noProject = listingError === 'WORKSPACE_UNAVAILABLE' && bridge.canPickPath
  const creatable = !noProject

  const keys = useListboxKeys({
    count: folders.length + (creatable ? 1 : 0),
    onPick: index => {
      const folder = folders[index]
      if (folder !== undefined) {
        setDir(folder.path)
        return
      }
      if (creatable) startCreating()
    },
    onClose,
  })

  // The listbox holds the focus while the picker is open, also after creating a folder.
  useEffect(() => {
    if (!creating && listRef.current !== null) listRef.current.focus()
  }, [creating])

  // The workbook list feeds the folder counts; a folder created here does not exist yet, so
  // its listing is never fetched.
  useEffect(() => {
    browse.loadWorkbooks()
    if (virtualRoot !== null && (dir === virtualRoot || dir.startsWith(`${virtualRoot}/`))) return
    browse.loadDir(dir)
  }, [dir, virtualRoot])

  function startCreating(): void {
    setCreating(true)
    setDraft('')
    setNameError(false)
  }

  function submitDraft(): void {
    const name = draft.trim()
    if (name === '' || name.includes('/')) {
      setNameError(true)
      return
    }
    const next = joinDir(dir, name)
    if (virtualRoot === null) setVirtualRoot(next)
    setDir(next)
    setCreating(false)
    setDraft('')
    setNameError(false)
  }

  function onDraftKeyDown(event: KeyboardEvent<HTMLInputElement>): void {
    if (event.key === 'Enter') {
      event.preventDefault()
      event.stopPropagation()
      submitDraft()
    } else if (event.key === 'Escape') {
      event.preventDefault()
      event.stopPropagation()
      setCreating(false)
      setDraft('')
    }
  }

  const inVirtual = virtualRoot !== null && (dir === virtualRoot || dir.startsWith(`${virtualRoot}/`))
  const listed = inVirtual || dirState?.status === 'ready'
  const alertText = nameError
    ? dict['invalidFolderName']
    : listingError === null || noProject
      ? null
      : errorMessage(dict, listingError)

  const trail = ancestorsOf(dir)
  return (
    <Popover anchorRef={anchorRef} className="xl-picker xl-picker-folder" label={dict['folderPickerLabel']} onClose={onClose}>
      <div className="xl-pick-top">
        <button
          type="button"
          className="xl-upbtn"
          disabled={dir === ROOT_DIR}
          onMouseDown={event => event.preventDefault()}
          onClick={() => setDir(parentOf(dir) ?? ROOT_DIR)}
        >
          <ArrowUp />{dict['up']}
        </button>
        <nav className="xl-crumb" aria-label={dict['crumbLabel']}>
          <button type="button" onMouseDown={event => event.preventDefault()} onClick={() => setDir(ROOT_DIR)}>
            {dict['workspaceRoot']}
          </button>
          {trail.slice(1).map((ancestor, index) => {
            const label = dirName(ancestor)
            const last = index === trail.length - 2
            return (
              <Fragment key={ancestor}>
                <i>›</i>
                {last ? (
                  <span className="xl-crumb-cur" aria-current="true">{label}</span>
                ) : (
                  <button type="button" onMouseDown={event => event.preventDefault()} onClick={() => setDir(ancestor)}>
                    {label}
                  </button>
                )}
              </Fragment>
            )
          })}
        </nav>
      </div>
      {noProject ? (
        <div className="xl-gap"><p className="xl-alert xl-alert-info" role="status"><Info /><span>{dict['noWorkspaceCanPick']}</span></p></div>
      ) : alertText !== null ? (
        <div className="xl-gap"><p className="xl-alert" role="alert"><Alert /><span>{alertText}</span></p></div>
      ) : null}
      <div
        role="listbox"
        id={listId}
        tabIndex={0}
        aria-label={dict['folderPickerLabel']}
        aria-activedescendant={keys.activeId(listId)}
        className={`xl-plist${folders.length === 0 && !creatable ? ' xl-plist-bare' : ''}`}
        ref={listRef}
        onKeyDown={keys.onKeyDown}
      >
        {folders.map((folder, index) => (
          <div
            key={folder.key}
            role="option"
            id={`${listId}-${index}`}
            aria-selected="false"
            className={`xl-prow${index === keys.active ? ' is-hl' : ''}`}
            onMouseDown={event => event.preventDefault()}
            onClick={() => setDir(folder.path)}
          >
            <Folder className="xl-prow-fico" />
            <span className="xl-prow-name">{folder.name}</span>
            {folder.count > 0 && <span className="xl-mut">{workbooksCountText(dict, folder.count)}</span>}
            <ChevronRight />
          </div>
        ))}
        {creatable && (
          <div
            role="option"
            id={`${listId}-${folders.length}`}
            aria-selected="false"
            className={`xl-prow xl-prow-new${keys.active === folders.length ? ' is-hl' : ''}`}
            onMouseDown={event => event.preventDefault()}
            onClick={startCreating}
          >
            {creating ? (
              <>
                <Folder className="xl-prow-fico" />
                <input
                  className="xl-prow-input"
                  aria-label={dict['newFolderPlaceholder']}
                  placeholder={dict['newFolderPlaceholder']}
                  autoFocus
                  value={draft}
                  onChange={event => {
                    setDraft(event.target.value)
                    setNameError(false)
                  }}
                  onKeyDown={onDraftKeyDown}
                />
              </>
            ) : (
              <>
                <Plus />
                <span className="xl-ph">{dict['newFolder']}</span>
              </>
            )}
          </div>
        )}
      </div>
      {listed && folders.length === 0 && <p className="xl-hint">{dict['noSubdirs']}</p>}
      <div className="xl-pfoot">
        <p className="xl-hint">{dict['folderPickerHint']}</p>
        <button type="button" className="xl-btn xl-btn-sm" onClick={onClose}>{dict['cancel']}</button>
        <button
          type="button"
          className="xl-btn xl-btn-sm xl-btn-primary"
          disabled={dir === ROOT_DIR}
          onClick={() => onChoose(dir)}
        >
          {dict['chooseDir']}
        </button>
      </div>
    </Popover>
  )
}
