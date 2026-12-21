// 〔2026-12-13 补 · 代码审查〕 acceptance: the attachment draft survives a
// session switch. The composer is keyed per session (R104), so switching
// used to throw away picked files mid-upload; the draft (chips, files,
// attachment ids) now lives in the module-level attachmentDraftStore and the
// unmount cleanup aborts in-flight uploads and marks them failed — the File
// stays, so coming back offers retry, and a done attachment still rides the
// message after remounting.
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { act } from '@testing-library/react'

import { initI18n } from '../../i18n/index.js'
import {
  attachmentDraftOf,
  resetAttachmentDraftsForTests,
  useAttachmentDraftStore,
} from './attachmentDraftStore.js'
import { resetDraftsForTests } from '../session/draftStore.js'
import { resetSessionViews } from '../session/viewStore.js'
import {
  ATTACHMENT,
  COMPOSER_SESSION,
  composerWorld,
  renderComposer,
  scriptedPlatform,
  scriptedUpload,
} from '../../test/composerWorld.js'
import { jsonResponse } from '../../test/chatHarness.js'

const textarea = (): HTMLTextAreaElement =>
  screen.getByRole('textbox', { name: '消息输入框' }) as HTMLTextAreaElement

const makeFile = (name = 'report.pdf'): File =>
  new File(['data'], name, { type: 'application/pdf' })

const SESSION_B = { ...COMPOSER_SESSION, id: 's_02', title: '第二个会话' }

/** composerWorld plus a detail answer for the second session. */
function twoSessionWorld(): ReturnType<typeof composerWorld> {
  const world = composerWorld()
  return (request) => {
    if (request.url.pathname === '/api/v1/sessions/s_02') return jsonResponse(200, SESSION_B)
    return world(request)
  }
}

const uploadChip = (): Element | null =>
  document.querySelector('[data-part="attachment-chip"][data-kind="upload"]')

beforeAll(async () => {
  await initI18n()
})

beforeEach(() => {
  resetSessionViews()
  resetDraftsForTests()
  resetAttachmentDraftsForTests()
})

afterEach(cleanup)

describe('attachment drafts across session switches', () => {
  it('keeps an in-progress upload chip across a switch and lands it failed with retry', async () => {
    const upload = scriptedUpload()
    const first = renderComposer({
      sessionId: 's_01',
      handler: twoSessionWorld(),
      uploader: upload.uploader,
      platform: scriptedPlatform(makeFile()),
    })
    await waitFor(() => expect(textarea().hasAttribute('disabled')).toBe(false))
    fireEvent.click(screen.getByRole('button', { name: '添加附件' }))
    await waitFor(() => expect(upload.calls).toHaveLength(1))

    // Switch away mid-upload: the composer unmounts, the upload aborts.
    first.unmount()
    expect(useAttachmentDraftStore.getState().drafts['s_01']?.aborts.size ?? 0).toBe(0)

    // Another session starts with an empty draft.
    const second = renderComposer({ sessionId: 's_02', handler: twoSessionWorld() })
    await waitFor(() => expect(textarea().hasAttribute('disabled')).toBe(false))
    expect(uploadChip()).toBeNull()
    second.unmount()

    // Coming back, the chip is failed (the upload was aborted), the File is
    // kept, and retry re-invokes the uploader with the same file.
    const again = renderComposer({
      sessionId: 's_01',
      handler: twoSessionWorld(),
      uploader: upload.uploader,
    })
    await waitFor(() => expect(textarea().hasAttribute('disabled')).toBe(false))
    await waitFor(() => expect(uploadChip()?.getAttribute('data-state')).toBe('failed'))
    expect(screen.getByText('上传失败')).toBeTruthy()

    // Settle the first (aborted) attempt so the retry is the only pending call.
    await act(async () => {
      upload.reject(0)
    })
    fireEvent.click(screen.getByRole('button', { name: '重试' }))
    expect(upload.calls).toHaveLength(2)
    expect(upload.calls[1]!.file.name).toBe('report.pdf')
    await act(async () => {
      upload.resolve(1)
    })
    await waitFor(() => expect(uploadChip()?.getAttribute('data-state')).toBe('done'))
    again.unmount()
  })

  it('keeps a done attachment across switches and sends it after remounting', async () => {
    const upload = scriptedUpload()
    const first = renderComposer({
      sessionId: 's_01',
      handler: twoSessionWorld(),
      uploader: upload.uploader,
      platform: scriptedPlatform(makeFile()),
    })
    await waitFor(() => expect(textarea().hasAttribute('disabled')).toBe(false))
    fireEvent.click(screen.getByRole('button', { name: '添加附件' }))
    await waitFor(() => expect(upload.calls).toHaveLength(1))
    await act(async () => {
      upload.resolve(0)
    })
    await waitFor(() => expect(uploadChip()?.getAttribute('data-state')).toBe('done'))
    first.unmount()

    const second = renderComposer({ sessionId: 's_02', handler: twoSessionWorld() })
    await waitFor(() => expect(textarea().hasAttribute('disabled')).toBe(false))
    expect(uploadChip()).toBeNull()
    second.unmount()

    const again = renderComposer({ sessionId: 's_01', handler: twoSessionWorld() })
    await waitFor(() => expect(textarea().hasAttribute('disabled')).toBe(false))
    await waitFor(() => expect(uploadChip()?.getAttribute('data-state')).toBe('done'))

    fireEvent.change(textarea(), { target: { value: '重发附件' } })
    fireEvent.keyDown(textarea(), { key: 'Enter', code: 'Enter' })
    await waitFor(() => {
      const sent = again.requests.filter(
        (request) => request.url.pathname === '/api/v1/sessions/s_01/messages' && request.method === 'POST',
      )
      expect(sent).toHaveLength(1)
      expect(JSON.parse(sent[0]!.bodyText ?? '')).toEqual({
        text: '重发附件',
        attachments: [ATTACHMENT.id],
      })
    })
    again.unmount()
  })

  it('removes the draft entry when the chip is deleted after remount', async () => {
    const upload = scriptedUpload()
    const first = renderComposer({
      sessionId: 's_01',
      handler: twoSessionWorld(),
      uploader: upload.uploader,
      platform: scriptedPlatform(makeFile('gone.txt')),
    })
    await waitFor(() => expect(textarea().hasAttribute('disabled')).toBe(false))
    fireEvent.click(screen.getByRole('button', { name: '添加附件' }))
    await waitFor(() => expect(upload.calls).toHaveLength(1))
    await act(async () => {
      upload.resolve(0)
    })
    await waitFor(() => expect(uploadChip()?.getAttribute('data-state')).toBe('done'))
    first.unmount()

    const again = renderComposer({ sessionId: 's_01', handler: twoSessionWorld() })
    await waitFor(() => expect(uploadChip()?.getAttribute('data-state')).toBe('done'))
    fireEvent.click(screen.getByRole('button', { name: '移除 gone.txt' }))
    await waitFor(() => expect(uploadChip()).toBeNull())
    expect(attachmentDraftOf(useAttachmentDraftStore.getState().drafts, 's_01').chips).toHaveLength(0)
    expect(again.requests.some((request) => request.url.pathname === '/api/v1/uploads/at_9')).toBe(true)
    again.unmount()
  })
})

