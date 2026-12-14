import { describe, expect, it } from 'vitest'

import { FakeSubagentPort } from './subagent.js'

describe('FakeSubagentPort', () => {
  it('starts runs and settles them as completed or failed', async () => {
    const subagents = new FakeSubagentPort()
    const run = subagents.start({ prompt: 'summarize the repo', label: 'summarizer' })
    expect(subagents.starts).toEqual([{ prompt: 'summarize the repo', label: 'summarizer' }])
    expect(run.id).toBe('sa_1')

    subagents.complete('sa_1', 'done: 3 modules')
    await expect(run.wait()).resolves.toEqual({ kind: 'completed', summary: 'done: 3 modules' })

    const failing = subagents.start({ prompt: 'explode' })
    subagents.fail('sa_2', { code: 'UPSTREAM_MODEL', message: 'provider 500' })
    await expect(failing.wait()).resolves.toEqual({
      kind: 'failed',
      error: { code: 'UPSTREAM_MODEL', message: 'provider 500' },
    })
  })

  it('resolves cancel and only settles a run once', async () => {
    const subagents = new FakeSubagentPort()
    const run = subagents.start({ prompt: 'long task' })
    const waiter = run.wait()
    await run.cancel()
    await expect(waiter).resolves.toEqual({ kind: 'cancelled' })
    await expect(run.wait()).resolves.toEqual({ kind: 'cancelled' })

    subagents.complete(run.id, 'late finish')
    await expect(run.wait()).resolves.toEqual({ kind: 'cancelled' })
    expect(subagents.outcomeOf(run.id)).toEqual({ kind: 'cancelled' })
  })

  it('aborts an individual waiter without settling the run', async () => {
    const subagents = new FakeSubagentPort()
    const run = subagents.start({ prompt: 'task' })
    const controller = new AbortController()
    const patient = run.wait()
    const impatient = run.wait({ signal: controller.signal })
    controller.abort()
    await expect(impatient).resolves.toEqual({ kind: 'cancelled' })
    subagents.complete(run.id, 'still finished')
    await expect(patient).resolves.toEqual({ kind: 'completed', summary: 'still finished' })
  })
})
