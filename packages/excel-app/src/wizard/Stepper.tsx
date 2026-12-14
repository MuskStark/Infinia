import type { Dispatch, ReactNode } from 'react'
import type { Dictionary } from '../i18n.js'
import type { WizardAction, WizardState } from '../state.js'
import { Check } from '../ui/Icons.js'
import { STEP_KEYS, stepIndex } from './view.js'

interface StepperProps {
  state: WizardState
  dispatch: Dispatch<WizardAction>
  dict: Dictionary
}

/** The four-step bar (specs/excel R29): done steps get a check; only already-walked
 * 选择文件 / 复杂拆分 are clickable, and only while the current step is one of them. */
export function Stepper({ state, dispatch, dict }: StepperProps): ReactNode {
  const current = stepIndex(state.step)
  return (
    <ol className="xl-steps" aria-label={dict['stepsLabel']}>
      {STEP_KEYS.map((key, index) => {
        const done = index < current
        const clickable = done && (current === 1 || current === 2)
        const step = index === 0 ? 'source' : 'split'
        return (
          <li key={key}>
            <button
              type="button"
              className={`xl-step${done ? ' is-done' : ''}`}
              aria-current={index === current ? 'step' : undefined}
              disabled={!clickable}
              onClick={clickable ? () => dispatch({ type: 'go_to', step }) : undefined}
            >
              <span className="xl-step-n" aria-hidden="true">{done ? <Check /> : index + 1}</span>
              <span>{dict[key]}</span>
            </button>
          </li>
        )
      })}
    </ol>
  )
}
