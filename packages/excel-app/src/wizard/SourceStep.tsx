import { useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import type { ToolResult } from '../bridge/result.js'
import { errorMessage } from '../i18n.js'
import { parseSheets } from '../parse.js'
import { Alert, ChevronDown, Computer, Sheet } from '../ui/Icons.js'
import { usePressWhilePickerOpen } from '../ui/usePressWhilePickerOpen.js'
import { FilePicker } from './FilePicker.js'
import { formatSize, type StepProps } from './view.js'

/** 选择文件 (specs/excel R30): the read-only field, its file picker, manual entry, the error line. */
export function SourceStep({ state, dispatch, bridge, dict, browse }: StepProps): ReactNode {
  const [pickerOpen, setPickerOpen] = useState(false)
  const [manual, setManual] = useState(false)
  const [draft, setDraft] = useState(state.sourcePath)
  const anchorRef = useRef<HTMLDivElement | null>(null)
  const fieldRef = useRef<HTMLButtonElement | null>(null)
  const requested = useRef<string | null>(null)
  const nativeRef = useRef<HTMLButtonElement | null>(null)
  const reading = state.step === 'reading'
  usePressWhilePickerOpen(pickerOpen, nativeRef, pickFromComputer)

  function analyze(path: string, size: number | null): void {
    dispatch({ type: 'pick_source', path, size })
    requested.current = path
    void bridge.analyze(path).then((result: ToolResult) => {
      if (requested.current !== path) return
      requested.current = null
      if (result.ok) {
        const sheets = parseSheets(result.data)
        if (sheets !== null) dispatch({ type: 'analyze_ok', path, sheets })
        else dispatch({ type: 'analyze_fail', code: 'ERROR_GENERIC' })
      } else {
        dispatch({ type: 'analyze_fail', code: result.code })
      }
    })
  }

  function pick(path: string, size: number | null): void {
    closePicker()
    analyze(path, size)
  }

  function closePicker(): void {
    setPickerOpen(false)
    fieldRef.current?.focus()
  }

  function openPicker(): void {
    if (!reading) setPickerOpen(true)
  }

  function onFieldKeyDown(event: KeyboardEvent<HTMLButtonElement>): void {
    if (event.key === 'ArrowDown' || event.key === 'Enter') {
      event.preventDefault()
      openPicker()
    }
  }

  /** R36: the host opens the system dialog; a chosen file is read like one picked from the list. */
  function pickFromComputer(): void {
    closePicker()
    void bridge.pickPath('file').then(path => {
      if (path !== null) analyze(path, null)
    })
  }

  function read(): void {
    const path = draft.trim()
    if (path === '') return
    dispatch({ type: 'set_source_text', path })
    analyze(path, null)
  }

  const size = state.sourceSize
  // A failed read shows the alert (with the manual-entry link) in place of the hint line.
  const failed = state.error !== null && state.step === 'source'

  function toggleManual(): void {
    setDraft(state.sourcePath)
    setManual(!manual)
  }
  return (
    <section>
      <div className="xl-label" id="xl-source-label">{dict['sourceLabel']}</div>
      <div className="xl-pickrow">
        <div className="xl-anchor" ref={anchorRef}>
          <button
            type="button"
            ref={fieldRef}
            className="xl-field"
            aria-labelledby="xl-source-label xl-source-text"
            aria-haspopup="listbox"
            aria-expanded={pickerOpen}
            disabled={reading}
            title={state.sourcePath}
            onClick={() => (pickerOpen ? closePicker() : openPicker())}
            onKeyDown={onFieldKeyDown}
          >
            {reading ? (
              <>
                <span className="xl-spin xl-spin-sm" aria-hidden="true" />
                <span>{dict['reading']}</span>
              </>
            ) : state.sourcePath === '' ? (
              <>
                <Sheet />
                <span className="xl-grow xl-ph">{dict['sourcePlaceholder']}</span>
              </>
            ) : (
              <>
                <span className="xl-xico"><Sheet /></span>
                <span className="xl-grow" id="xl-source-text">{state.sourcePath}</span>
                {size !== null && <span className="xl-mut">{formatSize(size)}</span>}
              </>
            )}
            <span className="xl-chev"><ChevronDown /></span>
          </button>
          {pickerOpen && <FilePicker anchorRef={anchorRef} currentPath={state.sourcePath} browse={browse} onPick={pick} onClose={closePicker} />}
        </div>
        {/* R36 再修订: the entry sits on the step, in plain sight — not inside the picker. */}
        {bridge.canPickPath && (
          <button
            type="button"
            ref={nativeRef}
            className="xl-btn"
            data-part="native-file-pick"
            disabled={reading}
            onClick={pickFromComputer}
          >
            <Computer />
            {dict['pickFromComputer']}
          </button>
        )}
      </div>
      {failed && state.error !== null ? (
        <p className="xl-alert" role="alert">
          <Alert />
          <span>{errorMessage(dict, state.error)}</span>
          {manual ? null : (
            <button type="button" className="xl-link" onClick={toggleManual}>{dict['manualLink']}</button>
          )}
        </p>
      ) : null}
      {manual && (
        <div className="xl-manual">
          <input
            className="xl-input"
            aria-label={dict['pathLabel']}
            placeholder={dict['pathPlaceholder']}
            value={draft}
            onChange={event => setDraft(event.target.value)}
            onKeyDown={event => {
              if (event.key === 'Escape') setManual(false)
            }}
          />
          <button type="button" className="xl-btn" disabled={draft.trim() === ''} onClick={read}>{dict['read']}</button>
        </div>
      )}
      {failed ? null : (
        <p className="xl-hint">
          {dict['sourceHint']}{' '}
          <button type="button" className="xl-link" onClick={toggleManual}>
            {manual ? dict['pickLink'] : dict['manualLink']}
          </button>
        </p>
      )}
    </section>
  )
}
