/*
 * The shortcuts-page table (card U7, specs/web/SPEC.md R91 〔2026-12-13 补〕):
 * the key-badge table's row renderer and the wired 数字快捷键 card — split
 * from ShortcutsPage.tsx for the 500-line rule. Every row is wired: registry
 * rows capture/rebind/reset through `client.shortcuts.bindings` and gate the
 * global listener through `client.shortcuts.enabled`; the 显示应用 row stores
 * its OS-wide combo in `ext.desktop.showAppKey` (+ `showAppEnabled`), and the
 * four desktop-only rows degrade to a hinted disabled state in a browser.
 */
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { useQueryClient } from '@tanstack/react-query'
import { Kbd, Select, SelectContent, SelectItem, SelectTrigger, SelectValue, Switch, Tooltip, useToast } from '@infinia/v2-ui'

import { useOptionalApi } from '../../chat/session/api.js'
import { SETTINGS_QUERY_KEY } from '../../chat/session/queries.js'
import type { ShortcutActionId } from '../../shortcuts/shortcutRegistry.js'
import { patchClientKeys, CLIENT_KEYS } from '../clientSettings.js'
import { useClientPreferences } from '../queries.js'
import { SettingCard, SettingCardRow } from '../pages/data/primitives.js'
import { SHOW_APP_ROW, tokensOfRow, wiredTokensOf, type CaptureTarget, type ShortcutRowDef } from './catalog.js'
import { badgeLabelsOf } from './display.js'

import { UndoIcon } from '../pages/data/icons.js'

const BADGE_CLASS =
  'min-w-6 rounded-md border border-[color:var(--border)] bg-[color:var(--bg-subtle)] px-1.5 py-0.5 text-[length:var(--fs-12)] text-[color:var(--text)] shadow-none'
const CAPTURE_BUTTON_CLASS =
  'h-8 w-36 rounded-lg border border-[color:var(--border-strong)] bg-[color:var(--bg)] text-center text-[length:var(--fs-14)] focus-visible:shadow-[var(--focus)] focus-visible:outline-none'

/**
 * The wired 数字快捷键 card (R91 〔2026-12-13 补〕): the select persists
 * `client.shortcuts.numberMode` and Mod+1–9 switch to the list-order Nth
 * session (GlobalShortcuts dispatches; 'off' silences the combo).
 */
export function NumberShortcutCard({ modPrefixLabel }: { modPrefixLabel: string }): ReactNode {
  const { t } = useTranslation()
  const api = useOptionalApi()
  const toast = useToast()
  const queryClient = useQueryClient()
  const prefs = useClientPreferences(api)
  const mode = prefs.data?.shortcutNumberMode ?? 'conversation'
  const conversation = `${modPrefixLabel} 1–9 ${t('app.shortcuts.number.conversations')}`

  const saveMode = (next: 'conversation' | 'off'): void => {
    if (api === null) return
    patchClientKeys(api, { [CLIENT_KEYS.shortcutNumberMode]: next })
      .then(() => {
        void queryClient.invalidateQueries({ queryKey: SETTINGS_QUERY_KEY })
      })
      .catch(() => {
        toast.error(t('app.shortcuts.saveFailed'))
      })
  }

  return (
    // R128 ③: the card owns its padding; the column's 28px card gap replaces
    // the old mb-6.
    <SettingCard testId="shortcuts-number-card">
      <SettingCardRow testId="shortcuts-number-row">
        <div className="min-w-0">
          <div className="text-[length:var(--fs-14)] font-medium text-[color:var(--text)]">
            {t('app.shortcuts.number.title')}
          </div>
          <div className="mt-1 text-[length:var(--fs-14)] text-[color:var(--text-3)]">
            {t('app.shortcuts.number.description', { conversations: `${modPrefixLabel} 1–9` })}
          </div>
        </div>
        <Select value={mode} onValueChange={(value) => {
          if (value === 'conversation' || value === 'off') saveMode(value)
        }}>
          <SelectTrigger
            aria-label={t('app.shortcuts.number.title')}
            className="w-auto shrink-0 rounded-lg"
            data-testid="shortcuts-number-select">
            <SelectValue>{mode === 'off' ? t('app.shortcuts.number.off') : conversation}</SelectValue>
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="conversation">{conversation}</SelectItem>
            <SelectItem value="off">{t('app.shortcuts.number.off')}</SelectItem>
          </SelectContent>
        </Select>
      </SettingCardRow>
    </SettingCard>
  )
}

