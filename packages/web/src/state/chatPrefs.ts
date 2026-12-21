/*
 * Chat & appearance preferences store (specs/web/SPEC.md R151, card U21 —
 * user order 「设置里面还有大量设置是灰色的，不让调节。这些都要实现可调节」):
 * the single typed source of truth for every formerly disabled appearance /
 * chat preference row. Values live in the `client` settings group as flat
 * dotted keys (specs/settings R34 seam), are parsed here with the same
 * "malformed reads as default" discipline as clientSettings.ts, and are held
 * by a zustand store persisted to localStorage (`infinia.chatPrefs`) so a
 * change applies immediately — no reload — and survives a refresh. Writes go
 * through `chatPrefsToClientKeys` + the existing `patchClientKeys` seam
 * (wholesale `client` merge, S-14 R4); `useShellBoot` feeds the fetched
 * client group back into the store once per page load (server = cross-launch
 * truth, in-session local choice wins — the theme/accentColor discipline).
 *
 * Document-level effects (global/code font, custom CSS) are applied to the
 * host document here; chat-surface effects are read by the components from
 * the store (no boolean threading through props).
 */
import { create } from 'zustand'
import { persist } from 'zustand/middleware'

export type MenuStyle = 'cherry' | 'native'
export type ListPosition = 'left' | 'right'
export type GlobalFont = 'default' | 'serif' | 'mono'
export type CodeFont = 'default' | 'mono' | 'typewriter'
export type ContextUsageFormat = 'compact' | 'exact'
export type ChatNavigation = 'none' | 'anchor'
export type MessageStyle = 'bubble' | 'plain'
export type CodeStyleName = 'github' | 'one' | 'catppuccin' | 'gruvbox'

/** The `client`-group keys of this preference family, all flat dotted strings. */
export const CHAT_PREF_KEYS = {
  menuStyle: 'appearance.menuStyle',
  chatListPosition: 'appearance.chatListPosition',
  globalFont: 'appearance.globalFont',
  codeFont: 'appearance.codeFont',
  customCss: 'appearance.customCss',
  contextUsageFormat: 'chat.contextUsageFormat',
  markdownInput: 'chat.markdownInput',
  wideMode: 'chat.wideMode',
  narrowResizable: 'chat.narrowResizable',
  narrowWidth: 'chat.narrowWidth',
  serifFont: 'chat.serifFont',
  thoughtAutoCollapse: 'chat.thoughtAutoCollapse',
  expandLongUserMessages: 'chat.expandLongUserMessages',
  scrollOnSend: 'chat.scrollOnSend',
  navigation: 'chat.navigation',
  messageStyle: 'chat.messageStyle',
  mathSingleDollar: 'chat.mathSingleDollar',
  codeStyle: 'chat.codeStyle',
  fancyBlock: 'chat.fancyBlock',
  showLineNumbers: 'chat.showLineNumbers',
  codeCollapsible: 'chat.codeCollapsible',
  codeWrappable: 'chat.codeWrappable',
  /** R155: the composer's custom height in px; absent = the default. */
  composerHeight: 'chat.composerHeight',
  /** R161 (card W-D): the composer's idle ghost-suggestion switch. */
  promptSuggestion: 'chat.promptSuggestion',
} as const

/** One parsed view of the whole family; every field is always present. */
export interface ChatPrefs {
  menuStyle: MenuStyle
  chatListPosition: ListPosition
  globalFont: GlobalFont
  codeFont: CodeFont
  customCss: string
  contextUsageFormat: ContextUsageFormat
  markdownInput: boolean
  wideMode: boolean
  narrowResizable: boolean
  /** Custom narrow-column width in px; `null` = the --chat-w token value. */
  narrowWidth: number | null
  serifFont: boolean
  thoughtAutoCollapse: boolean
  expandLongUserMessages: boolean
  scrollOnSend: boolean
  navigation: ChatNavigation
  messageStyle: MessageStyle
  mathSingleDollar: boolean
  codeStyle: CodeStyleName
  fancyBlock: boolean
  showLineNumbers: boolean
  codeCollapsible: boolean
  codeWrappable: boolean
  /** R155: the composer's custom height (px); `null` = the default behaviour. */
  composerHeight: number | null
  /** R161 (card W-D): the composer's idle ghost-suggestion switch. */
  promptSuggestion: boolean
}

