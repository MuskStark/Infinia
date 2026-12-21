// Card V-G (specs/web R159, example E282): the transcript renders the
// 清除上下文 divider where a `context.compacted` frame entered the timeline —
// a dashed hairline either side of the centred label, as a plain div: no
// button role, no tabIndex, no click semantics, and none rendered at all for
// a session without a compaction. The compaction notice above the composer
// is ContextUsage's own rendering and keeps coexisting with this row.
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeAll, describe, expect, it } from 'vitest'
import { initialView, reduce, type Event, type SessionView } from '@infinia/v2-client'

import { initI18n } from '../../i18n/index.js'
import { ContextBoundaryRow, interleaveTimelineNodes } from './ContextBoundaryRow.js'
import {
  createFeed,
  LIST_PROPS,
  messageCompleted,
  messageDelta,
  messageStarted,
  turnCompleted,
  turnFailed,
  turnStartedWithInput,
  tsPlus,
} from './harness.js'
import { groupTimeline } from './turnGroups.js'
import { MessageList } from './MessageList.js'

beforeAll(async () => {
  await initI18n()
})

afterEach(() => {
  cleanup()
})

/** The card's compaction frame: no id, so replay dedupes on the ts. */
function contextCompacted(ts: string): Event {
  return {
    seq: 9001, ts, sessionId: 's_test', turnId: null, type: 'context.compacted',
    payload: { summary: 'earlier turns summarized', droppedMessages: 4 },
  }
}

/** E282's transcript frames: turn t_1 (five), the compaction, then turn t_2. */
function compactedSessionEvents(): Event[] {
  return [
    turnStartedWithInput('t_1', '第一问'),
    messageStarted('t_1', 'm_1', 'text', tsPlus(10)),
    messageDelta('t_1', 'm_1', 'text', '第一答', tsPlus(20)),
    messageCompleted('t_1', 'm_1', 'text', { at: tsPlus(30) }),
    turnCompleted('t_1'),
    contextCompacted(tsPlus(50)),
    turnStartedWithInput('t_2', '第二问'),
  ]
}

function fold(events: Event[]): SessionView {
  let view = initialView
  for (const event of events) view = reduce(view, event)
  return view
}

function feedCompactedSession(): ReturnType<typeof createFeed> {
  const feed = createFeed()
  feed.mount()
  feed.feed(...compactedSessionEvents())
  return feed
}

