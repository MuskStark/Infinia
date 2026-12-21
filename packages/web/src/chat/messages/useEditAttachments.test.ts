/*
 * The edit-resend editor's attachment draft (specs/web R166, card W-G): the
 * prefilled chips from the turn's current attachment refs, the immediate
 * uploads through the injectable uploader (default: the Api's
 * `api.uploads.uploadAttachment`), the remove/retry chip states, the submit
 * list (prefilled ids minus removed + newly done ids, in list order), the
 * pending gate and the reset/cancel abort discipline. The uploader is
 * injected, so no network here; the default-accessor path gets its own test
 * over a recording fetch.
 */
import { act, renderHook, waitFor } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { createElement } from 'react'
import { createApi } from '@infinia/v2-client'
import type { Attachment } from '@infinia/v2-protocol'

import { ApiProvider } from '../session/api.js'
import { useEditAttachments } from './useEditAttachments.js'
import type { AttachmentUploader, UploadOptions } from '../composer/xhrUpload.js'

const A_1: Attachment = { id: 'a_1', name: 'x.png', sizeBytes: 1, mediaType: 'image/png' }
const A_2: Attachment = { id: 'a_2', name: 'next.txt', sizeBytes: 2, mediaType: 'text/plain' }

interface RecordedUpload {
  file: File
  options?: UploadOptions | undefined
}

/** An AttachmentUploader whose uploads settle only when the test says so. */
function scriptedUploader(): {
  uploader: AttachmentUploader
  calls: RecordedUpload[]
  resolve(index: number, attachment?: Attachment): void
  reject(index: number): void
} {
  const calls: RecordedUpload[] = []
  const pending: { resolve: (attachment: Attachment) => void; reject: (error: unknown) => void }[] = []
  return {
    calls,
    uploader: {
      upload: (file, options) => {
        calls.push({ file, options })
        return new Promise<Attachment>((resolve, reject) => {
          pending.push({ resolve, reject })
        })
      },
    },
    resolve: (index, attachment = A_2) => pending[index]!.resolve(attachment),
    reject: (index) => pending[index]!.reject(new Error('upload failed')),
  }
}

const png = (name = 'picked.png'): File => new File(['bytes'], name, { type: 'image/png' })