/** Upstream (Cherry preferenceSchemas) defaults the rows render unset. */
export const DEFAULT_CHAT_PREFS: ChatPrefs = {
  menuStyle: 'cherry',
  chatListPosition: 'left',
  globalFont: 'default',
  codeFont: 'default',
  customCss: '',
  contextUsageFormat: 'compact',
  markdownInput: false,
  wideMode: false,
  narrowResizable: false,
  narrowWidth: null,
  serifFont: false,
  thoughtAutoCollapse: true,
  expandLongUserMessages: false,
  scrollOnSend: true,
  navigation: 'none',
  messageStyle: 'bubble',
  mathSingleDollar: true,
  codeStyle: 'github',
  fancyBlock: true,
  showLineNumbers: false,
  codeCollapsible: false,
  codeWrappable: false,
  composerHeight: null,
  // R161 (Cherry preferenceSchemas default): suggestions start ON.
  promptSuggestion: true,
}

/** The drag-clamped narrow-column width range (px). */
export const CHAT_NARROW_MIN_WIDTH = 640
export const CHAT_NARROW_MAX_WIDTH = 1280
export const CHAT_NARROW_DEFAULT_WIDTH = 800

/** User messages longer than this collapse behind an 展开 toggle (R151 ②). */
export const USER_MESSAGE_COLLAPSE_CHARS = 400

/** Code blocks with more lines than this start collapsed when enabled. */
export const CODE_COLLAPSE_LINES = 20

/** The web-safe global font stacks (browser pages cannot enumerate fonts). */
export const GLOBAL_FONT_STACKS: Record<GlobalFont, string> = {
  default: '',
  serif: 'Georgia, "Times New Roman", "Songti SC", "SimSun", serif',
  mono: '"SF Mono", Menlo, Consolas, "Liberation Mono", monospace',
}

/** The web-safe code-block font stacks. */
export const CODE_FONT_STACKS: Record<CodeFont, string> = {
  default: '',
  mono: 'Menlo, Consolas, "Liberation Mono", monospace',
  typewriter: '"Courier New", Courier, monospace',
}

/** Code-highlight theme pairs per 代码风格 option (light + dark). */
export const CODE_THEME_PAIRS: Record<CodeStyleName, [string, string]> = {
  github: ['github-light', 'github-dark'],
  one: ['one-light', 'one-dark-pro'],
  catppuccin: ['catppuccin-latte', 'catppuccin-mocha'],
  gruvbox: ['gruvbox-light-medium', 'gruvbox-dark-medium'],
}

export const CHAT_PREFS_STORAGE_KEY = 'infinia.chatPrefs'

const MENU_STYLES: readonly MenuStyle[] = ['cherry', 'native']
const LIST_POSITIONS: readonly ListPosition[] = ['left', 'right']
const GLOBAL_FONTS: readonly GlobalFont[] = ['default', 'serif', 'mono']
const CODE_FONTS: readonly CodeFont[] = ['default', 'mono', 'typewriter']
const USAGE_FORMATS: readonly ContextUsageFormat[] = ['compact', 'exact']
const NAVIGATIONS: readonly ChatNavigation[] = ['none', 'anchor']
const MESSAGE_STYLES: readonly MessageStyle[] = ['bubble', 'plain']
const CODE_STYLES: readonly CodeStyleName[] = ['github', 'one', 'catppuccin', 'gruvbox']

function enumOf<T extends string>(value: unknown, allowed: readonly T[], fallback: T): T {
  return typeof value === 'string' && (allowed as readonly string[]).includes(value) ? (value as T) : fallback
}

function boolOf(value: unknown, fallback: boolean): boolean {
  return typeof value === 'boolean' ? value : fallback
}

function stringOf(value: unknown, fallback: string): string {
  return typeof value === 'string' ? value : fallback
}

