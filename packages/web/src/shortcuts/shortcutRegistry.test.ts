// Unit coverage for the shortcut registry: override resolution drops
// malformed entries (and stale ids retired by R106 / card U14 — `listBar`),
// conflict detection finds the clashing pair (the settings page refuses to
// save such a binding), and the display format follows the platform modifier
// convention (⌘ on Apple, Ctrl elsewhere).
// 〔2026-12-13 补 · specs/web R91〕the registry carries every dispatchable
// action (print / fullscreen exit / the three zoom steps) and the per-row
// enable map parses side by side with the bindings.
import { describe, expect, it } from 'vitest'

import {
  DEFAULT_ACTION_KEYS,
  findShortcutConflict,
  formatShortcutCombo,
  resolveShortcutEnabled,
  resolveShortcutKeys,
  SHORTCUT_ACTIONS,
  SHORTCUT_BINDING_KEYS,
} from './shortcutRegistry.js'

describe('shortcutRegistry', () => {
  it('the defaults match the listener (every dispatchable action, one key each)', () => {
    expect(DEFAULT_ACTION_KEYS).toEqual({
      palette: 'k',
      search: 'f',
      newSession: 'n',
      settings: ',',
      print: 'p',
      fullscreenExit: 'escape',
      zoomIn: '=',
      zoomOut: '-',
      zoomReset: '0',
    })
    expect(SHORTCUT_BINDING_KEYS).toHaveLength(SHORTCUT_ACTIONS.length)
  })

  it('resolveShortcutKeys overlays valid overrides and drops unknown ids and keys', () => {
    // `listBar` is a stale id from before R106 (card U14): dropped like any
    // unknown id, so an old persisted bindings payload stays inert.
    expect(resolveShortcutKeys({ palette: 'j', bogus: 'z', listBar: 'nope' })).toEqual({
      palette: 'j',
      search: 'f',
      newSession: 'n',
      settings: ',',
      print: 'p',
      fullscreenExit: 'escape',
      zoomIn: '=',
      zoomOut: '-',
      zoomReset: '0',
    })
    // Only the plain default may store the multi-character escape key.
    expect(resolveShortcutKeys({ zoomIn: 'escape' }).zoomIn).toBe('=')
    expect(resolveShortcutKeys({ fullscreenExit: 'ESCAPE' }).fullscreenExit).toBe('escape')
  })

  it('findShortcutConflict returns the clashing pair and null when clean', () => {
    expect(findShortcutConflict(DEFAULT_ACTION_KEYS)).toBeNull()
    const clash = findShortcutConflict({ ...DEFAULT_ACTION_KEYS, palette: 'f' })
    expect(clash).toEqual({ first: 'palette', second: 'search', key: 'f' })
  })

  it('resolveShortcutEnabled defaults to on and honours stored false values', () => {
    expect(resolveShortcutEnabled({})).toEqual({
      palette: true,
      search: true,
      newSession: true,
      settings: true,
      print: true,
      fullscreenExit: true,
      zoomIn: true,
      zoomOut: true,
      zoomReset: true,
    })
    expect(resolveShortcutEnabled({ palette: false, stale: true, zoomReset: 'off' })).toEqual({
      palette: false,
      search: true,
      newSession: true,
      settings: true,
      print: true,
      fullscreenExit: true,
      zoomIn: true,
      zoomOut: true,
      zoomReset: true,
    })
  })

  it('formatShortcutCombo follows the platform modifier', () => {
    expect(formatShortcutCombo('k', true)).toBe('⌘ K')
    expect(formatShortcutCombo('k', false)).toBe('Ctrl K')
    expect(formatShortcutCombo(',', false)).toBe('Ctrl ,')
  })
})
