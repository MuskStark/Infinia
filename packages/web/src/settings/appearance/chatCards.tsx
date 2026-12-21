// Portions Copyright (c) Cherry Studio contributors — AGPL-3.0 (see
// third_party/port-manifest.json); MODIFIED: the 输入设置 / 消息设置 /
// 数学公式设置 / 代码块设置 cards follow Cherry Studio's
// ChatPreferenceSections.tsx (same rows, order, defaults and copy). Card U21
// (specs/web/SPEC.md R151) wired every row that has a real consumer in this
// product — each one reads and writes the chatPrefs store (the typed
// `client`-group family) and its chat-side consumer reacts live — and
// removed the rows whose behaviour does not exist here (换行/引导快捷键、
// 建议、拼写检查、预估 Token、粘贴为文件、删除确认、多模型样式、保留中间
// 文字、大纲、代码编辑器/主题) with the reasons recorded in R151 ③.
/*
 * Chat preference cards of the appearance page (card U2, specs/web/SPEC.md
 * R71; wired per R151, card U21): rows render upstream structure and order —
 * 输入设置 = 发送快捷键（U11, general.sendKey）/ 上下文用量显示格式 /
 * Markdown 渲染输入消息 / 输入建议（R161, card W-D）; 消息设置 = 宽布局 / 拖拽边缘调宽（缩进子行）/
 * 衬线字体 / 思考自动折叠 / 默认展开长用户消息 / 发送后滚动 / 对话导航 /
 * 消息样式 / 消息字体大小滑杆（U2, font-scale tiers）; 数学公式设置 =
 * 启用 $...$; 代码块设置 = 代码风格 / 花式代码块 / 行号 / 可折叠 / 自动换行.
 */
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import { Slider } from '@infinia/v2-ui'

import type {
  ChatNavigation,
  ChatPrefs,
  CodeFont,
  CodeStyleName,
  ContextUsageFormat,
  GlobalFont,
  MessageStyle,
} from '../../state/chatPrefs.js'
import { useChatPrefsStore } from '../../state/chatPrefs.js'
import type { SendKey } from '../clientSettings.js'
import { SettingDivider, SettingGroup, SettingRow, SettingRowTitle, SettingTitle } from './primitives.js'
import { SelectRow, SwitchRow, type SelectOption } from './rows.js'

/** The web-safe stacks the two font-family rows choose between (R151 ②). */
const GLOBAL_FONT_OPTIONS = ['default', 'serif', 'mono'] as const
const CODE_FONT_OPTIONS = ['default', 'mono', 'typewriter'] as const
const CODE_STYLE_OPTIONS: readonly CodeStyleName[] = ['github', 'one', 'catppuccin', 'gruvbox']

function Card({ title, children }: { title: string; children: ReactNode }): ReactNode {
  return (
    <SettingGroup testId="appearance-chat-card">
      <SettingTitle>{title}</SettingTitle>
      <SettingDivider />
      {children}
    </SettingGroup>
  )
}

/** The 消息字体大小 slider — mapped onto the font-scale tiers (card U2). */
function FontSizeSliderRow({ fontSize, onCommit }: { fontSize: number; onCommit: (size: number) => void }) {
  const { t } = useTranslation()
  const label = t('app.settings.appearance.messages.messageFontSize')
  return (
    <>
      <SettingRow>
        <SettingRowTitle>{label}</SettingRowTitle>
      </SettingRow>
      <div className="w-full pt-3">
        <Slider
          getThumbAriaLabel={() => label}
          value={[fontSize]}
          min={12}
          max={22}
          step={1}
          marks={[
            { value: 12, label: <span className="text-xs">A</span> },
            { value: 14, label: <span className="text-xs">{t('app.settings.appearance.messages.messageFontSize.default')}</span> },
            { value: 22, label: <span className="text-xs">A</span> },
          ]}
          onValueChange={() => {}}
          onValueCommit={(values) => {
            onCommit(values[0] ?? fontSize)
          }}
        />
      </div>
    </>
  )
}

