// runStatesOf acceptance (card E4): statuses map per step (pending omitted),
// the output becomes JSON text cut at 16 KB, and a failed run's run-level
// error rides on every failed step. Pure — no React.
import { describe, expect, it } from 'vitest'

import { runLiveFromSnapshot, type RunLiveState } from '../../run/useRunLive.js'
import { runStatesOf, stepOutputText, STEP_OUTPUT_LIMIT } from './nodeRunStates.js'
import type { Run } from '@infinia/v2-protocol'

const now = 1_700_000_000_000

function runOf(partial: Partial<Run>): Run {
  return {
    id: 'r_1',
    workflowId: 'w_1',
    status: 'running',
    steps: [],
    startedAt: '2026-12-03T10:00:00Z',
    ...partial,
  }
}

describe('runStatesOf', () => {
  it('maps each non-pending step to its node state; pending steps are omitted', () => {
    const run = runOf({
      steps: [
        { stepId: 'read', status: 'completed', output: { content: 'ok' } },
        { stepId: 'save', status: 'running' },
        { stepId: 'pack', status: 'failed' },
        { stepId: 'lint', status: 'skipped' },
        { stepId: 'later', status: 'pending' },
      ],
    })
    const states = runStatesOf(runLiveFromSnapshot(run, now))
    expect([...states.keys()].sort()).toEqual(['lint', 'pack', 'read', 'save'])
    expect(states.get('read')).toEqual({ status: 'completed', output: '{"content":"ok"}' })
    expect(states.get('save')).toEqual({ status: 'running' })
    expect(states.get('lint')).toEqual({ status: 'skipped' })
  })

  it('quotes the run-level error on every failed step', () => {
    const run = runOf({
      status: 'failed',
      error: { code: 'STEP_FAILED', message: 'step save: exit 3' },
      steps: [
        { stepId: 'read', status: 'completed' },
        { stepId: 'save', status: 'failed' },
        { stepId: 'pack', status: 'failed' },
      ],
    })
    const states = runStatesOf(runLiveFromSnapshot(run, now))
    expect(states.get('save')).toEqual({
      status: 'failed',
      error: 'STEP_FAILED step save: exit 3',
    })
    expect(states.get('pack')).toEqual({
      status: 'failed',
      error: 'STEP_FAILED step save: exit 3',
    })
    expect(states.get('read')).toEqual({ status: 'completed' })
  })

  it('truncates the output text at 16 KB', () => {
    const big = { text: 'x'.repeat(STEP_OUTPUT_LIMIT + 500) }
    const run = runOf({ steps: [{ stepId: 'read', status: 'completed', output: big }] })
    const states = runStatesOf(runLiveFromSnapshot(run, now))
    const state = states.get('read')
    expect(state?.output?.length).toBe(STEP_OUTPUT_LIMIT)
    expect(state?.output?.startsWith('{"text":"xxx')).toBe(true)
  })

  it('answers an empty map without a live run and a step without output has none', () => {
    expect(runStatesOf(null).size).toBe(0)
    const run = runOf({ steps: [{ stepId: 'read', status: 'running' }] })
    const states = runStatesOf(runLiveFromSnapshot(run, now))
    expect(states.get('read')).toEqual({ status: 'running' })
  })
})

describe('stepOutputText', () => {
  it('serializes JSON and reports no cut below the limit', () => {
    expect(stepOutputText({ a: 1 })).toEqual({ text: '{"a":1}', truncated: false })
    expect(stepOutputText(undefined)).toEqual({ text: '', truncated: false })
  })

  it('cuts above the limit and reports the truncation', () => {
    const result = stepOutputText('y'.repeat(STEP_OUTPUT_LIMIT + 1))
    expect(result.truncated).toBe(true)
    expect(result.text.length).toBe(STEP_OUTPUT_LIMIT)
  })
})

describe('live fold parity', () => {
  it('keeps the live-folded outputs the snapshot cannot carry', () => {
    const run = runOf({ steps: [{ stepId: 'save', status: 'running' }] })
    const live: RunLiveState = runLiveFromSnapshot(run, now)
    expect(live.steps.save?.status).toBe('running')
    const states = runStatesOf(live)
    expect(states.get('save')).toEqual({ status: 'running' })
  })
})
