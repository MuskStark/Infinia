import { useRef, useState, type ReactNode } from 'react'
import { buildPlan, checkedSheets, outputValidationError, summaryParts } from '../plan.js'
import { errorMessage, format } from '../i18n.js'
import { parseSplit } from '../parse.js'
import { Alert, Browse, Computer, Folder, Sheet } from '../ui/Icons.js'
import { usePressWhilePickerOpen } from '../ui/usePressWhilePickerOpen.js'
import { fileCountText, columnLabel, type StepProps } from './view.js'
import { FolderPicker } from './FolderPicker.js'

const MAX_LISTED_FILES = 500

/** 输出预览 (specs/excel R33): the file count with tags, the sentence, the output directory
 * with its folder picker, the estimate table, the footer. */
export function PreviewStep({ state, dispatch, bridge, dict, browse }: StepProps): ReactNode {
  const [pickerOpen, setPickerOpen] = useState(false)
  const anchorRef = useRef<HTMLDivElement | null>(null)
  const browseRef = useRef<HTMLButtonElement | null>(null)
  const nativeRef = useRef<HTMLButtonElement | null>(null)
  const estimate = state.estimate
  usePressWhilePickerOpen(pickerOpen, nativeRef, pickFolderFromComputer)

  if (estimate === null) return null

  function choose(path: string): void {
    dispatch({ type: 'set_output_dir', value: `${path}/` })
    closePicker()
  }

  function closePicker(): void {
    setPickerOpen(false)
    browseRef.current?.focus()
  }

  /** R36: the host opens the system dialog; a chosen folder becomes the output directory. */
  function pickFolderFromComputer(): void {
    closePicker()
    void bridge.pickPath('directory').then(path => {
      if (path !== null) choose(path)
    })
  }

  async function start(): Promise<void> {
    const invalid = outputValidationError(state)
    if (invalid !== null) {
      dispatch({ type: 'output_invalid', code: invalid })
      return
    }
    const plan = buildPlan(state)
    if (plan === null) return
    const trimmed = state.outputDir.trim()
    dispatch({ type: 'split_start', outputDir: trimmed })
    try {
      const result = await bridge.split(plan, trimmed)
      if (result.ok) {
        const split = parseSplit(result.data)
        if (split !== null) dispatch({ type: 'split_ok', split })
        else dispatch({ type: 'split_fail', code: 'ERROR_GENERIC' })
      } else {
        dispatch({ type: 'split_fail', code: result.code })
      }
    } catch {
      dispatch({ type: 'split_fail', code: 'SPLIT_FAILED' })
    }
  }

  const parts: string[] = []
  for (const { sheet, choice } of checkedSheets(state)) {
    if (choice.kind === 'whole') {
      parts.push(format(dict['partWhole'], { sheet: sheet.name }))
    } else if (choice.kind === 'column') {
      const column = sheet.columns.find(candidate => candidate.index === choice.column)
      const label = columnLabel(dict, column ?? { index: choice.column ?? 0, header: '' })
      parts.push(format(dict['partColumn'], { sheet: sheet.name, column: label }))
    } else {
      parts.push(format(dict['partCopyAll'], { sheet: sheet.name }))
    }
  }
  const sentence = `${parts.join(dict['partSeparator'])}${dict['partEnd']}`
  const summary = summaryParts(state)
  const listed = estimate.files.slice(0, MAX_LISTED_FILES)

  return (
    <section>
      <div className="xl-sum">
        <b>{fileCountText(dict, estimate.fileCount)}</b>
        {summary.column.length > 0 && <span className="xl-tag">{format(dict['tagColumn'], { n: summary.column.length })}</span>}
        {summary.whole.length > 0 && <span className="xl-tag">{format(dict['tagWhole'], { n: summary.whole.length })}</span>}
        {summary.copyAll.length > 0 && <span className="xl-tag">{format(dict['tagCopyAll'], { n: summary.copyAll.length })}</span>}
      </div>
      <p className="xl-hint">{sentence}</p>
      <div className="xl-label">{dict['outputDirLabel']}</div>
      <div className="xl-outdir">
        <div className="xl-anchor xl-input xl-input-icon" ref={anchorRef}>
          <Folder />
          <input
            id="xl-output-dir"
            className="xl-input-native"
            aria-label={dict['outputDirLabel']}
            value={state.outputDir}
            onChange={event => dispatch({ type: 'set_output_dir', value: event.target.value })}
          />
          {pickerOpen && <FolderPicker anchorRef={anchorRef} browse={browse} onChoose={choose} onClose={closePicker} />}
        </div>
        <button
          type="button"
          ref={browseRef}
          className="xl-btn"
          aria-haspopup="listbox"
          aria-expanded={pickerOpen}
          onClick={() => setPickerOpen(!pickerOpen)}
        >
          <Browse />{dict['browse']}
        </button>
        {/* R36 再修订: the entry sits on the row, in plain sight — not inside the picker. */}
        {bridge.canPickPath && (
          <button
            type="button"
            ref={nativeRef}
            className="xl-btn"
            data-part="native-folder-pick"
            onClick={pickFolderFromComputer}
          >
            <Computer />
            {dict['pickFolderFromComputer']}
          </button>
        )}
      </div>
      <p className="xl-hint">{dict['outputDirHint']}</p>
      {state.error !== null && (
        <div className="xl-gap"><p className="xl-alert" role="alert"><Alert /><span>{errorMessage(dict, state.error)}</span></p></div>
      )}
      <div className="xl-rowh">
        <span className="xl-label">{dict['outputFilesLabel']}<span className="xl-lnote">{format(dict['listedCount'], { n: listed.length })}</span></span>
      </div>
      <div className="xl-table">
        <table>
          <thead>
            <tr>
              <th scope="col">{dict['fileTh']}</th>
              <th scope="col" className="xl-num">{dict['sheetsTh']}</th>
              <th scope="col" className="xl-num">{dict['rowsTh']}</th>
            </tr>
          </thead>
          <tbody>
            {listed.map(file => (
              <tr key={file.name}>
                <td>
                  <span className="xl-file"><span className="xl-xico xl-xico-sm"><Sheet /></span><span className="xl-grow">{file.name}</span></span>
                </td>
                <td className="xl-num">{file.sheetCount}</td>
                <td className="xl-num">{file.rows}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {estimate.truncated && <p className="xl-hint">{dict['truncatedNote']}</p>}
      <div className="xl-foot">
        <p className="xl-hint">{dict['previewHint']}</p>
        <button type="button" className="xl-btn" onClick={() => dispatch({ type: 'go_to', step: 'split' })}>{dict['back']}</button>
        <button type="button" className="xl-btn xl-btn-primary" onClick={() => void start()}>{dict['startSplit']}</button>
      </div>
    </section>
  )
}
