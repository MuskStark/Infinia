/*
 * Shortcut settings (card U7, specs/web/SPEC.md R91; supersedes the F4.8
 * table): a collapsible search, a group-filter dropdown and a "..." menu over
 * the wired row catalog (settings/shortcuts/catalog.ts), the wired
 * 数字快捷键 card, and the key-badge table.
 * 〔2026-12-13 补 · 用户令「灰色设置全部可调」· R91〕every row is wired — no
 * disabled row is left. Registry rows capture/rebind/reset exactly like the
 * F4.8 five did (conflicting combos reported inline and refused, overrides
 * persist under `shortcuts.bindings` in the settings `client` group, which
 * GlobalShortcuts reads back); the per-row enable switches persist under
 * `shortcuts.enabled` and really gate the global listener. The 显示应用 row
 * stores its OS-wide combo in `ext.desktop.showAppKey` (+ `showAppEnabled`)
 * and the main process registers it as a global shortcut (specs/desktop
 * R29 ⑥); the three zoom rows dispatch the host zoom control — those four
 * desktop-only rows render disabled with a hint in the browser. The number
 * card's select persists `shortcuts.numberMode` and Mod+1–9 switch sessions.
 * No in-page h1 (card U5 removes them).
 */
import type { ReactNode } from 'react'
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useQueryClient } from '@tanstack/react-query'
import {
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  useDialog,
  useToast,
} from '@infinia/v2-ui'

import { ContentColumn } from '../app/ContentColumn.js'
import { useOptionalApi } from '../chat/session/api.js'
import { SETTINGS_QUERY_KEY } from '../chat/session/queries.js'
import type { DesktopSettings } from '@infinia/v2-protocol'
import { DEFAULT_DESKTOP_SETTINGS } from '@infinia/v2-protocol'
import { isApplePlatform } from '../shortcuts/useGlobalShortcuts.js'
import {
  findShortcutConflict,
  resolveShortcutEnabled,
  resolveShortcutKeys,
  SHORTCUT_ACTIONS,
  type ShortcutActionId,
} from '../shortcuts/shortcutRegistry.js'
import { useOptionalPlatform } from '../platform/PlatformProvider.js'
import { patchClientKeys, CLIENT_KEYS } from './clientSettings.js'
import { patchExtensionGroup } from './extGroups.js'
import { useClientPreferences, useDesktopSettingsGroup } from './queries.js'
import { CollapsibleSearch } from './shortcuts/CollapsibleSearch.js'
import {
  SHORTCUT_GROUPS,
  SHORTCUT_ROWS,
  SHOW_APP_ROW,
  countRowsOfGroup,
  tokensOfRow,
  type CaptureTarget,
  type ShortcutRowDef,
} from './shortcuts/catalog.js'
import { badgeLabelsOf, bindingSearchText, modPrefix } from './shortcuts/display.js'
import { NumberShortcutCard, ShortcutRowView } from './shortcuts/table.js'
import { SettingCard } from './pages/data/primitives.js'
import { ChevronDownIcon, FilterIcon, MoreIcon } from './pages/data/icons.js'

const BADGE_CLASS =
  'min-w-6 rounded-md border border-[color:var(--border)] bg-[color:var(--bg-subtle)] px-1.5 py-0.5 text-[length:var(--fs-12)] text-[color:var(--text)] shadow-none'
const CAPTURE_BUTTON_CLASS =
  'h-8 w-36 rounded-lg border border-[color:var(--border-strong)] bg-[color:var(--bg)] text-center text-[length:var(--fs-14)] focus-visible:shadow-[var(--focus)] focus-visible:outline-none'

type GroupFilter = 'all' | (typeof SHORTCUT_GROUPS)[number]['key']