function widthOf(value: unknown): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value)) return null
  return Math.min(Math.max(Math.round(value), CHAT_NARROW_MIN_WIDTH), CHAT_NARROW_MAX_WIDTH)
}

/** R155: a stored composer height — finite and positive, else the default. */
function heightOf(value: unknown): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) return null
  return Math.round(value)
}

/**
 * Parses this family out of a fetched `client` group (or any raw record —
 * tests and the boot sync share it). Unknown or malformed values read back
 * as the upstream default instead of corrupting the store.
 */
export function parseChatPrefs(client: Record<string, unknown>): ChatPrefs {
  return {
    menuStyle: enumOf(client[CHAT_PREF_KEYS.menuStyle], MENU_STYLES, DEFAULT_CHAT_PREFS.menuStyle),
    chatListPosition: enumOf(
      client[CHAT_PREF_KEYS.chatListPosition],
      LIST_POSITIONS,
      DEFAULT_CHAT_PREFS.chatListPosition,
    ),
    globalFont: enumOf(client[CHAT_PREF_KEYS.globalFont], GLOBAL_FONTS, DEFAULT_CHAT_PREFS.globalFont),
    codeFont: enumOf(client[CHAT_PREF_KEYS.codeFont], CODE_FONTS, DEFAULT_CHAT_PREFS.codeFont),
    customCss: stringOf(client[CHAT_PREF_KEYS.customCss], DEFAULT_CHAT_PREFS.customCss),
    contextUsageFormat: enumOf(
      client[CHAT_PREF_KEYS.contextUsageFormat],
      USAGE_FORMATS,
      DEFAULT_CHAT_PREFS.contextUsageFormat,
    ),
    markdownInput: boolOf(client[CHAT_PREF_KEYS.markdownInput], DEFAULT_CHAT_PREFS.markdownInput),
    wideMode: boolOf(client[CHAT_PREF_KEYS.wideMode], DEFAULT_CHAT_PREFS.wideMode),
    narrowResizable: boolOf(client[CHAT_PREF_KEYS.narrowResizable], DEFAULT_CHAT_PREFS.narrowResizable),
    narrowWidth: widthOf(client[CHAT_PREF_KEYS.narrowWidth]),
    serifFont: boolOf(client[CHAT_PREF_KEYS.serifFont], DEFAULT_CHAT_PREFS.serifFont),
    thoughtAutoCollapse: boolOf(
      client[CHAT_PREF_KEYS.thoughtAutoCollapse],
      DEFAULT_CHAT_PREFS.thoughtAutoCollapse,
    ),
    expandLongUserMessages: boolOf(
      client[CHAT_PREF_KEYS.expandLongUserMessages],
      DEFAULT_CHAT_PREFS.expandLongUserMessages,
    ),
    scrollOnSend: boolOf(client[CHAT_PREF_KEYS.scrollOnSend], DEFAULT_CHAT_PREFS.scrollOnSend),
    navigation: enumOf(client[CHAT_PREF_KEYS.navigation], NAVIGATIONS, DEFAULT_CHAT_PREFS.navigation),
    messageStyle: enumOf(client[CHAT_PREF_KEYS.messageStyle], MESSAGE_STYLES, DEFAULT_CHAT_PREFS.messageStyle),
    mathSingleDollar: boolOf(client[CHAT_PREF_KEYS.mathSingleDollar], DEFAULT_CHAT_PREFS.mathSingleDollar),
    codeStyle: enumOf(client[CHAT_PREF_KEYS.codeStyle], CODE_STYLES, DEFAULT_CHAT_PREFS.codeStyle),
    fancyBlock: boolOf(client[CHAT_PREF_KEYS.fancyBlock], DEFAULT_CHAT_PREFS.fancyBlock),
    showLineNumbers: boolOf(client[CHAT_PREF_KEYS.showLineNumbers], DEFAULT_CHAT_PREFS.showLineNumbers),
    codeCollapsible: boolOf(client[CHAT_PREF_KEYS.codeCollapsible], DEFAULT_CHAT_PREFS.codeCollapsible),
    codeWrappable: boolOf(client[CHAT_PREF_KEYS.codeWrappable], DEFAULT_CHAT_PREFS.codeWrappable),
    composerHeight: heightOf(client[CHAT_PREF_KEYS.composerHeight]),
    promptSuggestion: boolOf(client[CHAT_PREF_KEYS.promptSuggestion], DEFAULT_CHAT_PREFS.promptSuggestion),
  }
}