export function ChatPreferenceCards({
  fontSize,
  modKey,
  onFontSizeCommit,
  sendKey,
  onSendKeyChange,
  onPrefsChange,
}: {
  /** The message font size the slider renders and commits (wired row). */
  fontSize: number
  /** '⌘' on Apple platforms, 'Ctrl' elsewhere — for the steer shortcut label. */
  modKey: string
  onFontSizeCommit: (size: number) => void
  /** The persisted `general.sendKey` (null = unset → upstream default). */
  sendKey: SendKey | null
  /** Persists the send shortcut through the client-group seam (U11). */
  onSendKeyChange: (value: SendKey) => void
  /** R151: merges a preference change (store + client-group persistence). */
  onPrefsChange: (patch: Partial<ChatPrefs>) => void
}): ReactNode {
  const { t } = useTranslation()
  const prefs = useChatPrefsStore((state) => state.prefs)
  const shortcuts = [
    {
      value: 'enter',
      label: t('app.settings.appearance.shortcut.enter'),
    },
    {
      value: 'shiftEnter',
      label: t('app.settings.appearance.shortcut.shiftEnter'),
    },
    {
      value: 'modEnter',
      label: t('app.settings.appearance.shortcut.modEnter', { mod: modKey }),
    },
  ] satisfies SelectOption[]
  const sendKeyOptions: readonly SelectOption[] = [
    { value: 'enter', label: shortcuts[0]?.label ?? 'Enter' },
    { value: 'modEnter', label: shortcuts[2]?.label ?? '⌘ + Enter' },
  ]

  return (
    <>
      <Card title={t('app.settings.appearance.input.title')}>
        <SelectRow
          label={t('app.settings.appearance.input.sendShortcuts')}
          value={sendKey ?? 'enter'}
          options={sendKeyOptions}
          onValueChange={(value) => {
            if (value === 'enter' || value === 'modEnter') onSendKeyChange(value)
          }}
        />
        <SettingDivider />
        <SelectRow
          label={t('app.settings.appearance.input.contextUsageFormat')}
          value={prefs.contextUsageFormat}
          options={[
            { value: 'compact', label: t('app.settings.appearance.input.contextUsageFormat.compact') },
            { value: 'exact', label: t('app.settings.appearance.input.contextUsageFormat.exact') },
          ]}
          onValueChange={(value) => {
            if (value === 'compact' || value === 'exact') onPrefsChange({ contextUsageFormat: value as ContextUsageFormat })
          }}
        />
        <SettingDivider />
        <SwitchRow
          label={t('app.settings.appearance.input.markdownInput')}
          checked={prefs.markdownInput}
          onCheckedChange={(checked) => {
            onPrefsChange({ markdownInput: checked })
          }}
        />
        <SettingDivider />
        {/* R161 (card W-D): off = the composer never asks for a suggestion. */}
        <SwitchRow
          label={t('app.settings.appearance.input.promptSuggestion')}
          hint={t('app.settings.appearance.input.promptSuggestionHint')}
          checked={prefs.promptSuggestion}
          onCheckedChange={(checked) => {
            onPrefsChange({ promptSuggestion: checked })
          }}
        />
      </Card>

      <Card title={t('app.settings.appearance.messages.title')}>
        <SwitchRow
          label={t('app.settings.appearance.messages.wideMode')}
          checked={prefs.wideMode}
          onCheckedChange={(checked) => {
            onPrefsChange({ wideMode: checked })
          }}
        />
        {/* The upstream sub-row of the narrow mode (R151 ②: the drag handle). */}
        <SettingDivider />
        <div className="pl-2">
          <SwitchRow
            label={t('app.settings.appearance.messages.narrowResizable')}
            hint={t('app.settings.appearance.messages.narrowResizableHint')}
            checked={prefs.narrowResizable}
            onCheckedChange={(checked) => {
              onPrefsChange({ narrowResizable: checked })
            }}
          />
        </div>
        <SettingDivider />
        <SwitchRow
          label={t('app.settings.appearance.messages.serifFont')}
          checked={prefs.serifFont}
          onCheckedChange={(checked) => {
            onPrefsChange({ serifFont: checked })
          }}
        />
        <SettingDivider />
        <SwitchRow
          label={t('app.settings.appearance.messages.thoughtAutoCollapse')}
          hint={t('app.settings.appearance.messages.thoughtAutoCollapseHint')}
          checked={prefs.thoughtAutoCollapse}
          onCheckedChange={(checked) => {
            onPrefsChange({ thoughtAutoCollapse: checked })
          }}
        />
        <SettingDivider />
        <SwitchRow
          label={t('app.settings.appearance.messages.expandLongUserMessages')}
          hint={t('app.settings.appearance.messages.expandLongUserMessagesHint')}
          checked={prefs.expandLongUserMessages}
          onCheckedChange={(checked) => {
            onPrefsChange({ expandLongUserMessages: checked })
          }}
        />
        <SettingDivider />
        <SwitchRow
          label={t('app.settings.appearance.messages.scrollOnSend')}
          hint={t('app.settings.appearance.messages.scrollOnSendHint')}
          checked={prefs.scrollOnSend}
          onCheckedChange={(checked) => {
            onPrefsChange({ scrollOnSend: checked })
          }}
        />
        <SettingDivider />
        <SelectRow
          label={t('app.settings.appearance.messages.navigation')}
          value={prefs.navigation}
          options={[
            { value: 'none', label: t('app.settings.appearance.messages.navigation.none') },
            { value: 'anchor', label: t('app.settings.appearance.messages.navigation.anchor') },
          ]}
          onValueChange={(value) => {
            if (value === 'none' || value === 'anchor') onPrefsChange({ navigation: value as ChatNavigation })
          }}
        />
        <SettingDivider />
        <SelectRow
          label={t('app.settings.appearance.messages.messageStyle')}
          value={prefs.messageStyle}
          options={[
            { value: 'plain', label: t('app.settings.appearance.messages.messageStyle.plain') },
            { value: 'bubble', label: t('app.settings.appearance.messages.messageStyle.bubble') },
          ]}
          onValueChange={(value) => {
            if (value === 'plain' || value === 'bubble') onPrefsChange({ messageStyle: value as MessageStyle })
          }}
        />
        <SettingDivider />
        <FontSizeSliderRow fontSize={fontSize} onCommit={onFontSizeCommit} />
      </Card>

      <Card title={t('app.settings.appearance.math.title')}>
        <SwitchRow
          label={t('app.settings.appearance.math.singleDollar')}
          hint={t('app.settings.appearance.math.singleDollarHint')}
          checked={prefs.mathSingleDollar}
          onCheckedChange={(checked) => {
            onPrefsChange({ mathSingleDollar: checked })
          }}
        />
      </Card>

      <Card title={t('app.settings.appearance.code.title')}>
        <SelectRow
          label={t('app.settings.appearance.code.codeStyle')}
          value={prefs.codeStyle}
          options={CODE_STYLE_OPTIONS.map((name) => ({
            value: name,
            label: t(`app.settings.appearance.code.style.${name}`),
          }))}
          onValueChange={(value) => {
            if ((CODE_STYLE_OPTIONS as readonly string[]).includes(value)) {
              onPrefsChange({ codeStyle: value as CodeStyleName })
            }
          }}
        />
        <SettingDivider />
        <SwitchRow
          label={t('app.settings.appearance.code.fancyBlock')}
          hint={t('app.settings.appearance.code.fancyBlockHint')}
          checked={prefs.fancyBlock}
          onCheckedChange={(checked) => {
            onPrefsChange({ fancyBlock: checked })
          }}
        />
        <SettingDivider />
        <SwitchRow
          label={t('app.settings.appearance.code.showLineNumbers')}
          checked={prefs.showLineNumbers}
          onCheckedChange={(checked) => {
            onPrefsChange({ showLineNumbers: checked })
          }}
        />
        <SettingDivider />
        <SwitchRow
          label={t('app.settings.appearance.code.codeCollapsible')}
          checked={prefs.codeCollapsible}
          onCheckedChange={(checked) => {
            onPrefsChange({ codeCollapsible: checked })
          }}
        />
        <SettingDivider />
        <SwitchRow
          label={t('app.settings.appearance.code.codeWrappable')}
          checked={prefs.codeWrappable}
          onCheckedChange={(checked) => {
            onPrefsChange({ codeWrappable: checked })
          }}
        />
      </Card>
    </>
  )
}

/** SelectRow options for the 字体设置 card (R151 ②: fixed web-safe stacks). */
export function globalFontOptions(t: (key: string) => string): SelectOption[] {
  return GLOBAL_FONT_OPTIONS.map((value) => ({
    value,
    label: value === 'default' ? t('app.settings.appearance.font.default') : t(`app.settings.appearance.font.${value}`),
  }))
}

export function codeFontOptions(t: (key: string) => string): SelectOption[] {
  return CODE_FONT_OPTIONS.map((value) => ({
    value,
    label: value === 'default' ? t('app.settings.appearance.font.default') : t(`app.settings.appearance.font.${value}`),
  }))
}

export function isGlobalFont(value: string): value is GlobalFont {
  return (GLOBAL_FONT_OPTIONS as readonly string[]).includes(value)
}

export function isCodeFont(value: string): value is CodeFont {
  return (CODE_FONT_OPTIONS as readonly string[]).includes(value)
}
