// Card V-H (specs/web R154): the run step's awaiting-approval circle and
// badge wear the warning soft pair, not the brand accent; running keeps the
// info tone and failed keeps danger. Class assertions only — jsdom has no
// paint (the card U-A/V-E precedent).
import { cleanup, render } from '@testing-library/react'
import { afterEach, beforeAll, describe, expect, it } from 'vitest'

import { initI18n } from '../../i18n/index.js'
import { RunSteps, type RunStepDisplay } from './RunSteps.js'

beforeAll(async () => {
  await initI18n()
})

afterEach(cleanup)

const STEP: RunStepDisplay = {
  stepId: 'st_1',
  index: 1,
  label: '保存文件',
  status: 'completed',
  awaitingApproval: false,
  outputLine: '',
  durationLabel: '',
  pulse: false,
}

function badgeOf(status: string): HTMLElement {
  const badge = document.querySelector(`[data-part="run-step-badge"][data-status="${status}"]`)
  if (!badge) throw new Error(`no run-step-badge for ${status}`)
  return badge as HTMLElement
}

function circleOf(stepId: string): HTMLElement {
  const step = document.querySelector(`[data-part="run-step"][data-step-id="${stepId}"]`)
  const circle = step?.querySelector('span[aria-hidden="true"]')
  if (!circle) throw new Error(`no number circle for ${stepId}`)
  return circle as HTMLElement
}

describe('run step status colours (card V-H · R154)', () => {
  it('an awaiting step wears the warning soft pair on both circle and badge, never the accent', () => {
    render(
      <RunSteps
        steps={[{ ...STEP, status: 'running', awaitingApproval: true }]}
        currentStepId="st_1"
        approvalCards={null}
      />,
    )
    expect(badgeOf('awaiting-approval').getAttribute('data-status')).toBe('awaiting-approval')
    expect(badgeOf('awaiting-approval').className).toContain('bg-[color:var(--warning-soft)]')
    expect(badgeOf('awaiting-approval').className).toContain('text-[color:var(--warning)]')
    expect(badgeOf('awaiting-approval').className).not.toContain('--accent')
    expect(circleOf('st_1').className).toContain('bg-[color:var(--warning-soft)]')
    expect(circleOf('st_1').className).toContain('text-[color:var(--warning)]')
    expect(circleOf('st_1').className).not.toContain('--accent')
  })

  it('running keeps the info pair and failed keeps danger when nothing is awaiting', () => {
    render(
      <RunSteps
        steps={[{ ...STEP, status: 'running' }, { ...STEP, stepId: 'st_2', index: 2, status: 'failed' }]}
        currentStepId={null}
        approvalCards={null}
      />,
    )
    expect(badgeOf('running').className).toContain('bg-[color:var(--info-soft)]')
    expect(badgeOf('running').className).toContain('text-[color:var(--info)]')
    expect(badgeOf('failed').className).toContain('bg-[color:var(--danger-soft)]')
    expect(badgeOf('failed').className).toContain('text-[color:var(--danger)]')
    expect(circleOf('st_1').className).toContain('bg-[color:var(--info-soft)]')
    expect(circleOf('st_2').className).toContain('bg-[color:var(--danger-soft)]')
  })
})
