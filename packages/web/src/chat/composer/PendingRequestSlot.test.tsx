// Card U-F acceptance through the real container: a pending approval or
// question REPLACES the composer box (card inside data-part="chat-composer",
// no textarea, Cherry's variant frame), the transcript-side resolved records
// are MessageList's tests; here the slot queue (oldest first, one at a
// time), the decision/answer routes firing, the keyboard contract
// (Enter = allow-once, Escape = deny, question Escape inert, Ctrl/⌘+Enter
// submits only when every question has an answer) and the focus handoff.
// Fixtures and the base world live in src/test/composerWorld.tsx; the
// approval/question routes ride on top.
import { act, cleanup, fireEvent, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { Event } from '@infinia/v2-client'

import { initI18n } from '../../i18n/index.js'
import { resetAttachmentDraftsForTests } from './attachmentDraftStore.js'
import { resetDraftsForTests } from '../session/draftStore.js'
import { resetSessionViews } from '../session/viewStore.js'
import { COMPOSER_TS, composerWorld, renderComposer } from '../../test/composerWorld.js'
import { jsonResponse, type RecordedRequest } from '../../test/chatHarness.js'
import type { Question } from '@infinia/v2-protocol'

let seq = 0

const approvalRequested = (approvalId: string): Event => ({
  seq: ++seq,
  ts: COMPOSER_TS,
  sessionId: 's_01',
  turnId: 't_1',
  type: 'approval.requested',
  payload: {
    approvalId,
    callId: `c_${approvalId}`,
    title: 'Run command',
    command: 'ls -la',
    reason: 'needs approval',
    options: ['allow-once', 'allow-always', 'deny'],
  },
})

const approvalResolved = (approvalId: string): Event => ({
  seq: ++seq,
  ts: COMPOSER_TS,
  sessionId: 's_01',
  turnId: 't_1',
  type: 'approval.resolved',
  payload: { approvalId, decision: 'allow-once', by: 'user' },
})

const QUESTION_RESOURCE: Question = {
  id: 'q_1',
  sessionId: 's_01',
  turnId: 't_1',
  text: '继续改还是先跑测试？',
  choices: [
    { id: 'c_continue', label: '继续改' },
    { id: 'c_test', label: '先跑测试' },
  ],
  cardinality: 'single',
  allowFreeText: true,
}

const groupQuestion = (id: string, index: number): Question => ({
  ...QUESTION_RESOURCE,
  id,
  text: `问题${index}：选哪个？`,
  allowFreeText: false,
  groupId: 'c_g',
  index,
  total: 2,
})

const questionAsked = (resource: Question): Event => ({
  seq: ++seq,
  ts: COMPOSER_TS,
  sessionId: 's_01',
  turnId: 't_1',
  type: 'question.asked',
  payload: resource,
})

const questionAnswered = (questionId: string): Event => ({
  seq: ++seq,
  ts: COMPOSER_TS,
  sessionId: 's_01',
  turnId: 't_1',
  type: 'question.answered',
  payload: { questionId, answer: { choiceIds: ['c_test'] } },
})

/** The base composer world plus the approval/question decision routes. */
function pendingWorld(): (request: RecordedRequest) => Response {
  const base = composerWorld()
  return (request) => {
    const path = request.url.pathname
    if (request.method === 'POST' && (path === '/api/v1/approvals/a_1' || path === '/api/v1/approvals/a_2')) {
      const id = path.slice(-3)
      return jsonResponse(200, {
        id,
        sessionId: 's_01',
        turnId: 't_1',
        callId: `c_${id}`,
        title: 'Run command',
        command: 'ls -la',
        reason: 'needs approval',
        options: ['allow-once', 'allow-always', 'deny'],
        decision: 'allow-once',
        by: 'user',
        resolvedAt: COMPOSER_TS,
      })
    }
    if (request.method === 'POST' && path === '/api/v1/questions/q_1') {
      return jsonResponse(200, { ...QUESTION_RESOURCE, answer: { choiceIds: ['c_test'] }, answeredAt: COMPOSER_TS })
    }
    if (request.method === 'POST' && path === '/api/v1/questions/batch') {
      return jsonResponse(200, {
        questions: [
          { ...groupQuestion('q_1', 1), answer: { choiceIds: ['c_continue'] }, answeredAt: COMPOSER_TS },
          { ...groupQuestion('q_2', 2), skipped: true, answeredAt: COMPOSER_TS },
        ],
      })
    }
    return base(request)
  }
}

const slot = (): HTMLElement => {
  const node = document.querySelector('[data-part="pending-request-slot"]')
  if (node === null) throw new Error('pending request slot missing')
  return node as HTMLElement
}

const textarea = (): HTMLTextAreaElement =>
  screen.getByRole('textbox', { name: '消息输入框' }) as HTMLTextAreaElement

async function mountWithPending(events: Event[]): Promise<ReturnType<typeof renderComposer>> {
  const harness = renderComposer({ sessionId: 's_01', handler: pendingWorld() })
  await waitFor(() => {
    expect(textarea().hasAttribute('disabled')).toBe(false)
  })
  for (const event of events) {
    harness.emit(event)
  }
  return harness
}

beforeAll(async () => {
  await initI18n()
})

beforeEach(() => {
  resetSessionViews()
  resetDraftsForTests()
  resetAttachmentDraftsForTests()
})

afterEach(cleanup)

describe('the pending card replaces the composer box (card U-F §1/§6)', () => {
  it('mounts the approval card inside the composer area instead of the textarea, in the Cherry variant frame', async () => {
    const harness = await mountWithPending([approvalRequested('a_1')])
    await waitFor(() => {
      expect(screen.queryByRole('textbox', { name: '消息输入框' })).toBeNull()
    })
    const wrap = slot()
    // Same column: inside the composer area, no width cap of its own.
    expect(wrap.closest('[data-part="chat-composer"]')).not.toBeNull()
    expect(wrap.querySelector('textarea')).toBeNull()
    expect(screen.queryByRole('button', { name: '发送' })).toBeNull()
    expect(screen.queryByRole('button', { name: '添加附件' })).toBeNull()
    // The composer card frame: 20px radius, 0.5px border, --shadow-sm, and
    // Cherry's variant paddings px-4.5 pt-0 pb-4.5; the transcript margins
    // (avatar-column ml, sibling mb) are neutralized.
    expect(wrap.className).toContain('rounded-[20px]')
    expect(wrap.className).toContain('border-[0.5px]')
    expect(wrap.className).toContain('shadow-[var(--shadow-sm)]')
    expect(wrap.className).toContain('px-4.5')
    expect(wrap.className).toContain('pt-0')
    expect(wrap.className).toContain('pb-4.5')
    expect(wrap.className).toContain('[&>section]:ml-0')
    expect(wrap.className).toContain('[&>section]:mb-0')
    // V-V real-render fix (R157 in the slot): the wrapper must NOT strip the
    // card's own soft frame — the `[&>section]:rounded-none` /
    // `border-0` overrides used to win the specificity tie and the pending
    // card (the primary form) rendered square-cornered and borderless.
    expect(wrap.className).not.toContain('rounded-none')
    expect(wrap.className).not.toContain('[&>section]:border-0')
    // The SAME ApprovalCard renders inside, with its U-D frame intact.
    const card = wrap.querySelector('[data-part="approval-card"]')
    expect(card?.getAttribute('data-approval-id')).toBe('a_1')
    expect(card?.getAttribute('data-resolved')).toBe('false')
    expect(card?.className).toContain('rounded-[17px]')
    expect(card?.className).toContain('border-[0.5px]')
    // The wrapper receives focus when the card appears (the keyboard home).
    expect(document.activeElement).toBe(wrap)
    harness.unmount()
  })

  it('resolving the approval returns the box unchanged — draft, chips ring and queue stay as before', async () => {
    const harness = await mountWithPending([approvalRequested('a_1')])
    await screen.findByRole('button', { name: '仅此一次' })
    harness.emit(approvalResolved('a_1'))
    await waitFor(() => {
      expect(textarea().hasAttribute('disabled')).toBe(false)
    })
    expect(document.querySelector('[data-part="pending-request-slot"]')).toBeNull()
    // The turn is still running after the decision — the box returns in its
    // running state (stop button, no send), exactly as before the approval.
    expect(document.querySelector('[data-part="composer"]')).not.toBeNull()
    expect(screen.getByRole('button', { name: '停止' })).toBeTruthy()
    harness.unmount()
  })

  it('a pending question occupies the slot; answering returns the box', async () => {
    const harness = await mountWithPending([questionAsked(QUESTION_RESOURCE)])
    await waitFor(() => {
      expect(screen.queryByRole('textbox', { name: '消息输入框' })).toBeNull()
    })
    const card = slot().querySelector('[data-part="question-card"]')
    expect(card?.getAttribute('data-question-id')).toBe('q_1')
    expect(card?.getAttribute('data-answered')).toBe('false')

    fireEvent.click(screen.getByRole('radio', { name: '先跑测试' }))
    fireEvent.click(screen.getByRole('button', { name: '提交回答' }))
    await waitFor(() => {
      const posts = harness.requests.filter((request) => request.method === 'POST' && request.url.pathname.endsWith('/api/v1/questions/q_1'))
      expect(posts).toHaveLength(1)
      expect(JSON.parse(posts[0]!.bodyText ?? '{}')).toEqual({ choiceIds: ['c_test'] })
    })
    harness.emit(questionAnswered('q_1'))
    await waitFor(() => {
      expect(screen.queryByRole('textbox', { name: '消息输入框' })).not.toBeNull()
    })
    expect(document.querySelector('[data-part="pending-request-slot"]')).toBeNull()
    harness.unmount()
  })
})

describe('one at a time (card U-F §3)', () => {
  it('two pending approvals: the older shows; resolving it reveals the next; then the box', async () => {
    const harness = await mountWithPending([approvalRequested('a_1'), approvalRequested('a_2')])
    await waitFor(() => {
      expect(slot().querySelector('[data-part="approval-card"]')?.getAttribute('data-approval-id')).toBe('a_1')
    })
    fireEvent.click(screen.getByRole('button', { name: '仅此一次' }))
    await waitFor(() => {
      const posts = harness.requests.filter((request) => request.method === 'POST' && request.url.pathname === '/api/v1/approvals/a_1')
      expect(posts).toHaveLength(1)
      expect(JSON.parse(posts[0]!.bodyText ?? '{}')).toEqual({ decision: 'allow-once' })
    })
    harness.emit(approvalResolved('a_1'))
    await waitFor(() => {
      expect(slot().querySelector('[data-part="approval-card"]')?.getAttribute('data-approval-id')).toBe('a_2')
    })
    expect(screen.queryByRole('textbox', { name: '消息输入框' })).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: '仅此一次' }))
    await waitFor(() => {
      expect(harness.requests.some((request) => request.method === 'POST' && request.url.pathname === '/api/v1/approvals/a_2')).toBe(true)
    })
    harness.emit(approvalResolved('a_2'))
    await waitFor(() => {
      expect(screen.queryByRole('textbox', { name: '消息输入框' })).not.toBeNull()
    })
    harness.unmount()
  })

  it('an approval queued before a question shows first, the question follows', async () => {
    const harness = await mountWithPending([approvalRequested('a_1'), questionAsked(QUESTION_RESOURCE)])
    await waitFor(() => {
      expect(slot().querySelector('[data-part="approval-card"]')).not.toBeNull()
    })
    harness.emit(approvalResolved('a_1'))
    await waitFor(() => {
      expect(slot().querySelector('[data-part="question-card"]')).not.toBeNull()
    })
    harness.unmount()
  })

  it('an ask-user group mounts as one group card in the slot; Ctrl/⌘+Enter submits the batch once every member is covered', async () => {
    const harness = await mountWithPending([questionAsked(groupQuestion('q_1', 1)), questionAsked(groupQuestion('q_2', 2))])
    await waitFor(() => {
      expect(slot().querySelector('[data-part="question-group-card"]')).not.toBeNull()
    })
    // Nothing answered: the submit is disabled and Ctrl+Enter is a no-op.
    fireEvent.keyDown(slot(), { key: 'Enter', ctrlKey: true })
    expect(harness.requests.some((request) => request.url.pathname.endsWith('/questions/batch'))).toBe(false)

    // Answer member 1, then skip member 2 — the batch gate opens.
    fireEvent.click(screen.getByRole('radio', { name: '继续改' }))
    fireEvent.click(screen.getByRole('button', { name: '下一题' }))
    fireEvent.click(screen.getByRole('button', { name: '跳过' }))
    fireEvent.keyDown(slot(), { key: 'Enter', ctrlKey: true })
    await waitFor(() => {
      const posts = harness.requests.filter((request) => request.method === 'POST' && request.url.pathname.endsWith('/questions/batch'))
      expect(posts).toHaveLength(1)
      expect(JSON.parse(posts[0]!.bodyText ?? '{}')).toEqual({
        answers: [{ questionId: 'q_1', choiceIds: ['c_continue'] }, { questionId: 'q_2', skipped: true }],
      })
    })
    harness.unmount()
  })
})

