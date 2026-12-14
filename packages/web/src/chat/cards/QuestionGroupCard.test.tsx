// Spec specs/web/SPEC.md (question group card, card F2.9/C27; design
// reference Cherry Studio AskUserQuestionCard.tsx): one card per ask-user
// group (shared `groupId`), one question visible at a time with previous/
// next navigation and a "current / total" position, header badge only when
// the member carries one, submit disabled until every member is answered or
// skipped, one batch submission covering answered and skipped items, a
// completed view with one answer row per member (skipped ones read
// 已跳过), live growth as member frames arrive, and unchanged single
// flow for questions without a group.
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import type { Event } from '@infinia/v2-client'
import type { Question, QuestionChoice } from '@infinia/v2-protocol'
import type { BatchAnswerItem } from '@infinia/v2-protocol'

import { QuestionGroupCard } from './QuestionGroupCard.js'
import { createFeed, SID, TS } from '../messages/harness.js'
import { initI18n } from '../../i18n/index.js'

beforeAll(async () => {
  await initI18n()
})

afterEach(() => {
  cleanup()
})

// A member of one ask-user group (groupId = the tool call id). id/index are
// always given; everything else follows the single-question defaults.
const groupQuestion = (id: string, index: number, overrides: Partial<Question> = {}): Question => ({
  id,
  sessionId: 's_1',
  turnId: 't_1',
  groupId: 'call_1',
  index,
  total: 2,
  text: `问题${index}：选哪个？`,
  choices: [
    { id: `${id}_a`, label: `选项甲-${index}` },
    { id: `${id}_b`, label: `选项乙-${index}` },
  ],
  cardinality: 'single',
  allowFreeText: false,
  ...overrides,
})

const previousButton = (): HTMLButtonElement =>
  screen.getByRole('button', { name: '上一题' }) as HTMLButtonElement
const nextButton = (): HTMLButtonElement =>
  screen.getByRole('button', { name: '下一题' }) as HTMLButtonElement
const skipButton = (): HTMLButtonElement =>
  screen.getByRole('button', { name: '跳过' }) as HTMLButtonElement
const submitButton = (): HTMLButtonElement =>
  screen.getByRole('button', { name: '提交' }) as HTMLButtonElement
const positionText = (): string => {
  const node = screen.getByText((_, element) => element?.getAttribute('data-part') === 'question-position')
  if (node === null) throw new Error('position node missing')
  return node.textContent ?? ''
}

