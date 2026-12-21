import { describe, expect, it } from 'vitest'
import type { Run } from '@infinia/v2-protocol'

import type { RunLiveState } from '../run/useRunLive.js'
import { mergeRunSnapshot } from './useBuilderRun.js'

const running: RunLiveState = {
  status: 'running',
  currentStep: null,
  steps: { a: { status: 'running', output: undefined, startedAtMs: 10, durationMs: null } },
  error: null,
  approvals: [],
}

const failedRun: Run = {
  id: 'r_1',
  workflowId: 'w_1',
  status: 'failed',
  sandbox: 'workspace-write',
  trigger: 'manual',
  input: {},
  steps: [
    { stepId: 'a', status: 'failed' },
    { stepId: 'b', status: 'skipped' },
  ],
  error: { code: 'STEP_FAILED', message: 'step a: boom' },
} as unknown as Run

describe('mergeRunSnapshot', () => {
  it('finishes a fold whose run ended before the subscription opened', () => {
    const next = mergeRunSnapshot(running, failedRun)
    expect(next.status).toBe('failed')
    expect(next.error?.message).toBe('step a: boom')
    expect(next.steps.a?.status).toBe('failed')
    expect(next.steps.a?.startedAtMs).toBe(10)
    expect(next.steps.b?.status).toBe('skipped')
  })

  it('never undoes a step or status a live event already finished', () => {
    const done: RunLiveState = {
      ...running,
      status: 'completed',
      steps: { a: { status: 'completed', output: undefined, startedAtMs: 10, durationMs: 5 } },
    }
    const next = mergeRunSnapshot(done, failedRun)
    expect(next.status).toBe('completed')
    expect(next.steps.a?.status).toBe('completed')
    expect(next.steps.b?.status).toBe('skipped')
  })
})
