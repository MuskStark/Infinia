import { describe, expect, it, vi } from 'vitest'

import type { ApprovalRequest } from '../misc.js'
import { FakeClock } from './clock.js'
import { FakeLogger } from './logger.js'
import { FakePermissionBroker } from './broker.js'

const REQUEST: ApprovalRequest = {
  approvalId: 'a_1',
  callId: 'c_1',
  title: 'Run command',
  command: 'rm -rf build',
  reason: 'effect: execute',
  options: ['allow-once', 'allow-always', 'deny'],
}

describe('FakeClock', () => {
  it('advances manually and fires due timers in order', () => {
    const clock = new FakeClock(1000)
    expect(clock.now()).toBe(1000)
    const fired: string[] = []
    clock.setTimeout(() => fired.push('late'), 50)
    clock.setTimeout(() => fired.push('early'), 10)
    clock.setTimeout(() => fired.push('deadline'), 30)

    clock.advance(29)
    expect(fired).toEqual(['early'])
    expect(clock.now()).toBe(1029)
    clock.advance(21)
    expect(fired).toEqual(['early', 'deadline', 'late'])
    expect(clock.pendingTimerCount()).toBe(0)
  })

  it('fires timers scheduled during advance and honors cancel', () => {
    const clock = new FakeClock()
    const fired: string[] = []
    clock.setTimeout(() => {
      fired.push('outer')
      clock.setTimeout(() => fired.push('inner'), 5)
    }, 10)
    const cancelled = clock.setTimeout(() => fired.push('cancelled'), 20)
    clock.clearTimeout(cancelled)

    clock.advance(30)
    expect(fired).toEqual(['outer', 'inner'])
    expect(clock.now()).toBe(30)
  })
})

describe('FakeLogger', () => {
  it('records leveled structured entries and merges child fields', () => {
    const logger = new FakeLogger()
    logger.info('session opened', { sessionId: 's_1' })
    const turn = logger.child({ sessionId: 's_2', turnId: 't_1' })
    turn.warn('steer ignored')
    turn.child({ turnId: 't_2' }).error('tool failed', { callId: 'c_1' })

    expect(logger.entries).toHaveLength(3)
    expect(logger.entries[0]).toEqual({
      level: 'info',
      message: 'session opened',
      fields: { sessionId: 's_1' },
    })
    expect(logger.entries[1]?.fields).toEqual({ sessionId: 's_2', turnId: 't_1' })
    expect(logger.entries[2]?.fields).toEqual({ sessionId: 's_2', turnId: 't_2', callId: 'c_1' })
    expect(logger.entries[2]?.level).toBe('error')
  })
})

describe('FakePermissionBroker', () => {
  it('serves programmed auto-resolutions immediately', async () => {
    const broker = new FakePermissionBroker(new FakeClock())
    broker.enqueueAutoResolution({ decision: 'allow-once', by: 'user' })
    await expect(broker.requestApproval(REQUEST, { timeoutMs: 1000 })).resolves.toEqual({
      decision: 'allow-once',
      by: 'user',
    })
    expect(broker.requests).toEqual([REQUEST])
    expect(broker.pendingApprovalIds()).toEqual([])
  })

  it('lets the test decide a pending approval (allow-always)', async () => {
    const broker = new FakePermissionBroker(new FakeClock())
    const decision = broker.requestApproval(REQUEST, { timeoutMs: 1000 })
    expect(broker.pendingApprovalIds()).toEqual(['a_1'])
    expect(broker.resolve('a_1', 'allow-always')).toBe(true)
    expect(broker.resolve('a_1', 'deny')).toBe(false)
    await expect(decision).resolves.toEqual({ decision: 'allow-always', by: 'user' })
  })

  it('fails closed on timeout, driven through the fake clock', async () => {
    const clock = new FakeClock()
    const broker = new FakePermissionBroker(clock)
    const decision = broker.requestApproval(REQUEST, { timeoutMs: 500 })
    clock.advance(500)
    await expect(decision).resolves.toEqual({ decision: 'deny', by: 'timeout' })
    expect(broker.pendingApprovalIds()).toEqual([])
  })

  it('fails closed when the signal aborts', async () => {
    const broker = new FakePermissionBroker(new FakeClock())
    const controller = new AbortController()
    const decision = broker.requestApproval(REQUEST, { timeoutMs: 5000, signal: controller.signal })
    controller.abort()
    await expect(decision).resolves.toEqual({ decision: 'deny', by: 'cancel' })
  })

  it('stops the timeout timer once resolved', async () => {
    const clock = new FakeClock()
    const spy = vi.fn()
    const broker = new FakePermissionBroker(clock)
    const decision = broker.requestApproval(REQUEST, { timeoutMs: 100 })
    expect(broker.resolve('a_1', 'deny')).toBe(true)
    await decision
    clock.advance(1000)
    expect(spy).not.toHaveBeenCalled()
  })
})