describe('QuestionGroupCard', () => {
  it('renders one card per group and only the first question until navigating', () => {
    const { container } = render(
      <QuestionGroupCard questions={[groupQuestion('q_1', 1), groupQuestion('q_2', 2)]} />,
    )
    expect(container.querySelectorAll('[data-part="question-group-card"]')).toHaveLength(1)
    expect(container.querySelector('[data-part="question-group-card"]')?.getAttribute('data-group-id')).toBe('call_1')
    expect(screen.getByText('问题1：选哪个？')).toBeTruthy()
    expect(screen.queryByText('问题2：选哪个？')).toBeNull()
    expect(positionText()).toBe('1 / 2')
    expect(previousButton().disabled).toBe(true)
    expect(nextButton().disabled).toBe(false)
  })

  it('navigation moves between members and disables at both ends', () => {
    render(<QuestionGroupCard questions={[groupQuestion('q_1', 1), groupQuestion('q_2', 2)]} />)
    fireEvent.click(nextButton())
    expect(screen.getByText('问题2：选哪个？')).toBeTruthy()
    expect(screen.queryByText('问题1：选哪个？')).toBeNull()
    expect(positionText()).toBe('2 / 2')
    expect(nextButton().disabled).toBe(true)
    expect(previousButton().disabled).toBe(false)
    fireEvent.click(previousButton())
    expect(screen.getByText('问题1：选哪个？')).toBeTruthy()
    expect(positionText()).toBe('1 / 2')
    expect(previousButton().disabled).toBe(true)
  })

  it('shows the header badge only for members that carry one', () => {
    const { container } = render(
      <QuestionGroupCard
        questions={[groupQuestion('q_1', 1, { header: '数据库' }), groupQuestion('q_2', 2)]}
      />,
    )
    expect(screen.getByText('数据库')).toBeTruthy()
    expect(container.querySelectorAll('[data-part="question-header-badge"]')).toHaveLength(1)
    fireEvent.click(nextButton())
    expect(screen.queryByText('数据库')).toBeNull()
    expect(container.querySelectorAll('[data-part="question-header-badge"]')).toHaveLength(0)
  })

  // Card U-D (Cherry AskUserQuestionComposer option rows): the members'
  // choices render as the same numbered full-width rows the single card uses.
  it('renders member choices as numbered full-width option rows (card U-D)', () => {
    const { container } = render(
      <QuestionGroupCard questions={[groupQuestion('q_1', 1), groupQuestion('q_2', 2)]} />,
    )
    const rows = container.querySelectorAll('[data-part="question-option"]')
    expect(rows).toHaveLength(2)
    const first = rows[0] as HTMLElement
    expect(first.className).toContain('min-h-[44px]')
    expect(first.className).toContain('rounded-[12px]')
    expect(first.querySelector('span[aria-hidden="true"]')?.textContent).toBe('1')
    fireEvent.click(screen.getByRole('radio', { name: '选项甲-1' }))
    expect(first.getAttribute('data-selected')).toBe('true')
    expect(first.className).toContain('bg-[color:var(--accent-soft)]')
  })

  it('submit stays disabled until every member is answered or skipped', () => {
    render(<QuestionGroupCard questions={[groupQuestion('q_1', 1), groupQuestion('q_2', 2)]} />)
    expect(submitButton().disabled).toBe(true)
    fireEvent.click(screen.getByRole('radio', { name: '选项甲-1' }))
    expect(submitButton().disabled).toBe(true)
    fireEvent.click(nextButton())
    fireEvent.click(skipButton())
    expect(submitButton().disabled).toBe(false)
  })

  it('skip marks the current member (controls lock, label reads pressed) and can be undone', () => {
    render(<QuestionGroupCard questions={[groupQuestion('q_1', 1), groupQuestion('q_2', 2)]} />)
    fireEvent.click(nextButton())
    fireEvent.click(skipButton())
    expect(skipButton().getAttribute('aria-pressed')).toBe('true')
    const radio = screen.getByRole('radio', { name: '选项甲-2' }) as HTMLInputElement
    expect(radio.disabled).toBe(true)
    fireEvent.click(skipButton())
    expect(skipButton().getAttribute('aria-pressed')).toBe('false')
    expect((screen.getByRole('radio', { name: '选项甲-2' }) as HTMLInputElement).disabled).toBe(false)
  })

  it('submitting fires onAnswerQuestions exactly once with answered and skipped items', () => {
    const onAnswerQuestions = vi.fn<(answers: readonly BatchAnswerItem[]) => void>()
    render(
      <QuestionGroupCard
        questions={[groupQuestion('q_1', 1), groupQuestion('q_2', 2)]}
        onAnswerQuestions={onAnswerQuestions}
      />,
    )
    fireEvent.click(screen.getByRole('radio', { name: '选项甲-1' }))
    fireEvent.click(nextButton())
    fireEvent.click(skipButton())
    fireEvent.click(submitButton())
    expect(onAnswerQuestions).toHaveBeenCalledTimes(1)
    expect(onAnswerQuestions).toHaveBeenCalledWith([
      { questionId: 'q_1', choiceIds: ['q_1_a'] },
      { questionId: 'q_2', skipped: true },
    ])
    // The card collapsed: no submit affordance remains.
    expect(screen.queryByRole('button', { name: '提交' })).toBeNull()
  })

  it('a free-text member rides the batch as {choiceIds: [], text} (trimmed)', () => {
    const onAnswerQuestions = vi.fn<(answers: readonly BatchAnswerItem[]) => void>()
    render(
      <QuestionGroupCard
        questions={[groupQuestion('q_1', 1, { choices: [] as QuestionChoice[], allowFreeText: true })]}
        onAnswerQuestions={onAnswerQuestions}
      />,
    )
    // One member: no navigation bar, no position text.
    expect(screen.queryByRole('button', { name: '上一题' })).toBeNull()
    expect(screen.queryByRole('button', { name: '下一题' })).toBeNull()
    expect(screen.queryByText('1 / 1')).toBeNull()
    fireEvent.change(screen.getByRole('textbox'), { target: { value: '  自由作答  ' } })
    fireEvent.click(submitButton())
    expect(onAnswerQuestions).toHaveBeenCalledTimes(1)
    expect(onAnswerQuestions).toHaveBeenCalledWith([{ questionId: 'q_1', choiceIds: [], text: '自由作答' }])
  })

  it('after submit the card collapses to one answer row per member, skipped ones read 已跳过', () => {
    const { container } = render(
      <QuestionGroupCard
        questions={[groupQuestion('q_1', 1), groupQuestion('q_2', 2)]}
        onAnswerQuestions={vi.fn()}
      />,
    )
    fireEvent.click(screen.getByRole('radio', { name: '选项甲-1' }))
    fireEvent.click(nextButton())
    fireEvent.click(skipButton())
    fireEvent.click(submitButton())
    const completed = container.querySelector('[data-part="question-group-completed"]')
    expect(completed).not.toBeNull()
    expect(container.querySelectorAll('[data-part="question-answer-row"]')).toHaveLength(2)
    const rows = container.querySelectorAll('[data-part="question-answer-row"]')
    expect(rows[0]?.getAttribute('data-question-id')).toBe('q_1')
    expect(rows[0]?.textContent).toContain('选项甲-1')
    expect(rows[1]?.getAttribute('data-question-id')).toBe('q_2')
    expect(rows[1]?.textContent).toContain('已跳过')
    expect(screen.queryByRole('radio')).toBeNull()
    expect(screen.queryByRole('button', { name: '提交' })).toBeNull()
  })

  it('a replayed group whose members carry answers renders the completed view directly', () => {
    const onAnswerQuestions = vi.fn<(answers: readonly BatchAnswerItem[]) => void>()
    const { container } = render(
      <QuestionGroupCard
        questions={[
          groupQuestion('q_1', 1, { answer: { choiceIds: ['q_1_b'] } }),
          // C34: a skipped member replays with the view `skipped` mark (no answer).
          groupQuestion('q_2', 2, { skipped: true }),
        ]}
        onAnswerQuestions={onAnswerQuestions}
      />,
    )
    expect(container.querySelector('[data-part="question-group-completed"]')).not.toBeNull()
    const rows = container.querySelectorAll('[data-part="question-answer-row"]')
    expect(rows).toHaveLength(2)
    expect(rows[0]?.textContent).toContain('选项乙-1')
    expect(rows[1]?.textContent).toContain('已跳过')
    expect(screen.queryByRole('radio')).toBeNull()
    fireEvent.click(screen.getByText('问题1：选哪个？'))
    expect(onAnswerQuestions).not.toHaveBeenCalled()
  })

  it('a partially settled group (one member neither answered nor skipped) stays collecting (card C34)', () => {
    const onAnswerQuestions = vi.fn<(answers: readonly BatchAnswerItem[]) => void>()
    const { container } = render(
      <QuestionGroupCard
        questions={[
          groupQuestion('q_1', 1, { answer: { choiceIds: ['q_1_a'] } }),
          groupQuestion('q_2', 2),
        ]}
        onAnswerQuestions={onAnswerQuestions}
      />,
    )
    // Only q_1 settled: the card keeps collecting and the submit stays available.
    expect(container.querySelector('[data-part="question-group-completed"]')).toBeNull()
    expect(container.querySelector('[data-part="question-group-submit"]')).not.toBeNull()
    expect(onAnswerQuestions).not.toHaveBeenCalled()
  })
})

