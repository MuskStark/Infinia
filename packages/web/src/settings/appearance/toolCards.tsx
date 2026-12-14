// Portions Copyright (c) Cherry Studio contributors — AGPL-3.0 (see
// third_party/port-manifest.json); MODIFIED: the 自定义 CSS card follows
// Cherry Studio's AppearanceSettings.tsx (same frame, height and copy) but is
// now wired (card U21, specs/web/SPEC.md R151 ②): the textarea commits on
// blur into appearance.customCss (chatPrefs store) and the host document
// applies the stylesheet live through the store's <style> node. The upstream
// 代码执行 card is removed entirely — Infinia has no code-execution feature,
// and a disabled switch would only promise one (R151 ③).
/*
 * The trailing card of the appearance page (card U2, specs/web/SPEC.md R71;
 * wired per R151): the custom CSS editor box at 56vh.
 */
import { useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import type { ChatPrefs } from '../../state/chatPrefs.js'
import { useChatPrefsStore } from '../../state/chatPrefs.js'
import { SettingGroup, SettingTitle } from './primitives.js'

export function CustomCssCard({ onPrefsChange }: { onPrefsChange: (patch: Partial<ChatPrefs>) => void }): ReactNode {
  const { t } = useTranslation()
  const customCss = useChatPrefsStore((state) => state.prefs.customCss)
  // Local draft: the commit rides blur (the HEX-input discipline), so one
  // edit is one persistence round-trip instead of one per keystroke.
  const [draft, setDraft] = useState<string | null>(null)
  const value = draft ?? customCss

  return (
    <SettingGroup testId="appearance-custom-css-card">
      <SettingTitle>{t('app.settings.appearance.customCss.title')}</SettingTitle>
      <div className="mt-4 overflow-hidden rounded-lg border border-[color:var(--border)]">
        <textarea
          aria-label={t('app.settings.appearance.customCss.title')}
          placeholder={t('app.settings.appearance.customCss.placeholder')}
          value={value}
          onChange={(event) => {
            setDraft(event.target.value)
          }}
          onBlur={() => {
            if (draft === null) return
            setDraft(null)
            if (draft !== customCss) onPrefsChange({ customCss: draft })
          }}
          className="h-[56vh] w-full resize-none bg-[color:var(--bg)] p-3 font-mono text-[length:var(--fs-13)] text-[color:var(--text)] placeholder:text-[color:var(--text-3)] focus-visible:outline-none"
        />
      </div>
    </SettingGroup>
  )
}
