// Card U21 (specs/web/SPEC.md R151 ② · E268): the appearance page's 右键菜单
// 样式 preference acts on the session rows — Cherry (default) keeps the
// custom ContextMenu, 原生 renders the row bare so a right click reaches the
// host's native menu (and the keyboard-open path goes away with it). The
// observable contract: a contextmenu event opens the custom menu only in the
// cherry style. Radix portals need the same jsdom shims the sidebar tests use.
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeAll, describe, expect, it } from 'vitest'
import type { Session } from '@infinia/v2-protocol'

import { initI18n } from '../i18n/index.js'
import { useChatPrefsStore } from '../state/chatPrefs.js'
import { SessionRow } from './SessionRow.js'

beforeAll(async () => {
  if (typeof globalThis.ResizeObserver === 'undefined') {
    class ResizeObserverStub {
      observe(): void {}
      unobserve(): void {}
      disconnect(): void {}
    }
    Object.defineProperty(globalThis, 'ResizeObserver', { value: ResizeObserverStub, configurable: true })
  }
  if (typeof HTMLElement.prototype.hasPointerCapture !== 'function') {
    HTMLElement.prototype.hasPointerCapture = (): boolean => false
  }
  if (typeof HTMLElement.prototype.releasePointerCapture !== 'function') {
    HTMLElement.prototype.releasePointerCapture = (): void => {}
  }
  await initI18n()
})

afterEach(() => {
  cleanup()
  window.localStorage.removeItem('infinia.chatPrefs')
  useChatPrefsStore.getState().syncFromClient({})
})

const SESSION: Session = {
  id: 's_row',
  title: '菜单样式会话',
  model: 'deepseek-v4-flash',
  sandbox: 'workspace-write',
  approvalPolicy: 'on-request',
  archived: false,
  pinned: false,
  status: 'idle',
  projectId: 'p_row',
  createdAt: '2026-12-01T08:00:00.000Z',
  updatedAt: '2026-12-01T08:00:00.000Z',
}

function noop(): void {}

function renderRow(): HTMLElement {
  const { container } = render(
    <SessionRow
      session={SESSION}
      active={false}
      tone="ok"
      statusLabel="空闲"
      onSelect={noop}
      onPin={noop}
      onUnpin={noop}
      onArchive={noop}
      onRename={noop}
      onDelete={noop}
    />,
  )
  return container
}

describe('session row menu style (U21 · R151)', () => {
  // Card U-A (Cherry TopicListBody/ConversationRowStatus): an idle row renders
  // NO status marker, so the row's accessible name is just its title — the
  // 空闲 suffix the old green dot contributed is gone.
  it('cherry (default): a right click opens the custom context menu', async () => {
    renderRow()
    const row = screen.getByRole('button', { name: '菜单样式会话' })
    await act(async () => {
      fireEvent.contextMenu(row, { button: 2 })
    })
    await waitFor(() => {
      expect(screen.getByRole('menuitem', { name: '重命名' })).toBeTruthy()
    })
    // The custom menu carries the row actions (置顶 included).
    expect(screen.getByRole('menuitem', { name: '置顶' })).toBeTruthy()
    expect(screen.getByRole('menuitem', { name: '归档' })).toBeTruthy()
  })

  it('native: a right click opens nothing — the menu stays with the host', async () => {
    act(() => {
      useChatPrefsStore.getState().setPrefs({ menuStyle: 'native' })
    })
    renderRow()
    const row = screen.getByRole('button', { name: '菜单样式会话' })
    await act(async () => {
      fireEvent.contextMenu(row, { button: 2 })
    })
    await act(async () => {
      fireEvent.keyDown(row, { key: 'ContextMenu' })
    })
    expect(screen.queryByRole('menuitem', { name: '重命名' })).toBeNull()
    expect(screen.queryByRole('menuitem', { name: '置顶' })).toBeNull()
  })
})
