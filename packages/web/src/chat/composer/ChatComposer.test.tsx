// Card F2.11 acceptance through the real container: upload three states
// (percent while in flight, done chip, failed + retry that re-calls upload),
// removal DELETEs /uploads/:id, a done attachment rides the message body, the
// `@` and `/` panels pick via keyboard and leave reference chips (whose values
// go out as `mentions`), no-model disables the field with the settings entry,
// and since card U-F an outstanding approval replaces the field with the
// pending card. Fixtures and the harness live in src/test/composerWorld.tsx;
// the full slot matrix in PendingRequestSlot.test.tsx.
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'

import { initI18n } from '../../i18n/index.js'
import { resetAttachmentDraftsForTests } from './attachmentDraftStore.js'
import { resetDraftsForTests, useDraftStore } from '../session/draftStore.js'
import { resetSessionViews } from '../session/viewStore.js'
import {
  composerWorld,
  renderComposer,
  scriptedPlatform,
  scriptedUpload,
} from '../../test/composerWorld.js'

const textarea = (): HTMLTextAreaElement =>
  screen.getByRole('textbox', { name: '消息输入框' }) as HTMLTextAreaElement

const makeFile = (name = 'report.pdf'): File => new File(['data'], name, { type: 'application/pdf' })

async function enabledComposer(options: {
  handler: ReturnType<typeof composerWorld>
  uploader?: Parameters<typeof renderComposer>[0]['uploader']
  platform?: Parameters<typeof renderComposer>[0]['platform']
}) {
  const harness = renderComposer({ sessionId: 's_01', ...options })
  await waitFor(() => {
    expect(textarea().hasAttribute('disabled')).toBe(false)
  })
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

describe('ChatComposer upload chips (F2.11)', () => {
  it('walks the three states: percent while uploading, done on resolve', async () => {
    const upload = scriptedUpload()
    const harness = await enabledComposer({
      handler: composerWorld(),
      uploader: upload.uploader,
      platform: scriptedPlatform(makeFile()),
    })

    fireEvent.click(screen.getByRole('button', { name: '添加附件' }))
    const chip = () => document.querySelector('[data-part="attachment-chip"][data-kind="upload"]')
    await waitFor(() => {
      expect(chip()).not.toBeNull()
    })
    expect(chip()?.getAttribute('data-state')).toBe('uploading')
    expect(screen.getByText('0%')).toBeTruthy()

    act(() => {
      upload.calls[0]!.options?.onUploadProgress?.(40)
    })
    expect(screen.getByText('40%')).toBeTruthy()

    await act(async () => {
      upload.resolve(0)
    })
    await waitFor(() => {
      expect(chip()?.getAttribute('data-state')).toBe('done')
    })
    expect(screen.queryByText('40%')).toBeNull()
    harness.unmount()
  })

  it('failed uploads show a retry that re-invokes the uploader with the same file', async () => {
    const upload = scriptedUpload()
    const harness = await enabledComposer({
      handler: composerWorld(),
      uploader: upload.uploader,
      platform: scriptedPlatform(makeFile('boom.bin')),
    })

    fireEvent.click(screen.getByRole('button', { name: '添加附件' }))
    await waitFor(() => {
      expect(upload.calls).toHaveLength(1)
    })
    await act(async () => {
      upload.reject(0)
    })
    const chip = () => document.querySelector('[data-part="attachment-chip"][data-kind="upload"]')
    await waitFor(() => {
      expect(chip()?.getAttribute('data-state')).toBe('failed')
    })
    expect(screen.getByText('上传失败')).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: '重试' }))
    expect(upload.calls).toHaveLength(2)
    expect(upload.calls[1]!.file.name).toBe('boom.bin')
    await act(async () => {
      upload.resolve(1)
    })
    await waitFor(() => {
      expect(chip()?.getAttribute('data-state')).toBe('done')
    })
    harness.unmount()
  })

  it('removing a done chip deletes it via DELETE /uploads/:id', async () => {
    const upload = scriptedUpload()
    const harness = await enabledComposer({
      handler: composerWorld(),
      uploader: upload.uploader,
      platform: scriptedPlatform(makeFile()),
    })

    fireEvent.click(screen.getByRole('button', { name: '添加附件' }))
    await waitFor(() => {
      expect(upload.calls).toHaveLength(1)
    })
    await act(async () => {
      upload.resolve(0)
    })
    await waitFor(() => {
      expect(document.querySelector('[data-part="attachment-chip"]')?.getAttribute('data-state')).toBe('done')
    })
    fireEvent.click(screen.getByRole('button', { name: '移除 report.pdf' }))
    await waitFor(() => {
      const deletes = harness.requests.filter((request) => request.method === 'DELETE')
      expect(deletes).toHaveLength(1)
      expect(deletes[0]!.url.pathname).toBe('/api/v1/uploads/at_9')
    })
    expect(document.querySelector('[data-part="attachment-chip"]')).toBeNull()
    harness.unmount()
  })

  it('a done attachment rides the message body as attachments', async () => {
    const upload = scriptedUpload()
    const harness = await enabledComposer({
      handler: composerWorld(),
      uploader: upload.uploader,
      platform: scriptedPlatform(makeFile()),
    })

    fireEvent.click(screen.getByRole('button', { name: '添加附件' }))
    await waitFor(() => {
      expect(upload.calls).toHaveLength(1)
    })
    await act(async () => {
      upload.resolve(0)
    })
    fireEvent.change(textarea(), { target: { value: '带附件的消息' } })
    fireEvent.keyDown(textarea(), { key: 'Enter' })
    await waitFor(() => {
      const posts = harness.requests.filter((request) => request.method === 'POST' && request.url.pathname.endsWith('/messages'))
      expect(posts).toHaveLength(1)
      expect(JSON.parse(posts[0]!.bodyText ?? '{}')).toEqual({
        text: '带附件的消息',
        attachments: ['at_9'],
      })
    })
    harness.unmount()
  })
})