// --- MessageList wiring: grouped frames fold into one growing group card ----
// (Card U-F: while pending the card mounts in the composer slot; the tests
// below check the transcript's settled record and the slot tests the live one.)

let seq = 0
const groupAsked = (
  questionId: string,
  groupId: string,
  index: number,
  total: number,
  overrides: Partial<Question> = {},
): Event => ({
  seq: ++seq,
  ts: TS,
  sessionId: SID,
  turnId: 't_1',
  type: 'question.asked',
  payload: {
    id: questionId,
    sessionId: SID,
    turnId: 't_1',
    text: `问题${index}：选哪个？`,
    choices: [
      { id: `${questionId}_a`, label: `选项甲-${index}` },
      { id: `${questionId}_b`, label: `选项乙-${index}` },
    ],
    cardinality: 'single',
    allowFreeText: false,
    groupId,
    index,
    total,
    ...overrides,
  },
})

const plainQuestionAsked = (questionId: string): Event => ({
  seq: ++seq,
  ts: TS,
  sessionId: SID,
  turnId: 't_1',
  type: 'question.asked',
  payload: {
    id: questionId,
    sessionId: SID,
    turnId: 't_1',
    text: '继续改还是先跑测试？',
    choices: [
      { id: 'c_continue', label: '继续改' },
      { id: 'c_test', label: '先跑测试' },
    ],
    cardinality: 'single',
    allowFreeText: true,
  },
})

