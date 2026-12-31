import { describe, expect, it } from 'vitest'

import type { TurnInput } from '@infinia/v2-protocol'

import { reduce } from './reducer.js'
import { initialView, type Event } from './view.js'

/**
 * Turn provenance marking (specs/web R171, specs/turn R42 补〔2026-12-30 ·
 * 安全审查〕): the reducer copies the `turn.started` input's `origin` onto the
 * user-message timeline entry, so the web layer can render a background-task
 * notification turn distinctly from a typed user message. User turns (origin
 * `user` or absent) carry no marker — their entries stay byte-identical.
 */

const TS = '2026-12-01T08:00:00.000Z'
const SID = 's_test'
let seq = 0
const next = (): number => ++seq

function turnStarted(turnId: string, input: TurnInput): Event {
  return {
    seq: next(),
    ts: TS,
    sessionId: SID,
    turnId,
    type: 'turn.started',
    payload: { turnId, input },
  }
}

function entryOf(origin: 'notification' | 'user' | undefined): { origin?: 'notification'; text: string } {
  const input: TurnInput = origin === undefined ? { text: 'hello' } : { text: 'hello', origin }
  const view = reduce(initialView, turnStarted('t_1', input))
  const entry = view.timeline.find((item) => item.kind === 'user-message')
  expect(entry?.kind).toBe('user-message')
  const user = entry as Extract<typeof entry, { kind: 'user-message' }>
  const result: { origin?: 'notification'; text: string } = { text: user.text }
  if (user.origin !== undefined) result.origin = user.origin
  return result
}

describe('user-message entry origin (R171 / R42 补)', () => {
  it('a notification-origin turn marks the entry', () => {
    const marked = entryOf('notification')
    expect(marked.origin).toBe('notification')
    expect(marked.text).toBe('hello')
  })

  it('a typed user turn (origin user) carries no marker', () => {
    expect(entryOf('user').origin).toBeUndefined()
  })

  it('a legacy frame without origin carries no marker', () => {
    expect(entryOf(undefined).origin).toBeUndefined()
  })
})
