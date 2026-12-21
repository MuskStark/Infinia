// §9.4 新增待办「general.sendKey 尚未被输入框读取」: with sendKey='enter'
// (default) Enter sends; with 'modEnter' plain Enter inserts a newline and
// Ctrl/⌘+Enter sends. IME composition still swallows the submit. ChatComposer
// feeds the preference from the settings `client` group through.
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

import { initI18n } from '../../i18n/index.js'
import { Composer } from './Composer.js'
import { resetSessionViews } from '../session/viewStore.js'
import { resetDraftsForTests } from '../session/draftStore.js'
import { composerWorld, renderComposer } from '../../test/composerWorld.js'

beforeAll(async () => {
  await initI18n()
})

beforeEach(() => {
  resetSessionViews()
  resetDraftsForTests()
})

afterEach(cleanup)

function textarea(): HTMLTextAreaElement {
  return screen.getByRole('textbox', { name: '消息输入框' }) as HTMLTextAreaElement
}

describe('Composer sendKey', () => {
  function renderKeyComposer(sendKey: 'enter' | 'modEnter' | undefined, submitted: () => void): void {
    render(
      <Composer
        value="草稿"
        onChange={vi.fn()}
        onSubmit={submitted}
        onStop={vi.fn()}
        status="idle"
        sendKey={sendKey}
      />,
    )
  }

  it("default (undefined) keeps 'enter': Enter sends", () => {
    const submitted = vi.fn()
    renderKeyComposer(undefined, submitted)
    fireEvent.keyDown(textarea(), { key: 'Enter' })
    expect(submitted).toHaveBeenCalledTimes(1)
  })

  it("sendKey 'enter': Enter sends, Shift+Enter keeps the newline", () => {
    const submitted = vi.fn()
    renderKeyComposer('enter', submitted)
    fireEvent.keyDown(textarea(), { key: 'Enter' })
    expect(submitted).toHaveBeenCalledTimes(1)
    const shiftEvent = new KeyboardEvent('keydown', {
      key: 'Enter',
      shiftKey: true,
      bubbles: true,
      cancelable: true,
    })
    textarea().dispatchEvent(shiftEvent)
    expect(submitted).toHaveBeenCalledTimes(1)
    expect(shiftEvent.defaultPrevented).toBe(false)
  })

  it("sendKey 'modEnter': plain Enter never sends", () => {
    const submitted = vi.fn()
    renderKeyComposer('modEnter', submitted)
    const event = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })
    textarea().dispatchEvent(event)
    expect(submitted).not.toHaveBeenCalled()
    expect(event.defaultPrevented).toBe(false)
  })

  it("sendKey 'modEnter': Ctrl+Enter and ⌘+Enter send", () => {
    const submitted = vi.fn()
    renderKeyComposer('modEnter', submitted)
    fireEvent.keyDown(textarea(), { key: 'Enter', ctrlKey: true })
    fireEvent.keyDown(textarea(), { key: 'Enter', metaKey: true })
    expect(submitted).toHaveBeenCalledTimes(2)
  })

  it("sendKey 'modEnter': IME composition swallows even Ctrl+Enter", () => {
    const submitted = vi.fn()
    renderKeyComposer('modEnter', submitted)
    fireEvent.keyDown(textarea(), { key: 'Enter', ctrlKey: true, isComposing: true })
    expect(submitted).not.toHaveBeenCalled()
  })
})

describe('ChatComposer reads general.sendKey', () => {
  it('wires the client preference through: modEnter setting makes plain Enter a newline', async () => {
    const modEnterSettings = {
      appearance: { theme: 'light', language: 'zh', fontSize: 14 },
      chat: { defaultModelId: 'deepseek-v4-flash', defaultSandbox: 'workspace-write' },
      client: { 'general.sendKey': 'modEnter' },
      system: { dataDir: '/tmp/infinia-test', version: '0.0.0-test' },
    }
    const harness = renderComposer({
      sessionId: 's_01',
      handler: composerWorld({ settings: modEnterSettings }),
    })
    // Wait for the settings to be APPLIED (the send shortcut names ⌘/Ctrl): the
    // request being issued is not enough — the composer sends on Enter until
    // the response lands, which a slow runner exposes.
    await vi.waitFor(() => {
      expect(document.querySelector('[aria-label*="Ctrl+Enter"], [aria-label*="⌘+Enter"]')).not.toBeNull()
    })
    const event = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })
    textarea().dispatchEvent(event)
    const posted = harness.requests.some(
      (r) => r.method === 'POST' && r.url.pathname === '/api/v1/sessions/s_01/messages',
    )
    expect(posted).toBe(false)
    expect(event.defaultPrevented).toBe(false)
    harness.unmount()
  })
})
