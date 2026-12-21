// Card V-A / specs/web R155 (E278 ①②): the composer's intake — a drag
// carrying files arms the dashed success border + tinted overlay and a drop
// hands the Files to the shell's existing attachment path; a plain text drag
// arms nothing. Paste with files on the textarea becomes attachments while
// its text part still lands in the draft (Cherry useFileDragDrop +
// usePasteHandler — structure only).
import { act, cleanup, render, screen } from '@testing-library/react'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'

import { Composer, type ComposerProps } from './Composer.js'
import { initI18n } from '../../i18n/index.js'

const base = (overrides: Partial<ComposerProps> = {}): ComposerProps => ({
  value: '',
  onChange: vi.fn(),
  onSubmit: vi.fn(),
  onStop: vi.fn(),
  status: 'idle',
  ...overrides,
})

const makeFile = (name = 'dropped.pdf'): File => new File(['data'], name, { type: 'application/pdf' })

/** The slice of DataTransfer the intake reads, installed on a plain Event. */
interface TransferStub {
  files: File[]
  types: readonly string[]
  getData(type: string): string
}

function dispatch(target: Element, type: string, transfer: TransferStub): boolean {
  const event = new Event(type, { bubbles: true, cancelable: true })
  Object.defineProperty(event, 'dataTransfer', { value: transfer })
  // act(): arming/disarming the overlay is a React state change, and a raw
  // dispatchEvent outside React's event system must flush inside act.
  let notPrevented = false
  act(() => {
    notPrevented = target.dispatchEvent(event)
  })
  return notPrevented
}

function dispatchPaste(target: Element, transfer: TransferStub): boolean {
  const event = new Event('paste', { bubbles: true, cancelable: true })
  Object.defineProperty(event, 'clipboardData', { value: transfer })
  return target.dispatchEvent(event)
}

const filesTransfer = (files: readonly File[]): TransferStub => ({
  files: [...files],
  types: files.length > 0 ? ['Files'] : ['text/plain'],
  getData: () => '',
})

const textTransfer = (text: string): TransferStub => ({
  files: [],
  types: ['text/plain'],
  getData: (type: string) => (type === 'text/plain' ? text : ''),
})

const card = (): Element => {
  const el = document.querySelector('[data-part="composer"]')
  if (el === null) throw new Error('composer card missing')
  return el
}

const textarea = (): HTMLTextAreaElement =>
  screen.getByRole('textbox', { name: '消息输入框' }) as HTMLTextAreaElement

const dashed = (): boolean => card().className.includes('border-dashed')

beforeAll(async () => {
  await initI18n()
})

afterEach(cleanup)

describe('composer drag-and-drop intake (specs/web R155, E278 ①)', () => {
  it('a drag carrying Files arms the dashed success border + tinted overlay', () => {
    render(<Composer {...base({ onIntakeFiles: vi.fn() })} />)
    expect(card().className).toContain('border-[0.5px]')
    dispatch(card(), 'dragenter', filesTransfer([makeFile()]))
    expect(dashed()).toBe(true)
    expect(card().className).toContain('border-2')
    expect(card().className).toContain('border-[color:var(--success)]')
    expect(card().className).toContain('before:bg-[color:var(--success)]/[0.03]')
    expect(card().className).toContain('before:absolute')
    expect(card().className).toContain('before:inset-0')
    expect(card().className).toContain('before:rounded-[20px]')
    // Weight-tie discipline: the 0.5px border class leaves while dragging.
    expect(card().className).not.toContain('border-[0.5px]')
    expect(card().className).not.toContain('border-[color:var(--border)]')
  })

  it('a plain text drag arms nothing', () => {
    render(<Composer {...base({ onIntakeFiles: vi.fn() })} />)
    dispatch(card(), 'dragenter', textTransfer('just words'))
    expect(dashed()).toBe(false)
    expect(card().className).toContain('border-[0.5px]')
  })

  it('dragleave disarms the overlay', () => {
    render(<Composer {...base({ onIntakeFiles: vi.fn() })} />)
    dispatch(card(), 'dragenter', filesTransfer([makeFile()]))
    expect(dashed()).toBe(true)
    dispatch(card(), 'dragleave', filesTransfer([makeFile()]))
    expect(dashed()).toBe(false)
    expect(card().className).toContain('border-[0.5px]')
  })

  it('a drop hands the dropped Files to the attachment intake and disarms', () => {
    const onIntakeFiles = vi.fn()
    render(<Composer {...base({ onIntakeFiles })} />)
    const file = makeFile()
    dispatch(card(), 'dragenter', filesTransfer([file]))
    const notPrevented = dispatch(card(), 'drop', filesTransfer([file]))
    expect(onIntakeFiles).toHaveBeenCalledTimes(1)
    expect(onIntakeFiles.mock.calls[0]?.[0]).toEqual([file])
    expect(onIntakeFiles.mock.calls[0]?.[0]?.[0]).toBe(file)
    expect(dashed()).toBe(false)
    expect(notPrevented).toBe(false)
  })

  it('a drop without files stays untouched (no intake call, no preventDefault)', () => {
    const onIntakeFiles = vi.fn()
    render(<Composer {...base({ onIntakeFiles })} />)
    const notPrevented = dispatch(card(), 'drop', textTransfer('words'))
    expect(onIntakeFiles).not.toHaveBeenCalled()
    expect(notPrevented).toBe(true)
    expect(dashed()).toBe(false)
  })
})

describe('composer paste intake (specs/web R155, E278 ②)', () => {
  it('a paste carrying a file becomes an attachment and is not inserted as text', () => {
    const onIntakeFiles = vi.fn()
    const onChange = vi.fn()
    render(<Composer {...base({ onIntakeFiles, onChange })} />)
    const notPrevented = dispatchPaste(textarea(), filesTransfer([makeFile('p.pdf')]))
    expect(onIntakeFiles).toHaveBeenCalledTimes(1)
    expect(onIntakeFiles.mock.calls[0]?.[0]?.[0]?.name).toBe('p.pdf')
    expect(notPrevented).toBe(false)
    expect(onChange).not.toHaveBeenCalled()
  })

  it('a paste with only text keeps the default insertion (not prevented, no chip)', () => {
    const onIntakeFiles = vi.fn()
    const onChange = vi.fn()
    render(<Composer {...base({ onIntakeFiles, onChange })} />)
    const notPrevented = dispatchPaste(textarea(), textTransfer('纯文本'))
    expect(onIntakeFiles).not.toHaveBeenCalled()
    expect(onChange).not.toHaveBeenCalled()
    expect(notPrevented).toBe(true)
  })

  it('a paste with files AND text does both: chip + the text into the draft', () => {
    const onIntakeFiles = vi.fn()
    const onChange = vi.fn()
    render(<Composer {...base({ value: 'ab', onChange, onIntakeFiles })} />)
    const transfer: TransferStub = {
      ...filesTransfer([makeFile('both.bin')]),
      getData: (type: string) => (type === 'text/plain' ? 'CD' : ''),
    }
    const stub = textarea()
    Object.defineProperty(stub, 'selectionStart', { value: 2 })
    Object.defineProperty(stub, 'selectionEnd', { value: 2 })
    const notPrevented = dispatchPaste(stub, transfer)
    expect(onIntakeFiles).toHaveBeenCalledTimes(1)
    expect(onChange).toHaveBeenCalledTimes(1)
    expect(onChange).toHaveBeenCalledWith('abCD')
    expect(notPrevented).toBe(false)
  })
})
