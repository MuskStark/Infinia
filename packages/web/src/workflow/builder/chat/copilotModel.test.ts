import { afterEach, describe, expect, it, vi } from 'vitest'

import { clearCopilotModel, COPILOT_MODEL_PREFIX, readCopilotModel, writeCopilotModel } from './copilotModel.js'

/**
 * The builder's AI 对话框 remembers the model it was switched to, per
 * workflow (ui-workflow R39): the pick comes back when the page reopens, and
 * a storage that is missing or throws degrades to "follow the default".
 */
describe('copilot model storage', () => {
  afterEach(() => {
    window.localStorage.clear()
  })

  it('reads nothing remembered as null (follow the default model)', () => {
    expect(readCopilotModel('w_1')).toBeNull()
  })

  it('round-trips the picked model id per workflow under its own key', () => {
    writeCopilotModel('w_1', 'm_fast')
    expect(window.localStorage.getItem(`${COPILOT_MODEL_PREFIX}w_1`)).toBe('m_fast')
    expect(readCopilotModel('w_1')).toBe('m_fast')
    expect(readCopilotModel('w_2')).toBeNull()
  })

  it('clears back to the default, and ignores an empty id', () => {
    writeCopilotModel('w_1', 'm_fast')
    writeCopilotModel('w_1', null)
    expect(readCopilotModel('w_1')).toBeNull()
    expect(window.localStorage.getItem(`${COPILOT_MODEL_PREFIX}w_1`)).toBeNull()
  })

  it('reads an empty value as nothing remembered', () => {
    window.localStorage.setItem(`${COPILOT_MODEL_PREFIX}w_1`, '')
    expect(readCopilotModel('w_1')).toBeNull()
  })

  it('survives a storage that throws', () => {
    const getItem = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('SecurityError')
    })
    const setItem = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('QuotaExceededError')
    })
    const removeItem = vi.spyOn(Storage.prototype, 'removeItem').mockImplementation(() => {
      throw new Error('SecurityError')
    })
    try {
      expect(readCopilotModel('w_1')).toBeNull()
      expect(() => {
        writeCopilotModel('w_1', 'm_fast')
      }).not.toThrow()
      expect(() => {
        clearCopilotModel('w_1')
      }).not.toThrow()
    } finally {
      getItem.mockRestore()
      setItem.mockRestore()
      removeItem.mockRestore()
    }
  })
})
