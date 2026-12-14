/*
 * Appearance settings (card U2, specs/web/SPEC.md R71; send-shortcut wiring
 * per the R85 U11 amendment; preference wiring per R151, card U21 — user
 * order 「设置里面还有大量设置是灰色的，不让调节。这些都要实现可调节」):
 * Cherry Studio's AppearanceSettings page 1:1 — the 主题 card (preview
 * thumbnails for 浅色/深色/系统 plus the 主题颜色 picker that recolours the
 * whole app through the `--accent` variable), the 显示 card (wired zoom; the
 * 右键菜单样式 and 对话列表位置 rows now drive the chat shell live through the
 * chatPrefs store; the upstream 任务列表位置 row is removed — this product's
 * task list is a header popover, R151 ③), the 字体设置 card (the two rows
 * choose between web-safe font stacks applied on the document root), and the
 * chat preference / custom CSS cards downstream (each row wired to a real
 * consumer, R151 ②; the upstream 代码执行 card is removed — no such feature).
 * The 消息字体大小 slider maps onto the font-scale tiers and persists
 * appearance.fontSize, and the 发送快捷键 select binds the `general.sendKey`
 * client key. Every wired row applies immediately (no reload) and persists:
 * theme/font size through PATCH /settings { appearance }, the R151 family
 * through patchClientKeys (wholesale `client` merge, S-14 R4) — with an Api
 * provider; a failed save only toasts, the local choice stands.
 */
import type { ReactNode } from 'react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useQueryClient } from '@tanstack/react-query'
import { SegmentedControl, useToast } from '@infinia/v2-ui'

import { ContentColumn } from '../app/ContentColumn.js'
import { useOptionalApi } from '../chat/session/api.js'
import { SETTINGS_QUERY_KEY } from '../chat/session/queries.js'
import { CLIENT_KEYS, patchClientKeys, type SendKey } from './clientSettings.js'
import { useClientPreferences } from './queries.js'
import { isApplePlatform } from '../shortcuts/useGlobalShortcuts.js'
import { useAccentColorStore } from '../state/accentColor.js'
import { applyFontScale, useFontScaleStore, type FontScale } from '../state/fontScale.js'
import {
  applyTheme,
  resolvedThemeOf,
  setResolvedTheme,
  useThemeStore,
  type ThemeName,
} from '../state/theme.js'
import { adjustZoom, useZoomStore } from '../state/zoom.js'
import {
  chatPrefsToClientKeys,
  useChatPrefsStore,
  type ChatPrefs,
  type ListPosition,
  type MenuStyle,
} from '../state/chatPrefs.js'
import {
  ChatPreferenceCards,
  codeFontOptions,
  globalFontOptions,
  isCodeFont,
  isGlobalFont,
} from './appearance/chatCards.js'
import { MinusIcon, PlusIcon, ResetIcon } from './appearance/icons.js'
import { SettingDivider, SettingGroup, SettingRow, SettingRowTitle, SettingTitle } from './appearance/primitives.js'
import { SelectRow } from './appearance/rows.js'
import { ThemeColorPicker } from './appearance/ThemeColorPicker.js'
import { ThemePreviewSelector, type ThemePreviewValue } from './appearance/ThemePreviewSelector.js'
import { CustomCssCard } from './appearance/toolCards.js'

const ZOOM_BUTTON_CLASS =
  'flex h-7 w-7 cursor-pointer items-center justify-center rounded-md text-[color:var(--text-2)] transition-colors hover:bg-[color:var(--bg-hover)] focus-visible:shadow-[var(--focus)] focus-visible:outline-none'

/** Cherry's theme colour presets (AppearanceSettings.tsx). */
const THEME_COLOR_PRESETS = ['#00B96B', '#EF4444', '#F59E0B', '#3B82F6', '#8B5CF6'] as const

/** Maps the three font tiers onto the protocol's fontSize number. */
const FONT_SIZE_OF_TIER: Record<FontScale, number> = { default: 14, large: 16, xlarge: 18 }

/** Maps a slider size back onto the closest application tier. */
function tierOfSize(size: number): FontScale {
  if (size <= 14) return 'default'
  if (size <= 17) return 'large'
  return 'xlarge'
}

