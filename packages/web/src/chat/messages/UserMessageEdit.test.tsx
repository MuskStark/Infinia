// F2.13 遗留「编辑上一条用户消息并重发」: the bubble carries an edit entry,
// the inline editor shows the truncation warning, confirm hands the new text
// to the injected callback (the page owns the POST), cancel restores the
// bubble, and a pending edit disables its buttons. MessageList offers the
// entry on the LAST user message only, and only while the session is idle.
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { initialView, reduce, type Event, type SessionView } from '@infinia/v2-client'

import { initI18n } from '../../i18n/index.js'
import { MessageList } from './MessageList.js'
import { UserMessage } from './UserMessage.js'

beforeAll(async () => {
  await initI18n()
})

afterEach(cleanup)

let seq = 0
function turnStarted(sessionId: string, turnId: string, text: string): Event {
  seq += 1
  return {
    seq,
    ts: '2026-12-01T08:00:00Z',
    sessionId,
    turnId,
    type: 'turn.started',
    payload: { turnId, input: { text } },
  }
}

function turnCompleted(sessionId: string, turnId: string): Event {
  seq += 1
  return {
    seq,
    ts: '2026-12-01T08:00:01Z',
    sessionId,
    turnId,
    type: 'turn.completed',
    payload: { turnId, usage: { inputTokens: 3, outputTokens: 1 } },
  }
}

function viewOf(events: Event[]): SessionView {
  return events.reduce((view, event) => reduce(view, event), initialView)
}

describe('UserMessage edit entry', () => {
  it('renders no edit entry by default', () => {
    render(<UserMessage text="第一条" />)
    expect(screen.queryByRole('button', { name: '编辑并重发这条消息' })).toBeNull()
  })

  it('opens the inline editor with the original text and the truncation warning', () => {
    render(<UserMessage text="第一条" editable onEditResend={vi.fn()} />)
    fireEvent.click(screen.getByRole('button', { name: '编辑并重发这条消息' }))
    const input = screen.getByRole('textbox', { name: '编辑并重发这条消息' }) as HTMLTextAreaElement
    expect(input.value).toBe('第一条')
    expect(screen.getByText('确认后将截断这条消息之后的内容并重新发送。')).toBeTruthy()
    expect(screen.getByRole('button', { name: '截断并重发' })).toBeTruthy()
  })

  it('confirms with the edited text and hides the editor', () => {
    const onEditResend = vi.fn()
    render(<UserMessage text="第一条" editable onEditResend={onEditResend} />)
    fireEvent.click(screen.getByRole('button', { name: '编辑并重发这条消息' }))
    fireEvent.change(screen.getByRole('textbox', { name: '编辑并重发这条消息' }), {
      target: { value: '  改好了  ' },
    })
    fireEvent.click(screen.getByRole('button', { name: '截断并重发' }))
    expect(onEditResend).toHaveBeenCalledWith('改好了')
    expect(screen.queryByRole('textbox', { name: '编辑并重发这条消息' })).toBeNull()
    expect(screen.getByText('第一条')).toBeTruthy()
  })

  it('cancel restores the bubble without calling back', () => {
    const onEditResend = vi.fn()
    render(<UserMessage text="第一条" editable onEditResend={onEditResend} />)
    fireEvent.click(screen.getByRole('button', { name: '编辑并重发这条消息' }))
    fireEvent.click(screen.getByRole('button', { name: '取消' }))
    expect(onEditResend).not.toHaveBeenCalled()
    expect(screen.queryByRole('textbox')).toBeNull()
  })

  it('an empty edit disables the confirm; a pending edit disables both buttons', () => {
    const onEditResend = vi.fn()
    const { rerender } = render(
      <UserMessage text="第一条" editable onEditResend={onEditResend} />,
    )
    fireEvent.click(screen.getByRole('button', { name: '编辑并重发这条消息' }))
    fireEvent.change(screen.getByRole('textbox', { name: '编辑并重发这条消息' }), {
      target: { value: ' ' },
    })
    const confirm = screen.getByRole('button', { name: '截断并重发' }) as HTMLButtonElement
    expect(confirm.disabled).toBe(true)

    fireEvent.change(screen.getByRole('textbox', { name: '编辑并重发这条消息' }), {
      target: { value: '改' },
    })
    rerender(<UserMessage text="第一条" editable onEditResend={onEditResend} editPending />)
    expect((screen.getByRole('button', { name: '截断并重发' }) as HTMLButtonElement).disabled).toBe(true)
    expect((screen.getByRole('button', { name: '取消' }) as HTMLButtonElement).disabled).toBe(true)
    expect(onEditResend).not.toHaveBeenCalled()
  })
})

describe('MessageList edit wiring', () => {
  const SESSION = 's_1'
  const markdown = (text: string) => text

  it('offers the edit entry on the last user message only, while idle', () => {
    const view = viewOf([
      turnStarted(SESSION, 't_1', '第一条'),
      turnCompleted(SESSION, 't_1'),
      turnStarted(SESSION, 't_2', '第二条'),
      turnCompleted(SESSION, 't_2'),
    ])
    render(<MessageList view={view} renderMarkdown={markdown} onEditResend={vi.fn()} />)
    const entries = screen.getAllByRole('button', { name: '编辑并重发这条消息' })
    expect(entries.length).toBe(1)
    // The last user message ("第二条") sits closest to the edit entry.
    fireEvent.click(entries[0]!)
    expect((screen.getByRole('textbox', { name: '编辑并重发这条消息' }) as HTMLTextAreaElement).value).toBe('第二条')
  })

  it('offers no edit entry while a turn is running', () => {
    const view = viewOf([
      turnStarted(SESSION, 't_1', '第一条'),
      turnCompleted(SESSION, 't_1'),
      turnStarted(SESSION, 't_2', '第二条'),
    ])
    render(<MessageList view={view} renderMarkdown={markdown} />)
    expect(screen.queryByRole('button', { name: '编辑并重发这条消息' })).toBeNull()
  })

  it('offers no edit entry without an onEditResend callback', () => {
    const view = viewOf([turnStarted(SESSION, 't_1', '第一条'), turnCompleted(SESSION, 't_1')])
    render(<MessageList view={view} renderMarkdown={markdown} />)
    expect(screen.queryByRole('button', { name: '编辑并重发这条消息' })).toBeNull()
  })
})
