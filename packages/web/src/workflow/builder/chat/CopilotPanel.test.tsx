/*
 * The AI co-author panel's component test (ui-workflow R30 / R39〔2026-12-21
 * 重写〕, jsdom, `api.workflows.assist` mocked with an async generator): the
 * composer is present from mount (there is no launcher) and focusing it
 * expands the card; Escape collapses it, keeping one input element, its focus
 * and the draft. Enter sends the trimmed message with the live canvas, the
 * selection ids (clipped at 32) and the client diagnostics; Shift+Enter keeps
 * the newline and an IME composition never sends. While the turn streams the
 * thinking row, the stop state and the 「AI 正在编辑画布」 bar show; tool
 * rows follow calling → done with the 140-character detail clip; every
 * `assist.applied` is handed to `onApplied` at once, in stream order, and
 * renders one receipt per edit with a locate button; a refused edit renders
 * nothing; stop keeps the partial text; failures show the failure line; the
 * collapsed card shows the live turn as a one-line peek and the last reply
 * once idle (activating it re-opens the card); finished turns fold into the
 * next request's history. The empty state, examples, clear and persistence live in CopilotDock.test.tsx.
 */
import { cleanup, createEvent, fireEvent, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import i18next from 'i18next'

import { initI18n } from '../../../i18n/index.js'
import builderChatZh from '../../../i18n/locales/segments/workflowBuilderChat-zh.js'
import type { CatalogTool } from '../contracts.js'
import {
  appliedEdit,
  composerInput,
  expandComposer,
  typeAndEnter,
  hold,
  mountPanel,
  part,
  parts,
  sendState,
  DOC,
  FIRST_EDIT,
  GRAPH_WITH_READ,
  RECEIPT_ADD,
  SECOND_EDIT,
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

describe('CopilotPanel composer (R30 / R39 rewrite)', () => {
  it('mounts the composer alone (there is no launcher) and sends the trimmed message with the live canvas', async () => {
    const { captured } = mountPanel(async function* () {
      yield { type: 'assist.done' }
    })
    expect(part('chat-launcher')).toBeNull() // the side-column design's launcher is gone
    expect(part('chat-log')).toBeNull() // the conversation card starts collapsed
    expect(part('chat-dock')?.getAttribute('data-workflow-id')).toBe('w_1')
    expect((part('chat-send') as HTMLButtonElement).disabled).toBe(true) // an empty draft cannot send
    const area = expandComposer()
    expect(part('chat-dock')?.getAttribute('data-expanded')).toBe('true')
    fireEvent.change(area, { target: { value: '  加一个抓取节点  ' } })
    expect((part('chat-send') as HTMLButtonElement).disabled).toBe(false)
    fireEvent.keyDown(area, { key: 'Enter' })
    await waitFor(() => expect(captured.request).not.toBeNull())
    expect(captured.request?.message).toBe('加一个抓取节点')
    expect(area.value).toBe('') // the draft cleared
    expect(captured.request?.history).toEqual([])
    expect(captured.request?.canvas.name).toBe(DOC.name)
    expect(captured.request?.canvas.description).toBe(DOC.description)
    expect(captured.request?.canvas.graph.nodes.map((node) => node.id)).toEqual(['start'])
    expect(captured.request !== null && !('selection' in captured.request.canvas)).toBe(true)
    expect(screen.getByText('加一个抓取节点')).toBeTruthy()
  })

  it('expands on focus or click and collapses on Escape, keeping one input element, its focus and the draft', () => {
    mountPanel(async function* () {
      yield { type: 'assist.done' }
    })
    const input = composerInput()
    // A real .focus() moves `document.activeElement`; a dispatched focus event
    // commits the expansion synchronously.
    input.focus()
    expect(document.activeElement).toBe(input)
    fireEvent.focus(input)
    expect(part('chat-dock')?.getAttribute('data-expanded')).toBe('true')
    expect(part('chat-log')).not.toBeNull()
    fireEvent.change(input, { target: { value: '未发送的草稿' } })
    fireEvent.keyDown(input, { key: 'Escape' })
    expect(part('chat-dock')?.getAttribute('data-expanded')).toBe('false')
    expect(part('chat-log')).toBeNull()
    expect(document.activeElement).toBe(input) // the collapse did not drop the focus
    fireEvent.click(input) // the still-focused input must re-open the card
    expect(part('chat-dock')?.getAttribute('data-expanded')).toBe('true')
    const again = composerInput()
    expect(again).toBe(input) // ONE element across both states
    expect(again.value).toBe('未发送的草稿') // the draft survived
  })

  it('shows nothing above the collapsed pill before any conversation', () => {
    mountPanel(async function* () {
      yield { type: 'assist.done' }
    })
    expect(part('chat-peek')).toBeNull()
  })

  it('does not send on Shift+Enter; the multiline draft goes out whole on Enter', async () => {
    const { captured } = mountPanel(async function* () {
      yield { type: 'assist.done' }
    })
    const area = expandComposer()
    fireEvent.change(area, { target: { value: '第一行' } })
    const shift = createEvent.keyDown(area, { key: 'Enter', shiftKey: true })
    fireEvent(area, shift)
    expect(shift.defaultPrevented).toBe(false)
    expect(area.value).toBe('第一行')
    expect(captured.request).toBeNull()
    fireEvent.change(area, { target: { value: '第一行\n第二行' } })
    fireEvent.keyDown(area, { key: 'Enter' })
    await waitFor(() => expect(captured.request).not.toBeNull())
    expect(captured.request?.message).toBe('第一行\n第二行')
  })

  it('never sends an IME composition Enter; the next real Enter sends', async () => {
    const { captured } = mountPanel(async function* () {
      yield { type: 'assist.done' }
    })
    const area = expandComposer()
    fireEvent.change(area, { target: { value: '节点' } })
    fireEvent.compositionStart(area)
    const ime = createEvent.keyDown(area, { key: 'Enter' })
    fireEvent(area, ime)
    expect(ime.defaultPrevented).toBe(true)
    expect(captured.request).toBeNull()
    fireEvent.compositionEnd(area)
    fireEvent.keyDown(area, { key: 'Enter' })
    await waitFor(() => expect(captured.request).not.toBeNull())
    expect(captured.request?.message).toBe('节点')
  })

  it('shows the selection line, rides the ids in the request and clips them at 32', async () => {
    const one = mountPanel(
      async function* () {
        yield { type: 'assist.done' }
      },
      { selectionIds: ['start'] },
    )
    let area = expandComposer()
    expect(part('chat-selection')?.textContent).toBe('会结合选中的 1 个节点')
    typeAndEnter(area, '改这个节点')
    await waitFor(() => expect(one.captured.request).not.toBeNull())
    expect(one.captured.request?.canvas.selection).toEqual(['start'])
    cleanup()
    const none = mountPanel(
      async function* () {
        yield { type: 'assist.done' }
      },
      { workflowId: 'w_none' },
    )
    area = expandComposer()
    expect(part('chat-selection')).toBeNull()
    typeAndEnter(area, '加一个节点')
    await waitFor(() => expect(none.captured.request).not.toBeNull())
    expect(none.captured.request !== null && !('selection' in none.captured.request.canvas)).toBe(true)
    cleanup()
    const ids: string[] = Array.from({ length: 33 }, (_, at) => `n${String(at)}`)
    const many = mountPanel(
      async function* () {
        yield { type: 'assist.done' }
      },
      { selectionIds: ids, workflowId: 'w_many' },
    )
    area = expandComposer()
    expect(part('chat-selection')?.textContent).toBe('会结合选中的 33 个节点')
    typeAndEnter(area, '整理这些节点')
    await waitFor(() => expect(many.captured.request).not.toBeNull())
    expect(many.captured.request?.canvas.selection).toEqual(ids.slice(0, 32))
  })

  it('carries the client diagnostics: missing required input, unavailable tool, validation errors', async () => {
    const diagnosticDoc: typeof DOC = {
      name: DOC.name,
      graph: {
        nodes: [
          { id: 'start', type: 'start', inputs: [], position: { x: 40, y: 40 } },
          { id: 'read', type: 'tool', tool: 'read-file', params: {} },
          { id: 'web', type: 'tool', tool: 'web-fetch', params: {} },
        ],
        edges: [],
      },
    }
    const schemaCatalog: readonly CatalogTool[] = [
      {
        name: 'read-file',
        description: 'Reads a file.',
        schema: { type: 'object', properties: { path: { type: 'string' } }, required: ['path'] },
        category: 'files',
      },
    ]
    const { captured } = mountPanel(
      async function* () {
        yield { type: 'assist.done' }
      },
      {
        doc: diagnosticDoc,
        catalog: schemaCatalog,
        validation: { valid: false, errors: [{ code: 'MISSING_INPUT', message: 'read needs path' }] },
      },
    )
    const area = expandComposer()
    typeAndEnter(area, '检查一下')
    await waitFor(() => expect(captured.request).not.toBeNull())
    expect(captured.request?.diagnostics).toEqual([
      'node read: 1 required input(s) missing',
      'node web: tool "web-fetch" is not in the catalog',
      'MISSING_INPUT: read needs path',
    ])
  })
})

describe('CopilotPanel conversation (R30 / R39 rewrite)', () => {
  it('shows the thinking row and the stop state while streaming, appends deltas, follows the tool rows and clips the detail at 140', async () => {
    const gated = hold()
    mountPanel(async function* () {
      yield { type: 'assist.tool', id: 't1', name: 'inspect_current_flow', state: 'calling' }
      await gated.opened
      yield { type: 'assist.delta', text: '好的，' }
      yield { type: 'assist.delta', text: '我来调整。' }
      yield { type: 'assist.tool', id: 't1', name: 'inspect_current_flow', state: 'done', detail: 'x'.repeat(200) }
      yield { type: 'assist.done' }
    })
    const area = expandComposer()
    typeAndEnter(area, '加一个抓取节点')
    await waitFor(() => expect(screen.getByText('正在调用 inspect_current_flow…')).toBeTruthy())
    expect(screen.getByText('思考中…')).toBeTruthy() // streaming, no text yet
    expect(sendState()).toBe('stop')
    expect(part('copilot-editing')?.textContent).toBe('AI 正在编辑画布…')
    gated.release()
    await waitFor(() => expect(screen.getByText('好的，我来调整。')).toBeTruthy())
    const row = part('chat-tool-row')
    expect(row?.getAttribute('data-state')).toBe('done')
    expect(row?.textContent).toContain('inspect_current_flow')
    expect(row?.textContent).toContain('x'.repeat(140))
    expect(row?.textContent).not.toContain('x'.repeat(141))
    await waitFor(() => expect(part('copilot-editing')).toBeNull()) // the turn is over
    expect(sendState()).toBe('send')
    expect(part('chat-error')).toBeNull()
  })

  it('hands every assist.applied to onApplied at once, in stream order, and renders one receipt per edit', async () => {
    const betweenYields = vi.fn()
    const { onApplied } = mountPanel(async function* () {
      yield FIRST_EDIT()
      betweenYields()
      yield SECOND_EDIT()
      yield { type: 'assist.done' }
    })
    const area = expandComposer()
    typeAndEnter(area, '画一个流程')
    await waitFor(() => expect(parts('chat-edit').length).toBe(2))
    expect(onApplied).toHaveBeenCalledTimes(2)
    // The call lands while the stream is still being consumed, in stream order.
    const firstApply = onApplied.mock.invocationCallOrder[0]
    const markerAt = betweenYields.mock.invocationCallOrder[0]
    const secondApply = onApplied.mock.invocationCallOrder[1]
    if (firstApply === undefined || markerAt === undefined || secondApply === undefined) {
      expect.unreachable('both applied calls and the between-yields marker were not all recorded')
    }
    expect(firstApply).toBeLessThan(markerAt)
    expect(markerAt).toBeLessThan(secondApply)
    const edits = parts('chat-edit')
    expect(edits[0]?.textContent).toContain('新增读取节点')
    expect(edits[1]?.textContent).toContain('新增总结节点')
    expect(part('chat-edit-counts')?.textContent?.trim()).toBe('+1 / −0 / ~0 个节点 · +1 / −0 条连线')
    await waitFor(() => expect(part('copilot-editing')).toBeNull())
  })

  it('renders no receipt for a refused edit and still hands over the next one', async () => {
    let refused = true
    const { onApplied } = mountPanel(
      async function* () {
        yield FIRST_EDIT()
        yield SECOND_EDIT()
        yield { type: 'assist.done' }
      },
      {
        onApplied: (applied) => {
          if (refused) {
            refused = false
            return null
          }
          return {
            name: DOC.name,
            ...(DOC.description !== undefined ? { description: DOC.description } : {}),
            graph: applied.graph,
          }
        },
      },
    )
    const area = expandComposer()
    typeAndEnter(area, '画一个流程')
    await waitFor(() => expect(onApplied).toHaveBeenCalledTimes(2))
    expect(parts('chat-edit').length).toBe(1) // the refused edit shows nothing
    expect(parts('chat-edit')[0]?.textContent).toContain('新增总结节点')
    expect(parts('chat-edit')[0]?.textContent).not.toContain('新增读取节点')
  })

  it('hands back-to-back edits of one turn to onApplied', async () => {
    const { onApplied } = mountPanel(async function* () {
      yield FIRST_EDIT()
      yield SECOND_EDIT()
      yield { type: 'assist.done' }
    })
    const area = expandComposer()
    typeAndEnter(area, '连画两步')
    await waitFor(() => expect(onApplied).toHaveBeenCalledTimes(2))
    expect(onApplied.mock.calls[0]?.[0]?.summary).toBe('新增读取节点')
    expect(onApplied.mock.calls[0]?.[0]?.changedNodeIds).toEqual(['read'])
    expect(onApplied.mock.calls[1]?.[0]?.summary).toBe('新增总结节点')
    expect(onApplied.mock.calls[1]?.[0]?.changedNodeIds).toEqual(['pack'])
  })

  it('locates the first changed node from a receipt; a receipt with no changed ids has no locate button', async () => {
    const { focusNode } = mountPanel(async function* () {
      yield FIRST_EDIT()
      yield appliedEdit('移除读取节点', [], GRAPH_WITH_READ, {
        ...RECEIPT_ADD,
        addedNodes: 0,
        removedNodes: 1,
        removedEdges: 0,
      })
      yield { type: 'assist.done' }
    })
    const area = expandComposer()
    typeAndEnter(area, '调整画布')
    await waitFor(() => expect(parts('chat-edit').length).toBe(2))
    const [withTarget, withoutTarget] = parts('chat-edit')
    expect(withTarget?.querySelector('[data-part="chat-edit-locate"]')).toBeTruthy()
    expect(withoutTarget?.querySelector('[data-part="chat-edit-locate"]')).toBeNull()
    fireEvent.click(withTarget?.querySelector('[data-part="chat-edit-locate"]') as HTMLElement)
    expect(focusNode).toHaveBeenCalledTimes(1)
    expect(focusNode).toHaveBeenCalledWith('read')
  })

  it('shows the failure line for a stream error event and for a turn with neither text nor edit', async () => {
    mountPanel(async function* () {
      yield { type: 'assist.delta', text: '一' }
      yield { type: 'error', error: { code: 'ASSIST_FAILED', message: 'model unreachable' } }
    })
    let area = expandComposer()
    typeAndEnter(area, '继续')
    await waitFor(() => expect(part('chat-error')).toBeTruthy())
    expect(part('chat-error')?.textContent).toContain('这次对话没有完成。')
    expect(part('chat-error')?.textContent).toContain('model unreachable')
    expect(sendState()).toBe('send')
    cleanup()
    mountPanel(
      async function* () {
        yield { type: 'assist.done' }
      },
      { workflowId: 'w_idle' },
    )
    area = expandComposer()
    typeAndEnter(area, '随便说说')
    await waitFor(() => expect(part('chat-idle')).toBeTruthy())
    expect(part('chat-idle')?.textContent).toBe('这次对话没有完成。')
  })

  it('turns the no-model failure into an actionable line with a shortcut to the model settings', async () => {
    const NO_MODEL = {
      type: 'error',
      error: { code: 'UNPROCESSABLE_NO_MODEL', message: 'no model resolver is wired for workflow assist' },
    } as const
    let world = mountPanel(async function* () {
      yield NO_MODEL
    })
    let area = expandComposer()
    typeAndEnter(area, '画个流程')
    await waitFor(() => expect(part('chat-no-model')).toBeTruthy())
    expect(part('chat-no-model')?.textContent).toContain('还没有选择默认模型')
    // No developer text for this well-known cause, and no action without a host.
    expect(part('chat-no-model')?.textContent).not.toContain('resolver')
    expect(part('chat-no-model-action')).toBeNull()
    expect(part('chat-error')).toBeNull()
    cleanup()
    world = mountPanel(
      async function* () {
        yield NO_MODEL
      },
      { workflowId: 'w_nomodel', onOpenModelSettings: () => undefined },
    )
    area = expandComposer()
    typeAndEnter(area, '画个流程')
    await waitFor(() => expect(part('chat-no-model-action')).toBeTruthy())
    fireEvent.click(part('chat-no-model-action') as HTMLButtonElement)
    expect(world.openModelSettings).toHaveBeenCalledTimes(1)
    expect(sendState()).toBe('send')
  })

  it('aborts the turn when stop is pressed, keeping the partial text and no error', async () => {
    const { captured } = mountPanel(async function* (_request, signal) {
      yield { type: 'assist.delta', text: '部分' }
      await new Promise<void>((resolve) => {
        if (signal === undefined || signal.aborted) {
          resolve()
          return
        }
        signal.addEventListener('abort', () => resolve(), { once: true })
      })
      throw new Error('The operation was aborted.')
    })
    const area = expandComposer()
    typeAndEnter(area, '讲讲这个流程')
    await waitFor(() => expect(screen.getByText('部分')).toBeTruthy())
    expect(sendState()).toBe('stop')
    fireEvent.click(part('chat-send') as HTMLElement)
    await waitFor(() => expect(sendState()).toBe('send'))
    expect(captured.signal?.aborted).toBe(true)
    expect(screen.getByText('部分')).toBeTruthy()
    expect(part('chat-error')).toBeNull()
  })

  it('folds finished turns into the next request history, with edit summaries for a textless editor turn', async () => {
    let turn = 0
    const { captured } = mountPanel(async function* () {
      turn += 1
      if (turn === 1) {
        yield { type: 'assist.delta', text: '好的' }
        yield { type: 'assist.done' }
        return
      }
      yield FIRST_EDIT()
      yield SECOND_EDIT()
      yield { type: 'assist.done' }
    })
    const area = expandComposer()
    typeAndEnter(area, '第一条')
    await waitFor(() => expect(screen.getByText('好的')).toBeTruthy())
    fireEvent.change(area, { target: { value: '第二条' } })
    fireEvent.keyDown(area, { key: 'Enter' })
    await waitFor(() => expect(parts('chat-edit').length).toBe(2)) // the editor-only turn landed
    fireEvent.change(area, { target: { value: '第三条' } })
    fireEvent.keyDown(area, { key: 'Enter' })
    await waitFor(() => expect(captured.request?.message).toBe('第三条'))
    expect(captured.request?.history).toEqual([
      { role: 'user', content: '第一条' },
      { role: 'assistant', content: '好的' },
      { role: 'user', content: '第二条' },
      { role: 'assistant', content: '新增读取节点；新增总结节点' },
    ])
  })

  it('shows the live turn as the collapsed peek and the last reply once idle, expanding on activation', async () => {
    const first = hold()
    const second = hold()
    const third = hold()
    mountPanel(async function* () {
      await first.opened
      yield { type: 'assist.tool', id: 't1', name: 'inspect_current_flow', state: 'calling' }
      await second.opened
      yield { type: 'assist.tool', id: 't1', name: 'inspect_current_flow', state: 'done', detail: '已读取画布' }
      yield FIRST_EDIT()
      yield SECOND_EDIT()
      await third.opened
      yield { type: 'assist.delta', text: '画好了。' }
      yield { type: 'assist.done' }
    })
    const area = composerInput()
    // Sending from the collapsed pill keeps the card closed: the turn shows as the peek.
    fireEvent.change(area, { target: { value: '画一个流程' } })
    fireEvent.keyDown(area, { key: 'Enter' })
    await waitFor(() => expect(part('chat-peek')?.getAttribute('data-state')).toBe('live'))
    expect(part('chat-peek-bubble')?.getAttribute('data-streaming')).toBe('true')
    expect(part('chat-thinking')).not.toBeNull() // nothing has arrived yet: the thinking row
    expect(part('chat-edit')).toBeNull()
    first.release()
    await waitFor(() => expect(part('chat-tool-row')?.getAttribute('data-state')).toBe('calling'))
    second.release()
    await waitFor(() => expect(parts('chat-edit').length).toBe(1)) // only the LAST edit's receipt
    expect(part('chat-edit')?.textContent).toContain('新增总结节点')
    expect(part('chat-thinking')).toBeNull()
    third.release()
    await waitFor(() => expect(part('chat-peek')?.getAttribute('data-state')).toBe('idle'))
    expect(part('chat-peek-bubble')?.getAttribute('data-streaming')).toBe('false')
    expect(part('chat-peek')?.getAttribute('role')).toBe('button')
    expect(part('chat-peek')?.textContent).toContain('画好了。')
    fireEvent.click(part('chat-peek') as HTMLElement) // activating the idle peek re-opens
    expect(part('chat-dock')?.getAttribute('data-expanded')).toBe('true')
    expect(part('chat-peek')).toBeNull()
    expect(part('chat-log')?.textContent).toContain('画好了。')
    expect(parts('chat-edit').length).toBe(2) // the expanded log keeps every receipt
  })
})