export function AppearancePage(): ReactNode {
  const { t } = useTranslation()
  const toast = useToast()
  const api = useOptionalApi()
  const queryClient = useQueryClient()

  const theme = useThemeStore((state) => state.theme)
  const fontScale = useFontScaleStore((state) => state.fontScale)
  const setFontScale = useFontScaleStore((state) => state.setFontScale)
  const accentColor = useAccentColorStore((state) => state.accentColor)
  const zoom = useZoomStore((state) => state.zoom)
  const [fontSize, setFontSize] = useState(FONT_SIZE_OF_TIER[fontScale])
  // The send shortcut lives in the `client` group (F4.8 key, card U11).
  const clientPrefs = useClientPreferences(api)
  // R151: the chat-preference family — values read the store, changes land
  // there first (instant) and persist through the client-group seam.
  const prefs = useChatPrefsStore((state) => state.prefs)
  const setPrefs = useChatPrefsStore((state) => state.setPrefs)

  const modKey = isApplePlatform(window.navigator.userAgent) ? '⌘' : 'Ctrl'

  /** Fires the best-effort server persistence for one appearance field. */
  const persist = (patch: { theme?: ThemeName; fontSize?: number }): void => {
    if (api === null) return
    api.settings
      .updateSettings({ appearance: patch })
      .then(() => {
        void queryClient.invalidateQueries({ queryKey: SETTINGS_QUERY_KEY })
      })
      .catch(() => {
        toast.error(t('app.settings.appearance.saveFailed'))
      })
  }

  /**
   * R151 ①: merges one chat-preference change — the store first (chat
   * consumers re-render without reload), then the wholesale `client` PATCH
   * (S-14 R4 keeps the sibling keys); a failed save only toasts, the local
   * choice stands.
   */
  const changePrefs = (patch: Partial<ChatPrefs>): void => {
    setPrefs(patch)
    if (api === null) return
    patchClientKeys(api, chatPrefsToClientKeys(patch))
      .then(() => {
        void queryClient.invalidateQueries({ queryKey: SETTINGS_QUERY_KEY })
      })
      .catch(() => {
        toast.error(t('app.settings.appearance.saveFailed'))
      })
  }

  const pickTheme = (value: ThemePreviewValue): void => {
    if (value !== 'light' && value !== 'dark' && value !== 'system') return
    if (value === 'system') {
      // 'system' stays a store-level choice; the document keeps showing the
      // resolved theme, re-resolved through the store subscription.
      useThemeStore.getState().setTheme('system')
      applyTheme(resolvedThemeOf('system'))
    } else {
      setResolvedTheme(value)
    }
    persist({ theme: value })
  }

  const pickAccentColor = (color: string): void => {
    useAccentColorStore.getState().setAccentColor(color)
  }

  const commitFontSize = (size: number): void => {
    setFontSize(size)
    setFontScale(tierOfSize(size))
    applyFontScale(tierOfSize(size))
    persist({ fontSize: size })
  }

  /**
   * Persists the send shortcut through the client-group seam (wholesale
   * `client` merge keeps the sibling keys, S-14 R4); a failed save only
   * toasts, the local choice stands — the old F4.8 discipline (card U11).
   */
  const pickSendKey = (value: SendKey): void => {
    if (api === null) return
    patchClientKeys(api, { [CLIENT_KEYS.sendKey]: value })
      .then(() => {
        void queryClient.invalidateQueries({ queryKey: SETTINGS_QUERY_KEY })
      })
      .catch(() => {
        toast.error(t('app.settings.appearance.saveFailed'))
      })
  }

  return (
    // R128 ② (card R9.4): the shared content column owns scrolling, padding
    // and the centred 768px column; cards stack 28px apart.
    <ContentColumn data-part="settings-column" data-page="settings-appearance" width="form" gap="cards">
      <SettingGroup testId="appearance-theme-card">
        <SettingTitle>{t('app.settings.appearance.theme.title')}</SettingTitle>
        <SettingDivider />
        <ThemePreviewSelector
          value={theme}
          labels={{
            light: t('app.settings.appearance.theme.light'),
            dark: t('app.settings.appearance.theme.dark'),
            system: t('app.settings.appearance.theme.system'),
          }}
          onSelect={pickTheme}
        />
        <SettingDivider />
        <SettingRow testId="appearance-theme-color-row">
          <SettingRowTitle>{t('app.settings.appearance.theme.colorPrimary')}</SettingRowTitle>
          <ThemeColorPicker
            value={accentColor ?? '#00B96B'}
            presets={THEME_COLOR_PRESETS}
            onChange={pickAccentColor}
            ariaLabel={t('app.settings.appearance.theme.colorPrimary')}
            hexLabel={t('app.settings.appearance.theme.colorPrimaryHex')}
            className="w-full justify-end"
          />
        </SettingRow>
      </SettingGroup>

      <SettingGroup testId="appearance-display-card">
        <SettingTitle>{t('app.settings.appearance.display.title')}</SettingTitle>
        <SettingDivider />
        <SettingRow testId="appearance-zoom-row">
          <SettingRowTitle>{t('app.settings.appearance.display.zoom')}</SettingRowTitle>
          <div className="flex w-full max-w-52.5 min-w-0 items-center justify-end">
            {zoom !== 1 ? (
              <button
                type="button"
                aria-label={t('app.settings.appearance.display.zoom.reset')}
                className={ZOOM_BUTTON_CLASS}
                onClick={() => {
                  adjustZoom(0, true)
                }}
              >
                <ResetIcon size={14} />
              </button>
            ) : null}
            <button
              type="button"
              aria-label={t('app.settings.appearance.display.zoom.out')}
              className={ZOOM_BUTTON_CLASS}
              onClick={() => {
                adjustZoom(-0.1)
              }}
            >
              <MinusIcon size={14} />
            </button>
            <span data-part="appearance-zoom-value" className="mx-1.5 w-10 text-center">
              {Math.round(zoom * 100)}%
            </span>
            <button
              type="button"
              aria-label={t('app.settings.appearance.display.zoom.in')}
              className={ZOOM_BUTTON_CLASS}
              onClick={() => {
                adjustZoom(0.1)
              }}
            >
              <PlusIcon size={14} />
            </button>
          </div>
        </SettingRow>
        <SettingDivider />
        {/* R151 ②: 右键菜单样式 — the session rows' context menu follows. */}
        <SettingRow testId="appearance-menu-style-row">
          <SettingRowTitle>{t('app.settings.appearance.display.menuStyle')}</SettingRowTitle>
          <SegmentedControl
            aria-label={t('app.settings.appearance.display.menuStyle')}
            value={prefs.menuStyle}
            onValueChange={(value) => {
              if (value === 'cherry' || value === 'native') changePrefs({ menuStyle: value as MenuStyle })
            }}
            size="sm"
            options={[
              { value: 'cherry', label: t('app.settings.appearance.display.menuStyle.cherry') },
              { value: 'native', label: t('app.settings.appearance.display.menuStyle.native') },
            ]}
          />
        </SettingRow>
        <SettingDivider />
        {/* R151 ②: 对话列表位置 — ChatLayout moves the list bar. The upstream
            任务列表位置 row is removed (R151 ③): the task list is a header
            popover here, not a dockable pane. */}
        <SettingRow testId="appearance-chat-list-row">
          <SettingRowTitle>{t('app.settings.appearance.display.listPosition.chat')}</SettingRowTitle>
          <SegmentedControl
            aria-label={t('app.settings.appearance.display.listPosition.chat')}
            value={prefs.chatListPosition}
            onValueChange={(value) => {
              if (value === 'left' || value === 'right') changePrefs({ chatListPosition: value as ListPosition })
            }}
            size="sm"
            options={[
              { value: 'left', label: t('app.settings.appearance.display.position.left') },
              { value: 'right', label: t('app.settings.appearance.display.position.right') },
            ]}
          />
        </SettingRow>
      </SettingGroup>

      <SettingGroup testId="appearance-font-card">
        <SettingTitle>{t('app.settings.appearance.font.title')}</SettingTitle>
        <SettingDivider />
        {/* R151 ②: the web-safe stacks; 全局字体 writes the root font-family. */}
        <SelectRow
          label={t('app.settings.appearance.font.global')}
          value={prefs.globalFont}
          options={globalFontOptions(t)}
          onValueChange={(value) => {
            if (isGlobalFont(value)) changePrefs({ globalFont: value })
          }}
        />
        <SettingDivider />
        {/* 代码字体 scopes to the chat code blocks via --code-font-family. */}
        <SelectRow
          label={t('app.settings.appearance.font.code')}
          value={prefs.codeFont}
          options={codeFontOptions(t)}
          onValueChange={(value) => {
            if (isCodeFont(value)) changePrefs({ codeFont: value })
          }}
        />
      </SettingGroup>

      <ChatPreferenceCards
        fontSize={fontSize}
        modKey={modKey}
        onFontSizeCommit={commitFontSize}
        sendKey={clientPrefs.data?.sendKey ?? null}
        onSendKeyChange={pickSendKey}
        onPrefsChange={changePrefs}
      />
      <CustomCssCard onPrefsChange={changePrefs} />
    </ContentColumn>
  )
}
