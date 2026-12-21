// Card U21 (specs/web/SPEC.md R151): the chat preference family's parse /
// persist / apply seams. jsdom runs the document-level effects (global font,
// code font, custom CSS node) for real.
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import {
  applyChatPrefs,
  CHAT_PREF_KEYS,
  chatPrefsToClientKeys,
  DEFAULT_CHAT_PREFS,
  initChatPrefs,
  parseChatPrefs,
  useChatPrefsStore,
} from './chatPrefs.js'

afterEach(() => {
  useChatPrefsStore.getState().syncFromClient({})
  document.getElementById('infinia-custom-css')?.remove()
})

describe('parseChatPrefs (R151 ①)', () => {
  it('reads every family key out of the client group', () => {
    const prefs = parseChatPrefs({
      [CHAT_PREF_KEYS.menuStyle]: 'native',
      [CHAT_PREF_KEYS.chatListPosition]: 'right',
      [CHAT_PREF_KEYS.globalFont]: 'serif',
      [CHAT_PREF_KEYS.codeFont]: 'mono',
      [CHAT_PREF_KEYS.customCss]: 'body{}',
      [CHAT_PREF_KEYS.contextUsageFormat]: 'exact',
      [CHAT_PREF_KEYS.markdownInput]: true,
      [CHAT_PREF_KEYS.wideMode]: true,
      [CHAT_PREF_KEYS.narrowResizable]: true,
      [CHAT_PREF_KEYS.narrowWidth]: 960,
      [CHAT_PREF_KEYS.serifFont]: true,
      [CHAT_PREF_KEYS.thoughtAutoCollapse]: false,
      [CHAT_PREF_KEYS.expandLongUserMessages]: true,
      [CHAT_PREF_KEYS.scrollOnSend]: false,
      [CHAT_PREF_KEYS.navigation]: 'anchor',
      [CHAT_PREF_KEYS.messageStyle]: 'plain',
      [CHAT_PREF_KEYS.mathSingleDollar]: false,
      [CHAT_PREF_KEYS.codeStyle]: 'catppuccin',
      [CHAT_PREF_KEYS.fancyBlock]: false,
      [CHAT_PREF_KEYS.showLineNumbers]: true,
      [CHAT_PREF_KEYS.codeCollapsible]: true,
      [CHAT_PREF_KEYS.codeWrappable]: true,
      [CHAT_PREF_KEYS.composerHeight]: 96,
      // R161 (card W-D): the composer's input-suggestion switch.
      [CHAT_PREF_KEYS.promptSuggestion]: false,
    })
    expect(prefs).toEqual({
      menuStyle: 'native',
      chatListPosition: 'right',
      globalFont: 'serif',
      codeFont: 'mono',
      customCss: 'body{}',
      contextUsageFormat: 'exact',
      markdownInput: true,
      wideMode: true,
      narrowResizable: true,
      narrowWidth: 960,
      serifFont: true,
      thoughtAutoCollapse: false,
      expandLongUserMessages: true,
      scrollOnSend: false,
      navigation: 'anchor',
      messageStyle: 'plain',
      mathSingleDollar: false,
      codeStyle: 'catppuccin',
      fancyBlock: false,
      showLineNumbers: true,
      codeCollapsible: true,
      codeWrappable: true,
      composerHeight: 96,
      promptSuggestion: false,
    })
  })

  it('malformed or unknown values read back as the upstream defaults', () => {
    expect(parseChatPrefs({})).toEqual(DEFAULT_CHAT_PREFS)
    expect(parseChatPrefs({ [CHAT_PREF_KEYS.menuStyle]: 'hacker' }).menuStyle).toBe('cherry')
    expect(parseChatPrefs({ [CHAT_PREF_KEYS.narrowWidth]: 'wide' }).narrowWidth).toBeNull()
    expect(parseChatPrefs({ [CHAT_PREF_KEYS.narrowWidth]: 99999 }).narrowWidth).toBe(1280)
    expect(parseChatPrefs({ [CHAT_PREF_KEYS.narrowWidth]: 12 }).narrowWidth).toBe(640)
    expect(parseChatPrefs({ [CHAT_PREF_KEYS.customCss]: 42 }).customCss).toBe('')
    // R155: a corrupt composer height falls back to the default (null = the
    // two-line auto-grow behaviour); a usable one is kept, rounded.
    expect(parseChatPrefs({}).composerHeight).toBeNull()
    expect(parseChatPrefs({ [CHAT_PREF_KEYS.composerHeight]: 'tall' }).composerHeight).toBeNull()
    expect(parseChatPrefs({ [CHAT_PREF_KEYS.composerHeight]: -5 }).composerHeight).toBeNull()
    expect(parseChatPrefs({ [CHAT_PREF_KEYS.composerHeight]: 12.7 }).composerHeight).toBe(13)
    expect(parseChatPrefs({ [CHAT_PREF_KEYS.composerHeight]: 120 }).composerHeight).toBe(120)
    // R161 (Cherry preferenceSchemas default): the suggestion switch is ON
    // unset, and only a real boolean overrides it.
    expect(DEFAULT_CHAT_PREFS.promptSuggestion).toBe(true)
    expect(parseChatPrefs({}).promptSuggestion).toBe(true)
    expect(parseChatPrefs({ [CHAT_PREF_KEYS.promptSuggestion]: 'yes' }).promptSuggestion).toBe(true)
    expect(parseChatPrefs({ [CHAT_PREF_KEYS.promptSuggestion]: false }).promptSuggestion).toBe(false)
  })

  it('maps a partial change onto exactly its client keys (siblings untouched)', () => {
    expect(
      chatPrefsToClientKeys({ menuStyle: 'native', serifFont: true, narrowWidth: null }),
    ).toEqual({
      [CHAT_PREF_KEYS.menuStyle]: 'native',
      [CHAT_PREF_KEYS.serifFont]: true,
    })
    // R161: the suggestion switch rides the same client-group seam.
    expect(chatPrefsToClientKeys({ promptSuggestion: false })).toEqual({
      [CHAT_PREF_KEYS.promptSuggestion]: false,
    })
    expect(chatPrefsToClientKeys({})).toEqual({})
  })

  // R155: the composer height persists like narrowWidth, except that clearing
  // WRITES null so the restored default survives the next boot sync (a stale
  // saved height must not come back).
  it('writes the composer height and writes null on clear (R155)', () => {
    expect(chatPrefsToClientKeys({ composerHeight: 120 })).toEqual({
      [CHAT_PREF_KEYS.composerHeight]: 120,
    })
    expect(chatPrefsToClientKeys({ composerHeight: null })).toEqual({
      [CHAT_PREF_KEYS.composerHeight]: null,
    })
    expect(chatPrefsToClientKeys({ narrowWidth: null })).toEqual({})
  })
})