/**
 * Maps a partial preference change onto its `client`-group keys for
 * `patchClientKeys` (wholesale merge keeps the sibling keys, S-14 R4).
 * `narrowWidth: null` writes nothing (unset = token default); R155's
 * `composerHeight: null` DOES write null — restoring must clear the saved
 * height server-side, not just locally.
 */
export function chatPrefsToClientKeys(patch: Partial<ChatPrefs>): Record<string, unknown> {
  const keys: Record<string, unknown> = {}
  for (const [field, key] of Object.entries(CHAT_PREF_KEYS)) {
    const value = (patch as Record<string, unknown>)[field]
    if (value === undefined || (field === 'narrowWidth' && value === null)) continue
    keys[key] = value
  }
  return keys
}

/** Sets or removes the `<style id="infinia-custom-css">` node on the head. */
function applyCustomCss(css: string): void {
  const STYLE_ID = 'infinia-custom-css'
  let node = document.getElementById(STYLE_ID)
  if (css === '') {
    node?.remove()
    return
  }
  if (node === null) {
    node = document.createElement('style')
    node.id = STYLE_ID
    document.head.appendChild(node)
  }
  node.textContent = css
}

/**
 * Document-level effects of the family (R151 ②): global font on the root's
 * `font-family`, code font as the `--code-font-family` variable, and the
 * custom-CSS style node. Chat-surface prefs are component-read instead.
 */
export function applyChatPrefs(prefs: ChatPrefs): void {
  const root = document.documentElement
  const globalStack = GLOBAL_FONT_STACKS[prefs.globalFont]
  if (globalStack === '') root.style.removeProperty('font-family')
  else root.style.setProperty('font-family', globalStack)
  const codeStack = CODE_FONT_STACKS[prefs.codeFont]
  if (codeStack === '') {
    root.style.removeProperty('--code-font-family')
    delete root.dataset.codeFont
  } else {
    root.style.setProperty('--code-font-family', codeStack)
    root.dataset.codeFont = prefs.codeFont
  }
  applyCustomCss(prefs.customCss)
}

interface ChatPrefsState {
  prefs: ChatPrefs
  /** Merges one partial change (applies document effects immediately). */
  setPrefs(patch: Partial<ChatPrefs>): void
  /** Replaces the whole family from a fetched client group (boot sync). */
  syncFromClient(client: Record<string, unknown>): void
}

export const useChatPrefsStore = create<ChatPrefsState>()(
  persist(
    (set) => ({
      prefs: DEFAULT_CHAT_PREFS,
      setPrefs: (patch) => {
        set((state) => ({ prefs: { ...state.prefs, ...patch } }))
        applyChatPrefs(useChatPrefsStore.getState().prefs)
      },
      syncFromClient: (client) => {
        set({ prefs: parseChatPrefs(client) })
        applyChatPrefs(useChatPrefsStore.getState().prefs)
      },
    }),
    {
      name: CHAT_PREFS_STORAGE_KEY,
      // JSON.stringify drops the action functions, so only `prefs` persists;
      // rehydration merges it back over the defaults.
    },
  ),
)

/** Applies the stored family at boot and keeps the document in sync. */
export function initChatPrefs(): () => void {
  applyChatPrefs(useChatPrefsStore.getState().prefs)
  return useChatPrefsStore.subscribe((state) => applyChatPrefs(state.prefs))
}

/**
 * The one-shot boot feed (R151 ①): `useShellBoot`'s existing settings fetch
 * hands the client group here so the server's cross-launch truth replaces
 * the store once per page load. In-session changes stay local-first.
 */
export function syncChatPrefsFromClient(client: Record<string, unknown>): void {
  useChatPrefsStore.getState().syncFromClient(client)
}
