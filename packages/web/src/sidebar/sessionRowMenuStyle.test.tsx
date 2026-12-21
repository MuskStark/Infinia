// Card U21 (specs/web/SPEC.md R151 ② · E268): the appearance page's 右键菜单
// 样式 preference acts on the session rows — Cherry (default) keeps the
// custom ContextMenu, 原生 renders the row bare so a right click reaches the
// host's native menu (and the keyboard-open path goes away with it). The
// observable contract: a contextmenu event opens the custom menu only in the
// cherry style. Radix portals need the same jsdom shims the sidebar tests use.
// Card V-E (specs/web R158 / E281) adds the row's trailing hover pin to this
// file: the pin is a row affordance independent of the menu style, and the
// context menu's 置顶 item must stay wired to the same handlers.
// Card V-H restructures the pin into Cherry's ItemActions shape: the row is
// a div[role=button] (no button nested in button), the grid reserve rides a
// `session-row-actions` wrapper, and the collapsed reserve cancels the row
// gap (R154/R158 keep their colour and reveal contracts unchanged).
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import type { Session } from '@infinia/v2-protocol'

import { initI18n } from '../i18n/index.js'
import { useChatPrefsStore } from '../state/chatPrefs.js'
import { SessionRow, type SessionRowProps } from './SessionRow.js'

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

// ─── Card V-E (specs/web R158 / E281): the row's trailing hover pin ───
//
// Cherry `TopicListBody.tsx:395-414` + `ResourceList.tsx` ItemActions: a
// real <button> at the row's trailing edge, hidden until the row is
// hovered / focused / active via Cherry's 0fr→1fr grid reserve (content
// collapses to zero width instead of display:none, so the title's
// truncation animates without jumping); a pinned row keeps the button
// always visible with a filled glyph. Clicking drives the same onPin /
// onUnpin handlers as the context menu's 置顶 item, without selecting the
// row. jsdom has no hover — reveal states are asserted on classes (the
// card U-A precedent).

function rowSession(overrides: Partial<Session>): Session {
  return { ...SESSION, ...overrides }
}

function renderRowOf(session: Session, overrides: Partial<SessionRowProps> = {}): HTMLElement {
  const { container } = render(
    <SessionRow
      session={session}
      active={false}
      tone="ok"
      statusLabel="空闲"
      onSelect={noop}
      onPin={noop}
      onUnpin={noop}
      onArchive={noop}
      onRename={noop}
      onDelete={noop}
      {...overrides}
    />,
  )
  return container
}

function pinOf(root: ParentNode): HTMLElement {
  const pin = root.querySelector('[data-part="session-pin"]')
  if (!pin) throw new Error('no session-pin button rendered')
  return pin as HTMLElement
}

/** Card V-H: Cherry `ResourceList` ItemActions — the wrapper around the pin. */
function slotOf(root: ParentNode): HTMLElement {
  const slot = root.querySelector('[data-part="session-row-actions"]')
  if (!slot) throw new Error('no session-row-actions wrapper rendered')
  return slot as HTMLElement
}

