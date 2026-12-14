import { useState, type ReactNode } from 'react'
import { Chat, CheckCircle, Refresh, Sheet } from '../ui/Icons.js'
import { doneSummaryText, sheetCountText, tellAssistantText, type StepProps } from './view.js'

/** 执行 (specs/excel R34): the indeterminate run view, then the done summary with the file table. */
export function RunStep({ state, dispatch, bridge, dict }: StepProps): ReactNode {
  const [told, setTold] = useState(false)
  const [busy, setBusy] = useState(false)

  if (state.step === 'running' || state.split === null) {
    return (
      <div className="xl-run" role="status">
        <span className="xl-spin" aria-hidden="true" />
        <span>{dict['splitting']}</span>
        <span className="xl-hint">{dict['runningHint']}</span>
      </div>
    )
  }

  const split = state.split

  async function tell(): Promise<void> {
    if (busy) return
    setBusy(true)
    try {
      await bridge.tellAssistant(tellAssistantText(state, dict))
      setTold(true)
    } catch {
      // The user declined the draft — show nothing else.
    } finally {
      setBusy(false)
    }
  }

  return (
    <section>
      <div className="xl-ok" role="status">
        <span className="xl-okc"><CheckCircle /></span>
        <div>
          <b>{dict['doneTitle']}</b>
          <span>{doneSummaryText(dict, split.fileCount)} </span>
          <code title={split.outputDir}>{split.outputDir}</code>
        </div>
      </div>
      <div className="xl-table xl-files">
        <table>
          <tbody>
            {split.files.map(file => {
              const known = state.estimate?.files.find(candidate => candidate.name === file)
              return (
                <tr key={file}>
                  <td>
                    <span className="xl-file"><span className="xl-xico xl-xico-sm"><Sheet /></span><span className="xl-grow">{file}</span></span>
                  </td>
                  <td className="xl-num xl-mut">{known === undefined ? '' : sheetCountText(dict, known.sheetCount)}</td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
      <div className="xl-foot">
        <button type="button" className="xl-btn" onClick={() => dispatch({ type: 'again' })}>
          <Refresh />{dict['splitAgain']}
        </button>
        <button type="button" className="xl-btn xl-btn-primary" disabled={busy} onClick={() => void tell()}>
          <Chat />{dict['tellAssistant']}
        </button>
      </div>
      {told && <p role="status" className="xl-hint">{dict['toldAssistant']}</p>}
    </section>
  )
}