describe('keyboard (card U-F §5, Cherry PermissionRequestComposer useHotkeys)', () => {
  it('Enter on the focused wrapper presses the primary allow-once', async () => {
    const harness = await mountWithPending([approvalRequested('a_1')])
    await screen.findByRole('button', { name: '仅此一次' })
    expect(document.activeElement).toBe(slot())
    fireEvent.keyDown(slot(), { key: 'Enter' })
    await waitFor(() => {
      const posts = harness.requests.filter((request) => request.method === 'POST' && request.url.pathname === '/api/v1/approvals/a_1')
      expect(posts).toHaveLength(1)
      expect(JSON.parse(posts[0]!.bodyText ?? '{}')).toEqual({ decision: 'allow-once' })
    })
    harness.unmount()
  })

  it('Escape on the wrapper denies', async () => {
    const harness = await mountWithPending([approvalRequested('a_1')])
    await screen.findByRole('button', { name: '拒绝' })
    fireEvent.keyDown(slot(), { key: 'Escape' })
    await waitFor(() => {
      const posts = harness.requests.filter((request) => request.method === 'POST' && request.url.pathname === '/api/v1/approvals/a_1')
      expect(posts).toHaveLength(1)
      expect(JSON.parse(posts[0]!.bodyText ?? '{}')).toEqual({ decision: 'deny' })
    })
    harness.unmount()
  })

  it('focus inside an interactive element of the card keeps the key there (no second decision)', async () => {
    const harness = await mountWithPending([approvalRequested('a_1')])
    await screen.findByRole('button', { name: '拒绝' })
    const deny = screen.getByRole('button', { name: '拒绝' })
    deny.focus()
    fireEvent.keyDown(deny, { key: 'Enter' })
    expect(harness.requests.some((request) => request.method === 'POST')).toBe(false)
    harness.unmount()
  })

  it('Escape on a question card submits nothing; Ctrl/⌘+Enter submits only once an answer exists', async () => {
    const harness = await mountWithPending([questionAsked(QUESTION_RESOURCE)])
    await screen.findByText('提交回答')
    fireEvent.keyDown(slot(), { key: 'Escape' })
    fireEvent.keyDown(slot(), { key: 'Enter' })
    expect(harness.requests.some((request) => request.method === 'POST' && request.url.pathname.includes('/questions'))).toBe(false)

    // No answer yet: even the mod key finds a disabled submit button.
    fireEvent.keyDown(slot(), { key: 'Enter', ctrlKey: true })
    expect(harness.requests.some((request) => request.method === 'POST' && request.url.pathname.includes('/questions'))).toBe(false)

    fireEvent.click(screen.getByRole('radio', { name: '先跑测试' }))
    fireEvent.keyDown(slot(), { key: 'Enter', ctrlKey: true })
    await waitFor(() => {
      const posts = harness.requests.filter((request) => request.method === 'POST' && request.url.pathname === '/api/v1/questions/q_1')
      expect(posts).toHaveLength(1)
      expect(JSON.parse(posts[0]!.bodyText ?? '{}')).toEqual({ choiceIds: ['c_test'] })
    })
    harness.unmount()
  })

  it('plain typing keys and IME composition keys on the wrapper do nothing', async () => {
    const harness = await mountWithPending([approvalRequested('a_1')])
    await screen.findByRole('button', { name: '仅此一次' })
    fireEvent.keyDown(slot(), { key: 'a' })
    fireEvent.keyDown(slot(), { key: 'Enter', isComposing: true })
    expect(harness.requests.some((request) => request.method === 'POST')).toBe(false)
    harness.unmount()
  })
})