const memberAnswered = (questionId: string, choiceId: string): Event => ({
  seq: ++seq,
  ts: TS,
  sessionId: SID,
  turnId: 't_1',
  type: 'question.answered',
  payload: { questionId, answer: { choiceIds: [choiceId] } },
})

const memberSkipped = (questionId: string): Event => ({
  seq: ++seq,
  ts: TS,
  sessionId: SID,
  turnId: 't_1',
  type: 'question.answered',
  payload: { questionId, skipped: true },
})

describe('MessageList question grouping (specs/web/SPEC.md R2/R5)', () => {
  let feed: ReturnType<typeof createFeed>

  // Card U-F: while members are open the group collects answers in the
  // composer slot, so the transcript renders NO card for it; once every
  // member is answered or skipped the completed record renders exactly once
  // — one group card, never separate cards (the batch submission itself is
  // wired in the slot; PendingRequestSlot.test.tsx pins that POST).
  it('renders no pending group card, and one completed group card once every member settles', () => {
    feed = createFeed({ sessionId: SID })
    feed.mount()
    // First member arrives: pending — nothing in the transcript.
    feed.feed(groupAsked('q_1', 'call_1', 1, 2))
    expect(feed.container().querySelectorAll('[data-part="question-group-card"]')).toHaveLength(0)
    expect(feed.container().querySelectorAll('[data-part="question-card"]')).toHaveLength(0)

    // Second member arrives: still pending — still no card.
    feed.feed(groupAsked('q_2', 'call_1', 2, 2))
    expect(feed.container().querySelectorAll('[data-part="question-group-card"]')).toHaveLength(0)

    // Both members settle: ONE completed group card, no single cards beside it.
    feed.feed(memberAnswered('q_1', 'q_1_a'), memberSkipped('q_2'))
    expect(feed.container().querySelectorAll('[data-part="question-group-card"]')).toHaveLength(1)
    expect(feed.container().querySelectorAll('[data-part="question-card"]')).toHaveLength(0)
    expect(feed.container().querySelector('[data-part="question-group-card"]')?.getAttribute('data-group-id')).toBe('call_1')
    expect(feed.container().querySelector('[data-part="question-group-card"]')?.getAttribute('data-answered')).toBe('true')
    expect(feed.container().querySelectorAll('[data-part="question-answer-row"]')).toHaveLength(2)
    expect(screen.getByText('已跳过')).toBeTruthy()
  })

  // Card U-F: a single-member group and a plain question alike collect
  // answers in the composer slot; their settled records keep the right card
  // shapes here (group shape for the grouped one, single card otherwise).
  it('a question without a group keeps the single card shape once settled, like the group shape', () => {
    feed = createFeed({ sessionId: SID })
    feed.mount()
    feed.feed(groupAsked('q_9', 'call_9', 1, 1), plainQuestionAsked('q_plain'))
    // Both pending: no cards in the transcript at all.
    expect(feed.container().querySelectorAll('[data-part="question-group-card"]')).toHaveLength(0)
    expect(feed.container().querySelectorAll('[data-part="question-card"]')).toHaveLength(0)

    feed.feed(memberAnswered('q_9', 'q_9_a'), memberAnswered('q_plain', 'c_test'))
    // A settled single-member group keeps the GROUP card shape.
    expect(feed.container().querySelectorAll('[data-part="question-group-card"]')).toHaveLength(1)
    expect(feed.container().querySelector('[data-part="question-group-card"]')?.getAttribute('data-answered')).toBe('true')
    // The plain F2.9 card (no groupId) keeps the single card shape.
    expect(feed.container().querySelectorAll('[data-part="question-card"]')).toHaveLength(1)
    expect(feed.container().querySelector('[data-part="question-card"]')?.getAttribute('data-question-id')).toBe('q_plain')
    expect(feed.container().querySelector('[data-part="question-card"]')?.getAttribute('data-answered')).toBe('true')
  })
})
