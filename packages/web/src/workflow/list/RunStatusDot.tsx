// Run status dot (F3.1/F3.2; design .status-dot): the six-tone dot the shared
// StatusDot primitive cannot cover — `failed` needs the danger red and the
// never-ran state is the hollow outline (ui-workflow R1). Label copy arrives
// from the caller (already localized), keeping this file text-free.
import type { ReactNode } from 'react'

import { RUN_DOT_CLASS, type RunDotTone } from './runStatus.js'

export interface RunStatusDotProps {
  tone: RunDotTone
  /** Accessible name; supply the localized status text (e.g. "完成"). */
  label: string
  className?: string
}

export function RunStatusDot({ tone, label, className }: RunStatusDotProps): ReactNode {
  return (
    <span
      role="img"
      aria-label={label}
      data-tone={tone}
      className={
        'inline-block h-[7px] w-[7px] shrink-0 rounded-full ' +
        RUN_DOT_CLASS[tone] +
        (className === undefined ? '' : ' ' + className)
      }
    />
  )
}
