// F2.13 遗留「编辑上一条用户消息并重发」: the bubble carries an edit entry,
// the inline editor shows the truncation warning, confirm hands the new text
// to the injected callback (the page owns the POST), cancel restores the
// bubble, and a pending edit disables its buttons. MessageList offers the
// entry on the LAST user message only, and only while the session is idle.
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { initialView, reduce, type AttachmentRef, type Event, type Platform, type SessionView } from '@infinia/v2-client'
import type { Attachment } from '@infinia/v2-protocol'

import { initI18n } from '../../i18n/index.js'
import { PlatformProvider } from '../../platform/PlatformProvider.js'
import { useChatPrefsStore } from '../../state/chatPrefs.js'
import { scriptedPlatform } from '../../test/composerWorld.js'
import type { AttachmentUploader, UploadOptions } from '../composer/xhrUpload.js'
import { MessageList } from './MessageList.js'
import { UserMessage } from './UserMessage.js'

beforeAll(async () => {
  await initI18n()
})

afterEach(() => {
  window.localStorage.removeItem('infinia.chatPrefs')
  useChatPrefsStore.getState().syncFromClient({})
  cleanup()
})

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
    // R166: the confirm carries the editor's attachment list (empty here —
    // no chips were touched, the wire body stays exactly {text}).
    expect(onEditResend).toHaveBeenCalledWith('改好了', [])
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

  // Audit 1.14 (card V-C; Cherry MessageFrame.tsx:441 — the user content
  // container also carries `empty:hidden`, `has-[.code-block]:w-full` and
  // the last-paragraph margin kill). They ride the default bubble branch
  // only; the 简洁 plain style stays bare.
  it('the bubble branch carries the Cherry markdown extras; the plain style does not', () => {
    const { rerender } = render(<UserMessage text="带代码的消息" />)
    const bubble = document.querySelector('[data-part="user-message-bubble"]')
    expect(bubble?.className).toContain('empty:hidden')
    expect(bubble?.className).toContain('has-[.code-block]:w-full')
    expect(bubble?.className).toContain('[&_.markdown>p:last-child]:mb-0')

    act(() => {
      useChatPrefsStore.getState().setPrefs({ messageStyle: 'plain' })
    })
    rerender(<UserMessage text="带代码的消息" />)
    const plainBubble = document.querySelector('[data-part="user-message-bubble"]')
    expect(plainBubble?.className).not.toContain('empty:hidden')
    expect(plainBubble?.className).not.toContain('has-[.code-block]:w-full')
    expect(plainBubble?.className).not.toContain('[&_.markdown>p:last-child]:mb-0')
  })
})

