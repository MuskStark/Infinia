import { describe, expect, it } from 'vitest'

import { FakeClock } from '@infinia/v2-protocol'

import { EMAIL_JOB_KEEP_MS, EMAIL_JOB_LOG_RING_SIZE, EmailJobRegistry } from './email-jobs.js'
import type { EmailJobRun } from './email-jobs.js'

/**
 * The in-memory archive job registry (specs/mail R28): the RUNNING →
 * DONE/FAILED/CANCELLED state machine, cancel as a cancel bit the run
 * observes through its signal, the cursor-drained log ring with
 * `droppedLogs`, the frozen `elapsedMs`, and the 30-minute keep window that
 * sweeps finished jobs.
 */

function deferred(): { promise: Promise<void>; resolve: () => void; reject: (error: unknown) => void } {
  let resolve!: () => void
  let reject!: (error: unknown) => void
  const promise = new Promise<void>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

/** One macrotask tick: `start` launches the run on a later microtask. */
function tick(): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, 0)
  })
}

/**
 * A run that settles only once its signal fires — including the case where
 * the signal already fired before the run's first line executed.
 */
function abortWaitingRun(mode: 'resolve' | 'reject') {
  return async (job: EmailJobRun): Promise<void> =>
    await new Promise<void>((settled, rejected) => {
      if (job.signal.aborted) {
        if (mode === 'reject') rejected(new Error('the mail call was aborted'))
        else settled()
        return
      }
      job.signal.addEventListener(
        'abort',
        () => {
          if (mode === 'reject') rejected(new Error('the mail call was aborted'))
          else settled()
        },
        { once: true },
      )
    })
}

describe('EmailJobRegistry state machine (R28)', () => {
  it('answers RUNNING, then DONE with the result and a frozen elapsedMs', async () => {
    const clock = new FakeClock(10_000)
    const jobs = new EmailJobRegistry(clock)
    const gate = deferred()
    const jobId = jobs.start('archive', async (job) => {
      await gate.promise
      job.setResult({ newArchived: 2, skippedDuplicates: 1, failures: 0 })
    })
    const running = jobs.status(jobId)
    expect(running).toMatchObject({ jobId, status: 'RUNNING', done: false })
    expect(running?.error).toBeUndefined()
    expect(running?.cursor).toBe(0)
    clock.advance(500)
    gate.resolve()
    await jobs.settled(jobId)
    const done = jobs.status(jobId)
    expect(done).toMatchObject({
      jobId,
      status: 'DONE',
      done: true,
      elapsedMs: 500,
      result: { newArchived: 2, skippedDuplicates: 1, failures: 0 },
    })
    expect(jobs.status(jobId)?.elapsedMs).toBe(500) // frozen at finish
    expect(jobs.status(jobId)?.error).toBeUndefined()
  })

  it('answers FAILED with the run error when the run rejects uncancelled', async () => {
    const jobs = new EmailJobRegistry(new FakeClock())
    const gate = deferred()
    const jobId = jobs.start('archive', async () => {
      await gate.promise
    })
    gate.reject(new Error('IMAP_FOLDER_UNKNOWN: Unknown IMAP folder: Nope'))
    await jobs.settled(jobId)
    expect(jobs.status(jobId)).toMatchObject({
      status: 'FAILED',
      done: true,
      error: 'IMAP_FOLDER_UNKNOWN: Unknown IMAP folder: Nope',
    })
    expect(jobs.status(jobId)?.result).toBeUndefined()
  })

  it('cancel aborts the signal and lands CANCELLED however the run settles', async () => {
    const jobs = new EmailJobRegistry(new FakeClock())
    const rejecting = jobs.start('archive', abortWaitingRun('reject'))
    const resolving = jobs.start('archive', abortWaitingRun('resolve'))
    await tick() // let both runs attach their abort listeners
    expect(jobs.cancel(rejecting)).toBe(true)
    expect(jobs.cancel(resolving)).toBe(true)
    await Promise.all([jobs.settled(rejecting), jobs.settled(resolving)])
    expect(jobs.status(rejecting)?.status).toBe('CANCELLED')
    expect(jobs.status(resolving)?.status).toBe('CANCELLED')
    // A second cancel — or one for an unknown id — comes too late.
    expect(jobs.cancel(rejecting)).toBe(false)
    expect(jobs.cancel('no-such-job')).toBe(false)
  })

  it('marks a run that returns after cancel as CANCELLED and drops its partial result', async () => {
    const jobs = new EmailJobRegistry(new FakeClock())
    let observedAbort = false
    const jobId = jobs.start('archive', async (job) => {
      job.setResult({ newArchived: 1, skippedDuplicates: 0, failures: 0 })
      await abortWaitingRun('resolve')(job)
      observedAbort = job.signal.aborted
    })
    await tick()
    jobs.cancel(jobId)
    await jobs.settled(jobId)
    expect(observedAbort).toBe(true)
    const view = jobs.status(jobId)
    expect(view?.status).toBe('CANCELLED')
    expect(view?.result).toBeUndefined()
  })

  it('answers null for an unknown jobId (the caller turns it into JOB_NOT_FOUND)', () => {
    const jobs = new EmailJobRegistry(new FakeClock())
    expect(jobs.status('no-such-job')).toBeNull()
  })
})

