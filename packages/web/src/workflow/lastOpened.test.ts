import { describe, expect, it, vi } from 'vitest'

import { LAST_OPENED_KEY, pickEntryWorkflow, readLastOpened, writeLastOpened } from './lastOpened.js'

/**
 * The 「工作流」 entry's memory (ui-workflow R40): which canvas it opens and
 * how the choice degrades.
 */

describe('pickEntryWorkflow', () => {
  const list = [{ id: 'a' }, { id: 'b' }]

  it('opens the remembered workflow while it still exists', () => {
    expect(pickEntryWorkflow(list, 'b')).toBe('b')
  })

  it('falls back to the first (newest) one when the remembered one is gone or unknown', () => {
    expect(pickEntryWorkflow(list, 'deleted')).toBe('a')
    expect(pickEntryWorkflow(list, null)).toBe('a')
  })

  it('answers null when there is nothing to open', () => {
    expect(pickEntryWorkflow([], 'a')).toBeNull()
    expect(pickEntryWorkflow([], null)).toBeNull()
  })
})

describe('last-opened storage', () => {
  it('round-trips the id and reads null before anything is remembered', () => {
    window.localStorage.clear()
    expect(readLastOpened()).toBeNull()
    writeLastOpened('w_1')
    expect(window.localStorage.getItem(LAST_OPENED_KEY)).toBe('w_1')
    expect(readLastOpened()).toBe('w_1')
  })

  it('reads an empty value as nothing remembered', () => {
    window.localStorage.setItem(LAST_OPENED_KEY, '')
    expect(readLastOpened()).toBeNull()
  })

  it('survives a storage that throws', () => {
    const getItem = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('SecurityError')
    })
    const setItem = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('QuotaExceededError')
    })
    try {
      expect(readLastOpened()).toBeNull()
      expect(() => {
        writeLastOpened('w_1')
      }).not.toThrow()
    } finally {
      getItem.mockRestore()
      setItem.mockRestore()
    }
  })
})