// R166 (specs/web, card W-G): the editor carries the composer's attachment
// chips — the turn's current attachments prefill as removable chips, the
// 添加附件 entry uploads immediately, only done ids submit, an in-flight
// upload disables the confirm, and cancel aborts the in-flight request and
// reopens on the original attachments.
describe('UserMessage edit editor attachments (R166)', () => {
  const onEditResendSpy = vi.fn()
  const pngFile = (): File => new File(['bytes'], 'picked.png', { type: 'image/png' })
  const A_2: Attachment = { id: 'a_2', name: 'picked.png', sizeBytes: 1, mediaType: 'image/png' }

  /** A picker resolving once with `file`, then nothing; an uploader that
   * settles only when told to. Same shape as the composer world's seams. */
  function scriptedWorld(file: File): {
    platform: Platform
    uploader: AttachmentUploader
    calls: { file: File; options?: UploadOptions | undefined }[]
    resolve(index: number, attachment?: Attachment): void
    reject(index: number): void
  } {
    const calls: { file: File; options?: UploadOptions | undefined }[] = []
    const pending: { resolve: (attachment: Attachment) => void; reject: (error: unknown) => void }[] = []
    return {
      platform: scriptedPlatform(file),
      uploader: {
        upload: (picked, options) => {
          calls.push({ file: picked, options })
          return new Promise<Attachment>((resolve, reject) => {
            pending.push({ resolve, reject })
          })
        },
      },
      calls,
      resolve: (index, attachment = A_2) => pending[index]!.resolve(attachment),
      reject: (index) => pending[index]!.reject(new Error('upload failed')),
    }
  }

  function renderEditor(
    refs: ReadonlyArray<AttachmentRef | string> | undefined,
    uploader: AttachmentUploader | undefined,
    platform: Platform | undefined,
  ): void {
    render(
      <PlatformProvider platform={platform ?? scriptedPlatform(new File(['x'], 'unused.txt'))}>
        <UserMessage
          text="第一条"
          editable
          editAttachmentRefs={refs}
          editUploader={uploader}
          onEditResend={onEditResendSpy}
        />
      </PlatformProvider>,
    )
  }

  afterEach(() => {
    onEditResendSpy.mockClear()
  })

  it('a rich attachment ref prefills a named chip with a remove button (E289 ①)', () => {
    renderEditor([{ id: 'a_1', name: 'x.png', mediaType: 'image/png' }], undefined, undefined)
    fireEvent.click(screen.getByRole('button', { name: '编辑并重发这条消息' }))
    const chips = document.querySelectorAll('[data-part="edit-attachment-chip"]')
    expect(chips).toHaveLength(1)
    expect(chips[0]!.textContent).toContain('x.png')
    expect(chips[0]!.getAttribute('data-state')).toBe('done')
    const remove = document.querySelector('[data-part="edit-attachment-chip"] [data-part="chip-remove"]')
    expect(remove?.getAttribute('aria-label')).toBe('移除 x.png')
  })

  it('a bare id falls back to the id plus the generic attachment label', () => {
    renderEditor(['a_1'], undefined, undefined)
    fireEvent.click(screen.getByRole('button', { name: '编辑并重发这条消息' }))
    const chip = document.querySelector('[data-part="edit-attachment-chip"]')
    expect(chip?.textContent).toContain('a_1')
    expect(chip?.getAttribute('title')).toBe('附件')
  })

  it('remove drops the prefilled chip; confirm submits without it', () => {
    renderEditor([{ id: 'a_1', name: 'x.png', mediaType: 'image/png' }], undefined, undefined)
    fireEvent.click(screen.getByRole('button', { name: '编辑并重发这条消息' }))
    fireEvent.click(document.querySelector('[data-part="edit-attachment-chip"] [data-part="chip-remove"]')!)
    expect(document.querySelectorAll('[data-part="edit-attachment-chip"]')).toHaveLength(0)
    fireEvent.change(screen.getByRole('textbox', { name: '编辑并重发这条消息' }), {
      target: { value: '新文本' },
    })
    fireEvent.click(screen.getByRole('button', { name: '截断并重发' }))
    expect(onEditResendSpy).toHaveBeenCalledWith('新文本', [])
  })

  it('picking a file uploads immediately; done submits the new id (E289 ②)', async () => {
    const world = scriptedWorld(pngFile())
    renderEditor(['a_1'], world.uploader, world.platform)
    fireEvent.click(screen.getByRole('button', { name: '编辑并重发这条消息' }))
    fireEvent.click(screen.getByRole('button', { name: '添加附件' }))
    await waitFor(() => {
      expect(world.calls).toHaveLength(1)
    })
    expect(world.calls[0]!.file.name).toBe('picked.png')
    act(() => {
      world.resolve(0)
    })
    await waitFor(() => {
      expect(document.querySelectorAll('[data-part="edit-attachment-chip"]')).toHaveLength(2)
    })
    // Remove the prefilled a_1, keep the uploaded a_2, submit.
    fireEvent.click(document.querySelector('[data-part="edit-attachment-chip"] [data-part="chip-remove"]')!)
    fireEvent.change(screen.getByRole('textbox', { name: '编辑并重发这条消息' }), {
      target: { value: '新文本' },
    })
    fireEvent.click(screen.getByRole('button', { name: '截断并重发' }))
    expect(onEditResendSpy).toHaveBeenCalledWith('新文本', ['a_2'])
  })

  it('an in-flight upload disables the confirm until it settles', async () => {
    const world = scriptedWorld(pngFile())
    renderEditor(undefined, world.uploader, world.platform)
    fireEvent.click(screen.getByRole('button', { name: '编辑并重发这条消息' }))
    fireEvent.click(screen.getByRole('button', { name: '添加附件' }))
    await waitFor(() => {
      expect(world.calls).toHaveLength(1)
    })
    const confirm = (): HTMLButtonElement =>
      screen.getByRole('button', { name: '截断并重发' }) as HTMLButtonElement
    fireEvent.change(screen.getByRole('textbox', { name: '编辑并重发这条消息' }), {
      target: { value: '新文本' },
    })
    expect(confirm().disabled).toBe(true)
    act(() => {
      world.resolve(0)
    })
    await waitFor(() => {
      expect(confirm().disabled).toBe(false)
    })
  })

  it('cancel aborts an in-flight upload and reopens on the original attachments', async () => {
    const world = scriptedWorld(pngFile())
    renderEditor(['a_1'], world.uploader, world.platform)
    fireEvent.click(screen.getByRole('button', { name: '编辑并重发这条消息' }))
    fireEvent.click(screen.getByRole('button', { name: '添加附件' }))
    await waitFor(() => {
      expect(world.calls).toHaveLength(1)
    })
    fireEvent.click(screen.getByRole('button', { name: '取消' }))
    expect(world.calls[0]!.options?.signal?.aborted).toBe(true)
    // Reopen: the original prefilled chip is back, the aborted upload is gone.
    fireEvent.click(screen.getByRole('button', { name: '编辑并重发这条消息' }))
    const chips = document.querySelectorAll('[data-part="edit-attachment-chip"]')
    expect(chips).toHaveLength(1)
    expect(chips[0]!.textContent).toContain('a_1')
    expect(onEditResendSpy).not.toHaveBeenCalled()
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

  it('the editor prefills the turn attachments and onEditResend forwards the list (R166)', () => {
    const onEditResend = vi.fn()
    const view = viewOf([
      turnStarted(SESSION, 't_1', '第一条'),
      turnCompleted(SESSION, 't_1'),
      {
        seq: 3,
        ts: '2026-12-01T08:00:00Z',
        sessionId: SESSION,
        turnId: 't_2',
        type: 'turn.started',
        payload: {
          turnId: 't_2',
          input: { text: '第二条', attachments: [{ id: 'a_1', name: 'x.png', mediaType: 'image/png' }] },
        },
      },
      turnCompleted(SESSION, 't_2'),
    ])
    render(<MessageList view={view} renderMarkdown={markdown} onEditResend={onEditResend} />)
    fireEvent.click(screen.getByRole('button', { name: '编辑并重发这条消息' }))
    const chips = document.querySelectorAll('[data-part="edit-attachment-chip"]')
    expect(chips).toHaveLength(1)
    expect(chips[0]!.textContent).toContain('x.png')
    fireEvent.change(screen.getByRole('textbox', { name: '编辑并重发这条消息' }), {
      target: { value: '新文本' },
    })
    fireEvent.click(screen.getByRole('button', { name: '截断并重发' }))
    expect(onEditResend).toHaveBeenCalledWith('t_2', '新文本', ['a_1'])
  })
})
