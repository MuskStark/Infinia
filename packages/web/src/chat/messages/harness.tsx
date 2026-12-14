/*
 * Shared harness for the chat message-list tests (cards F2.3/F2.5 and the
 * one-frame-per-turn acceptance): a fake message-event vocabulary plus a
 * `createFeed` that folds every frame through the client reducer and
 * re-renders the list, mirroring how the shell streams SessionView updates
 * in. The injected Markdown renderer is the trivial <pre> of card F2.4's
 * note. Split out of messages.test.tsx to keep every file under the
 * 500-line rule.
 */
import { act, render, type RenderResult } from '@testing-library/react'
import type { ReactNode } from 'react'
import type { Event, SessionView } from '@infinia/v2-client'
import { initialView, reduce } from '@infinia/v2-client'

import { MessageList, type MessageListProps } from './MessageList.js'

export const TS = '2026-12-01T08:00:00.000Z'
export const SID = 's_test'
let seq = 0

/** ISO timestamp `ms` after the base TS, for settled part durations. */
export const tsPlus = (ms: number): string => new Date(Date.parse(TS) + ms).toISOString()

export const turnStarted = (turnId: string): Event => ({
  seq: ++seq, ts: TS, sessionId: SID, turnId, type: 'turn.started', payload: { turnId },
})
export const turnStartedWithInput = (turnId: string, text: string): Event => ({
  seq: ++seq, ts: TS, sessionId: SID, turnId, type: 'turn.started', payload: { turnId, input: { text } },
})
export const turnCompleted = (turnId: string): Event => ({
  seq: ++seq, ts: TS, sessionId: SID, turnId, type: 'turn.completed',
  payload: { turnId, usage: { inputTokens: 10, outputTokens: 20 } },
})
export const turnCancelled = (turnId: string): Event => ({
  seq: ++seq, ts: TS, sessionId: SID, turnId, type: 'turn.cancelled', payload: { turnId },
})
export const turnFailed = (turnId: string, code = 'UPSTREAM_FAILED', message = 'upstream failed'): Event => ({
  seq: ++seq, ts: TS, sessionId: SID, turnId, type: 'turn.failed',
  payload: { turnId, error: { code, message } },
})
export const messageStarted = (turnId: string, messageId: string, part: 'text' | 'reasoning', at: string = TS): Event => ({
  seq: ++seq, ts: at, sessionId: SID, turnId, type: 'message.started', payload: { messageId, part },
})
export const messageDelta = (turnId: string, messageId: string, part: 'text' | 'reasoning', text: string, at: string = TS): Event => ({
  seq: ++seq, ts: at, sessionId: SID, turnId, type: 'message.delta', payload: { messageId, part, text },
})
export const messageCompleted = (
  turnId: string,
  messageId: string,
  part: 'text' | 'reasoning',
  options: { at?: string; durationMs?: number } = {},
): Event => ({
  seq: ++seq, ts: options.at ?? TS, sessionId: SID, turnId, type: 'message.completed',
  payload: { messageId, part, ...(options.durationMs !== undefined ? { durationMs: options.durationMs } : {}) },
})
export const toolCreated = (callId: string): Event => ({
  seq: ++seq, ts: TS, sessionId: SID, turnId: 't_1', type: 'tool.call.created',
  payload: { callId, tool: 'read-file', effect: 'read', target: 'src/a.ts' },
})
export const approvalRequested = (approvalId: string, callId: string): Event => ({
  seq: ++seq, ts: TS, sessionId: SID, turnId: 't_1', type: 'approval.requested',
  payload: {
    approvalId, callId, title: 'Run command', command: 'ls -la', reason: 'execute needs approval',
    options: ['allow-once', 'allow-always', 'deny'],
  },
})
export const approvalResolved = (approvalId: string): Event => ({
  seq: ++seq, ts: TS, sessionId: SID, turnId: 't_1', type: 'approval.resolved',
  payload: { approvalId, decision: 'allow-once', by: 'user' },
})
export const questionAsked = (questionId: string): Event => ({
  seq: ++seq, ts: TS, sessionId: SID, turnId: 't_1', type: 'question.asked',
  payload: {
    id: questionId, sessionId: SID, turnId: 't_1', text: '继续改还是先跑测试？',
    choices: [
      { id: 'c_continue', label: '继续改' },
      { id: 'c_test', label: '先跑测试' },
    ],
    cardinality: 'single', allowFreeText: true,
  },
})
export const questionAnswered = (questionId: string, choiceId: string): Event => ({
  seq: ++seq, ts: TS, sessionId: SID, turnId: 't_1', type: 'question.answered',
  payload: { questionId, answer: { choiceIds: [choiceId] } },
})
/** One member of an ask-user batch card (shared `groupId`, 1-based `index`). */
export const groupQuestionAsked = (questionId: string, groupId: string, index: number, total: number): Event => ({
  seq: ++seq, ts: TS, sessionId: SID, turnId: 't_1', type: 'question.asked',
  payload: {
    id: questionId, sessionId: SID, turnId: 't_1', text: `问题${index}：选哪个？`,
    choices: [
      { id: `${questionId}_a`, label: `选项甲-${index}` },
      { id: `${questionId}_b`, label: `选项乙-${index}` },
    ],
    cardinality: 'single', allowFreeText: false, groupId, index, total,
  },
})
/** The C34 skipped close frame: no answer, `skipped:true`. */
export const questionSkipped = (questionId: string): Event => ({
  seq: ++seq, ts: TS, sessionId: SID, turnId: 't_1', type: 'question.answered',
  payload: { questionId, skipped: true },
})

// Card F2.4 supplies the real Markdown renderer; the card says to inject a
// trivial one for these tests.
export function renderMarkdown(text: string): ReactNode {
  return <pre>{text}</pre>
}

export const LIST_PROPS = { renderMarkdown, model: 'DeepSeek V4 Flash' } as const

/**
 * Feeds events through the client reducer and re-renders the list after
 * every frame. Per-test props (the injected resolve/answer/detail
 * callbacks) ride along.
 */
export function createFeed(extraProps: Partial<MessageListProps> = {}) {
  let app: RenderResult | null = null
  let view: SessionView = initialView
  const rerender = (): void => {
    const mounted = app
    if (mounted === null) throw new Error('mount first')
    act(() => {
      mounted.rerender(<MessageList {...LIST_PROPS} {...extraProps} view={view} />)
    })
  }
  return {
    get view(): SessionView {
      return view
    },
    mount(): void {
      app = render(<MessageList {...LIST_PROPS} {...extraProps} view={initialView} />)
    },
    feed(...events: Event[]): void {
      for (const event of events) {
        view = reduce(view, event)
        rerender()
      }
    },
    container(): HTMLElement {
      if (app === null) throw new Error('mount first')
      return app.container
    },
  }
}