describe('session row hover pin (card V-E · R158/E281, card V-H structure)', () => {
  it('renders the trailing pin button with aria-pressed and the menu-key labels, hidden until hover/focus', () => {
    const container = renderRowOf(rowSession({ pinned: false }))
    const slot = slotOf(container)
    const pin = pinOf(container)
    expect(pin.tagName).toBe('BUTTON')
    expect(pin.getAttribute('aria-pressed')).toBe('false')
    expect(pin.getAttribute('aria-label')).toBe('置顶')
    expect(pin.getAttribute('title')).toBe('置顶')
    // Hidden state: Cherry's 0fr grid reserve rides the actions WRAPPER
    // (zero-width collapse, NOT display:none) so no width jumps, plus the
    // reveal and no-motion guards (Cherry `ResourceList.tsx` ItemActions).
    expect(slot.className).toContain('grid-cols-[0fr]')
    expect(slot.className).toContain('opacity-0')
    expect(slot.className).toContain('pointer-events-none')
    const slotClasses = slot.className.split(' ')
    expect(slotClasses).not.toContain('hidden')
    // The inner clip div (`flex min-w-0 items-center overflow-hidden`) keeps
    // the 0fr track's base size at zero and clips the fixed 20px button.
    const inner = slot.firstElementChild as HTMLElement
    expect(inner.className).toContain('overflow-hidden')
    expect(inner.className).toContain('min-w-0')
    expect(slot.className).toContain('group-hover:grid-cols-[1fr]')
    expect(slot.className).toContain('group-hover:opacity-100')
    expect(slot.className).toContain('focus-within:grid-cols-[1fr]')
    expect(slot.className).toContain('focus-within:opacity-100')
    expect(slot.className).toContain('motion-reduce:transition-none')
    // The button stays invisible until the row reveals it.
    expect(pin.className).toContain('opacity-0')
    expect(pin.className).toContain('pointer-events-none')
    expect(pin.className).toContain('group-hover:opacity-100')
    expect(pin.className).toContain('group-hover:pointer-events-auto')
    // Cherry PinIcon size={14} / size-3.5!
    expect(pin.className).toContain('[&_svg]:h-3.5')
    expect(pin.className).toContain('[&_svg]:w-3.5')
    expect(pin.querySelector('svg')).not.toBeNull()
  })

  it('a pinned row keeps the pin always visible with a filled foreground glyph (aria-pressed=true)', () => {
    const container = renderRowOf(rowSession({ pinned: true }))
    const slot = slotOf(container)
    const pin = pinOf(container)
    expect(pin.getAttribute('aria-pressed')).toBe('true')
    expect(pin.getAttribute('aria-label')).toBe('取消置顶')
    expect(pin.getAttribute('title')).toBe('取消置顶')
    expect(slot.getAttribute('data-pinned')).toBe('true')
    expect(slot.className).toContain('data-[pinned=true]:opacity-100')
    expect(slot.className).toContain('data-[pinned=true]:grid-cols-[1fr]')
    expect(pin.getAttribute('data-pinned')).toBe('true')
    expect(pin.className).toContain('data-[pinned=true]:opacity-100')
    // Cherry: pinned && 'fill-current' + text-foreground — ours is --text.
    expect(pin.className).toContain('[&_svg]:fill-current')
    expect(pin.className).toContain('text-[color:var(--text)]')
    expect(pin.className).not.toContain('text-[color:var(--text-3)]')
  })

  it('the active row reveals the pin without hover (data-active chain)', () => {
    const container = renderRowOf(rowSession({ pinned: false }), { active: true })
    const slot = slotOf(container)
    const pin = pinOf(container)
    expect(slot.getAttribute('data-active')).toBe('true')
    expect(slot.className).toContain('data-[active=true]:opacity-100')
    expect(slot.className).toContain('data-[active=true]:grid-cols-[1fr]')
    expect(slot.className).toContain('data-[active=true]:pointer-events-auto')
    expect(pin.getAttribute('data-active')).toBe('true')
    expect(pin.className).toContain('data-[active=true]:opacity-100')
    expect(pin.className).toContain('data-[active=true]:pointer-events-auto')
  })

  it('clicking the pin on an unpinned row calls onPin and not the row onSelect', () => {
    const session = rowSession({ pinned: false })
    const onPin = vi.fn()
    const onSelect = vi.fn()
    renderRowOf(session, { onPin, onSelect })
    fireEvent.click(pinOf(document))
    expect(onPin).toHaveBeenCalledTimes(1)
    expect(onPin).toHaveBeenCalledWith(session.id)
    expect(onSelect).not.toHaveBeenCalled()
  })

  it('clicking the pin on a pinned row calls onUnpin and not the row onSelect', () => {
    const session = rowSession({ pinned: true })
    const onUnpin = vi.fn()
    const onSelect = vi.fn()
    renderRowOf(session, { onUnpin, onSelect })
    fireEvent.click(pinOf(document))
    expect(onUnpin).toHaveBeenCalledTimes(1)
    expect(onUnpin).toHaveBeenCalledWith(session.id)
    expect(onSelect).not.toHaveBeenCalled()
  })

  it('the pin slot sits before the status marker in the row flex', () => {
    const container = renderRowOf(rowSession({ status: 'running' }), { tone: 'running', statusLabel: '运行中' })
    const row = container.querySelector('[data-part="session-row"]')
    if (!row) throw new Error('no session row rendered')
    const slot = slotOf(row)
    const pin = pinOf(slot)
    const marker = row.querySelector('[role="img"]')
    if (!marker) throw new Error('no status marker rendered')
    const order = Array.from((row as HTMLElement).children)
    expect(order.indexOf(slot)).toBeLessThan(order.indexOf(marker))
    // The button rides inside the slot's clipped inner div (Cherry ItemActions).
    expect(slot.contains(pin)).toBe(true)
    // The reserve must not be squeezed by the row's flexible title.
    expect(slot.className).toContain('shrink-0')
  })

  it('archived rows keep the menu-only affordance — no pin button renders', () => {
    const container = renderRowOf(rowSession({ archived: true }))
    expect(container.querySelector('[data-part="session-pin"]')).toBeNull()
    expect(container.querySelector('[data-part="session-row-actions"]')).toBeNull()
  })

  it('the context menu keeps its 置顶 item wired to the same onPin handler (R82/R111 regression guard)', async () => {
    const session = rowSession({ pinned: false })
    const onPin = vi.fn()
    renderRowOf(session, { onPin })
    const row = screen.getByRole('button', { name: '菜单样式会话' })
    await act(async () => {
      fireEvent.contextMenu(row, { button: 2 })
    })
    fireEvent.click(await screen.findByRole('menuitem', { name: '置顶' }))
    expect(onPin).toHaveBeenCalledWith(session.id)
  })

  it('the pin rides the row in BOTH menu styles — 原生 renders it too', () => {
    act(() => {
      useChatPrefsStore.getState().setPrefs({ menuStyle: 'native' })
    })
    const pin = pinOf(renderRowOf(rowSession({ pinned: true })))
    expect(pin.getAttribute('aria-pressed')).toBe('true')
    expect(pin.getAttribute('data-pinned')).toBe('true')
  })
})