export interface RowViewProps {
  row: ShortcutRowDef
  apple: boolean
  keys: Record<ShortcutActionId, string>
  enabled: Record<ShortcutActionId, boolean>
  overrides: Record<string, string>
  showApp: { key: string; enabled: boolean }
  desktopHost: boolean
  capturing: CaptureTarget | null
  conflict: { action: CaptureTarget; other: ShortcutActionId } | null
  conflictLabelOf: (action: CaptureTarget) => string
  onStartCapture: (target: CaptureTarget) => void
  onResetRow: (target: CaptureTarget) => void
  onToggleEnabled: (target: CaptureTarget, checked: boolean) => void
}

/** One table row: label / key badges or capture button / enable switch. */
export function ShortcutRowView({
  row,
  apple,
  keys,
  enabled,
  overrides,
  showApp,
  desktopHost,
  capturing,
  conflict,
  conflictLabelOf,
  onStartCapture,
  onResetRow,
  onToggleEnabled,
}: RowViewProps): ReactNode {
  const { t } = useTranslation()
  const isShowApp = row.id === SHOW_APP_ROW
  const target: CaptureTarget | undefined = isShowApp ? 'showApp' : row.wiredAction
  const desktopOnly = row.desktopOnly === true
  // Desktop-only rows degrade to a hinted disabled state in the browser
  // (legitimately conditional: their dispatch lives in the Electron host).
  const hostMissing = desktopOnly && !desktopHost
  const tokens = isShowApp
    ? showApp.key !== ''
      ? wiredTokensOf(showApp.key)
      : []
    : tokensOfRow(row, keys)
  const badges = badgeLabelsOf(tokens, apple)
  const isCapturing = target !== undefined && capturing === target
  const pendingConflict = conflict !== null && conflict.action === target
  const rowConflict =
    conflict !== null && target !== undefined && (conflict.action === target || conflict.other === target)
  const bound = isShowApp ? showApp.key !== '' : tokens.length > 0
  const isEnabled = isShowApp ? showApp.enabled : target !== undefined && target !== 'showApp' && enabled[target]
  const defaultKey = row.defaultTokens[1] ?? ''
  const isModified =
    target !== undefined &&
    !isShowApp &&
    overrides[target] !== undefined &&
    overrides[target] !== defaultKey
  const unbound = !bound

  const badgeNodes = badges.map((label, index) => (
    <Kbd key={`${label}-${index}`} className={BADGE_CLASS} data-part="shortcut-key-badge">
      {label}
    </Kbd>
  ))

  let cell: ReactNode
  if (isCapturing && target !== undefined) {
    cell = (
      <div className="relative flex flex-col items-end">
        <button type="button" data-part="shortcut-key" data-capturing="true" aria-pressed="true" className={`${CAPTURE_BUTTON_CLASS} text-[color:var(--text-3)]`}>
          {t('app.shortcuts.pressShortcut')}
        </button>
        {pendingConflict && conflict !== null ? (
          <span
            data-part="shortcut-conflict"
            className="absolute top-full right-0 mt-1 text-[length:var(--fs-12)] whitespace-nowrap text-[color:var(--danger)]"
          >
            {t('app.shortcuts.conflictWith', { name: conflictLabelOf(conflict.other) })}
          </span>
        ) : null}
      </div>
    )
  } else if (target !== undefined && !hostMissing) {
    cell = (
      <div className="relative flex items-center justify-end">
        {isModified ? (
          <button
            type="button"
            data-part="shortcut-reset-row"
            title={t('app.shortcuts.resetToDefault')}
            aria-label={t('app.shortcuts.resetToDefault')}
            onClick={() => onResetRow(target)}
            className="mr-1 flex size-6 cursor-pointer items-center justify-center rounded-md text-[color:var(--text-2)] opacity-70 transition-opacity hover:bg-[color:var(--bg-hover)] hover:opacity-100 focus-visible:shadow-[var(--focus)] focus-visible:outline-none"
          >
            <UndoIcon />
          </button>
        ) : null}
        <button
          type="button"
          data-part="shortcut-key"
          onClick={() => onStartCapture(target)}
          className={bound
            ? 'flex min-h-9 cursor-pointer items-center gap-1 rounded-lg border border-transparent px-2 py-1 transition-colors hover:border-[color:var(--border)] hover:bg-[color:var(--bg-hover)] focus-visible:shadow-[var(--focus)] focus-visible:outline-none'
            : 'flex min-h-9 cursor-pointer items-center gap-1 rounded-lg border border-dashed border-[color:var(--border)] px-2.5 py-1.5 text-[length:var(--fs-14)] text-[color:var(--text-3)] opacity-60 transition-colors hover:border-[color:var(--border-strong)] focus-visible:shadow-[var(--focus)] focus-visible:outline-none'}
        >
          {badges.length > 0 ? badgeNodes : t('app.shortcuts.pressShortcut')}
        </button>
        {pendingConflict && conflict !== null ? (
          <span
            data-part="shortcut-conflict"
            className="absolute top-full right-0 mt-1 text-[length:var(--fs-12)] whitespace-nowrap text-[color:var(--danger)]"
          >
            {t('app.shortcuts.conflictWith', { name: conflictLabelOf(conflict.other) })}
          </span>
        ) : null}
      </div>
    )
  } else if (unbound) {
    cell = (
      <span
        data-part="shortcut-key"
        data-inert="true"
        title={t('app.shortcuts.bindFirst')}
        className="cursor-not-allowed rounded-lg border border-dashed border-[color:var(--border)] px-2.5 py-1.5 text-[length:var(--fs-14)] text-[color:var(--text-3)] opacity-60"
      >
        {t('app.shortcuts.pressShortcut')}
      </span>
    )
  } else {
    cell = (
      <div
        data-part="shortcut-key"
        data-inert="true"
        title={t('app.shortcuts.desktopOnly')}
        className="flex min-h-9 items-center justify-end gap-1 opacity-50"
      >
        {badgeNodes}
      </div>
    )
  }

  const switchDisabled = hostMissing || (isShowApp && !bound)
  const switchNode = (
    <Switch
      size="sm"
      checked={isEnabled}
      disabled={switchDisabled}
      onCheckedChange={(checked) => {
        if (target !== undefined) onToggleEnabled(target, checked)
      }}
      aria-label={t(row.labelKey)}
    />
  )

  return (
    <div
      data-part="shortcut-row"
      data-action={row.id}
      data-wired={target !== undefined || undefined}
      className="grid grid-cols-[minmax(0,1fr)_14rem_2.5rem] items-center gap-3 border-b border-[color:var(--border)] py-2.5 last:border-b-0"
    >
      <div className="min-w-0 pr-2">
        <div className="truncate text-[length:var(--fs-14)] text-[color:var(--text)]">{t(row.labelKey)}</div>
      </div>
      <div className="flex min-h-9 items-center justify-end">{cell}</div>
      <div className="flex justify-end">
        {switchDisabled && !hostMissing && isShowApp && !bound ? (
          <Tooltip content={t('app.shortcuts.bindFirst')}>
            <span>{switchNode}</span>
          </Tooltip>
        ) : switchDisabled && hostMissing ? (
          <Tooltip content={t('app.shortcuts.desktopOnly')}>
            <span>{switchNode}</span>
          </Tooltip>
        ) : (
          switchNode
        )}
      </div>
      {rowConflict && conflict !== null && !pendingConflict ? (
        <span className="col-span-3 -mt-1 text-right text-[length:var(--fs-12)] text-[color:var(--danger)]">
          {t('app.shortcuts.conflictWith', { name: conflictLabelOf(conflict.other) })}
        </span>
      ) : null}
    </div>
  )
}