describe('document effects (R151 ②)', () => {
  it('global font writes and clears the root font-family', () => {
    applyChatPrefs({ ...DEFAULT_CHAT_PREFS, globalFont: 'serif' })
    expect(document.documentElement.style.getPropertyValue('font-family')).toContain('Georgia')
    applyChatPrefs(DEFAULT_CHAT_PREFS)
    expect(document.documentElement.style.getPropertyValue('font-family')).toBe('')
  })

  it('code font declares the variable and the data attribute for the CSS rules', () => {
    applyChatPrefs({ ...DEFAULT_CHAT_PREFS, codeFont: 'typewriter' })
    expect(document.documentElement.style.getPropertyValue('--code-font-family')).toContain('Courier')
    expect(document.documentElement.dataset.codeFont).toBe('typewriter')
    applyChatPrefs(DEFAULT_CHAT_PREFS)
    expect(document.documentElement.style.getPropertyValue('--code-font-family')).toBe('')
    expect(document.documentElement.dataset.codeFont).toBeUndefined()
  })

  it('custom CSS rides a style node: present, live, removed on empty', () => {
    applyChatPrefs({ ...DEFAULT_CHAT_PREFS, customCss: 'body { color: red }' })
    const node = document.getElementById('infinia-custom-css')
    expect(node?.textContent).toBe('body { color: red }')
    applyChatPrefs({ ...DEFAULT_CHAT_PREFS, customCss: 'body { color: blue }' })
    expect(document.getElementById('infinia-custom-css')?.textContent).toBe('body { color: blue }')
    applyChatPrefs(DEFAULT_CHAT_PREFS)
    expect(document.getElementById('infinia-custom-css')).toBeNull()
  })
})

describe('store (R151 ①)', () => {
  beforeEach(() => {
    window.localStorage.clear()
  })

  it('setPrefs merges one change and applies document effects immediately', () => {
    const undo = initChatPrefs()
    useChatPrefsStore.getState().setPrefs({ globalFont: 'mono' })
    expect(useChatPrefsStore.getState().prefs.globalFont).toBe('mono')
    expect(document.documentElement.style.getPropertyValue('font-family')).toContain('SF Mono')
    undo()
    useChatPrefsStore.getState().syncFromClient({})
  })

  it('syncFromClient replaces the family from a fetched client group', () => {
    useChatPrefsStore.getState().setPrefs({ wideMode: true })
    useChatPrefsStore.getState().syncFromClient({ [CHAT_PREF_KEYS.serifFont]: true })
    const prefs = useChatPrefsStore.getState().prefs
    expect(prefs.wideMode).toBe(false)
    expect(prefs.serifFont).toBe(true)
    useChatPrefsStore.getState().syncFromClient({})
  })

  it('persists to localStorage so a reload keeps the choice (R151 ①)', async () => {
    useChatPrefsStore.getState().setPrefs({ navigation: 'anchor' })
    // zustand persist writes synchronously on set.
    const raw = window.localStorage.getItem('infinia.chatPrefs')
    expect(raw).not.toBeNull()
    // zustand persist wraps the state: { state: { prefs }, version: 0 }.
    expect(JSON.parse(raw ?? '{}').state?.prefs?.navigation).toBe('anchor')
    useChatPrefsStore.getState().syncFromClient({})
  })
})