describe('ChatComposer @ and / panels (F2.11)', () => {
  it('@ lists workspace files, keyboard picks one and leaves a chip', async () => {
    const harness = await enabledComposer({ handler: composerWorld() })

    fireEvent.change(textarea(), { target: { value: '@' } })
    const panel = await screen.findByRole('listbox', { name: '工作区文件' })
    const options = within(panel).getAllByRole('option')
    expect(options).toHaveLength(2) // readme.md + src/a.ts (the src dir was walked)
    expect(panel.querySelector('[data-active="true"]')?.getAttribute('data-index')).toBe('0')

    fireEvent.keyDown(textarea(), { key: 'ArrowDown' })
    expect(panel.querySelector('[data-active="true"]')?.getAttribute('data-index')).toBe('1')
    fireEvent.keyDown(textarea(), { key: 'ArrowUp' })
    expect(panel.querySelector('[data-active="true"]')?.getAttribute('data-index')).toBe('0')

    fireEvent.keyDown(textarea(), { key: 'Enter' })
    const chip = document.querySelector('[data-part="attachment-chip"][data-kind="reference"]')
    expect(chip?.textContent).toContain('readme.md')
    expect(textarea().value).toBe('') // the trailing @ token left the draft

    // the reference goes out with the next message as a mention
    fireEvent.change(textarea(), { target: { value: '看看这个文件' } })
    fireEvent.keyDown(textarea(), { key: 'Enter' })
    await waitFor(() => {
      const posts = harness.requests.filter((request) => request.method === 'POST' && request.url.pathname.endsWith('/messages'))
      expect(posts).toHaveLength(1)
      expect(JSON.parse(posts[0]!.bodyText ?? '{}')).toEqual({
        text: '看看这个文件',
        mentions: ['readme.md'],
      })
    })
    harness.unmount()
  })

  it('@ filters by the text after the trigger', async () => {
    const harness = await enabledComposer({ handler: composerWorld() })
    fireEvent.change(textarea(), { target: { value: '前缀 @a.ts' } })
    const panel = await screen.findByRole('listbox', { name: '工作区文件' })
    expect(within(panel).getAllByRole('option')).toHaveLength(1)
    expect(within(panel).getAllByRole('option')[0]!.textContent).toContain('a.ts')
    harness.unmount()
  })

  it('/ lists enabled skills only, keyboard picks one into a chip', async () => {
    const harness = await enabledComposer({ handler: composerWorld() })

    fireEvent.change(textarea(), { target: { value: '/' } })
    const panel = await screen.findByRole('listbox', { name: '技能' })
    const options = within(panel).getAllByRole('option')
    expect(options).toHaveLength(1) // the disabled skill is filtered out
    expect(options[0]!.textContent).toContain('review')

    fireEvent.keyDown(textarea(), { key: 'Enter' })
    const chip = document.querySelector('[data-part="attachment-chip"][data-kind="reference"]')
    expect(chip?.textContent).toContain('review')
    expect(textarea().value).toBe('')

    fireEvent.keyDown(textarea(), { key: 'Enter' }) // no draft left: nothing sends
    expect(harness.requests.some((request) => request.url.pathname.endsWith('/messages'))).toBe(false)
    harness.unmount()
  })

  it('Esc closes the @ panel without picking', async () => {
    const harness = await enabledComposer({ handler: composerWorld() })
    fireEvent.change(textarea(), { target: { value: '@' } })
    await screen.findByRole('listbox', { name: '工作区文件' })
    fireEvent.keyDown(textarea(), { key: 'Escape' })
    expect(screen.queryByRole('listbox', { name: '工作区文件' })).toBeNull()
    expect(document.querySelector('[data-part="attachment-chip"][data-kind="reference"]')).toBeNull()
    harness.unmount()
  })
})