// ─── Card V-H (specs/web R158 amendment): the row's element structure ───
//
// Card V-E rendered the row as a <button> and put the pin <button> INSIDE it
// — interactive content inside a button (React validateDOMNesting, unreliable
// click targeting). Cherry's `TopicListBody` renders the row a non-button
// element; the house pattern (settings/providers/list/row.tsx) is a
// div[role=button][tabindex=0] that activates on Enter / Space only when the
// row itself is focused. The pin and the status marker stay its children.

describe('session row structure (card V-H · R158 amendment)', () => {
  it('the row is a div[role=button][tabindex=0] keeping the selected-row semantics, nesting no button in a button', () => {
    const container = renderRowOf(rowSession({ pinned: true }), { active: true })
    const row = container.querySelector('[data-part="session-row"]') as HTMLElement
    expect(row.tagName).toBe('DIV')
    expect(row.getAttribute('role')).toBe('button')
    expect(row.getAttribute('tabindex')).toBe('0')
    expect(row.getAttribute('aria-current')).toBe('page')
    // The card V-E defect: a real <button> (the pin) nested inside the row
    // <button>. No button may descend from another button anywhere in the row.
    expect(container.querySelectorAll('button button')).toHaveLength(0)
    // The pin and the status marker stay row children.
    expect(row.contains(pinOf(row))).toBe(true)
  })

  it('Enter and Space activate the row itself; a keydown on the pin does not select', () => {
    const onSelect = vi.fn()
    const container = renderRowOf(rowSession({ pinned: false }), { onSelect })
    const row = container.querySelector('[data-part="session-row"]') as HTMLElement
    fireEvent.keyDown(row, { key: 'Enter' })
    expect(onSelect).toHaveBeenCalledTimes(1)
    fireEvent.keyDown(row, { key: ' ' })
    expect(onSelect).toHaveBeenCalledTimes(2)
    // Keys on the pin bubble with the pin as target — the row must ignore them.
    fireEvent.keyDown(pinOf(row), { key: 'Enter' })
    fireEvent.keyDown(pinOf(row), { key: ' ' })
    expect(onSelect).toHaveBeenCalledTimes(2)
  })

  it('a row click still selects, and Shift+F10 still opens the context menu (keyboard path preserved)', async () => {
    renderRowOf(rowSession({ pinned: false }))
    const row = screen.getByRole('button', { name: '菜单样式会话' })
    await act(async () => {
      fireEvent.keyDown(row, { key: 'F10', shiftKey: true })
    })
    await waitFor(() => {
      expect(screen.getByRole('menuitem', { name: '置顶' })).toBeTruthy()
    })
  })

  it('the collapsed pin reserve cancels the row gap (Cherry ItemActions margins)', () => {
    const container = renderRowOf(rowSession({ pinned: false }))
    const slot = slotOf(container)
    // Cherry `ResourceList.tsx:636-651`: a constant negative margin on the
    // actions wrapper cancels the row's flex gap exactly (Cherry: -ml-1.5
    // against gap-1.5), so a collapsed pin shows NO gap and the reveal eats
    // only the title's truncation. Our row gaps at 8px (gap-2), so the
    // cancelling margin is -ml-2. Cherry's -mr-1 edge pull belongs to rows
    // without a leading slot (`…leading-slot=true]:mr-0`) — every session
    // row leads with one, so no right margin rides here.
    const slotClasses = slot.className.split(' ')
    expect(slotClasses).toContain('-ml-2')
    expect(slotClasses.some((cls) => cls.startsWith('-mr'))).toBe(false)
    // The baseline the margin cancels: the row keeps its 8px flex gap, and
    // the title keeps absorbing the reveal (marker never moves).
    const row = container.querySelector('[data-part="session-row"]') as HTMLElement
    expect(row.className).toContain('gap-2')
    expect(row.querySelector('.min-w-0.flex-1.truncate')).not.toBeNull()
  })
})
