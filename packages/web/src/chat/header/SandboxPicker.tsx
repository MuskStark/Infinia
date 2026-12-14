/*
 * Sandbox picker (card F2.12): a header pill opening a three-level radio
 * menu (只读 / 工作区可写 / 完全访问, plan §3.4). Choosing 完全访问 first
 * shows a confirmation dialog whose four risk points ride the host's
 * `items` bullet list (§9.4); only after the user confirms does
 * onChange('full-access', true) fire — cancelling leaves
 * the selection untouched (the radio value is controlled, so it reverts on
 * its own). While the session is on full access the pill's icon and label
 * take the danger token (design app.css `.pill.mode.full`). Copy is i18n;
 * the level labels reuse the existing app.chat.sandbox.* keys.
 */
import { useTranslation } from 'react-i18next'
import type { SandboxLevel } from '@infinia/v2-protocol'

import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
  useDialog,
} from '@infinia/v2-ui'

import { ChevronDownIcon, ShieldIcon } from './icons.js'

export interface SandboxPickerProps {
  value: SandboxLevel
  /** `confirmed` is true only when the user accepted the full-access risks. */
  onChange(sandbox: SandboxLevel, confirmed: boolean): void
  disabled?: boolean
}

const LEVELS: readonly SandboxLevel[] = ['read-only', 'workspace-write', 'full-access']

/** The four risk keys fed through i18n into the confirm dialog's items list. */
const RISK_KEYS: readonly ('1' | '2' | '3' | '4')[] = ['1', '2', '3', '4']

// Card U-B (2026-12-14): the Cherry top-bar entry tone — ConversationTopBarPortal
// h-7/px-1.5 + ComposerControlScaffolding's 12px medium foreground label; the
// chevron sits one muted step below (--text-2), the shield keeps its state
// color (success below full access, danger with the label on it).
const PILL_CLASS =
  'inline-flex h-[28px] cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-[var(--r-sm)] border-0 bg-transparent px-1.5 ' +
  'text-[length:var(--fs-12)] font-medium text-[color:var(--text)] transition-colors hover:bg-[color:var(--bg-hover)] ' +
  'focus-visible:shadow-[var(--focus)] focus-visible:outline-none [&_svg]:h-4 [&_svg]:w-4 [&_svg]:shrink-0'
const PILL_CHEVRON_CLASS = 'inline-flex shrink-0 text-[color:var(--text-2)]'

export function SandboxPicker({ value, onChange, disabled = false }: SandboxPickerProps) {
  const { t } = useTranslation()
  const dialog = useDialog()
  const fullAccess = value === 'full-access'

  const levelLabel = (level: SandboxLevel): string =>
    t(`app.chat.sandbox.${level}` as const)

  /** R8: the escalation reaches the callback only after explicit confirmation. */
  const choose = (level: SandboxLevel): void => {
    if (level === value) return
    if (level !== 'full-access') {
      onChange(level, false)
      return
    }
    void dialog
      .confirm({
        title: t('app.chat.picker.sandbox.title'),
        message: t('app.chat.picker.sandbox.message'),
        items: RISK_KEYS.map((key) => t(`app.chat.picker.sandbox.risk.${key}` as const)),
        confirmLabel: t('app.chat.picker.sandbox.confirm'),
        cancelLabel: t('app.chat.common.cancel'),
        danger: true,
      })
      .then((confirmed) => {
        if (confirmed) onChange('full-access', true)
      })
  }

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild disabled={disabled}>
        <button
          type="button"
          aria-label={t('app.chat.picker.sandbox.label')}
          data-slot="sandbox-picker"
          data-value={value}
          className={[PILL_CLASS, fullAccess ? 'text-[color:var(--danger)]' : ''].join(' ')}
        >
          <span className={fullAccess ? 'inline-flex shrink-0' : 'inline-flex shrink-0 text-[color:var(--success)]'}>
            <ShieldIcon />
          </span>
          <span data-part="sandbox-picker-label">{levelLabel(value)}</span>
          <span className={PILL_CHEVRON_CLASS}>
            <ChevronDownIcon />
          </span>
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start">
        <DropdownMenuRadioGroup value={value}>
          {LEVELS.map((level) => (
            <DropdownMenuRadioItem
              key={level}
              value={level}
              onSelect={() => choose(level)}
              data-sandbox-level={level}
            >
              {levelLabel(level)}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