describe('useEditAttachments (R166 editor draft)', () => {
  it('reset seeds prefilled chips: rich refs keep their name, bare ids fall back', () => {
    const { result } = renderHook(() => useEditAttachments())
    act(() => {
      result.current.reset([
        { id: 'a_1', name: 'x.png', mediaType: 'image/png' },
        'a_0',
      ])
    })
    expect(result.current.chips).toEqual([
      { kind: 'existing', key: 'edit_ex_0', id: 'a_1', name: 'x.png', named: true },
      { kind: 'existing', key: 'edit_ex_1', id: 'a_0', name: 'a_0', named: false },
    ])
    expect(result.current.hasPending).toBe(false)
    expect(result.current.attachmentIds()).toEqual(['a_1', 'a_0'])
  })

  it('addFiles uploads immediately: the uploader spy gets the File; done records the id', async () => {
    const scripted = scriptedUploader()
    const { result } = renderHook(() => useEditAttachments({ uploader: scripted.uploader }))
    act(() => {
      result.current.reset(['a_1'])
    })
    act(() => {
      result.current.addFiles([png()])
    })
    expect(scripted.calls).toHaveLength(1)
    expect(scripted.calls[0]!.file.name).toBe('picked.png')
    expect(result.current.chips.map((chip) => (chip.kind === 'upload' ? chip.state : undefined))).toEqual([
      undefined,
      'uploading',
    ])
    expect(result.current.hasPending).toBe(true)
    act(() => {
      scripted.resolve(0)
    })
    await waitFor(() => {
      expect(result.current.chips[1]).toMatchObject({ kind: 'upload', state: 'done', id: 'a_2' })
    })
    expect(result.current.hasPending).toBe(false)
    expect(result.current.attachmentIds()).toEqual(['a_1', 'a_2'])
  })

  it('a failed upload offers retry with the kept File', async () => {
    const scripted = scriptedUploader()
    const { result } = renderHook(() => useEditAttachments({ uploader: scripted.uploader }))
    act(() => {
      result.current.addFiles([png('retry.png')])
    })
    act(() => {
      scripted.reject(0)
    })
    await waitFor(() => {
      expect(result.current.chips[0]).toMatchObject({ kind: 'upload', state: 'failed' })
    })
    act(() => {
      result.current.retryUpload(result.current.chips[0]!.key)
    })
    expect(scripted.calls).toHaveLength(2)
    expect(scripted.calls[1]!.file.name).toBe('retry.png')
    expect(result.current.chips[0]).toMatchObject({ state: 'uploading' })
    act(() => {
      scripted.resolve(1)
    })
    await waitFor(() => {
      expect(result.current.chips[0]).toMatchObject({ state: 'done', id: 'a_2' })
    })
  })

  it('removing a chip drops it from the submit list without any server call', async () => {
    const scripted = scriptedUploader()
    const { result } = renderHook(() => useEditAttachments({ uploader: scripted.uploader }))
    act(() => {
      result.current.reset(['a_1'])
    })
    act(() => {
      result.current.removeChip('edit_ex_0')
    })
    expect(result.current.chips).toEqual([])
    expect(result.current.attachmentIds()).toEqual([])
    // Removing a done upload drops the chip but never DELETEs the resource —
    // the editor's remove is list-only (the composer owns the R28 delete).
    act(() => {
      result.current.addFiles([png()])
    })
    act(() => {
      scripted.resolve(0)
    })
    await waitFor(() => {
      expect(result.current.chips[0]).toMatchObject({ state: 'done', id: 'a_2' })
    })
    act(() => {
      result.current.removeChip(result.current.chips[0]!.key)
    })
    expect(result.current.chips).toEqual([])
    expect(scripted.calls).toHaveLength(1)
  })

  it('only done ids submit — an in-flight upload is not in the list', async () => {
    const scripted = scriptedUploader()
    const { result } = renderHook(() => useEditAttachments({ uploader: scripted.uploader }))
    act(() => {
      result.current.reset(['a_1'])
    })
    act(() => {
      result.current.addFiles([png('first.png'), png('second.png')])
    })
    act(() => {
      scripted.resolve(0)
    })
    await waitFor(() => {
      expect(result.current.chips[1]).toMatchObject({ state: 'done' })
    })
    // chips[2] is still uploading.
    expect(result.current.attachmentIds()).toEqual(['a_1', 'a_2'])
    expect(result.current.hasPending).toBe(true)
  })

  it('reset aborts in-flight uploads (the spy signal fires) and re-seeds the originals', () => {
    const scripted = scriptedUploader()
    const { result } = renderHook(() => useEditAttachments({ uploader: scripted.uploader }))
    act(() => {
      result.current.addFiles([png()])
    })
    expect(scripted.calls).toHaveLength(1)
    act(() => {
      result.current.reset(['a_1'])
    })
    expect(scripted.calls[0]!.options?.signal?.aborted).toBe(true)
    expect(result.current.chips).toEqual([
      { kind: 'existing', key: 'edit_ex_0', id: 'a_1', name: 'a_1', named: false },
    ])
    expect(result.current.hasPending).toBe(false)
  })

  it('unmount aborts an in-flight upload', () => {
    const scripted = scriptedUploader()
    const { result, unmount } = renderHook(() => useEditAttachments({ uploader: scripted.uploader }))
    act(() => {
      result.current.addFiles([png()])
    })
    unmount()
    expect(scripted.calls[0]!.options?.signal?.aborted).toBe(true)
  })

  it('without an injected uploader the default rides the Api uploads route', async () => {
    const requests: { url: string; body: unknown; init: RequestInit }[] = []
    const fakeFetch: typeof fetch = async (input, init) => {
      requests.push({ url: String(input), body: init?.body, init: init ?? {} })
      return new Response(JSON.stringify(A_2), {
        status: 201,
        headers: { 'Content-Type': 'application/json' },
      })
    }
    const api = createApi({ fetch: fakeFetch, baseUrl: 'http://127.0.0.1:8787', token: 'tok' })
    const { result } = renderHook(() => useEditAttachments(), {
      wrapper: ({ children }) => createElement(ApiProvider, { api, children }),
    })
    const file = png()
    act(() => {
      result.current.addFiles([file])
    })
    await waitFor(() => {
      expect(result.current.chips[0]).toMatchObject({ state: 'done', id: 'a_2' })
    })
    expect(requests).toHaveLength(1)
    expect(requests[0]!.url).toContain('/api/v1/uploads?name=picked.png&mediaType=image%2Fpng')
    expect(requests[0]!.body).toBe(file)
    expect(requests[0]!.init.method).toBe('POST')
  })

  it('a failed default upload reads as failed and toasts nothing (silent chip state)', async () => {
    const fakeFetch: typeof fetch = async () =>
      new Response(JSON.stringify({ error: { code: 'UPLOAD_CONFLICT', message: 'conflict' } }), {
        status: 409,
        headers: { 'Content-Type': 'application/json' },
      })
    const api = createApi({ fetch: fakeFetch, baseUrl: 'http://127.0.0.1:8787', token: 'tok' })
    const { result } = renderHook(() => useEditAttachments(), {
      wrapper: ({ children }) => createElement(ApiProvider, { api, children }),
    })
    act(() => {
      result.current.addFiles([png()])
    })
    await waitFor(() => {
      expect(result.current.chips[0]).toMatchObject({ state: 'failed' })
    })
    expect(result.current.attachmentIds()).toEqual([])
  })
})
