import { useEffect, useRef, useState, type ReactNode } from 'react'
import { buildPlan, checkedSheets, splitValidationError } from '../plan.js'
import { errorMessage, format } from '../i18n.js'
import { parseEstimate } from '../parse.js'
import { defaultChoice, type SheetChoice } from '../state.js'
import type { SheetInfo } from '../types.js'
import { Alert, Sheet } from '../ui/Icons.js'
import { Checkbox } from '../ui/Checkbox.js'
import { Select, type SelectOption } from '../ui/Select.js'
import { columnLabel, formatSize, sheetCountText, splitByLabel, type StepProps } from './view.js'

const COLUMN_PREFIX = 'col:'

/** 复杂拆分 (specs/excel R31, R32): the source strip, the sheet table, the prefix, the footer. */
export function SplitStep({ state, dispatch, bridge, dict }: StepProps): ReactNode {
  const [busy, setBusy] = useState(false)
  const checkedCount = checkedSheets(state).length
  const total = state.sheets.length
  const all = checkedCount === total && total > 0
  const mixed = checkedCount > 0 && checkedCount < total
  // The user may leave the step while the estimate is in flight; its answer must not move the wizard then.
  const alive = useRef(true)
  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
    }
  }, [])

  function optionsFor(sheet: SheetInfo): SelectOption[] {
    const options: SelectOption[] = [{ value: 'whole', label: dict['whole'], hint: dict['wholeHint'] }]
    for (const column of sheet.columns) {
      options.push({
        value: `${COLUMN_PREFIX}${column.index}`,
        label: column.header === '' ? format(dict['columnFallback'], { n: column.index + 1 }) : format(dict['columnOption'], { column: column.header }),
        group: dict['columnGroup'],
      })
    }
    options.push({ value: 'copyAll', label: dict['copyAll'] })
    return options
  }

  function valueFor(choice: SheetChoice): string | null {
    if (!choice.checked) return null
    if (choice.kind === 'whole') return 'whole'
    if (choice.kind === 'column') return `${COLUMN_PREFIX}${choice.column}`
    return 'copyAll'
  }

  function changeKind(sheet: string, selected: string): void {
    if (selected === 'whole') {
      dispatch({ type: 'set_kind', sheet, kind: 'whole' })
    } else if (selected === 'copyAll') {
      dispatch({ type: 'set_kind', sheet, kind: 'copyAll' })
    } else {
      dispatch({ type: 'set_kind', sheet, kind: 'column', column: Number(selected.slice(COLUMN_PREFIX.length)) })
    }
  }

  async function next(): Promise<void> {
    const error = splitValidationError(state)
    if (error !== null) {
      dispatch({ type: 'split_invalid', code: error })
      return
    }
    const plan = buildPlan(state)
    if (plan === null) return
    setBusy(true)
    try {
      const result = await bridge.estimate(plan)
      if (!alive.current) return
      if (result.ok) {
        const estimate = parseEstimate(result.data)
        if (estimate !== null) dispatch({ type: 'estimate_ok', estimate })
        else dispatch({ type: 'estimate_fail', code: 'ERROR_GENERIC' })
      } else {
        dispatch({ type: 'estimate_fail', code: result.code })
      }
    } finally {
      setBusy(false)
    }
  }

  return (
    <section>
      <div className="xl-src xl-gap">
        <span className="xl-xico"><Sheet /></span>
        <b className="xl-src-name" title={state.sourcePath}>{state.sourcePath}</b>
        <span className="xl-mut">
          {sheetCountText(dict, state.sheets.length)}
          {state.sourceSize !== null ? ` · ${formatSize(state.sourceSize)}` : ''}
        </span>
        <span className="xl-grow" />
        <button type="button" className="xl-quiet" onClick={() => dispatch({ type: 'go_to', step: 'source' })}>
          {dict['changeSource']}
        </button>
      </div>
      {state.error !== null && (
        <div className="xl-gap"><p className="xl-alert" role="alert"><Alert /><span>{errorMessage(dict, state.error)}</span></p></div>
      )}
      <div className="xl-rowh">
        <span className="xl-label">{dict['sheetsLabel']}</span>
        <span className="xl-hint">{format(dict['selectedCount'], { n: checkedCount, total })}</span>
      </div>
      <div className="xl-table xl-split">
        <table>
          <thead>
            <tr>
              <th scope="col">
                <Checkbox label={dict['selectAll']} checked={all} mixed={mixed} onChange={checked => dispatch({ type: 'check_all', checked })} />
              </th>
              <th scope="col">{dict['nameTh']}</th>
              <th scope="col">{dict['splitByTh']}</th>
              <th scope="col" className="xl-ctr">{dict['headerRowTh']}</th>
            </tr>
          </thead>
          <tbody>
            {state.sheets.map(sheet => {
              const choice = state.choices[sheet.name] ?? defaultChoice()
              return (
                <tr key={sheet.name} className={choice.checked ? undefined : 'is-off'}>
                  <td>
                    <Checkbox
                      label={sheet.name}
                      checked={choice.checked}
                      onChange={checked => dispatch({ type: 'set_checked', sheet: sheet.name, checked })}
                    />
                  </td>
                  <td><span className="xl-sheet" title={sheet.name}>{sheet.name}</span></td>
                  <td>
                    <Select
                      label={`${dict['splitByTh']} · ${sheet.name}`}
                      value={valueFor(choice)}
                      noneLabel={dict['skipped']}
                      options={optionsFor(sheet)}
                      selectedLabel={splitByLabel(dict, choice, sheet.columns)}
                      onChange={selected => changeKind(sheet.name, selected)}
                    />
                  </td>
                  <td className="xl-ctr">
                    {choice.checked && choice.kind === 'column' ? (
                      <input
                        className="xl-input xl-input-num"
                        type="text"
                        inputMode="numeric"
                        aria-label={`${dict['headerRowTh']} · ${sheet.name}`}
                        value={choice.headerRow}
                        onChange={event => dispatch({ type: 'set_header_row', sheet: sheet.name, value: event.target.value })}
                      />
                    ) : (
                      <span className="xl-dash">—</span>
                    )}
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
      <div className="xl-two">
        <div>
          <div className="xl-label">{dict['filePrefixLabel']}<span className="xl-lnote">{dict['optional']}</span></div>
          <input
            className="xl-input"
            aria-label={dict['filePrefixLabel']}
            value={state.filePrefix}
            onChange={event => dispatch({ type: 'set_file_prefix', value: event.target.value })}
          />
        </div>
        <p className="xl-hint">{dict['filePrefixHint']}</p>
      </div>
      <div className="xl-foot">
        <p className="xl-hint">{dict['uncheckedHint']}</p>
        <button type="button" className="xl-btn" onClick={() => dispatch({ type: 'go_to', step: 'source' })}>{dict['back']}</button>
        <button type="button" className="xl-btn xl-btn-primary" disabled={busy} onClick={() => void next()}>
          {busy ? dict['loading'] : dict['next']}
        </button>
      </div>
    </section>
  )
}
