// Card F2.9 acceptance: single choice (radio, exactly one selectable),
// multiple choice (checkboxes accumulate), free-text-only question, empty
// answers cannot be submitted, submitting fires onAnswer once with
// {choiceIds, text} and disables the card, and a Question that already
// carries `answer` renders the submitted state without any interaction.
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import type { Question } from '@infinia/v2-protocol'

import { QuestionCard } from './QuestionCard.js'
import { initI18n } from '../../i18n/index.js'

const question = (overrides: Partial<Question> = {}): Question => ({
  id: 'q_1',
  sessionId: 's_1',
  turnId: 't_1',
  text: '边框色怎么处理？',
  choices: [
    { id: 'c_1', label: '引用主题变量（推荐）' },
    { id: 'c_2', label: '只在暗色主题下覆盖' },
  ],
  cardinality: 'single',
  allowFreeText: true,
  ...overrides,
})

const radioButton = (name: string): HTMLInputElement =>
  screen.getByRole('radio', { name }) as HTMLInputElement
const submitButton = (): HTMLButtonElement =>
  screen.getByRole('button', { name: '提交回答' }) as HTMLButtonElement

// Card V-B frame contract (Cherry AskUserQuestionComposer.tsx:345-352):
// 17px radius, 0.5px hairline border in --border, 10px inner padding, the
// translucent 88% --bg ground with backdrop blur — and none of the accent
// edge, the solid ground or the shadow the frame used to carry.
const assertCherryCardFrame = (card: Element): void => {
  expect(card.className).toContain('rounded-[17px]')
  expect(card.className).toContain('border-[0.5px]')
  expect(card.className).toContain('border-[color:var(--border)]')
  expect(card.className).toContain('p-2.5')
  expect(card.className).toContain('backdrop-blur')
  expect(card.className).toContain('bg-[color:color-mix(in_srgb,var(--bg)_88%,transparent)]')
  expect(card.className).not.toContain('rounded-[var(--r-md)]')
  expect(card.className).not.toContain('border-l-[3px]')
  expect(card.className).not.toContain('border-[color:var(--accent-line)]')
  expect(card.className).not.toContain('shadow-[var(--shadow-sm)]')
  expect(card.className).not.toContain('bg-[color:var(--bg)]')
}

beforeAll(async () => {
  await initI18n()
})

afterEach(() => {
  cleanup()
})

