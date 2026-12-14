import { useReducer, useState, type ReactNode } from 'react'
import type { BridgeClient, InitialCall } from '../bridge/client.js'
import { useExcelBridge } from '../bridge/react.js'
import { dictionary } from '../i18n.js'
import { parseSheets } from '../parse.js'
import { initialWizardState, reducer, type WizardAction, type WizardState } from '../state.js'
import { PopoverFrame } from '../ui/Popover.js'
import { PreviewStep } from './PreviewStep.js'
import { RunStep } from './RunStep.js'
import { SourceStep } from './SourceStep.js'
import { SplitStep } from './SplitStep.js'
import { Stepper } from './Stepper.js'
import { useBrowse } from './useBrowse.js'

interface Settled {
  ready: boolean
  initial: InitialCall | null
  applied: boolean
}

/** The host-replayed pair (S-07 R27): an analyze call preselects the source; everything else is ignored. */
function startupAction(bridge: BridgeClient): WizardAction | null {
  const initial = bridge.initial ?? null
  if (initial === null || !bridge.ready || initial.tool !== 'analyze') return null
  const path = initial.input['path']
  if (typeof path !== 'string') return null
  const result = initial.result
  if (result === null) return null
  if (result.ok) {
    const sheets = parseSheets(result.data)
    return sheets === null ? null : { type: 'initial_analyze', path, sheets }
  }
  return { type: 'initial_analyze_fail', path, code: result.code }
}

export function Wizard(): ReactNode {
  const bridge = useExcelBridge()
  const dict = dictionary(bridge.locale)
  const browse = useBrowse(bridge)
  const [state, dispatch] = useReducer(reducer, null, () => {
    const action = startupAction(bridge)
    return action === null ? initialWizardState : reducer(initialWizardState, action)
  })
  const [settled, setSettled] = useState<Settled>(() => ({
    ready: bridge.ready,
    initial: bridge.initial ?? null,
    applied: startupAction(bridge) !== null,
  }))

  // Startup: an analyze pair replayed by the host is applied once — during render (React's
  // adjusting-state pattern) so effects see the settled step, whether it was recorded before
  // the mount or arrives right after the handshake.
  const currentInitial = bridge.initial ?? null
  if (settled.ready !== bridge.ready || settled.initial !== currentInitial) {
    const next: Settled = { ready: bridge.ready, initial: currentInitial, applied: settled.applied }
    if (bridge.ready && !next.applied && state.step === 'source' && state.analyzedSource === null) {
      const action = startupAction(bridge)
      if (action !== null) {
        next.applied = true
        dispatch(action)
      }
    }
    setSettled(next)
  }

  if (!bridge.ready) {
    return <p role="status" className="xl-status">{dict['connecting']}</p>
  }

  const props = { state, dispatch, bridge, dict, browse }
  return (
    <PopoverFrame steps={<Stepper state={state} dispatch={dispatch} dict={dict} />}>
      {state.step === 'source' || state.step === 'reading' ? <SourceStep {...props} /> : null}
      {state.step === 'split' ? <SplitStep {...props} /> : null}
      {state.step === 'preview' ? <PreviewStep {...props} /> : null}
      {state.step === 'running' || state.step === 'done' ? <RunStep {...props} /> : null}
    </PopoverFrame>
  )
}