describe('ContextBoundaryRow (specs/web R159, card V-G)', () => {
  it('renders the divider between the frames the compaction separates (E282)', () => {
    const feed = feedCompactedSession()
    const container = feed.container()
    const boundary = container.querySelector('[data-part="context-boundary"]')
    expect(boundary).not.toBeNull()
    // After the first turn's frame and before the next user message.
    const frame1 = container.querySelector('[data-part="assistant-frame"]')
    const user2 = container.querySelectorAll('[data-part="user-message"]')[1]
    expect(frame1).not.toBeNull()
    expect(user2).not.toBeNull()
    expect(frame1!.compareDocumentPosition(boundary!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(boundary!.compareDocumentPosition(user2!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    // A full-width row of the column, not a child of the frame article.
    expect(boundary!.closest('[data-part="assistant-frame"]')).toBeNull()
    expect(boundary!.tagName).toBe('DIV')
  })

  it('centres the localized label between two dashed rules', () => {
    const feed = feedCompactedSession()
    const boundary = feed.container().querySelector('[data-part="context-boundary"]')
    expect(screen.getByText('清除上下文')).toBeTruthy()
    const rules = boundary!.querySelectorAll('hr')
    expect(rules).toHaveLength(2)
    for (const rule of rules) {
      expect(rule.className).toContain('border-dashed')
      expect(rule.className).toContain('border-[color:var(--border)]')
      expect(rule.className).toContain('flex-1')
    }
    // 13px secondary text (ours; Cherry uses text-sm). The 16px vertical
    // spacing rides the box as PADDING (dispatcher item B, specs/web R165 ·
    // E288): the virtualiser measures rows with offsetHeight, which excludes
    // margins — the same 16px above and below as the former Cherry my-4.
    expect(boundary!.className).toContain('text-[13px]')
    expect(boundary!.className).toContain('text-[color:var(--text-3)]')
    expect(boundary!.className).toContain('py-4')
    expect(boundary!.className).not.toContain('my-4')
    expect(boundary!.className).not.toContain('my-')
    expect(boundary!.className).not.toContain('mt-')
    expect(boundary!.className).not.toContain('mb-')
    expect(boundary!.className).toContain('items-center')
  })

  it('carries no interactive semantics — not a button, not focusable, click does nothing', () => {
    const feed = feedCompactedSession()
    const boundary = feed.container().querySelector('[data-part="context-boundary"]')
    expect(boundary!.getAttribute('role')).toBeNull()
    expect(boundary!.getAttribute('tabindex')).toBeNull()
    expect(boundary!.className).not.toContain('cursor-pointer')
    // No click handler is wired: firing one changes nothing anywhere.
    const before = feed.container().innerHTML
    fireEvent.click(boundary!)
    expect(feed.container().innerHTML).toBe(before)
  })

  it('renders nothing for a session without a compaction', () => {
    const feed = createFeed()
    feed.mount()
    feed.feed(
      turnStartedWithInput('t_1', '普通一问'),
      messageStarted('t_1', 'm_1', 'text'),
      messageDelta('t_1', 'm_1', 'text', '普通一答'),
      messageCompleted('t_1', 'm_1', 'text'),
      turnCompleted('t_1'),
    )
    expect(feed.container().querySelector('[data-part="context-boundary"]')).toBeNull()
  })

  it('renders nothing for an empty view', () => {
    const { container } = render(<MessageList {...LIST_PROPS} view={initialView} />)
    expect(container.querySelector('[data-part="context-boundary"]')).toBeNull()
  })
})

describe('interleaveTimelineNodes (card V-G)', () => {
  it('passes groups through in order and marks the boundary timeline position', () => {
    const view = fold(compactedSessionEvents())
    const groups = groupTimeline(view)
    const nodes = interleaveTimelineNodes(view, groups)
    // user t_1 → frame → boundary → user t_2 → its (empty) turn slot, with
    // the group order kept exactly as groupTimeline produced it.
    expect(nodes.map((node) => node.kind)).toEqual(['group', 'group', 'context-boundary', 'group', 'group'])
    const user2 = nodes[3]
    expect(user2 !== undefined && user2.kind === 'group' && user2.group.kind).toBe('user')
    expect(nodes.find((node) => node.kind === 'context-boundary')).toEqual({ kind: 'context-boundary', index: 2 })
  })

  it('a boundary while a turn is open still lands after that turn\'s frame node', () => {
    // Mid-turn compaction: groupTimeline keeps the open group swallowing the
    // later message rows; the marker renders between the frame and the next
    // node — the between-frames position Cherry draws.
    const events = compactedSessionEvents()
    const view = fold(events.slice(0, 6))
    const groups = groupTimeline(view)
    const nodes = interleaveTimelineNodes(view, groups)
    expect(nodes[nodes.length - 1]!.kind).toBe('context-boundary')
    expect(nodes.filter((node) => node.kind === 'group')).toHaveLength(2)
  })

  it('back-to-back user messages keep every turn slot node in group order', () => {
    // Two turns with NO assistant content: groupTimeline emits
    // [user t_1, assistant t_1, user t_2, assistant t_2] (the trailing
    // flushes) — the walk must reproduce that exactly or the group
    // indices desync (the UserMessageEdit regression).
    const view = fold([
      turnStartedWithInput('t_1', '第一条'),
      turnCompleted('t_1'),
      turnStartedWithInput('t_2', '第二条'),
      turnCompleted('t_2'),
    ])
    const groups = groupTimeline(view)
    expect(groups.map((group) => group.kind)).toEqual(['user', 'assistant', 'user', 'assistant'])
    const nodes = interleaveTimelineNodes(view, groups)
    expect(nodes.map((node) => node.kind)).toEqual(['group', 'group', 'group', 'group'])
    expect(nodes.map((node) => (node.kind === 'group' ? node.group.kind : 'boundary'))).toEqual([
      'user',
      'assistant',
      'user',
      'assistant',
    ])
    expect(nodes.map((node) => (node.kind === 'group' ? node.index : -1))).toEqual([0, 1, 2, 3])
  })

  it('a turn that failed before any content keeps its empty frame node', () => {
    // The empty failed frame (specs/web R98): turn.started + turn.failed —
    // the trailing slot must survive the walk or the error card vanishes.
    const view = fold([
      turnStartedWithInput('t_1', '随便说点什么'),
      turnFailed('t_1', 'UPSTREAM_FAILED', 'mock upstream unavailable'),
    ])
    const groups = groupTimeline(view)
    const nodes = interleaveTimelineNodes(view, groups)
    expect(nodes.map((node) => node.kind)).toEqual(['group', 'group'])
    const frame = nodes[1]
    expect(frame !== undefined && frame.kind === 'group' && frame.group.kind).toBe('assistant')
  })
})
