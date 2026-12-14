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
})