describe('QuestionCard', () => {
  it('single: picking one choice and submitting fires onAnswer once, then disables the card', () => {
    const onAnswer = vi.fn()
    render(<QuestionCard question={question()} onAnswer={onAnswer} />)
    expect(screen.getByText('边框色怎么处理？')).toBeTruthy()
    const first = radioButton('引用主题变量（推荐）')
    fireEvent.click(first)
    expect(first.checked).toBe(true)
    fireEvent.click(submitButton())
    expect(onAnswer).toHaveBeenCalledTimes(1)
    expect(onAnswer).toHaveBeenCalledWith({ choiceIds: ['c_1'] })
    expect(submitButton().disabled).toBe(true)
    for (const radio of screen.getAllByRole('radio') as HTMLInputElement[]) {
      expect(radio.disabled).toBe(true)
    }
    expect(screen.getByText('已提交')).toBeTruthy()
  })

  it('single mode keeps at most one selection', () => {
    render(<QuestionCard question={question()} onAnswer={vi.fn()} />)
    fireEvent.click(radioButton('引用主题变量（推荐）'))
    const second = radioButton('只在暗色主题下覆盖')
    fireEvent.click(second)
    expect(radioButton('引用主题变量（推荐）').checked).toBe(false)
    expect(second.checked).toBe(true)
  })

  it('multiple: checkboxes accumulate and the submit carries both ids', () => {
    const onAnswer = vi.fn()
    render(<QuestionCard question={question({ cardinality: 'multiple' })} onAnswer={onAnswer} />)
    const checkboxes = screen.getAllByRole('checkbox') as HTMLInputElement[]
    expect(checkboxes).toHaveLength(2)
    fireEvent.click(checkboxes[0] as HTMLInputElement)
    fireEvent.click(checkboxes[1] as HTMLInputElement)
    expect((checkboxes[0] as HTMLInputElement).checked).toBe(true)
    expect((checkboxes[1] as HTMLInputElement).checked).toBe(true)
    fireEvent.click(submitButton())
    expect(onAnswer).toHaveBeenCalledTimes(1)
    expect(onAnswer).toHaveBeenCalledWith({ choiceIds: ['c_1', 'c_2'] })
  })

  it('free text: a text-only answer submits the trimmed text', () => {
    const onAnswer = vi.fn()
    render(
      <QuestionCard question={question({ choices: [], allowFreeText: true })} onAnswer={onAnswer} />,
    )
    expect(screen.queryByRole('radio')).toBeNull()
    expect(screen.queryByRole('checkbox')).toBeNull()
    const textarea = screen.getByRole('textbox') as HTMLTextAreaElement
    fireEvent.change(textarea, { target: { value: '  只在暗色主题下覆盖  ' } })
    fireEvent.click(submitButton())
    expect(onAnswer).toHaveBeenCalledTimes(1)
    expect(onAnswer).toHaveBeenCalledWith({ choiceIds: [], text: '只在暗色主题下覆盖' })
    expect(textarea.disabled).toBe(true)
    expect(screen.getByText('已提交')).toBeTruthy()
  })

  it('an empty answer cannot be submitted until a choice or text exists', () => {
    const onAnswer = vi.fn()
    render(<QuestionCard question={question()} onAnswer={onAnswer} />)
    expect(submitButton().disabled).toBe(true)
    fireEvent.click(submitButton())
    expect(onAnswer).not.toHaveBeenCalled()
    fireEvent.change(screen.getByRole('textbox'), { target: { value: '随意' } })
    expect(submitButton().disabled).toBe(false)
  })

  it('a question that already carries answer renders the submitted state directly', () => {
    const onAnswer = vi.fn()
    render(
      <QuestionCard
        question={question({ answer: { choiceIds: ['c_2'], text: '只在暗色覆盖' } })}
        onAnswer={onAnswer}
      />,
    )
    expect(radioButton('只在暗色主题下覆盖').checked).toBe(true)
    expect(radioButton('引用主题变量（推荐）').checked).toBe(false)
    expect((screen.getByRole('textbox') as HTMLTextAreaElement).value).toBe('只在暗色覆盖')
    expect(submitButton().disabled).toBe(true)
    expect(screen.getByText('已提交')).toBeTruthy()
    fireEvent.click(submitButton())
    expect(onAnswer).not.toHaveBeenCalled()
  })

  // Card U-D (Cherry AskUserQuestionComposer option rows): full-width row
  // buttons — 44px minimum height, 12px radius, --bg-hover hover, a 32px
  // numbered circle and the 14px semibold label; the native input stays
  // visually hidden inside the row.
  it('renders the options as numbered full-width rows (card U-D)', () => {
    const { container } = render(<QuestionCard question={question()} onAnswer={vi.fn()} />)
    const rows = container.querySelectorAll('[data-part="question-option"]')
    expect(rows).toHaveLength(2)
    const first = rows[0] as HTMLElement
    expect(first.getAttribute('data-choice-id')).toBe('c_1')
    expect(first.getAttribute('data-selected')).toBe('false')
    expect(first.className).toContain('min-h-[44px]')
    expect(first.className).toContain('rounded-[12px]')
    expect(first.className).toContain('w-full')
    expect(first.className).toContain('hover:bg-[color:var(--bg-hover)]')
    // The numbered circle: 32px, muted ground, 13px medium number.
    const circle = first.querySelector('span[aria-hidden="true"]')
    expect(circle?.textContent).toBe('1')
    expect(circle?.className).toContain('size-8')
    expect(circle?.className).toContain('rounded-full')
    expect(circle?.className).toContain('bg-[color:var(--bg-muted)]')
    expect(circle?.className).toContain('text-[13px]')
    expect(circle?.className).toContain('font-medium')
    // Second row numbered 2; the label text is 14px semibold.
    expect(rows[1]?.querySelector('span[aria-hidden="true"]')?.textContent).toBe('2')
    // Card V-F: the label rides in its own part hook now — Cherry
    // AskUserQuestionComposer.tsx:443-448 wraps label + description in one
    // `min-w-0 flex-1` column, so the text classes moved onto the label span.
    const label = first.querySelector('[data-part="question-option-label"]')
    expect(label?.className).toContain('text-[length:var(--fs-14)]')
    expect(label?.className).toContain('font-semibold')
    // The semantic input is visually hidden but still in the row.
    expect(first.querySelector('input.sr-only')).not.toBeNull()
  })

  // Card V-F (audit 2.2; Cherry AskUserQuestionComposer.tsx:449-453): a choice
  // description renders as a 12px medium muted line under the label; a choice
  // without one renders no line; the label keeps its size and weight.
  it('renders the choice description as a muted 12px line under the label (card V-F)', () => {
    const { container } = render(
      <QuestionCard
        question={question({
          choices: [
            { id: 'c_1', label: 'SQLite', description: '零配置的单文件数据库' },
            { id: 'c_2', label: 'PostgreSQL' },
          ],
        })}
        onAnswer={vi.fn()}
      />,
    )
    const described = container.querySelector('[data-part="question-option"][data-choice-id="c_1"]') as HTMLElement
    const plain = container.querySelector('[data-part="question-option"][data-choice-id="c_2"]') as HTMLElement
    const description = described.querySelector('[data-part="question-option-description"]')
    expect(description?.textContent).toBe('零配置的单文件数据库')
    expect(description?.className).toContain('text-[length:var(--fs-12)]')
    expect(description?.className).toContain('font-medium')
    expect(description?.className).toContain('leading-4')
    expect(description?.className).toContain('text-[color:var(--text-2)]')
    // The label keeps its own size/weight; the plain row has no line at all.
    const describedLabel = described.querySelector('[data-part="question-option-label"]')
    expect(describedLabel?.className).toContain('text-[length:var(--fs-14)]')
    expect(describedLabel?.className).toContain('font-semibold')
    expect(plain.querySelector('[data-part="question-option-description"]')).toBeNull()
  })

  // Card V-F added item (Cherry AskUserQuestionComposer.tsx real inset chain):
  // the card frame carries p-2.5 (10px); the header rows add Cherry's px-1
  // (:362) so the question text sits 14px from the card edge — not the 24px
  // the pre-V-F px-3.5 children produced; the option rows stay full-bleed
  // inside the padded box with Cherry's px-3 content (:416/:426), and the
  // free-text box and action bar span the padded box like Cherry's footer
  // (:478-480) with no extra horizontal inset.
  it('matches Cherry content inset chain: 14px text, full-bleed rows and footer (card V-F)', () => {
    const { container } = render(<QuestionCard question={question()} onAnswer={vi.fn()} />)
    const card = container.querySelector('[data-part="question-card"]')
    if (card === null) throw new Error('question card missing')
    expect(card.className).toContain('p-2.5')
    const heading = card.querySelector('[data-part="question-heading"]')?.parentElement
    expect(heading?.className).toContain('px-1')
    expect(heading?.className).not.toContain('px-3.5')
    const text = card.querySelector('[data-part="question-text"]')
    expect(text?.className).toContain('px-1')
    expect(text?.className).not.toContain('px-3.5')
    const choices = card.querySelector('[data-part="question-choices"]')
    expect(choices?.className).not.toContain('px-')
    const row = card.querySelector('[data-part="question-option"]')
    expect(row?.className).toContain('px-3')
    const textarea = card.querySelector('[data-part="question-free-text"]')
    expect(textarea?.className).not.toContain('mx-3.5')
    const actions = card.querySelector('[data-part="question-actions"]')
    expect(actions?.className).not.toContain('px-3.5')
  })

  it('the selected row takes the accent treatment (card U-D)', () => {
    const { container } = render(<QuestionCard question={question()} onAnswer={vi.fn()} />)
    const first = container.querySelector('[data-part="question-option"][data-choice-id="c_1"]') as HTMLElement
    fireEvent.click(radioButton('引用主题变量（推荐）'))
    expect(first.getAttribute('data-selected')).toBe('true')
    expect(first.className).toContain('bg-[color:var(--accent-soft)]')
    expect(first.className).toContain('border-[color:var(--accent-line)]')
    const circle = first.querySelector('span[aria-hidden="true"]')
    expect(circle?.className).toContain('bg-[color:var(--accent)]')
    const second = container.querySelector('[data-part="question-option"][data-choice-id="c_2"]') as HTMLElement
    expect(second.getAttribute('data-selected')).toBe('false')
    expect(second.className).not.toContain('bg-[color:var(--accent-soft)]')
  })

  // Card V-B (audit 2.1; Cherry AskUserQuestionComposer.tsx:345-352): the
  // frame is Cherry's ask-user card chrome, in BOTH the pending and the
  // resolved/transcript render.
  it('renders the Cherry ask-user card frame while pending and once answered (card V-B)', () => {
    const pending = render(<QuestionCard question={question()} onAnswer={vi.fn()} />)
    const card = pending.container.querySelector('[data-part="question-card"]')
    if (card === null) throw new Error('question card missing')
    assertCherryCardFrame(card)
    pending.unmount()
    const resolved = render(<QuestionCard question={question({ answer: { choiceIds: ['c_1'] } })} />)
    const answeredCard = resolved.container.querySelector('[data-part="question-card"]')
    if (answeredCard === null) throw new Error('question card missing')
    assertCherryCardFrame(answeredCard)
  })

  // Card V-B (audit 2.3; Cherry AskUserQuestionComposer.tsx:465-471): a
  // single-choice row carries a 16px arrow at the row's right, hidden until
  // hover and always visible on the selected row.
  it('a single-choice row carries the hover-revealed arrow affordance (card V-B)', () => {
    const { container } = render(<QuestionCard question={question()} onAnswer={vi.fn()} />)
    const unselected = container.querySelector(
      '[data-part="question-option"][data-choice-id="c_2"]',
    ) as HTMLElement
    const arrow = unselected.querySelector('[data-part="question-option-trail"]') as HTMLElement
    expect(arrow.getAttribute('aria-hidden')).toBe('true')
    const glyph = arrow.querySelector('svg')
    if (glyph === null) throw new Error('arrow glyph missing')
    expect([...glyph.classList]).toContain('h-4')
    expect([...glyph.classList]).toContain('w-4')
    expect([...arrow.classList]).toContain('text-[color:var(--text-3)]')
    expect([...arrow.classList]).toContain('transition-opacity')
    expect([...arrow.classList]).toContain('opacity-0')
    expect([...arrow.classList]).toContain('group-hover:opacity-100')
    expect([...arrow.classList]).not.toContain('opacity-100')
    fireEvent.click(radioButton('只在暗色主题下覆盖'))
    expect(unselected.getAttribute('data-selected')).toBe('true')
    expect([...arrow.classList]).toContain('opacity-100')
    expect([...arrow.classList]).not.toContain('opacity-0')
  })

  // Card V-B (audit 2.3; Cherry AskUserQuestionComposer.tsx:456-463): a
  // multiple-choice row carries a 16px checkbox visual mirroring the hidden
  // native input's state — accent fill plus check glyph when checked,
  // --border-strong outline when not.
  it('a multiple-choice row carries the checkbox visual tied to the selection (card V-B)', () => {
    const { container } = render(
      <QuestionCard question={question({ cardinality: 'multiple' })} onAnswer={vi.fn()} />,
    )
    const row = container.querySelector(
      '[data-part="question-option"][data-choice-id="c_1"]',
    ) as HTMLElement
    const box = row.querySelector('[data-part="question-option-trail"]') as HTMLElement
    expect(box.getAttribute('aria-hidden')).toBe('true')
    expect([...box.classList]).toContain('size-4')
    expect([...box.classList]).toContain('border-[color:var(--border-strong)]')
    expect([...box.classList]).not.toContain('bg-[color:var(--accent)]')
    expect(box.querySelector('svg')).toBeNull()
    fireEvent.click(screen.getByRole('checkbox', { name: '引用主题变量（推荐）' }))
    expect(row.getAttribute('data-selected')).toBe('true')
    expect([...box.classList]).toContain('bg-[color:var(--accent)]')
    expect(box.querySelector('svg')).not.toBeNull()
  })
})