export function ShortcutsPage(): ReactNode {
  const { t } = useTranslation()
  const toast = useToast()
  const dialog = useDialog()
  const api = useOptionalApi()
  const queryClient = useQueryClient()
  const prefs = useClientPreferences(api)
  const desktopQuery = useDesktopSettingsGroup(api)
  const platform = useOptionalPlatform()
  const [capturing, setCapturing] = useState<CaptureTarget | null>(null)
  const [conflict, setConflict] = useState<{ action: CaptureTarget; other: ShortcutActionId } | null>(null)
  const [search, setSearch] = useState('')
  const [group, setGroup] = useState<GroupFilter>('all')

  const apple = isApplePlatform(window.navigator.userAgent)
  const overrides = prefs.data?.shortcutBindings ?? {}
  const enabled = resolveShortcutEnabled(prefs.data?.shortcutEnabled ?? {})
  const keys = resolveShortcutKeys(overrides)
  const desktop = desktopQuery.data ?? DEFAULT_DESKTOP_SETTINGS
  const modPrefixLabel = modPrefix(apple)

  /** Persists the whole override map (wholesale `client` merge underneath). */
  const saveBindings = (bindings: Record<string, string>): void => {
    if (api === null) return
    patchClientKeys(api, { [CLIENT_KEYS.shortcutBindings]: bindings })
      .then(() => {
        void queryClient.invalidateQueries({ queryKey: SETTINGS_QUERY_KEY })
        toast.success(t('app.shortcuts.saved'))
      })
      .catch(() => {
        toast.error(t('app.shortcuts.saveFailed'))
      })
  }

  /** Persists the per-row enable map (absent = on, so resets shrink it). */
  const saveEnabled = (states: Record<string, boolean>): void => {
    if (api === null) return
    patchClientKeys(api, { [CLIENT_KEYS.shortcutEnabled]: states })
      .then(() => {
        void queryClient.invalidateQueries({ queryKey: SETTINGS_QUERY_KEY })
      })
      .catch(() => {
        toast.error(t('app.shortcuts.saveFailed'))
      })
  }

  /** Persists the 显示应用 global-shortcut fields (whole desktop group). */
  const saveShowApp = (change: Partial<DesktopSettings>): void => {
    if (api === null) return
    patchExtensionGroup(api, 'ext.desktop', { ...desktop, ...change })
      .then(() => {
        void queryClient.invalidateQueries({ queryKey: SETTINGS_QUERY_KEY })
      })
      .catch(() => {
        toast.error(t('app.shortcuts.saveFailed'))
      })
  }

  const saveBindingsRef = useRef(saveBindings)
  saveBindingsRef.current = saveBindings

  /** Starts capture; the document-level listener below completes it. */
  const startCapture = (target: CaptureTarget): void => {
    setConflict(null)
    setCapturing(target)
  }

  useEffect(() => {
    if (capturing === null) return
    const onKeyDown = (event: KeyboardEvent): void => {
      event.preventDefault()
      if (event.key === 'Escape') {
        setCapturing(null)
        return
      }
      const mod = apple ? event.metaKey : event.ctrlKey
      if (!mod || event.altKey || event.shiftKey) return
      const key = event.key.toLowerCase()
      if (capturing === 'showApp') {
        setCapturing(null)
        saveShowApp({ showAppKey: key, showAppEnabled: true })
        return
      }
      const next = { ...keys, [capturing]: key }
      const clash = findShortcutConflict(next)
      if (clash !== null) {
        // Conflict: show it and refuse to save (F4.8 acceptance, R91).
        const other = clash.first === capturing ? clash.second : clash.first
        setConflict({ action: capturing, other })
        setCapturing(null)
        return
      }
      const nextOverrides = { ...prefs.data?.shortcutBindings, [capturing]: key }
      setCapturing(null)
      setConflict(null)
      saveBindingsRef.current(nextOverrides)
    }
    document.addEventListener('keydown', onKeyDown, { capture: true })
    return () => {
      document.removeEventListener('keydown', onKeyDown, { capture: true })
    }
  }, [capturing, apple, keys, prefs.data])

  /** Reset one wired row back to its default key (drops the override). */
  const resetRow = (target: CaptureTarget): void => {
    if (target === 'showApp') {
      saveShowApp({ showAppKey: '' })
      return
    }
    const next = { ...overrides }
    delete next[target]
    setConflict(null)
    setCapturing(null)
    saveBindings(next)
  }

  /** The "..." menu's 重置: confirm, then clear every override. */
  const resetAll = (): void => {
    void dialog
      .confirm({
        title: t('app.shortcuts.reset'),
        message: t('app.shortcuts.resetConfirm'),
        danger: true,
        confirmLabel: t('app.shortcuts.reset'),
        cancelLabel: t('app.common.cancel'),
      })
      .then((confirmed) => {
        if (!confirmed) return
        setConflict(null)
        setCapturing(null)
        saveBindings({})
      })
  }

  const allEnabled = (): void => {
    const states: Record<string, boolean> = {}
    for (const action of SHORTCUT_ACTIONS) states[action.id] = true
    saveEnabled(states)
  }

  const allDisabled = (): void => {
    const states: Record<string, boolean> = {}
    for (const action of SHORTCUT_ACTIONS) states[action.id] = false
    saveEnabled(states)
  }

  const toggleRowEnabled = (target: CaptureTarget, checked: boolean): void => {
    if (target === 'showApp') {
      saveShowApp({ showAppEnabled: checked })
      return
    }
    saveEnabled({ ...prefs.data?.shortcutEnabled, [target]: checked })
  }

  const groupOptions = [
    { value: 'all' as const, labelKey: 'app.shortcuts.categories.all', count: SHORTCUT_ROWS.length },
    ...SHORTCUT_GROUPS.map((meta) => ({
      value: meta.key,
      labelKey: meta.labelKey,
      count: countRowsOfGroup(meta.key),
    })).filter((option) => option.count > 0),
  ]

  const query = search.toLowerCase().trim()
  const visibleRows = SHORTCUT_ROWS.filter((row) => {
    if (group !== 'all' && row.group !== group) return false
    if (!query) return true
    const label = t(row.labelKey).toLowerCase()
    const binding = bindingSearchText(tokensOfRow(row, keys), apple)
    return label.includes(query) || binding.includes(query)
  })

  const conflictLabelOf = (action: CaptureTarget): string => {
    if (action === 'showApp') return t('app.shortcuts.row.showApp')
    const def = SHORTCUT_ROWS.find((candidate) => candidate.wiredAction === action)
    return def === undefined ? action : t(def.labelKey)
  }

  return (
    // R128 ③: the shared content column owns scrolling, padding and the
    // centred 1024px column; the cards stack 28px apart.
    <ContentColumn data-part="settings-column" data-page="settings-shortcuts" width="wide" gap="cards">
      <div data-part="shortcuts-toolbar" className="flex items-center justify-end gap-2">
        <CollapsibleSearch
          value={search}
          onSearch={(text) => setSearch(text)}
          placeholder={t('app.shortcuts.search.placeholder')}
        />
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              variant="outline"
              size="sm"
              className="h-8 shrink-0 gap-1.5 px-2.5 text-[length:var(--fs-12)] shadow-none"
              data-testid="shortcuts-group-filter">
              <FilterIcon />
              {t(groupOptions.find((option) => option.value === group)?.labelKey ?? 'app.shortcuts.categories.all')}
              <ChevronDownIcon />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="min-w-44">
            <DropdownMenuRadioGroup
              value={group}
              onValueChange={(value) => {
                setGroup(value as GroupFilter)
                setSearch('')
              }}>
              {groupOptions.map((option) => (
                <DropdownMenuRadioItem key={option.value} value={option.value} className="gap-2">
                  <span>{t(option.labelKey)}</span>
                  <span className="ml-auto text-[length:var(--fs-12)] text-[color:var(--text-3)]">{option.count}</span>
                </DropdownMenuRadioItem>
              ))}
            </DropdownMenuRadioGroup>
          </DropdownMenuContent>
        </DropdownMenu>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              variant="ghost"
              size="icon"
              className="size-8 shrink-0 text-[color:var(--text-2)] shadow-none"
              aria-label={t('app.settings.archive.more')}
              data-testid="shortcuts-more">
              <MoreIcon />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="min-w-36">
            {/* Wired (R91 〔2026-12-13 补〕): batch the per-row enable map. */}
            <DropdownMenuItem onSelect={allEnabled}>{t('app.shortcuts.allEnable')}</DropdownMenuItem>
            <DropdownMenuItem onSelect={allDisabled}>{t('app.shortcuts.allDisable')}</DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem variant="destructive" onSelect={resetAll}>
              {t('app.shortcuts.reset')}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>

      <NumberShortcutCard modPrefixLabel={modPrefixLabel} />

      {/* R128 ③: the edge-to-edge table card takes the pad-less form. */}
      <SettingCard testId="shortcuts-table" pad={false}>
        {visibleRows.length > 0 ? (
          <div className="px-4">
            {visibleRows.map((row) => (
              <ShortcutRowView
                key={row.id}
                row={row}
                apple={apple}
                keys={keys}
                enabled={enabled}
                overrides={overrides}
                showApp={{ key: desktop.showAppKey, enabled: desktop.showAppEnabled }}
                desktopHost={platform.capabilities().desktop}
                capturing={capturing}
                conflict={conflict}
                conflictLabelOf={conflictLabelOf}
                onStartCapture={startCapture}
                onResetRow={resetRow}
                onToggleEnabled={toggleRowEnabled}
              />
            ))}
          </div>
        ) : (
          <div className="py-10 text-center text-[length:var(--fs-14)] text-[color:var(--text-3)]">
            {t('app.shortcuts.empty')}
          </div>
        )}
      </SettingCard>
    </ContentColumn>
  )
}
