/*
 * The AI co-author dock's empty state and conversation persistence
 * (ui-workflow R30 / R39〔2026-12-21 重写〕; jsdom, the shared
 * copilotTestHarness): an empty expanded conversation shows the hint and
 * three example prompts, and a clicked example sends its text as the message;
 * clear is disabled while the conversation is empty and while a turn streams,
 * and when idle it empties the conversation and removes the stored entry; the
 * settled turns are written to `window.localStorage` only once the stream
 * closes (never mid-stream) and a panel remounted for the same workflow id
 * restores the conversation without any request; a throwing localStorage read
 * never breaks a turn. The dock itself is stateless — the examples, clear and
 * persistence wiring belong to the panel — so these mount the full
 * `CopilotPanel` and read the dock through it; the right-reserve and header
 * tests render the stateless `CopilotDock` directly.
 */
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import i18next from 'i18next'

import { initI18n } from '../../../i18n/index.js'
import builderChatZh from '../../../i18n/locales/segments/workflowBuilderChat-zh.js'
import { COPILOT_STORAGE_KEY } from './copilotHistory.js'
import { COMPOSER_MINIMAP_RESERVE, COMPOSER_PANEL_RESERVE, CopilotDock, type CopilotDockProps } from './CopilotDock.js'
import {
  clearButton,
  expandComposer,
  hold,
  mountPanel,
  part,
  parts,
  sendState,
  typeAndEnter,
} from './copilotTestHarness.js'

beforeAll(async () => {
  await initI18n()
  // The chat segment merges through the aggregator; registering the pair here
  // keeps the panel's copy available in either integration state.
  i18next.addResourceBundle('zh', 'translation', builderChatZh, true, true)
})

beforeEach(() => {
  window.localStorage.clear() // the conversation persists per workflow under one shared key
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

describe('CopilotDock empty state and persistence (R30 rewrite)', () => {
  it('shows the hint and three examples on an empty conversation and sends a clicked example', async () => {
    const { captured } = mountPanel(async function* () {
      yield { type: 'assist.done' }
    })
    expandComposer()
    expect(screen.getByText('描述你想要的流程，AI 会直接画在画布上。每一步都可以撤销，保存由你决定。')).toBeTruthy()
    const examples = parts('chat-example')
    expect(examples.length).toBe(3)
    expect(examples[0]?.textContent).toBe('读取一个文件，用 AI 总结后写回')
    expect(examples[1]?.textContent).toBe('加一个条件：内容为空时走另一条分支')
    expect(examples[2]?.textContent).toBe('检查这个流程，补上缺少的参数')
    fireEvent.click(examples[0] as HTMLElement)
    await waitFor(() => expect(captured.request).not.toBeNull())
    expect(captured.request?.message).toBe('读取一个文件，用 AI 总结后写回')
    expect(part('chat-example')).toBeNull() // the conversation is no longer empty
  })

  it('disables clear while empty and while busy; clearing empties the conversation and the store', async () => {
    const gated = hold()
    mountPanel(async function* () {
      await gated.opened
      yield { type: 'assist.done' }
    })
    const area = expandComposer()
    expect(clearButton().disabled).toBe(true) // nothing to clear yet
    typeAndEnter(area, '先改一步')
    await waitFor(() => expect(sendState()).toBe('stop'))
    expect(clearButton().disabled).toBe(true) // busy
    gated.release()
    await waitFor(() => expect(sendState()).toBe('send'))
    expect(clearButton().disabled).toBe(false)
    await waitFor(() => expect(window.localStorage.getItem(COPILOT_STORAGE_KEY)).not.toBeNull())
    fireEvent.click(clearButton())
    expect(parts('chat-example').length).toBe(3) // the conversation emptied
    expect(window.localStorage.getItem(COPILOT_STORAGE_KEY)).toBeNull()
  })

  it('persists the settled turns and restores them on the next mount without a request', async () => {
    const gated = hold()
    const first = mountPanel(async function* () {
      yield { type: 'assist.delta', text: '画好了。' }
      await gated.opened
      yield { type: 'assist.done' }
    })
    const area = expandComposer()
    typeAndEnter(area, '读取文件后用 AI 总结')
    await waitFor(() => expect(first.captured.request).not.toBeNull())
    await waitFor(() => expect(screen.getByText('画好了。')).toBeTruthy())
    expect(window.localStorage.getItem(COPILOT_STORAGE_KEY)).toBeNull() // nothing written mid-stream
    gated.release()
    await waitFor(() => expect(window.localStorage.getItem(COPILOT_STORAGE_KEY)).not.toBeNull())
    const store = JSON.parse(window.localStorage.getItem(COPILOT_STORAGE_KEY) ?? '{}') as Record<
      string,
      { role: string; text: string }[]
    >
    expect(store.w_1).toEqual([
      { role: 'user', text: '读取文件后用 AI 总结' },
      { role: 'assistant', text: '画好了。' },
    ])
    cleanup()
    // A new panel for the SAME workflow id restores the conversation.
    const second = mountPanel(async function* () {
      yield { type: 'assist.done' }
    })
    expandComposer()
    const log = part('chat-log')
    await waitFor(() => expect(log?.textContent).toContain('读取文件后用 AI 总结'))
    expect(log?.textContent).toContain('画好了。')
    expect(second.assist).not.toHaveBeenCalled() // the restore reads storage, not the API
  })

  it('keeps streaming when localStorage reads throw', async () => {
    vi.spyOn(window.localStorage, 'getItem').mockImplementation(() => {
      throw new Error('storage denied')
    })
    const { captured } = mountPanel(async function* () {
      yield { type: 'assist.delta', text: '还在。' }
      yield { type: 'assist.done' }
    })
    const area = expandComposer()
    typeAndEnter(area, '你好')
    await waitFor(() => expect(screen.getByText('还在。')).toBeTruthy())
    expect(captured.request?.message).toBe('你好')
    await waitFor(() => expect(part('copilot-editing')).toBeNull())
    expect(part('chat-error')).toBeNull()
  })
})

describe('CopilotDock reserve and header (R39)', () => {
  function dockProps(expanded: boolean, rightReserve: number): CopilotDockProps {
    return {
      workflowId: 'w_dock',
      workflowName: '发布前检查',
      turns: [],
      busy: false,
      offline: false,
      draft: '',
      selectedCount: 0,
      expanded,
      rightReserve,
      onDraftChange: () => undefined,
      onSubmit: () => undefined,
      onStop: () => undefined,
      onClear: () => undefined,
      onCollapse: () => undefined,
      onExpand: () => undefined,
      focusNode: () => undefined,
      onOpenModelSettings: undefined,
    }
  }

  it('insets the dock by the given right reserve and names the workflow only while expanded', () => {
    const view = render(<CopilotDock {...dockProps(false, COMPOSER_PANEL_RESERVE)} />)
    expect((part('chat-dock') as HTMLElement).style.paddingRight).toBe(`${String(COMPOSER_PANEL_RESERVE)}px`)
    expect(screen.queryByText('发布前检查')).toBeNull() // collapsed: the card has no header
    expect(part('chat-collapse')).toBeNull()
    view.rerender(<CopilotDock {...dockProps(true, COMPOSER_MINIMAP_RESERVE)} />)
    expect((part('chat-dock') as HTMLElement).style.paddingRight).toBe(`${String(COMPOSER_MINIMAP_RESERVE)}px`)
    expect(screen.getByText('发布前检查')).toBeTruthy() // the expanded header names the workflow
    expect(part('chat-collapse')?.getAttribute('aria-label')).toBe('收起对话')
  })
})
