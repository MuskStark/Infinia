/*
 * Copilot history persistence tests (workflow builder chat, written first):
 * every workflow's stored turns live under ONE localStorage key as
 * `{ [workflowId]: StoredTurn[] }` whose key insertion order is the recency
 * order. Reads never throw and treat anything corrupt as empty; writes keep
 * the last COPILOT_TURNS_LIMIT turns, drop malformed items, move the written
 * workflow to the last key and prune the least recently written workflow
 * past COPILOT_WORKFLOWS_LIMIT; an empty write and clearCopilotHistory only
 * ever remove. A Map-backed stub stands in for storage — jsdom's own
 * localStorage is not used.
 */
import { describe, expect, it } from 'vitest'

import {
  clearCopilotHistory,
  COPILOT_STORAGE_KEY,
  COPILOT_TURNS_LIMIT,
  COPILOT_WORKFLOWS_LIMIT,
  readCopilotHistory,
  writeCopilotHistory,
} from './copilotHistory.js'
import type { StoredTurn } from './copilotHistory.js'

type StubStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> & { failWrites: boolean }

/** Map-backed Storage stub; flip `failWrites` to make setItem throw (quota). */
function stubStorage(seed: Record<string, string> = {}): StubStorage {
  const map = new Map(Object.entries(seed))
  const stub: StubStorage = {
    failWrites: false,
    getItem(key: string): string | null {
      return map.get(key) ?? null
    },
    setItem(key: string, value: string): void {
      if (stub.failWrites) throw new Error('QuotaExceededError')
      map.set(key, value)
    },
    removeItem(key: string): void {
      map.delete(key)
    },
  }
  return stub
}

function turn(role: StoredTurn['role'], text: string): StoredTurn {
  return { role, text }
}

function turns(role: StoredTurn['role'], texts: string[]): StoredTurn[] {
  return texts.map((text) => ({ role, text }))
}

function seeded(entries: Record<string, unknown>): StubStorage {
  return stubStorage({ [COPILOT_STORAGE_KEY]: JSON.stringify(entries) })
}

/** The workflow ids in stored order (first = least recently written). */
function storedKeys(storage: StubStorage): string[] {
  const raw = storage.getItem(COPILOT_STORAGE_KEY)
  if (raw === null) return []
  return Object.keys(JSON.parse(raw) as Record<string, unknown>)
}

