// Card F2.13 acceptance (chip actions): each queued chip offers edit (inline
// input → commit), drop and insert-now, all addressed by turn id; hidden ids
// are filtered out; the edited-text override wins over the view's text; and
// the strip renders nothing when the queue is empty or fully hidden.
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'

import { QueueStrip, type QueueStripProps } from './QueueStrip.js'
import { initI18n } from '../../i18n/index.js'

beforeAll(async () => {
  await initI18n()
})

afterEach(cleanup)

const base = (overrides: Partial<QueueStripProps> = {}): QueueStripProps => ({
  queue: [
    { turnId: 't_9', position: 1, text: '排队第一条' },
    { turnId: 't_10', position: 2, text: '排队第二条' },
  ],
  onEdit: vi.fn(),
  onDrop: vi.fn(),
  onSteer: vi.fn(),
  ...overrides,
})

const chipOf = (turnId: string): Element => {
  const chip = document.querySelector(`[data-part="queue-chip"][data-turn-id="${turnId}"]`)
  if (chip === null) throw new Error(`no queue chip for ${turnId}`)
  return chip
}

describe('QueueStrip', () => {
  it('renders one chip per queued turn with position badge and summary', () => {
    render(<QueueStrip {...base()} />)
    expect(screen.getByRole('list', { name: '排队的回合' })).toBeTruthy()
    expect(chipOf('t_9').querySelector('[data-part="queue-position"]')?.textContent).toBe('#1')
    expect(chipOf('t_10').querySelector('[data-part="queue-position"]')?.textContent).toBe('#2')
    expect(screen.getByText('排队第一条')).toBeTruthy()
    expect(screen.getByText('排队第二条')).toBeTruthy()
  })

  it('insert-now hands the turn id to the shell', () => {
    const props = base()
    render(<QueueStrip {...props} />)
    fireEvent.click(screen.getAllByRole('button', { name: '现在插入' })[0]!)
    expect(props.onSteer).toHaveBeenCalledTimes(1)
    expect(props.onSteer).toHaveBeenCalledWith('t_9')
  })

  it('drop hands the turn id to the shell', () => {
    const props = base()
    render(<QueueStrip {...props} />)
    fireEvent.click(screen.getAllByRole('button', { name: '丢弃' })[1]!)
    expect(props.onDrop).toHaveBeenCalledTimes(1)
    expect(props.onDrop).toHaveBeenCalledWith('t_10')
  })

  it('edit opens an inline input and commits the trimmed text', () => {
    const props = base()
    render(<QueueStrip {...props} />)
    fireEvent.click(screen.getAllByRole('button', { name: '编辑' })[0]!)
    const input = screen.getByRole('textbox', { name: '编辑排队内容' }) as HTMLInputElement
    expect(input.value).toBe('排队第一条')
    fireEvent.change(input, { target: { value: '  改好了  ' } })
    fireEvent.click(screen.getByRole('button', { name: '保存' }))
    expect(props.onEdit).toHaveBeenCalledTimes(1)
    expect(props.onEdit).toHaveBeenCalledWith('t_9', '改好了')
    expect(screen.queryByRole('textbox', { name: '编辑排队内容' })).toBeNull()
  })

  it('empty edits and Escape never commit', () => {
    const props = base()
    render(<QueueStrip {...props} />)
    fireEvent.click(screen.getAllByRole('button', { name: '编辑' })[0]!)
    const input = screen.getByRole('textbox', { name: '编辑排队内容' })
    fireEvent.keyDown(input, { key: 'Escape' })
    expect(props.onEdit).not.toHaveBeenCalled()
    expect(screen.queryByRole('textbox', { name: '编辑排队内容' })).toBeNull()

    fireEvent.click(screen.getAllByRole('button', { name: '编辑' })[0]!)
    fireEvent.change(screen.getByRole('textbox', { name: '编辑排队内容' }), { target: { value: '   ' } })
    fireEvent.click(screen.getByRole('button', { name: '保存' }))
    expect(props.onEdit).not.toHaveBeenCalled()
  })

  it('hides chips whose turn id the shell marked hidden', () => {
    render(<QueueStrip {...base({ hiddenTurnIds: new Set(['t_9']) })} />)
    expect(screen.queryByText('排队第一条')).toBeNull()
    expect(screen.getByText('排队第二条')).toBeTruthy()
  })

  it('the edited-text override wins over the view text', () => {
    render(<QueueStrip {...base({ editedTexts: { t_10: '覆盖后的文本' } })} />)
    expect(screen.getByText('覆盖后的文本')).toBeTruthy()
    expect(screen.queryByText('排队第二条')).toBeNull()
  })

  it('renders nothing for an empty or fully hidden queue', () => {
    const empty = render(<QueueStrip {...base({ queue: [] })} />)
    expect(empty.container.querySelector('[data-part="queue-strip"]')).toBeNull()
    empty.unmount()
    const hidden = render(<QueueStrip {...base({ hiddenTurnIds: new Set(['t_9', 't_10']) })} />)
    expect(hidden.container.querySelector('[data-part="queue-strip"]')).toBeNull()
  })

  // R127 ② (E244): the strip spans the composer column's content width — the
  // column is the only cap, so the strip centres and caps nothing itself.
  it('brings no width cap or centring of its own (E244)', () => {
    render(<QueueStrip {...base()} />)
    const strip = document.querySelector('[data-part="queue-strip"]')
    if (strip === null) throw new Error('queue strip missing')
    expect([...strip.classList].filter((name) => name === 'mx-auto' || name.startsWith('max-w-'))).toEqual([])
    expect(strip.classList.contains('w-full')).toBe(true)
  })
})
