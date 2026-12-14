/*
 * Card F1.7 shortcut acceptance: every mapping fires once (Mod = ⌘ on an
 * Apple UA, Ctrl elsewhere), text-entry targets never trigger, modifiers
 * outside the combo (shift/alt) are ignored, plain keys do nothing, and a
 * handled combo calls preventDefault. The listener is document-level, so
 * events are dispatched from a mounted element and bubble up.
 */
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import {
  isApplePlatform,
  useGlobalShortcuts,
  type GlobalShortcutActions,
} from './useGlobalShortcuts.js'
import { DEFAULT_ACTION_KEYS, SHORTCUT_ACTIONS, type ShortcutActionId } from './shortcutRegistry.js'

/** All rows enabled — the baseline the enabled-map tests tweak. */
const DEFAULT_ENABLED: Record<ShortcutActionId, boolean> = Object.fromEntries(
  SHORTCUT_ACTIONS.map((action) => [action.id, true]),
) as Record<ShortcutActionId, boolean>

const MAC_UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36'
const WIN_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36'

const realUserAgent = window.navigator.userAgent

function stubUserAgent(value: string): void {
  Object.defineProperty(window.navigator, 'userAgent', { value, configurable: true })
}

function recordingActions(): GlobalShortcutActions {
  return {
    togglePalette: vi.fn(),
    openPalette: vi.fn(),
    newSession: vi.fn(),
    openSettings: vi.fn(),
    print: vi.fn(),
    exitFullscreen: vi.fn(),
    zoomIn: vi.fn(),
    zoomOut: vi.fn(),
    zoomReset: vi.fn(),
  }
}

function actionsSpy(actions: GlobalShortcutActions): Array<ReturnType<typeof vi.fn>> {
  return Object.values(actions) as Array<ReturnType<typeof vi.fn>>
}

function Probe(props: {
  actions: GlobalShortcutActions
  keys?: Record<ShortcutActionId, string>
  enabled?: Record<ShortcutActionId, boolean>
}) {
  useGlobalShortcuts(props.actions, props.keys ?? DEFAULT_ACTION_KEYS, props.enabled === undefined ? {} : { enabled: props.enabled })
  return <div data-testid="probe">probe</div>
}

/** Dispatches a keydown from the probe element (bubbles to document). */
function pressProbe(target: Element | Document, init: KeyboardEventInit, cancelable = true): KeyboardEvent {
  const event = new KeyboardEvent('keydown', { bubbles: true, cancelable, ...init })
  ;(target === document ? document : target).dispatchEvent(event)
  return event
}

beforeEach(() => {
  stubUserAgent(MAC_UA)
})

afterEach(() => {
  cleanup()
  stubUserAgent(realUserAgent)
})

describe('isApplePlatform', () => {
  it('detects mac from the user agent', () => {
    expect(isApplePlatform(MAC_UA)).toBe(true)
    expect(isApplePlatform(WIN_UA)).toBe(false)
  })
})

