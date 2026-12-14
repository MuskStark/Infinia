/*
 * Reasoning-effort picker (specs/web/SPEC.md R9, card W1): a header pill in
 * the SessionControls row opening a five-level radio menu — 跟随供应商 (the
 * session's `reasoningEffort: null`) / 最低 / 低 / 中 / 高 (S-04 R23 enum).
 * Choosing a level fires onChange immediately; `null` PATCHes back to the
 * provider default. Presentation mirrors the sandbox pill (design/ui-v1
 * chat-light.png `.pill` rules); all copy is i18n. The controlled value and
 * its update live with the caller.
 */
import { useTranslation } from 'react-i18next'
import type { ReasoningEffort } from '@infinia/v2-protocol'

import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from '@infinia/v2-ui'

import { ChevronDownIcon, ThinkingIcon } from './icons.js'

export interface ReasoningPickerProps {
  /** The session's `reasoningEffort`; `null` (or absent) = provider default. */
  value: ReasoningEffort | null
  onChange(effort: ReasoningEffort | null): void
  disabled?: boolean
}

const LEVELS: readonly ReasoningEffort[] = ['minimal', 'low', 'medium', 'high']

// Card U-B (2026-12-14): the Cherry top-bar entry tone — ConversationTopBarPortal
// h-7/px-1.5 + ComposerControlScaffolding's 12px medium foreground label; the
// icon and chevron sit one muted step below (--text-2).
const PILL_CLASS =
  'inline-flex h-[28px] cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-[var(--r-sm)] border-0 bg-transparent px-1.5 ' +
  'text-[length:var(--fs-12)] font-medium text-[color:var(--text)] transition-colors hover:bg-[color:var(--bg-hover)] ' +
  'focus-visible:shadow-[var(--focus)] focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-50 ' +
  'disabled:hover:bg-transparent [&_svg]:h-4 [&_svg]:w-4 [&_svg]:shrink-0'
const PILL_MUTED_ICON_CLASS = 'inline-flex shrink-0 text-[color:var(--text-2)]'

export function ReasoningPicker({ value, onChange, disabled = false }: ReasoningPickerProps) {
  const { t } = useTranslation()

  /** The radio value space is strings; `null` rides as the '' sentinel. */
  const radioValue = value ?? ''

  const choose = (next: string): void => {
    const effort: ReasoningEffort | null = next === '' ? null : (next as ReasoningEffort)
    if (effort !== value) onChange(effort)
  }

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild disabled={disabled}>
        <button
          type="button"
          aria-label={t('app.chat.picker.reasoning.label')}
          data-slot="reasoning-picker"
          data-value={value ?? ''}
          className={PILL_CLASS}
        >
          <span className={PILL_MUTED_ICON_CLASS}>
            <ThinkingIcon />
          </span>
          <span data-part="reasoning-picker-label">
            {value === null ? t('app.chat.picker.reasoning.default') : t(`app.chat.picker.reasoning.${value}` as const)}
          </span>
          <span className={PILL_MUTED_ICON_CLASS}>
            <ChevronDownIcon />
          </span>
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start">
        <DropdownMenuRadioGroup value={radioValue}>
          <DropdownMenuRadioItem value="" onSelect={() => choose('')} data-reasoning-level="default">
            {t('app.chat.picker.reasoning.default')}
          </DropdownMenuRadioItem>
          {LEVELS.map((level) => (
            <DropdownMenuRadioItem
              key={level}
              value={level}
              onSelect={() => choose(level)}
              data-reasoning-level={level}
            >
              {t(`app.chat.picker.reasoning.${level}` as const)}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