describe('EmailJobRegistry log cursor (R28)', () => {
  it('drains the lines after the cursor and advances it', async () => {
    const jobs = new EmailJobRegistry(new FakeClock())
    const gate = deferred()
    const jobId = jobs.start('archive', async (job) => {
      for (const line of ['1/? new=1 skipped=0 failed=0', '2/? new=2 skipped=0 failed=0', '3/? new=3 skipped=0 failed=0']) {
        job.log(line)
      }
      await gate.promise
    })
    await tick()
    expect(jobs.status(jobId)).toMatchObject({ cursor: 3, droppedLogs: 0 })
    expect(jobs.status(jobId)?.logs).toEqual([
      '1/? new=1 skipped=0 failed=0',
      '2/? new=2 skipped=0 failed=0',
      '3/? new=3 skipped=0 failed=0',
    ])
    expect(jobs.status(jobId, 1)?.logs).toEqual(['2/? new=2 skipped=0 failed=0', '3/? new=3 skipped=0 failed=0'])
    expect(jobs.status(jobId, 1)?.cursor).toBe(3)
    expect(jobs.status(jobId, 3)?.logs).toEqual([])
    gate.resolve()
    await jobs.settled(jobId)
    expect(jobs.status(jobId, 3)?.logs).toEqual([])
    expect(jobs.status(jobId, 3)?.cursor).toBe(3)
  })

  it('keeps a bounded ring and counts the lines dropped from its front', async () => {
    const jobs = new EmailJobRegistry(new FakeClock(), { ringSize: 3 })
    expect(EMAIL_JOB_LOG_RING_SIZE).toBeGreaterThan(3) // the real default is much larger
    const gate = deferred()
    const jobId = jobs.start('archive', async (job) => {
      for (let index = 1; index <= 5; index += 1) job.log(`line-${index}`)
      await gate.promise
    })
    await tick()
    const lagging = jobs.status(jobId, 0)
    expect(lagging?.logs).toEqual(['line-3', 'line-4', 'line-5'])
    expect(lagging?.droppedLogs).toBe(2)
    expect(lagging?.cursor).toBe(5)
    // A cursor from before the ring's front answers whatever remains.
    expect(jobs.status(jobId, 4)?.logs).toEqual(['line-5'])
    gate.resolve()
    await jobs.settled(jobId)
  })
})

describe('EmailJobRegistry keep window (R28)', () => {
  it('sweeps finished jobs after 30 minutes and never a running one', async () => {
    const clock = new FakeClock(0)
    const jobs = new EmailJobRegistry(clock)
    expect(EMAIL_JOB_KEEP_MS).toBe(30 * 60 * 1000)
    const gate = deferred()
    const finished = jobs.start('archive', async () => {
      await gate.promise
    })
    jobs.start('archive', () => new Promise<void>(() => {})) // never settles
    gate.resolve()
    await jobs.settled(finished)
    clock.advance(EMAIL_JOB_KEEP_MS - 1)
    expect(jobs.status(finished)).not.toBeNull()
    clock.advance(1) // the finish-time sweep timer fires exactly here
    expect(jobs.status(finished)).toBeNull()
  })
})