describe('useGlobalShortcuts', () => {
  it('Mod+K toggles the palette (meta on mac) and preventDefaults', () => {
    const actions = recordingActions()
    render(<Probe actions={actions} />)
    const event = pressProbe(screen.getByTestId('probe'), { key: 'k', metaKey: true })
    expect(actions.togglePalette).toHaveBeenCalledTimes(1)
    expect(event.defaultPrevented).toBe(true)
    expect(actionsSpy(actions).filter((spy) => spy.mock.calls.length > 0)).toHaveLength(1)
  })

  it('Mod+F opens the palette', () => {
    const actions = recordingActions()
    render(<Probe actions={actions} />)
    pressProbe(screen.getByTestId('probe'), { key: 'f', metaKey: true })
    expect(actions.openPalette).toHaveBeenCalledTimes(1)
  })

  // R106 (card U14): the Mod+B list-bar toggle retired with the sidebar
  // collapse — the combo fires nothing.
  it('fires nothing on Mod+B (the list-bar action is retired)', () => {
    const actions = recordingActions()
    render(<Probe actions={actions} />)
    const event = pressProbe(screen.getByTestId('probe'), { key: 'b', metaKey: true })
    for (const spy of actionsSpy(actions)) expect(spy).not.toHaveBeenCalled()
    expect(event.defaultPrevented).toBe(false)
  })

  it('Mod+N starts a new session', () => {
    const actions = recordingActions()
    render(<Probe actions={actions} />)
    pressProbe(screen.getByTestId('probe'), { key: 'n', metaKey: true })
    expect(actions.newSession).toHaveBeenCalledTimes(1)
  })

  it('Mod+, opens settings', () => {
    const actions = recordingActions()
    render(<Probe actions={actions} />)
    pressProbe(screen.getByTestId('probe'), { key: ',', metaKey: true })
    expect(actions.openSettings).toHaveBeenCalledTimes(1)
  })

  it('uses Ctrl on non-Apple platforms (and ignores meta there)', () => {
    stubUserAgent(WIN_UA)
    const actions = recordingActions()
    render(<Probe actions={actions} />)
    pressProbe(screen.getByTestId('probe'), { key: 'k', ctrlKey: true })
    expect(actions.togglePalette).toHaveBeenCalledTimes(1)
    expect(actions.openPalette).not.toHaveBeenCalled()
    pressProbe(screen.getByTestId('probe'), { key: 'k', metaKey: true })
    expect(actions.togglePalette).toHaveBeenCalledTimes(1) // meta alone: no-op
  })

  it('ignores Ctrl+K on Apple platforms', () => {
    const actions = recordingActions()
    render(<Probe actions={actions} />)
    pressProbe(screen.getByTestId('probe'), { key: 'k', ctrlKey: true })
    expect(actions.togglePalette).not.toHaveBeenCalled()
  })

  // 〔2026-12-13 补 · 代码审查; R91〕: the composer usually holds the focus,
  // so the Mod-keyed combos must fire from text fields.
  it('fires the Mod-keyed combos while an input, textarea or contenteditable is focused', () => {
    const actions = recordingActions()
    render(
      <div>
        <input aria-label="编辑框" />
        <textarea aria-label="文本域" />
        <div contentEditable aria-label="可编辑区" />
        <Probe actions={actions} />
      </div>,
    )
    const editable = screen.getByLabelText('可编辑区')
    // jsdom does not implement content editing, so isContentEditable never
    // reflects; simulate the browser value on the instance.
    Object.defineProperty(editable, 'isContentEditable', { value: true, configurable: true })
    for (const target of [
      screen.getByLabelText('编辑框'),
      screen.getByLabelText('文本域'),
      editable,
    ]) {
    for (const [key, spy] of [
      ['k', actions.togglePalette],
      ['f', actions.openPalette],
      ['n', actions.newSession],
      [',', actions.openSettings],
    ] as const) {
      const calls = (spy as ReturnType<typeof vi.fn>).mock.calls.length
      pressProbe(target, { key, metaKey: true })
      expect((spy as ReturnType<typeof vi.fn>).mock.calls.length).toBe(calls + 1)
    }
    }
  })

  it('leaves plain and non-Mod keystrokes alone in a focused input', () => {
    const actions = recordingActions()
    render(
      <div>
        <input aria-label="编辑框" />
        <Probe actions={actions} />
      </div>,
    )
    const input = screen.getByLabelText('编辑框')
    for (const init of [
      { key: 'k' },
      { key: 'n', metaKey: true, shiftKey: true },
      { key: 'k', metaKey: true, altKey: true },
      { key: 'Backspace' },
      { key: 'ArrowUp' },
      { key: 'Escape' },
    ]) {
      const event = pressProbe(input, init)
      expect(event.defaultPrevented).toBe(false)
    }
    for (const spy of actionsSpy(actions)) expect(spy).not.toHaveBeenCalled()
  })

  it('ignores shift/alt combos and plain keys without modifiers', () => {
    const actions = recordingActions()
    render(<Probe actions={actions} />)
    const probe = screen.getByTestId('probe')
    pressProbe(probe, { key: 'k', metaKey: true, shiftKey: true })
    pressProbe(probe, { key: 'k', metaKey: true, altKey: true })
    pressProbe(probe, { key: 'k' })
    pressProbe(probe, { key: 'x', metaKey: true })
    for (const spy of actionsSpy(actions)) expect(spy).not.toHaveBeenCalled()
  })

  it('Mod+P prints (specs/web R91 〔2026-12-13 补〕 wired rows)', () => {
    const actions = recordingActions()
    render(<Probe actions={actions} />)
    pressProbe(screen.getByTestId('probe'), { key: 'p', metaKey: true })
    expect(actions.print).toHaveBeenCalledTimes(1)
  })

  it('the zoom rows dispatch (Mod+=/-/0)', () => {
    const actions = recordingActions()
    render(<Probe actions={actions} />)
    const probe = screen.getByTestId('probe')
    pressProbe(probe, { key: '=', metaKey: true })
    pressProbe(probe, { key: '-', metaKey: true })
    pressProbe(probe, { key: '0', metaKey: true })
    expect(actions.zoomIn).toHaveBeenCalledTimes(1)
    expect(actions.zoomOut).toHaveBeenCalledTimes(1)
    expect(actions.zoomReset).toHaveBeenCalledTimes(1)
  })

  it('a disabled action neither dispatches nor preventDefaults (R91 〔2026-12-13 补〕)', () => {
    const actions = recordingActions()
    render(
      <Probe
        actions={actions}
        keys={DEFAULT_ACTION_KEYS}
        enabled={{ ...DEFAULT_ENABLED, palette: false, zoomIn: false }}
      />,
    )
    const probe = screen.getByTestId('probe')
    const paletteEvent = pressProbe(probe, { key: 'k', metaKey: true })
    expect(actions.togglePalette).not.toHaveBeenCalled()
    expect(paletteEvent.defaultPrevented).toBe(false)
    pressProbe(probe, { key: '=', metaKey: true })
    expect(actions.zoomIn).not.toHaveBeenCalled()
    // Enabled siblings keep working.
    pressProbe(probe, { key: 'n', metaKey: true })
    expect(actions.newSession).toHaveBeenCalledTimes(1)
  })

  it('Escape exits fullscreen natively when enabled and is suppressed when disabled', () => {
    const actions = recordingActions()
    render(
      <Probe actions={actions} keys={DEFAULT_ACTION_KEYS} enabled={{ ...DEFAULT_ENABLED, fullscreenExit: false }} />,
    )
    // jsdom has no fullscreenElement; the suppression branch requires one.
    Object.defineProperty(document, 'fullscreenElement', { value: document.body, configurable: true })
    try {
      const probe = screen.getByTestId('probe')
      const event = pressProbe(probe, { key: 'Escape' })
      expect(event.defaultPrevented).toBe(true)
      expect(actions.exitFullscreen).not.toHaveBeenCalled()
    } finally {
      delete (document as { fullscreenElement?: unknown }).fullscreenElement
    }
  })

  it('honors F4.8 overrides: a custom key map rebinds the combos', () => {
    const actions = recordingActions()
    render(<Probe actions={actions} keys={{ ...DEFAULT_ACTION_KEYS, palette: 'j' }} />)
    const probe = screen.getByTestId('probe')
    pressProbe(probe, { key: 'j', metaKey: true })
    expect(actions.togglePalette).toHaveBeenCalledTimes(1)
    // The old binding stops firing; other actions keep their defaults.
    pressProbe(probe, { key: 'k', metaKey: true })
    expect(actions.togglePalette).toHaveBeenCalledTimes(1)
    pressProbe(probe, { key: 'n', metaKey: true })
    expect(actions.newSession).toHaveBeenCalledTimes(1)
  })
})