describe('copilotHistory (workflow builder chat persistence)', () => {
  it('pins the persisted limits and the single storage key', () => {
    expect(COPILOT_TURNS_LIMIT).toBe(40)
    expect(COPILOT_WORKFLOWS_LIMIT).toBe(30)
    expect(COPILOT_STORAGE_KEY).toBe('infinia.workflow.copilot')
  })

  describe('readCopilotHistory', () => {
    it('yields [] when the key is missing, empty, invalid JSON or not an object', () => {
      for (const raw of [null, '', 'not json', '{oops', '[]', '42', '"hi"', 'null']) {
        const seed = raw === null ? {} : { [COPILOT_STORAGE_KEY]: raw }
        expect(readCopilotHistory(stubStorage(seed), 'wf')).toEqual([])
      }
    })

    it('yields [] when the workflow entry is not an array', () => {
      expect(readCopilotHistory(seeded({ wf: { role: 'user', text: 'x' } }), 'wf')).toEqual([])
      expect(readCopilotHistory(seeded({ wf: 'kept' }), 'wf')).toEqual([])
    })

    it('treats an entry with any item that is not a StoredTurn as empty', () => {
      const good = turn('user', 'kept')
      const badItems: unknown[] = [
        { role: 'tool', text: 'x' },
        { role: 'user' },
        { role: 'user', text: 7 },
        null,
        'nope',
        [],
      ]
      for (const bad of badItems) {
        expect(readCopilotHistory(seeded({ wf: [good, bad] }), 'wf')).toEqual([])
      }
    })

    it('returns valid turns as plain unfrozen copies in stored order', () => {
      const storage = seeded({ wf: [turn('user', 'kept')] })
      const stored = readCopilotHistory(storage, 'wf')
      expect(stored).toEqual([turn('user', 'kept')])
      expect(Object.isFrozen(stored)).toBe(false)
      expect(Object.isFrozen(stored[0])).toBe(false)
      // A copy: mutating the result never touches the store.
      stored.push(turn('assistant', 'extra'))
      expect(readCopilotHistory(storage, 'wf')).toEqual([turn('user', 'kept')])
    })

    it('returns only the last COPILOT_TURNS_LIMIT turns of an oversized entry', () => {
      const entry = turns('assistant', Array.from({ length: COPILOT_TURNS_LIMIT + 5 }, (_, i) => `m${i}`))
      const stored = readCopilotHistory(seeded({ wf: entry }), 'wf')
      expect(stored).toHaveLength(COPILOT_TURNS_LIMIT)
      expect(stored[0]).toEqual(turn('assistant', 'm5'))
      expect(stored[stored.length - 1]).toEqual(turn('assistant', `m${COPILOT_TURNS_LIMIT + 4}`))
    })

    it('a corrupt entry for another workflow does not break reading this one', () => {
      const storage = seeded({ other: 'corrupt', wf: [turn('user', 'kept')] })
      expect(readCopilotHistory(storage, 'wf')).toEqual([turn('user', 'kept')])
    })

    it('yields [] instead of throwing when getItem itself throws', () => {
      const storage: Pick<Storage, 'getItem'> = {
        getItem: () => {
          throw new Error('SecurityError')
        },
      }
      expect(readCopilotHistory(storage, 'wf')).toEqual([])
    })
  })

  describe('writeCopilotHistory', () => {
    it('stores the turns under the single key and reads them back', () => {
      const storage = stubStorage()
      const chat = [turn('user', 'hello'), turn('assistant', 'hi')]
      writeCopilotHistory(storage, 'wf', chat)
      expect(storedKeys(storage)).toEqual(['wf'])
      expect(readCopilotHistory(storage, 'wf')).toEqual(chat)
    })

    it('writes only the last COPILOT_TURNS_LIMIT turns', () => {
      const storage = stubStorage()
      const chat = turns('user', Array.from({ length: COPILOT_TURNS_LIMIT + 5 }, (_, i) => `m${i}`))
      writeCopilotHistory(storage, 'wf', chat)
      const stored = readCopilotHistory(storage, 'wf')
      expect(stored).toHaveLength(COPILOT_TURNS_LIMIT)
      expect(stored).toEqual(chat.slice(-COPILOT_TURNS_LIMIT))
    })

    it('drops items that are not StoredTurns and strips extra fields', () => {
      const storage = stubStorage()
      const input = [
        turn('user', 'keep'),
        { role: 'tool', text: 'row' },
        { role: 'user' },
        { role: 'user', text: 7 },
        null,
        'nope',
        { role: 'assistant', text: 'rich', tool: 'edit' },
      ] as StoredTurn[]
      writeCopilotHistory(storage, 'wf', input)
      const raw = JSON.parse(storage.getItem(COPILOT_STORAGE_KEY) ?? '{}') as Record<string, unknown>
      expect(raw.wf).toEqual([turn('user', 'keep'), turn('assistant', 'rich')])
    })

    it('re-inserts an existing workflow last: key order is the recency order', () => {
      const chat = [turn('user', 'hi')]
      const storage = seeded({ a: chat, b: chat, c: chat })
      writeCopilotHistory(storage, 'a', chat)
      expect(storedKeys(storage)).toEqual(['b', 'c', 'a'])
    })

    it('drops the least recently written workflow past COPILOT_WORKFLOWS_LIMIT', () => {
      const entries: Record<string, StoredTurn[]> = {}
      for (let i = 1; i <= COPILOT_WORKFLOWS_LIMIT; i += 1) entries[`wf-${i}`] = [turn('user', String(i))]
      const storage = seeded(entries)
      writeCopilotHistory(storage, 'wf-new', [turn('user', 'new')])
      const keys = storedKeys(storage)
      expect(keys).toHaveLength(COPILOT_WORKFLOWS_LIMIT)
      expect(keys[0]).toBe('wf-2')
      expect(keys[keys.length - 1]).toBe('wf-new')
      expect(readCopilotHistory(storage, 'wf-1')).toEqual([])
      expect(readCopilotHistory(storage, 'wf-new')).toEqual([turn('user', 'new')])
    })

    it('an empty write removes the entry and the whole key once the object is empty', () => {
      const chat = [turn('user', 'hi')]
      const lastOne = seeded({ wf: chat })
      writeCopilotHistory(lastOne, 'wf', [])
      expect(lastOne.getItem(COPILOT_STORAGE_KEY)).toBeNull()
    })

    it('an empty write keeps the other workflows and their order', () => {
      const chat = [turn('user', 'hi')]
      const storage = seeded({ a: chat, wf: chat })
      writeCopilotHistory(storage, 'wf', [])
      expect(storedKeys(storage)).toEqual(['a'])
      expect(readCopilotHistory(storage, 'a')).toEqual(chat)
    })

    it('a wholly corrupt store is replaced by a fresh one holding this workflow', () => {
      const storage = stubStorage({ [COPILOT_STORAGE_KEY]: 'not json' })
      writeCopilotHistory(storage, 'wf', [turn('user', 'new')])
      expect(storedKeys(storage)).toEqual(['wf'])
      expect(readCopilotHistory(storage, 'wf')).toEqual([turn('user', 'new')])
    })

    it('a corrupt entry for another workflow is preserved and does not break the write', () => {
      const storage = seeded({ other: 'corrupt', wf: [turn('user', 'old')] })
      writeCopilotHistory(storage, 'wf', [turn('user', 'new')])
      expect(storedKeys(storage)).toEqual(['other', 'wf'])
      const raw = JSON.parse(storage.getItem(COPILOT_STORAGE_KEY) ?? '{}') as Record<string, unknown>
      expect(raw.other).toBe('corrupt')
      expect(readCopilotHistory(storage, 'wf')).toEqual([turn('user', 'new')])
    })

    it('swallows a throwing setItem (quota / disabled storage) and returns normally', () => {
      const raw = JSON.stringify({ a: [turn('user', 'older')] })
      const storage = stubStorage({ [COPILOT_STORAGE_KEY]: raw })
      storage.failWrites = true
      expect(() => writeCopilotHistory(storage, 'wf', [turn('user', 'new')])).not.toThrow()
      expect(storage.getItem(COPILOT_STORAGE_KEY)).toBe(raw)
    })

    it('never mutates the turns array passed in', () => {
      const storage = stubStorage()
      const input = [turn('user', 'keep'), { role: 'tool', text: 'row' }] as StoredTurn[]
      const snapshot = JSON.parse(JSON.stringify(input)) as unknown[]
      writeCopilotHistory(storage, 'wf', input)
      expect(input).toEqual(snapshot)
      expect(input).toHaveLength(2)
    })
  })

  describe('clearCopilotHistory', () => {
    it('removes just the workflow entry without reordering the others', () => {
      const chat = [turn('user', 'hi')]
      const storage = seeded({ a: chat, wf: chat, b: chat })
      clearCopilotHistory(storage, 'wf')
      expect(storedKeys(storage)).toEqual(['a', 'b'])
      expect(readCopilotHistory(storage, 'a')).toEqual(chat)
      expect(readCopilotHistory(storage, 'wf')).toEqual([])
    })

    it('removes the whole key when the last workflow goes', () => {
      const storage = seeded({ wf: [turn('user', 'hi')] })
      clearCopilotHistory(storage, 'wf')
      expect(storage.getItem(COPILOT_STORAGE_KEY)).toBeNull()
    })

    it('an unknown workflow is a no-op: the raw value is untouched', () => {
      const raw = JSON.stringify({ a: [turn('user', 'x')] })
      const storage = stubStorage({ [COPILOT_STORAGE_KEY]: raw })
      clearCopilotHistory(storage, 'missing')
      expect(storage.getItem(COPILOT_STORAGE_KEY)).toBe(raw)
    })

    it('a corrupt store is left untouched and nothing throws', () => {
      const storage = stubStorage({ [COPILOT_STORAGE_KEY]: '{oops' })
      expect(() => clearCopilotHistory(storage, 'wf')).not.toThrow()
      expect(storage.getItem(COPILOT_STORAGE_KEY)).toBe('{oops')
    })

    it('a missing key or an empty value is a no-op that never throws', () => {
      const empty = stubStorage({ [COPILOT_STORAGE_KEY]: '' })
      expect(() => clearCopilotHistory(empty, 'wf')).not.toThrow()
      expect(empty.getItem(COPILOT_STORAGE_KEY)).toBe('')
      const missing = stubStorage()
      expect(() => clearCopilotHistory(missing, 'wf')).not.toThrow()
      expect(missing.getItem(COPILOT_STORAGE_KEY)).toBeNull()
    })
  })
})