// Card V-A / specs/web R155 (E278 ①②): dropped and pasted files ride the
// SAME intake path as the paperclip (useAttachmentDrafts.addFiles — no new
// upload code); a paste's text part still lands in the draft.
describe('drop and paste intake (specs/web R155, E278 ①②)', () => {
  const composerCard = (): Element => {
    const el = document.querySelector('[data-part="composer"]')
    if (el === null) throw new Error('composer card missing')
    return el
  }

  async function enabledComposer(options: {
    handler: ReturnType<typeof composerWorld>
    uploader?: Parameters<typeof renderComposer>[0]['uploader']
  }) {
    const harness = renderComposer({ sessionId: 's_01', ...options })
    await waitFor(() => {
      expect(textarea().hasAttribute('disabled')).toBe(false)
    })
    return harness
  }

  function dispatchWithTransfer(target: Element, type: string, transfer: unknown): boolean {
    const event = new Event(type, { bubbles: true, cancelable: true })
    Object.defineProperty(event, type === 'paste' ? 'clipboardData' : 'dataTransfer', { value: transfer })
    // act(): arming/disarming the drag overlay is a React state change.
    let notPrevented = false
    act(() => {
      notPrevented = target.dispatchEvent(event)
    })
    return notPrevented
  }

  it('dropping a file on the composer uploads it through the existing addFiles path', async () => {
    const upload = scriptedUpload()
    const file = makeFile('dropped.txt')
    const harness = await enabledComposer({
      handler: composerWorld(),
      uploader: upload.uploader,
    })
    const dropped = dispatchWithTransfer(
      composerCard(),
      'drop',
      { files: [file], types: ['Files'] },
    )
    expect(dropped).toBe(false)
    expect(composerCard().className).not.toContain('border-dashed')
    await waitFor(() => {
      expect(upload.calls).toHaveLength(1)
      expect(upload.calls[0]!.file).toBe(file)
    })
    await waitFor(() => {
      expect(screen.getByTitle('dropped.txt')).toBeTruthy()
    })
    harness.unmount()
  })

  it('a drag carrying files arms the dashed overlay until the drop lands', async () => {
    const harness = await enabledComposer({ handler: composerWorld() })
    dispatchWithTransfer(composerCard(), 'dragenter', { files: [makeFile()], types: ['Files'] })
    expect(composerCard().className).toContain('border-dashed')
    dispatchWithTransfer(composerCard(), 'drop', { files: [], types: [] })
    expect(composerCard().className).not.toContain('border-dashed')
    harness.unmount()
  })

  it('pasting a file with text attaches it AND inserts the text into the draft', async () => {
    const upload = scriptedUpload()
    const file = makeFile('pasted.bin')
    const harness = await enabledComposer({
      handler: composerWorld(),
      uploader: upload.uploader,
    })
    const pasted = dispatchWithTransfer(
      textarea(),
      'paste',
      { files: [file], types: ['Files', 'text/plain'], getData: (type: string) => (type === 'text/plain' ? '来自剪贴板' : '') },
    )
    expect(pasted).toBe(false)
    await waitFor(() => {
      expect(upload.calls).toHaveLength(1)
      expect(upload.calls[0]!.file).toBe(file)
    })
    await waitFor(() => {
      expect(textarea().value).toBe('来自剪贴板')
    })
    harness.unmount()
  })

  it('pasting only text inserts no chip and leaves the default insertion alone', async () => {
    const harness = await enabledComposer({ handler: composerWorld() })
    const pasted = dispatchWithTransfer(
      textarea(),
      'paste',
      { files: [], types: ['text/plain'], getData: () => '纯文本' },
    )
    expect(pasted).toBe(true) // not prevented: the browser inserts the text
    expect(uploadChip()).toBeNull()
    harness.unmount()
  })
})
