// Unit coverage for the turn grouping of the chat transcript (one assistant
// frame per turn, ordered rows inside — see turnGroups.ts). Pure timeline
// in, groups out: no React, no reducer.
import { describe, expect, it } from 'vitest'
import { initialView, type SessionView, type TimelineEntry } from '@infinia/v2-client'

import { groupTimeline, type Row, type TimelineGroup } from './turnGroups.js'

function viewWith(timeline: TimelineEntry[]): SessionView {
  return { ...initialView, timeline }
}

const user = (turnId: string): TimelineEntry => ({
  kind: 'user-message',
  turnId,
  text: `问题 ${turnId}`,
  attachments: [],
})

const message = (messageId: string, ...partIds: string[]): TimelineEntry => ({
  kind: 'message',
  messageId,
  partIds,
})

const activity = (callId: string): TimelineEntry => ({ kind: 'activity', callId })
const approval = (approvalId: string): TimelineEntry => ({ kind: 'approval', approvalId })
const question = (questionId: string): TimelineEntry => ({ kind: 'question', questionId })

/** Narrow the group at `index` to an assistant frame or fail the test. */
function assistantGroupAt(groups: TimelineGroup[], index: number): { turnId: string; rows: Row[] } {
  const group = groups[index]
  if (group === undefined || group.kind !== 'assistant') throw new Error('assistant group expected')
  return group
}

describe('groupTimeline', () => {
  it('the recorded shape: text and reasoning message entries of one reply merge into ONE segment', () => {
    // Real session shape: the server gives the text part and the reasoning
    // part of ONE model reply different message ids (m_1 text, m_2 reasoning).
    const groups = groupTimeline(viewWith([
      user('t_1'),
      message('m_1', 'm_1:text'),
      message('m_2', 'm_2:reasoning'),
    ]))
    expect(groups).toHaveLength(2)
    expect(groups[0]).toEqual({ kind: 'user', entry: user('t_1') })
    const frame = assistantGroupAt(groups, 1)
    expect(frame.turnId).toBe('t_1')
    expect(frame.rows).toEqual([{ kind: 'segment', partIds: ['m_1:text', 'm_2:reasoning'] }])
  })

  it('a multi-step turn splits segments around the tool run: segment, activity, segment, question', () => {
    const groups = groupTimeline(viewWith([
      user('t_1'),
      message('m_1', 'm_1:text'),
      activity('call_1'),
      message('m_2', 'm_2:text'),
      question('q_1'),
    ]))
    const frame = assistantGroupAt(groups, 1)
    expect(frame.rows).toEqual([
      { kind: 'segment', partIds: ['m_1:text'] },
      { kind: 'activity', callIds: ['call_1'] },
      { kind: 'segment', partIds: ['m_2:text'] },
      { kind: 'question', questionId: 'q_1' },
    ])
  })

  it('two user messages own only their own entries', () => {
    const groups = groupTimeline(viewWith([
      user('t_1'),
      message('m_1', 'm_1:text'),
      user('t_2'),
      message('m_2', 'm_2:text'),
    ]))
    expect(groups.map((group) => group.kind)).toEqual(['user', 'assistant', 'user', 'assistant'])
    const first = assistantGroupAt(groups, 1)
    const second = assistantGroupAt(groups, 3)
    expect(first.turnId).toBe('t_1')
    expect(first.rows).toEqual([{ kind: 'segment', partIds: ['m_1:text'] }])
    expect(second.turnId).toBe('t_2')
    expect(second.rows).toEqual([{ kind: 'segment', partIds: ['m_2:text'] }])
  })

  it('approvals ride inside the group and split the segments around them', () => {
    const groups = groupTimeline(viewWith([
      user('t_1'),
      message('m_1', 'm_1:text'),
      activity('call_1'),
      approval('ap_1'),
      message('m_2', 'm_2:text'),
    ]))
    const frame = assistantGroupAt(groups, 1)
    expect(frame.rows).toEqual([
      { kind: 'segment', partIds: ['m_1:text'] },
      { kind: 'activity', callIds: ['call_1'] },
      { kind: 'approval', approvalId: 'ap_1' },
      { kind: 'segment', partIds: ['m_2:text'] },
    ])
  })

  it('consecutive activity entries coalesce into one activity row', () => {
    const groups = groupTimeline(viewWith([user('t_1'), activity('call_1'), activity('call_2')]))
    const frame = assistantGroupAt(groups, 1)
    expect(frame.rows).toEqual([{ kind: 'activity', callIds: ['call_1', 'call_2'] }])
  })

  it('a group that starts before any user message still renders as a group (history replay)', () => {
    const groups = groupTimeline(viewWith([activity('call_1'), message('m_1', 'm_1:text')]))
    expect(groups).toHaveLength(1)
    const frame = assistantGroupAt(groups, 0)
    expect(frame.turnId).toBe('')
    expect(frame.rows).toEqual([
      { kind: 'activity', callIds: ['call_1'] },
      { kind: 'segment', partIds: ['m_1:text'] },
    ])
  })

  it('an empty timeline produces no groups', () => {
    expect(groupTimeline(viewWith([]))).toEqual([])
  })
})