describe('ChatComposer disabled states', () => {
  it('no model anywhere disables the field and offers the settings entry', async () => {
    const noModelSettings = {
      appearance: { theme: 'light', language: 'zh', fontSize: 14 },
      chat: { defaultModelId: null, defaultSandbox: 'workspace-write' },
      client: {},
      system: { dataDir: '/tmp/infinia-test', version: '0.0.0-test' },
    }
    const harness = renderComposer({ sessionId: 's_01', handler: composerWorld({ settings: noModelSettings }) })
    await waitFor(() => {
      expect(textarea().hasAttribute('disabled')).toBe(true)
    })
    expect(screen.getByText('还没有可用模型，添加后才能发送。')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '去设置' }))
    expect(harness.pathname()).toBe('/settings/chat')
    harness.unmount()
  })

  // Card U-F (Cherry composer overrides): an outstanding approval no longer
  // grays the field or shows a hint — the pending card REPLACES the box
  // (the full slot matrix is PendingRequestSlot.test.tsx).
  it('an outstanding approval replaces the box with the pending card, not a hint', async () => {
    const harness = await enabledComposer({ handler: composerWorld() })
    harness.emit({
      seq: 1,
      ts: '2026-12-01T08:00:00.000Z',
      sessionId: 's_01',
      turnId: 't_1',
      type: 'approval.requested',
      payload: {
        approvalId: 'a_1',
        callId: 'c_1',
        title: 'Run command',
        command: 'ls -la',
        reason: 'needs approval',
        options: ['allow-once', 'allow-always', 'deny'],
      },
    })
    await waitFor(() => {
      expect(screen.queryByRole('textbox', { name: '消息输入框' })).toBeNull()
    })
    expect(screen.queryByRole('status')).toBeNull()
    expect(document.querySelector('[data-part="composer-blocked-hint"]')).toBeNull()
    expect(document.querySelector('[data-part="pending-request-slot"]')).not.toBeNull()

    // Resolving via the event stream (the fold marks it resolved) brings the
    // field back.
    harness.emit({
      seq: 2,
      ts: '2026-12-01T08:00:00.000Z',
      sessionId: 's_01',
      turnId: 't_1',
      type: 'approval.resolved',
      payload: { approvalId: 'a_1', decision: 'deny', by: 'user' },
    })
    await waitFor(() => {
      expect(textarea().hasAttribute('disabled')).toBe(false)
    })
    harness.unmount()
  })
})

describe('ChatComposer draft store', () => {
  it('drafts persist per session and clear on send', async () => {
    const harness = await enabledComposer({ handler: composerWorld() })
    fireEvent.change(textarea(), { target: { value: '草稿内容' } })
    expect(useDraftStore.getState().drafts['s_01']).toBe('草稿内容')

    fireEvent.keyDown(textarea(), { key: 'Enter' })
    // Composer.submit clears the field by handing '' to onChange.
    expect(useDraftStore.getState().drafts['s_01']).toBe('')
    harness.unmount()
  })
})

// E244 (specs/web R127 ②, card R9.3): the wrap above the composer carries no
// horizontal/bottom padding any more — the narrow column owns the 24px and
// the disclaimer owns the space below — keeping 16px above the box.
describe('ChatComposer wrap (specs/web R127 ②, card R9.3)', () => {
  it('leaves the horizontal padding to the narrow column (E244)', async () => {
    const harness = await enabledComposer({ handler: composerWorld() })
    const wrap = document.querySelector('[data-slot="composer-wrap"]')
    if (wrap === null) throw new Error('composer wrap missing')
    expect(wrap.className).toContain('pt-4')
    expect(wrap.className).not.toContain('px-6')
    expect(wrap.className).not.toContain('pb-4')
    harness.unmount()
  })

  // The box must span the column's content width. Measured on the real host
  // before this guard: the column held 800px, the box was 772px — the old cap
  // still sat on the wrappers between the wrap and the box.
  it('caps nothing between the wrap and the box — the column is the only cap (E244)', async () => {
    const harness = await enabledComposer({ handler: composerWorld() })
    const wrap = document.querySelector('[data-slot="composer-wrap"]')
    const box = document.querySelector('[data-part="composer"]')
    if (wrap === null || box === null) throw new Error('composer wrap or box missing')
    const offenders: string[] = []
    for (let el: Element | null = box; el !== null && el !== wrap; el = el.parentElement) {
      if ([...el.classList].some((name) => name === 'mx-auto' || name.startsWith('max-w-'))) {
        offenders.push(el.className)
      }
    }
    expect(offenders).toEqual([])
    harness.unmount()
  })
})
